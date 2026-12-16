/**
 * duplicateCheck.js — 6-step duplicate detection for paper uploads.
 *
 * Implements DETAILED_PLAN.md §4, returns BACKEND_PLAN.md §5.1
 * DuplicateCheckResponse.
 *
 * Cost ladder (cheapest first — 90%+ uploads resolve in steps 1-2):
 *   [1] SHA-256 hash match        → free, instant (hard duplicate)
 *   [2] Metadata tuple match      → free (Firestore query). SOFT flag only:
 *       same exam/year/slot can be a different set/paper, so it never
 *       hard-blocks — it returns needsReview + warning and the upload
 *       proceeds into the normal moderation queue.
 *   [3] Embedding cosine sim      → cheap (Gemini embedding API). Only runs
 *       when at least one existing paper actually has a stored
 *       textEmbedding; nothing writes that field today, so the call was
 *       pure waste (quota + latency) on every upload.
 *   [4] Gemini verdict            → only for doubtful 0.85–0.95 band
 *
 * Thresholds (tunable):
 *   SIM_DUPLICATE = 0.95  → above = duplicate
 *   SIM_DOUBTFUL  = 0.85  → 0.85–0.95 = ask Gemini
 *                           below     = unique
 */

import {
  getEmbedding,
  generateJSON,
  cosineSimilarity,
  GEMINI_CONNECTED,
} from "./gemini.js";

export const SIM_DUPLICATE = 0.95;
export const SIM_DOUBTFUL = 0.85;

/**
 * @typedef {object} DuplicateCheckRequest
 * @property {string} fileHash — SHA-256 hex of the uploaded PDF
 * @property {string} subjectId
 * @property {string} examType — "CAT-1" | "CAT-2" | "FAT" | "Lab FAT"
 * @property {number} year
 * @property {string} slot
 * @property {string} textSample — first ~2000 chars of PDF text
 * @property {Array<{id:string, fileHash?:string, subjectId:string,
 *   examType:string, year:number, slot:string,
 *   title:string, textEmbedding?:number[], textSample?:string}>} existingPapers
 *   — approved papers of the SAME subject (fetched by caller; keeps this
 *   module Firestore-agnostic so Cloud Functions can reuse it unchanged)
 */

/**
 * @typedef {object} DuplicateCheckResponse
 * @property {boolean} isDuplicate
 * @property {string} reason — human-readable, shown in upload history
 * @property {string} [duplicateOf] — paperId when duplicate
 * @property {string} [duplicateTitle] — title of the matched paper
 * @property {boolean} [aiChecked] — true when the Gemini verdict step
 *   actually ran (doubtful band). Undefined/false = AI wasn't needed or
 *   couldn't run — treat as manual-review.
 * @property {boolean} [needsReview] — soft flag: not a proven duplicate,
 *   but a moderator should look (metadata collision / AI unavailable).
 *   Additive field — existing callers that only read isDuplicate/reason/
 *   aiChecked keep working; `reason` also carries the flag in words so it
 *   survives callers that persist only {isDuplicate, reason}.
 * @property {string} [warning] — human-readable soft-flag detail.
 */

/**
 * Run the duplicate check.
 * @param {DuplicateCheckRequest} req
 * @returns {Promise<DuplicateCheckResponse>}
 */
export async function checkDuplicate(req) {
  const {
    fileHash,
    subjectId,
    examType,
    year,
    slot,
    textSample,
    existingPapers = [],
  } = req;

  // — Step 1: exact file hash ————————————————————————————————
  const hashHit = fileHash
    ? existingPapers.find(
        (p) =>
          p.fileHash &&
          String(p.fileHash).toLowerCase() === String(fileHash).toLowerCase()
      )
    : null;
  if (hashHit) {
    return {
      isDuplicate: true,
      reason: "Exact duplicate file already archived in vault.",
      duplicateOf: hashHit.id,
      duplicateTitle: hashHit.title,
    };
  }

  // — Step 2: metadata tuple candidates ———————————————————————
  // Same (exam, year, slot) within the subject is suspicious; it becomes a
  // priority candidate for the similarity steps below.
  const metaCandidates = existingPapers.filter(
    (p) =>
      p.subjectId === subjectId &&
      p.examType === examType &&
      p.year === year &&
      String(p.slot ?? "").toLowerCase() === String(slot ?? "").toLowerCase()
  );

  // — Step 3: embedding similarity ————————————————————————————
  // Compare against same-subject papers (metadata candidates first).
  const pool = [
    ...metaCandidates,
    ...existingPapers.filter((p) => !metaCandidates.includes(p)),
  ];
  if (pool.length === 0) {
    return { isDuplicate: false, reason: "Unique — initial paper for this subject." };
  }

  // Embedding step only when it can possibly match: a key is configured,
  // we have text, AND at least one pool paper has a stored textEmbedding.
  // (Nothing writes textEmbedding today and the Upload caller does not
  // pass it, so previously every upload burned an embedding call against
  // an empty pool.) On any embedding failure we skip to the
  // metadata-only branch below — we never fabricate similarity scores.
  const poolHasEmbeddings = pool.some((p) => p.textEmbedding?.length);
  let queryVec = null;
  if (GEMINI_CONNECTED && poolHasEmbeddings && textSample?.trim()) {
    try {
      queryVec = await getEmbedding(textSample);
    } catch (err) {
      console.warn("[duplicateCheck] embedding step skipped:", err.message);
    }
  }

  let best = null;
  let bestSim = -1;
  if (queryVec) {
    for (const p of pool) {
      if (!p.textEmbedding?.length) continue;
      const sim = cosineSimilarity(queryVec, p.textEmbedding);
      if (sim > bestSim) {
        bestSim = sim;
        best = p;
      }
    }
  }

  // No similarity evidence (no key / embed error / no stored embeddings)
  // → metadata only. A metadata collision is NOT proof of duplication
  // (different sets share exam/year/slot), so it is a soft flag: the
  // upload proceeds to moderation with needsReview set instead of being
  // hard-blocked as a duplicate.
  if (!best) {
    if (metaCandidates.length > 0) {
      const c = metaCandidates[0];
      const warning =
        `Possible duplicate: a ${examType} ${year} (${slot}) paper already ` +
        `exists — flagged for manual review.`;
      return {
        isDuplicate: false,
        needsReview: true,
        warning,
        reason: warning,
        duplicateOf: c.id,
        duplicateTitle: c.title,
      };
    }
    return { isDuplicate: false, reason: "Unique document — no duplicate match found." };
  }

  // — Step 4: threshold decision ——————————————————————————————
  if (bestSim >= SIM_DUPLICATE) {
    return {
      isDuplicate: true,
      reason: `High textual similarity detected (${Math.round(bestSim * 100)}% match).`,
      duplicateOf: best.id,
      duplicateTitle: best.title,
    };
  }

  if (bestSim >= SIM_DOUBTFUL) {
    // — Step 5: Gemini verdict (doubtful band only) ————————————
    const verdict = await geminiVerdict(textSample, best);
    if (verdict.duplicate) {
      return {
        isDuplicate: true,
        reason: `AI verification: duplicate document detected — ${verdict.reason}`,
        duplicateOf: best.id,
        duplicateTitle: best.title,
        aiChecked: true,
      };
    }
    if (verdict.aiChecked !== true) {
      // Gemini couldn't run — not proven distinct; soft-flag for review.
      return {
        isDuplicate: false,
        needsReview: true,
        warning: verdict.reason,
        reason: verdict.reason,
        duplicateOf: best.id,
        duplicateTitle: best.title,
        aiChecked: false,
      };
    }
    return {
      isDuplicate: false,
      reason: `AI verification: distinct document verified — ${verdict.reason}`,
      aiChecked: true,
    };
  }

  if (metaCandidates.length > 0) {
    const c = metaCandidates[0];
    const warning =
      `Possible duplicate: a ${examType} ${year} (${slot}) paper already ` +
      `exists, though text similarity is low — flagged for manual review.`;
    return {
      isDuplicate: false,
      needsReview: true,
      warning,
      reason: warning,
      duplicateOf: c.id,
      duplicateTitle: c.title,
    };
  }
  return {
    isDuplicate: false,
    reason: "Unique document — no similar papers detected.",
  };
}

/**
 * Ask Gemini whether two papers are the same.
 * Exact prompt from BACKEND_PLAN.md §5.3.
 * @param {string} textB — new upload's text sample
 * @param {{title:string, textSample?:string}} candidate — existing paper
 * @returns {Promise<{duplicate:boolean, reason:string, aiChecked:boolean}>}
 *   aiChecked is true only when Gemini actually ran and answered.
 */
async function geminiVerdict(textB, candidate) {
  // Without a key there is no AI check — flag honestly for manual review.
  if (!GEMINI_CONNECTED) {
    return {
      duplicate: false,
      reason: "AI verification unavailable — queued for manual review.",
      aiChecked: false,
    };
  }
  const textA = (candidate.textSample || "").slice(0, 2000);
  const safeTextB = String(textB ?? "");
  const prompt = `You are a duplicate detector for university question papers.
Paper A (existing): """${textA}"""
Paper B (new upload): """${safeTextB.slice(0, 2000)}"""
Are these the SAME question paper? Consider: same questions, same order,
same marks = duplicate. Different year/exam with different questions = not duplicate.
Reply in JSON: {"duplicate": true/false, "reason": "one line"}`;

  let out = null;
  try {
    out = await generateJSON(prompt);
  } catch (err) {
    return {
      duplicate: false,
      reason: `AI verification failed (${err?.message || "unknown error"}) — queued for manual review.`,
      aiChecked: false,
    };
  }

  return {
    duplicate: Boolean(out?.duplicate),
    reason: String(out?.reason || "no reason given").slice(0, 200),
    aiChecked: true,
  };
}

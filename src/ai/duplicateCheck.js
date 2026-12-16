/**
 * duplicateCheck.js — duplicate detection for paper uploads.
 *
 * Cost ladder (cheapest first — most uploads resolve with zero AI calls):
 *   [1] SHA-256 hash match            → free, instant, blocks
 *   [2] Metadata/name candidates      → free (same subject+exam+year+slot,
 *                                       standardized fileName hit, or same
 *                                       exam+year with unknown slot from
 *                                       bulk imports). No candidate ⇒ unique.
 *   [3] Local text similarity         → free (word 5-gram shingle Jaccard
 *                                       on stored textSamples)
 *   [4] Gemini verdict                → ONLY for the doubtful band
 *
 * The old embedding step was removed: no paper ever stored a
 * textEmbedding, so the embedding was computed and discarded on every
 * upload — dead AI path, live quota burn.
 *
 * Thresholds (shingle-Jaccard scale, not cosine):
 *   SIM_DUPLICATE = 0.85  → above = duplicate
 *   SIM_DOUBTFUL  = 0.55  → 0.55–0.85 = ask Gemini; below = unique
 *
 * Manual moderation mode (aiEnabled=false): hash check only, no AI calls;
 * a metadata/name match is flagged for the admin instead of blocked.
 */

import { generateJSON, GEMINI_CONNECTED } from "./gemini.js";

export const SIM_DUPLICATE = 0.85; // shingle-Jaccard, not cosine
export const SIM_DOUBTFUL = 0.55;

/**
 * @typedef {object} DuplicateCheckRequest
 * @property {string} fileHash — SHA-256 hex of the uploaded PDF
 * @property {string} [fileName] — standardized auto-name of the new paper
 * @property {string} subjectId
 * @property {string} examType — "CAT-1" | "CAT-2" | "FAT" | "Lab FAT"
 * @property {number} year
 * @property {string} slot
 * @property {string} textSample — first ~2000 chars of PDF text
 * @property {boolean} [aiEnabled] — false = manual mode: hash check only,
 *   no AI calls (fail-closed default)
 * @property {AbortSignal} [signal] — caller cancellation for the Gemini step
 * @property {Array<{id:string, fileHash?:string, fileName?:string,
 *   subjectId:string, examType:string, year:number, slot:string,
 *   title:string, textSample?:string}>} existingPapers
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
 */

/**
 * Run the duplicate check.
 * @param {DuplicateCheckRequest} req
 * @returns {Promise<DuplicateCheckResponse>}
 */
export async function checkDuplicate(req) {
  const {
    fileHash,
    fileName,
    subjectId,
    examType,
    year,
    slot,
    textSample,
    aiEnabled = false,
    signal,
    existingPapers = [],
  } = req;

  // — Step 1: exact file hash ————————————————————————————————
  const hashHit =
    fileHash &&
    existingPapers.find(
      (p) => p.fileHash && p.fileHash.toLowerCase() === fileHash.toLowerCase()
    );
  if (hashHit) {
    return {
      isDuplicate: true,
      reason: "Exact duplicate file already archived in vault.",
      duplicateOf: hashHit.id,
      duplicateTitle: hashHit.title,
    };
  }

  // — Step 2: cheap candidates (free) ————————————————————————————
  // Exact tuple, standardized-name hit, or same exam+year with unknown
  // slot (bulk imports store slot:""). No candidate ⇒ unique, zero AI.
  const slotOf = (p) => String(p.slot ?? "").trim().toLowerCase();
  const metaCandidates = existingPapers.filter(
    (p) =>
      p.subjectId === subjectId &&
      p.examType === examType &&
      p.year === year &&
      slotOf(p) !== "" &&
      slotOf(p) === String(slot ?? "").trim().toLowerCase()
  );
  const nameHit =
    fileName &&
    existingPapers.find(
      (p) => p.fileName && p.fileName.toLowerCase() === fileName.toLowerCase()
    );
  const looseCandidates = existingPapers.filter(
    (p) =>
      p.subjectId === subjectId &&
      p.examType === examType &&
      p.year === year &&
      slotOf(p) === ""
  );
  const candidates = [
    ...new Set([
      ...metaCandidates,
      ...(nameHit ? [nameHit] : []),
      ...looseCandidates,
    ]),
  ];

  // Manual moderation mode: no similarity/Gemini calls. Exact hash (step 1)
  // already blocked; a metadata/name match is flagged for the admin, not
  // blocked — the admin decides.
  if (!aiEnabled) {
    return {
      isDuplicate: false,
      aiChecked: false,
      reason:
        metaCandidates.length > 0 || nameHit
          ? `Possible duplicate: identical ${examType} ${year} (${slot}) paper exists — queued for manual review.`
          : "Queued for manual review (AI moderation off).",
    };
  }

  if (candidates.length === 0) {
    return { isDuplicate: false, reason: "Unique document — no duplicate match found." };
  }

  // — Step 3: local text similarity (free, no quota) ———————————————
  let best = null;
  let bestSim = -1;
  if (textSample?.trim()) {
    for (const p of candidates) {
      if (!p.textSample?.trim()) continue;
      const sim = textSimilarity(textSample, p.textSample);
      if (sim > bestSim) {
        bestSim = sim;
        best = p;
      }
    }
  }

  if (best && bestSim >= SIM_DUPLICATE) {
    return {
      isDuplicate: true,
      reason: `High textual similarity detected (${Math.round(bestSim * 100)}% match).`,
      duplicateOf: best.id,
      duplicateTitle: best.title,
    };
  }

  if (best && bestSim >= SIM_DOUBTFUL) {
    // — Step 4: Gemini verdict (doubtful band only) ————————————————
    const verdict = await geminiVerdict(textSample, best, signal);
    if (verdict.duplicate) {
      return {
        isDuplicate: true,
        reason: `AI verification: duplicate document detected — ${verdict.reason}`,
        duplicateOf: best.id,
        duplicateTitle: best.title,
        aiChecked: true,
      };
    }
    return {
      isDuplicate: false,
      reason: `AI verification: distinct document verified — ${verdict.reason}`,
      aiChecked: verdict.aiChecked === true,
    };
  }

  // Compared and clearly distinct — unless an exact-tuple/name candidate
  // had no text to compare against (bulk import): that one still blocks
  // for manual review, as today.
  const uncomparedBlockers = [...metaCandidates, ...(nameHit ? [nameHit] : [])]
    .filter((p) => p !== best && !p.textSample?.trim());
  if (uncomparedBlockers.length > 0 || !best) {
    const c = uncomparedBlockers[0] ?? metaCandidates[0] ?? nameHit;
    if (c) {
      return {
        isDuplicate: true,
        reason:
          `Identical ${examType} ${year} (${slot}) paper already exists — queued for manual review.`,
        duplicateOf: c.id,
        duplicateTitle: c.title,
      };
    }
    // Only loose (slot-unknown) candidates, none comparable: don't block
    // a possibly-different slot; moderation still reviews it as pending.
    return {
      isDuplicate: false,
      reason: "Unique document — no comparable text for slot-unknown archive papers.",
    };
  }

  return {
    isDuplicate: false,
    reason: "Unique document — content differs from existing archive paper.",
  };
}

/** Word 5-gram shingles; falls back to unigrams for very short text. */
function shingles(text) {
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  const out = new Set();
  for (let i = 0; i + 5 <= words.length; i++) {
    out.add(words.slice(i, i + 5).join(" "));
  }
  if (out.size === 0) words.forEach((w) => out.add(w));
  return out;
}

/** Jaccard similarity of shingle sets, 0..1. Free/local — no API call. */
function textSimilarity(a, b) {
  const A = shingles(a);
  const B = shingles(b);
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const s of A) if (B.has(s)) inter++;
  return inter / (A.size + B.size - inter);
}

/**
 * Ask Gemini whether two papers are the same.
 * Exact prompt from BACKEND_PLAN.md §5.3.
 * @param {string} textB — new upload's text sample
 * @param {{title:string, textSample?:string}} candidate — existing paper
 * @param {AbortSignal} [signal]
 * @returns {Promise<{duplicate:boolean, reason:string, aiChecked:boolean}>}
 *   aiChecked is true only when Gemini actually ran and answered.
 */
async function geminiVerdict(textB, candidate, signal) {
  // Without a key there is no AI check — flag honestly for manual review.
  if (!GEMINI_CONNECTED) {
    return {
      duplicate: false,
      reason: "AI verification unavailable — queued for manual review.",
      aiChecked: false,
    };
  }
  const textA = (candidate.textSample || "").slice(0, 2000);
  const prompt = `You are a duplicate detector for university question papers.
Paper A (existing): """${textA}"""
Paper B (new upload): """${textB.slice(0, 2000)}"""
Are these the SAME question paper? Consider: same questions, same order,
same marks = duplicate. Different year/exam with different questions = not duplicate.
Reply in JSON: {"duplicate": true/false, "reason": "one line"}`;

  let out = null;
  try {
    out = await generateJSON(prompt, { signal });
  } catch (err) {
    if (err?.name === "AbortError") throw err; // caller cancelled — stay silent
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

/**
 * paperAnalysis.js — syllabus-aware AI analysis of a question paper.
 *
 * Implements DETAILED_PLAN.md §5B, returns BACKEND_PLAN.md §3.3 PaperAnalysis.
 *
 * Trigger: paper APPROVED (admin/mod) or admin direct upload — exactly once.
 * Result is cached in papers/{id}.aiAnalysis and stays FIXED until a new
 * paper for the same subject is approved (then the subject aggregate
 * refreshes — see aggregateSubjectTrend below).
 *
 * The key idea: Gemini maps EVERY question to a syllabus module, so the UI
 * can show "Module 3 se Q2, Q5, Q7, Q9 aaye (40%)" instead of vague topics.
 */

import { generateJSON } from "./gemini.js";

/**
 * @typedef {object} SyllabusModule
 * @property {number} number
 * @property {string} title
 * @property {string[]} topics
 */

/**
 * @typedef {object} PaperAnalysis — matches BACKEND_PLAN.md §3.3
 * @property {Array<{module:number, moduleTitle:string, percentage:number,
 *   questionCount:number, questionNumbers:string[]}>} topics
 * @property {{marks:Record<string,number>, types:string[]}} patterns
 * @property {string} syllabusCoverage
 * @property {string} tip
 * @property {any} analyzedAt — Firestore Timestamp (set by caller on save)
 */

/**
 * Analyze one paper against its subject's syllabus.
 * Exact prompt from BACKEND_PLAN.md §5.3.
 *
 * @param {object} args
 * @param {string} args.paperText — full extracted paper text
 * @param {SyllabusModule[]} args.syllabusModules — from syllabus/{subjectId}
 * @returns {Promise<Omit<PaperAnalysis,"analyzedAt">>}
 */
export async function analyzePaper({ paperText, syllabusModules }) {
  if (!paperText?.trim()) {
    throw new Error("analyzePaper: empty paperText");
  }
  if (!syllabusModules?.length) {
    throw new Error("analyzePaper: syllabusModules missing — upload syllabus first");
  }

  const modulesJson = JSON.stringify(
    syllabusModules.map((m) => ({
      module: m.number,
      title: m.title,
      topics: m.topics,
    }))
  );

  const prompt = `You are analyzing a university question paper against its syllabus.
Syllabus modules: ${modulesJson}
Paper text: """${paperText.slice(0, 12000)}"""
Return JSON:
{ "topics": [{"module": 3, "moduleTitle": "...", "percentage": 40,
               "questionCount": 4, "questionNumbers": ["Q2","Q5"]}],
  "patterns": {"marks": {"5": 2, "10": 1}, "types": ["MCQ","descriptive"]},
  "syllabusCoverage": "which modules had zero questions",
  "tip": "one-line study tip" }
Map EVERY question to a syllabus module. Be precise with question numbers.`;

  // Throws an honest error when the key is missing — never fabricates analysis.
  const raw = await generateJSON(prompt);
  return sanitizeAnalysis(raw, syllabusModules);
}

/**
 * Validate + normalize Gemini output so the UI never breaks on a bad response.
 * @param {any} raw
 * @param {SyllabusModule[]} syllabusModules
 * @returns {Omit<PaperAnalysis,"analyzedAt">}
 */
function sanitizeAnalysis(raw, syllabusModules) {
  const safeRaw = raw && typeof raw === "object" ? raw : {};
  const moduleTitles = new Map(syllabusModules.map((m) => [m.number, m.title]));

  const topics = (Array.isArray(safeRaw.topics) ? safeRaw.topics : [])
    .filter((t) => typeof t?.module === "number" && Number.isFinite(t.module))
    .map((t) => ({
      module: t.module,
      moduleTitle: String(
        t.moduleTitle || moduleTitles.get(t.module) || `Module ${t.module}`
      ),
      percentage: clampNum(t.percentage, 0, 100),
      questionCount: Math.max(0, Math.round(Number(t.questionCount) || 0)),
      // Dedupe + numeric sort so Q2 comes before Q10 (lexicographic sort
      // put "Q10" before "Q2").
      questionNumbers: [
        ...new Set(
          (Array.isArray(t.questionNumbers) ? t.questionNumbers : []).map(String)
        ),
      ]
        .sort(compareQuestionLabels)
        .slice(0, 30),
    }))
    .sort((a, b) => b.percentage - a.percentage);

  // Renormalize percentages to sum ~100 when the model drifts.
  const total = topics.reduce((s, t) => s + t.percentage, 0);
  if (total > 0 && Math.abs(total - 100) > 5) {
    topics.forEach((t) => {
      t.percentage = Math.round((t.percentage / total) * 100);
    });
  }

  const patterns =
    safeRaw.patterns && typeof safeRaw.patterns === "object"
      ? safeRaw.patterns
      : {};
  // Marks histogram: keep only finite, non-negative numeric counts.
  const marks = {};
  if (patterns.marks && typeof patterns.marks === "object") {
    for (const [k, v] of Object.entries(patterns.marks)) {
      const n = Number(v);
      if (Number.isFinite(n) && n >= 0) marks[String(k)] = n;
    }
  }
  return {
    topics,
    patterns: {
      marks,
      types: (Array.isArray(patterns.types) ? patterns.types : []).map(String),
    },
    syllabusCoverage: String(safeRaw.syllabusCoverage || "").slice(0, 500),
    tip: String(safeRaw.tip || "").slice(0, 300),
  };
}

/**
 * Aggregate many papers' analyses into a subject-level "3-saal trend".
 * Called when a new paper is approved (cache invalidation per §5B).
 *
 * @param {Array<Omit<PaperAnalysis,"analyzedAt">>} analyses
 * @param {SyllabusModule[]} syllabusModules
 * @returns {Array<{module:number, moduleTitle:string, avgPercentage:number,
 *   papersCovered:number, papersAnalyzed:number, commonQuestions:string[]}>}
 *   avgPercentage divides by papersAnalyzed (all analysed papers), while
 *   papersCovered counts only papers where the module appeared.
 */
export function aggregateSubjectTrend(analyses, syllabusModules) {
  const moduleTitles = new Map(
    (Array.isArray(syllabusModules) ? syllabusModules : []).map((m) => [
      m.number,
      m.title,
    ])
  );
  /** @type {Map<number, {sum:number, n:number, qCounts:Map<string,number>}>} */
  const acc = new Map();
  // Denominator for module averages = papers actually ANALYSED (with a
  // topics array), not just papers where the module happened to appear —
  // dividing by appearances inflated modules absent from most papers.
  let papersAnalyzed = 0;

  for (const a of Array.isArray(analyses) ? analyses : []) {
    if (!a || !Array.isArray(a.topics)) continue;
    papersAnalyzed += 1;
    for (const t of a.topics) {
      if (!t || !Number.isFinite(t.module)) continue;
      let e = acc.get(t.module);
      if (!e) {
        e = { sum: 0, n: 0, qCounts: new Map() };
        acc.set(t.module, e);
      }
      const pct = Number(t.percentage);
      e.sum += Number.isFinite(pct) ? Math.min(100, Math.max(0, pct)) : 0;
      e.n += 1;
      for (const q of Array.isArray(t.questionNumbers)
        ? t.questionNumbers
        : []) {
        const label = String(q);
        e.qCounts.set(label, (e.qCounts.get(label) || 0) + 1);
      }
    }
  }

  return [...acc.entries()]
    .map(([module, e]) => ({
      module,
      moduleTitle: moduleTitles.get(module) || `Module ${module}`,
      avgPercentage:
        papersAnalyzed > 0 ? Math.round(e.sum / papersAnalyzed) : 0,
      papersCovered: e.n,
      papersAnalyzed,
      // Question labels appearing in 2+ papers = recurring pattern;
      // ties break by numeric question order (Q2 before Q10).
      commonQuestions: [...e.qCounts.entries()]
        .filter(([, c]) => c >= 2)
        .sort((a, b) => b[1] - a[1] || compareQuestionLabels(a[0], b[0]))
        .slice(0, 6)
        .map(([q]) => q),
    }))
    .sort((a, b) => b.avgPercentage - a.avgPercentage);
}

/** Numeric-aware compare for labels like "Q2" vs "Q10" (fallback: alpha). */
function compareQuestionLabels(a, b) {
  const na = Number(String(a).match(/\d+/)?.[0]);
  const nb = Number(String(b).match(/\d+/)?.[0]);
  if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return na - nb;
  return String(a).localeCompare(String(b));
}

function clampNum(v, lo, hi) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return Math.min(hi, Math.max(lo, n));
}

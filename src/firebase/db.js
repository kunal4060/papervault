/**
 * PaperVault Firestore data layer. Shapes mirror BACKEND_PLAN.md §3.
 *
 * REAL DATA ONLY — no mock fallback. Firestore is the single source of
 * truth. When a collection is empty, functions return [] / null and the
 * UI shows empty states (never fake data, never crashes).
 *
 * Query strategy: single-clause Firestore queries + client-side filtering
 * and sorting. This avoids composite-index errors entirely at this scale.
 */
import { db } from "./config.js";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  getCountFromServer,
  addDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  orderBy,
  limit,
  limitToLast,
  onSnapshot,
  serverTimestamp,
  arrayUnion,
  increment,
} from "firebase/firestore";

const toRow = (d) => ({ id: d.id, ...d.data() });

// Sanity caps on whole-collection reads. These are deliberately generous
// (well above current scale: ~261 subjects / ~5.1k papers) so admin
// screens that legitimately need every row (dedupe, managers, counts
// derived from .length) keep working, while a runaway collection can't
// make a single read unbounded. True pagination needs UI changes.
const CAP = {
  subjects: 2000,
  papersAll: 10000,
  papersPerSubject: 1000,
  notesAll: 5000,
  notesPerSubject: 1000,
  uploads: 1000,
  requests: 500,
  users: 2000,
  reports: 1000,
};

/* ------------------------------------------------------------------ */
/* Subjects (§3.1)                                                     */
/* ------------------------------------------------------------------ */

/** All active subjects, ordered by primary code. */
export async function getSubjects() {
  const snap = await getDocs(
    query(
      collection(db, "subjects"),
      where("active", "==", true),
      limit(CAP.subjects)
    )
  );
  return snap.docs
    .map(toRow)
    .sort((a, b) => String(a.code ?? "").localeCompare(String(b.code ?? "")));
}

/** All subjects including inactive (admin). */
export async function getAllSubjects() {
  const snap = await getDocs(
    query(collection(db, "subjects"), limit(CAP.subjects))
  );
  return snap.docs
    .map(toRow)
    .sort((a, b) => String(a.code ?? "").localeCompare(String(b.code ?? "")));
}

/** One subject by id, or null. */
export async function getSubject(id) {
  const snap = await getDoc(doc(db, "subjects", id));
  return snap.exists() ? { id: snap.id, ...snap.data() } : null;
}

/**
 * Resolve a subject by Firestore doc id OR course code (e.g. "CSE2001").
 * Course-code URLs (/papers/CSE2001) are the SEO-friendly format — this makes
 * them work in the SPA exactly like the opaque-id URLs.
 */
export async function resolveSubject(idOrCode) {
  const key = String(idOrCode ?? "").trim();
  if (!key) return null;
  const byId = await getSubject(key);
  if (byId) return byId;
  const code = key.toUpperCase();
  const snap = await getDocs(
    query(collection(db, "subjects"), where("code", "==", code), limit(1))
  );
  if (!snap.empty) {
    const d = snap.docs[0];
    return { id: d.id, ...d.data() };
  }
  const snap2 = await getDocs(
    query(
      collection(db, "subjects"),
      where("codes", "array-contains", code),
      limit(1)
    )
  );
  if (!snap2.empty) {
    const d = snap2.docs[0];
    return { id: d.id, ...d.data() };
  }
  return null;
}

/** Create a subject (admin). */
export async function createSubject({ name, code, codes, program, semester }) {
  const ref = await addDoc(collection(db, "subjects"), {
    name,
    code,
    codes: codes?.length ? codes : [code],
    program: program ?? "",
    semester: semester ?? null,
    active: true,
    createdAt: serverTimestamp(),
  });
  return { id: ref.id };
}

/** Update subject fields (admin). */
export async function updateSubject(id, patch) {
  await updateDoc(doc(db, "subjects", id), patch);
}

/** Activate / deactivate a subject (admin). Soft-delete via active flag. */
export async function setSubjectActive(id, active) {
  await updateDoc(doc(db, "subjects", id), { active });
}

/* ------------------------------------------------------------------ */
/* Syllabus (§3.2A) — doc id = subjectId                               */
/* ------------------------------------------------------------------ */

/**
 * @returns {Promise<{subjectId, modules[], pdfUrl, updatedAt}|null>}
 */
export async function getSyllabus(subjectId) {
  const snap = await getDoc(doc(db, "syllabus", subjectId));
  return snap.exists() ? { subjectId, ...snap.data() } : null;
}

/** Create/replace a subject's syllabus (admin). */
export async function saveSyllabus(subjectId, { modules, pdfUrl }) {
  await setDoc(doc(db, "syllabus", subjectId), {
    modules: modules ?? [],
    pdfUrl: pdfUrl ?? "",
    updatedAt: serverTimestamp(),
  });
}

/* ------------------------------------------------------------------ */
/* Papers (§3.3)                                                       */
/* ------------------------------------------------------------------ */

/**
 * Approved papers for a subject, with optional filters. Newest first.
 * @param {string} subjectId
 * @param {{year?:number, examType?:string, slot?:string}} [filters]
 */
export async function getPapers(subjectId, filters = {}) {
  const { year, examType, slot } = filters;
  const snap = await getDocs(
    query(
      collection(db, "papers"),
      where("subjectId", "==", subjectId),
      // Required by firestore.rules papers-read (approved/owner/mod):
      // an unconstrained query is denied for public users.
      where("status", "==", "approved"),
      limit(CAP.papersPerSubject)
    )
  );
  return snap.docs
    .map(toRow)
    .filter(
      (p) =>
        p.status === "approved" &&
        (year ? p.year === year : true) &&
        (examType ? p.examType === examType : true) &&
        (slot ? p.slot === slot : true)
    )
    .sort(
      (a, b) =>
        (b.year ?? 0) - (a.year ?? 0) || (b.downloads ?? 0) - (a.downloads ?? 0)
    );
}

/** Single paper by id (any status — detail page is public). */
export async function getPaper(id) {
  const snap = await getDoc(doc(db, "papers", id));
  return snap.exists() ? { id: snap.id, ...snap.data() } : null;
}

/** All papers, any status (admin). */
export async function getAllPapers() {
  const snap = await getDocs(
    query(collection(db, "papers"), limit(CAP.papersAll))
  );
  return snap.docs
    .map(toRow)
    .sort(
      (a, b) =>
        (b.year ?? 0) - (a.year ?? 0) || (b.downloads ?? 0) - (a.downloads ?? 0)
    );
}

/** Papers awaiting moderation (admin). */
export async function getPendingPapers() {
  const snap = await getDocs(
    query(
      collection(db, "papers"),
      where("status", "==", "pending"),
      limit(CAP.uploads)
    )
  );
  return snap.docs.map(toRow).sort((a, b) => {
    const ta = a.createdAt?.toMillis?.() ?? 0;
    const tb = b.createdAt?.toMillis?.() ?? 0;
    return tb - ta;
  });
}

/** Create a paper doc (usually status "pending" from uploads). */
export async function createPaper(data) {
  const ref = await addDoc(collection(db, "papers"), {
    ...data,
    downloads: 0,
    views: 0,
    createdAt: serverTimestamp(),
  });
  return { id: ref.id };
}

/** Update paper fields (admin: approve/reject/edit). */
export async function updatePaper(id, patch) {
  await updateDoc(doc(db, "papers", id), patch);
}

/** Delete a paper (admin). */
export async function deletePaper(id) {
  await deleteDoc(doc(db, "papers", id));
}

/** Increment download counter (atomic — no read-modify-write race). */
export async function bumpDownloads(id) {
  try {
    await updateDoc(doc(db, "papers", id), { downloads: increment(1) });
  } catch {
    /* best-effort only */
  }
}

/** Increment view counter (atomic — fire-and-forget). */
export async function bumpViews(id) {
  try {
    await updateDoc(doc(db, "papers", id), { views: increment(1) });
  } catch {
    /* best-effort only */
  }
}

/* ------------------------------------------------------------------ */
/* Notes (§3.4, admin-only uploads)                                     */
/* ------------------------------------------------------------------ */

/** Notes for a subject, ordered by syllabus module. */
export async function getNotes(subjectId) {
  const snap = await getDocs(
    query(
      collection(db, "notes"),
      where("subjectId", "==", subjectId),
      limit(CAP.notesPerSubject)
    )
  );
  return snap.docs
    .map(toRow)
    .sort((a, b) => (a.syllabusModule ?? 0) - (b.syllabusModule ?? 0));
}

/** All notes (admin). */
export async function getAllNotes() {
  const snap = await getDocs(
    query(collection(db, "notes"), limit(CAP.notesAll))
  );
  return snap.docs.map(toRow);
}

/** Create a note (admin). */
export async function createNote(data) {
  const ref = await addDoc(collection(db, "notes"), {
    ...data,
    createdAt: serverTimestamp(),
  });
  return { id: ref.id };
}

/** Delete a note (admin). */
export async function deleteNote(id) {
  await deleteDoc(doc(db, "notes", id));
}

/* ------------------------------------------------------------------ */
/* Uploads (§3.6 — user upload history)                                 */
/* ------------------------------------------------------------------ */

/** Upload history for one user, newest first. */
export async function getMyUploads(uid) {
  const snap = await getDocs(
    query(
      collection(db, "uploads"),
      where("userId", "==", uid),
      limit(CAP.uploads)
    )
  );
  return snap.docs.map(toRow).sort((a, b) => {
    const ta = a.createdAt?.toMillis?.() ?? 0;
    const tb = b.createdAt?.toMillis?.() ?? 0;
    return tb - ta;
  });
}

/** Record a new upload (default status "pending" → moderation queue). */
export async function createUpload(data) {
  const ref = await addDoc(collection(db, "uploads"), {
    ...data,
    status: data.status ?? "pending",
    createdAt: serverTimestamp(),
  });
  return { id: ref.id };
}

/** Uploads awaiting moderation (admin): manual-pending + AI-approved. Newest first. */
export async function getPendingUploads() {
  const snap = await getDocs(
    query(
      collection(db, "uploads"),
      where("status", "in", ["pending", "ai_approved"]),
      limit(CAP.uploads)
    )
  );
  return snap.docs.map(toRow).sort((a, b) => {
    const ta = a.createdAt?.toMillis?.() ?? 0;
    const tb = b.createdAt?.toMillis?.() ?? 0;
    return tb - ta;
  });
}

/** Update an upload doc (admin: approve/reject + paperId link). */
export async function updateUpload(id, patch) {
  await updateDoc(doc(db, "uploads", id), patch);
}

/** Rejected uploads (admin history). Newest first. */
export async function getRejectedUploads() {
  const snap = await getDocs(
    query(
      collection(db, "uploads"),
      where("status", "==", "rejected"),
      limit(CAP.uploads)
    )
  );
  return snap.docs.map(toRow).sort((a, b) => {
    const ta = a.createdAt?.toMillis?.() ?? 0;
    const tb = b.createdAt?.toMillis?.() ?? 0;
    return tb - ta;
  });
}

/* ------------------------------------------------------------------ */
/* Requests (§3.7 — request board)                                      */
/* ------------------------------------------------------------------ */

/** All paper requests, newest first. */
export async function getRequests() {
  const snap = await getDocs(
    query(
      collection(db, "requests"),
      orderBy("createdAt", "desc"),
      limit(CAP.requests)
    )
  );
  return snap.docs.map(toRow);
}

/** Create a request. */
export async function createRequest({ subjectId, examType, year, uid }) {
  const ref = await addDoc(collection(db, "requests"), {
    subjectId,
    examType,
    year,
    requestedBy: [uid],
    fulfilledBy: null,
    createdAt: serverTimestamp(),
  });
  return { id: ref.id };
}

/** Upvote a request (adds uid once). */
export async function upvoteRequest(requestId, uid) {
  await updateDoc(doc(db, "requests", requestId), {
    requestedBy: arrayUnion(uid),
  });
}

/* ------------------------------------------------------------------ */
/* Users (§2)                                                          */
/* ------------------------------------------------------------------ */

/** All users (admin). */
export async function getUsers() {
  const snap = await getDocs(query(collection(db, "users"), limit(CAP.users)));
  return snap.docs.map(toRow);
}

/** Change a user's role (admin). */
export async function updateUserRole(uid, role) {
  await updateDoc(doc(db, "users", uid), { role });
}

/* ------------------------------------------------------------------ */
/* Reports (§3.8)                                                      */
/* ------------------------------------------------------------------ */

/** All reports (admin). */
export async function getReports() {
  const snap = await getDocs(
    query(
      collection(db, "reports"),
      orderBy("createdAt", "desc"),
      limit(CAP.reports)
    )
  );
  return snap.docs.map(toRow);
}

/** Submit a report against a paper. */
export async function submitReport({ paperId, reportedBy, reason, details }) {
  const ref = await addDoc(collection(db, "reports"), {
    paperId,
    reportedBy,
    reason,
    details: details ?? "",
    status: "open",
    createdAt: serverTimestamp(),
  });
  return { id: ref.id };
}

/* ------------------------------------------------------------------ */
/* Aggregates                                                          */
/* ------------------------------------------------------------------ */

/** Count a query server-side; fall back to a capped read if aggregation
 *  is unavailable (older rules / offline) so counts never just vanish. */
async function countQuery(q, fallbackCap) {
  try {
    const snap = await getCountFromServer(q);
    return snap.data().count;
  } catch {
    const snap = await getDocs(query(q, limit(fallbackCap)));
    return snap.size;
  }
}

/** Home-page stat strip — real counts from Firestore (aggregation, not
 *  whole-collection downloads). */
export async function getStats() {
  const [papers, subjects, notes] = await Promise.all([
    countQuery(
      query(collection(db, "papers"), where("status", "==", "approved")),
      CAP.papersAll
    ),
    countQuery(
      query(collection(db, "subjects"), where("active", "==", true)),
      CAP.subjects
    ),
    countQuery(collection(db, "notes"), CAP.notesAll),
  ]);
  return { papers, subjects, notes };
}

/** Most-downloaded approved papers (home "trending"). */
export async function getTrendingPapers(limitN = 6) {
  const n = Math.max(1, Math.floor(limitN) || 6);
  // Single-field orderBy (automatic index — no composite needed). Fetch a
  // window well above n, then keep approved: if the window holds >= n
  // approved papers they are provably the top-n approved by downloads.
  const snap = await getDocs(
    query(
      collection(db, "papers"),
      orderBy("downloads", "desc"),
      limit(Math.max(n * 20, 100))
    )
  );
  const approved = snap.docs.map(toRow).filter((p) => p.status === "approved");
  if (approved.length >= n) return approved.slice(0, n);
  // Rare fallback (tiny archive / legacy docs missing `downloads`, which
  // orderBy excludes): scan approved papers directly, still capped.
  const all = await getDocs(
    query(
      collection(db, "papers"),
      where("status", "==", "approved"),
      limit(CAP.papersAll)
    )
  );
  return all.docs
    .map(toRow)
    .sort((a, b) => (b.downloads ?? 0) - (a.downloads ?? 0))
    .slice(0, n);
}

/** Course-code / name search over active subjects (client-side). */
export async function searchSubjects(q) {
  const queryText = q.trim().toLowerCase();
  if (!queryText) return [];
  const subjects = await getSubjects();
  return subjects.filter(
    (s) =>
      String(s.name ?? "").toLowerCase().includes(queryText) ||
      String(s.code ?? "").toLowerCase().includes(queryText) ||
      (s.codes ?? []).some((c) =>
        String(c ?? "").toLowerCase().includes(queryText)
      )
  );
}

/**
 * Subject detail bundle: subject + syllabus + papers + notes + aggregate
 * AI stats. Powers the subject page.
 */
export async function getSubjectDetail(subjectId) {
  const [subject, syllabus, papers, notes] = await Promise.all([
    getSubject(subjectId),
    getSyllabus(subjectId),
    getPapers(subjectId),
    getNotes(subjectId),
  ]);
  if (!subject) return null;

  // Aggregate topic percentages across papers' aiAnalysis (subject trend).
  const topicTotals = {};
  let analysedPapers = 0;
  for (const p of papers) {
    if (!p.aiAnalysis?.topics?.length) continue;
    analysedPapers += 1;
    for (const t of p.aiAnalysis.topics) {
      const key = t.module;
      if (!topicTotals[key]) {
        topicTotals[key] = {
          module: t.module,
          moduleTitle: t.moduleTitle,
          total: 0,
          n: 0,
        };
      }
      topicTotals[key].total += Number(t.percentage) || 0;
      topicTotals[key].n += 1;
    }
  }
  const aggregateTopics = Object.values(topicTotals)
    .map((t) => ({
      module: t.module,
      moduleTitle: t.moduleTitle,
      avgPercentage: Math.min(100, Math.round(t.total / Math.max(1, analysedPapers))),
      papersAnalyzed: t.n,
    }))
    .sort((a, b) => b.avgPercentage - a.avgPercentage);

  const years = [...new Set(papers.map((p) => p.year).filter((y) => y != null))].sort(
    (a, b) => b - a
  );
  const papersByYear = years.map((year) => ({
    year,
    papers: papers
      .filter((p) => p.year === year)
      .sort((a, b) => (b.downloads ?? 0) - (a.downloads ?? 0)),
  }));

  return { subject, syllabus, papers, papersByYear, years, notes, aggregateTopics };
}

/* ------------------------------------------------------------------ */
/* Chat — chatRooms/{roomId}/messages                                   */
/* ------------------------------------------------------------------ */

/**
 * Chat rooms: lobby + one room per active subject.
 * Derived from Firestore so zero config still yields a working room list.
 */
export async function getChatRooms() {
  const subjects = await getSubjects();
  return [
    { id: "lobby", name: "Common Lobby" },
    ...subjects.map((s) => ({ id: s.id, name: `${s.code} — ${s.name}` })),
  ];
}

/** Real-time subscribe to a room's messages. Returns unsubscribe.
 *  limitToLast(200) = the LATEST 200 messages (plain limit(200) with
 *  ascending order froze the room on its first 200 messages forever),
 *  still delivered oldest→newest. */
export function subscribeChatMessages(roomId, cb) {
  const q = query(
    collection(db, "chatRooms", roomId, "messages"),
    orderBy("createdAt", "asc"),
    limitToLast(200)
  );
  return onSnapshot(
    q,
    (snap) => cb(snap.docs.map(toRow), null),
    (err) => cb([], err)
  );
}

/** Send a message to a room. */
export async function sendChatMessage(roomId, { uid, name, photo, text }) {
  const ref = await addDoc(collection(db, "chatRooms", roomId, "messages"), {
    uid,
    name,
    photo: photo ?? null,
    text,
    createdAt: serverTimestamp(),
  });
  return { id: ref.id };
}

/** Delete a message (own messages / admin). */
export async function deleteChatMessage(roomId, messageId) {
  await deleteDoc(doc(db, "chatRooms", roomId, "messages", messageId));
}

/* ---------------------------------------------------------------- */
/* Exam countdown settings (§ — admin-editable, Home banner)        */
/* doc("settings", "examCountdown"):                                */
/*   { examType, startDate: "YYYY-MM-DD", endDate: "YYYY-MM-DD",    */
/*     label?, updatedAt }                                          */
/* ---------------------------------------------------------------- */

/**
 * Default when the settings doc doesn't exist yet: EMPTY, not a stale
 * hardcoded exam. Presenting invented Oct–Nov 2026 dates as a real
 * countdown is worse than showing no banner — callers must guard on
 * empty startDate/endDate (Home hides the banner, admin form starts
 * blank with Save disabled). Shape stays {examType,startDate,endDate,
 * label} strings so existing inputs keep working.
 */
export const DEFAULT_EXAM_COUNTDOWN = {
  // First admin dropdown option, so the form never saves a blank exam
  // type; the empty dates are what keep the banner hidden until an
  // admin actually schedules an exam.
  examType: "CAT-1",
  startDate: "",
  endDate: "",
  label: "",
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Merge stored settings over defaults, dropping malformed dates. */
function sanitizeExamCountdown(data) {
  const merged = { ...DEFAULT_EXAM_COUNTDOWN, ...(data ?? {}) };
  return {
    examType:
      typeof merged.examType === "string" && merged.examType
        ? merged.examType
        : DEFAULT_EXAM_COUNTDOWN.examType,
    startDate: ISO_DATE.test(merged.startDate ?? "") ? merged.startDate : "",
    endDate: ISO_DATE.test(merged.endDate ?? "") ? merged.endDate : "",
    label: typeof merged.label === "string" ? merged.label : "",
  };
}

/** Read the exam countdown settings (one-shot). Empty defaults if unset. */
export async function getExamCountdown() {
  try {
    const snap = await getDoc(doc(db, "settings", "examCountdown"));
    if (snap.exists()) return sanitizeExamCountdown(snap.data());
  } catch {
    /* fall through to empty defaults */
  }
  return { ...DEFAULT_EXAM_COUNTDOWN };
}

/** Realtime listener for exam countdown settings. Returns unsubscribe. */
export function subscribeExamCountdown(cb) {
  return onSnapshot(
    doc(db, "settings", "examCountdown"),
    (snap) => {
      cb(snap.exists() ? sanitizeExamCountdown(snap.data()) : { ...DEFAULT_EXAM_COUNTDOWN }, null);
    },
    (err) => cb({ ...DEFAULT_EXAM_COUNTDOWN }, err)
  );
}

/** Save exam countdown settings (admin). */
export async function saveExamCountdown({ examType, startDate, endDate, label }) {
  await setDoc(
    doc(db, "settings", "examCountdown"),
    {
      examType,
      startDate,
      endDate,
      label: label ?? "",
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );
}

/* ------------------------------------------------------------------ */
/* Moderation mode settings (§ — admin-editable, AI vs Manual)         */
/* doc("settings", "moderation"):                                      */
/*   { mode: "ai" | "manual", updatedAt }                              */
/* ------------------------------------------------------------------ */

/** Default shown when the settings doc doesn't exist yet. */
export const DEFAULT_MODERATION = {
  mode: "ai",
};

/** Only "ai" | "manual" are valid; anything else in the doc → "ai". */
function sanitizeModeration(data) {
  return { mode: data?.mode === "manual" ? "manual" : "ai" };
}

/** Read the moderation mode (one-shot). Falls back to defaults. */
export async function getModerationMode() {
  try {
    const snap = await getDoc(doc(db, "settings", "moderation"));
    if (snap.exists()) return sanitizeModeration(snap.data());
  } catch {
    /* fall through to defaults */
  }
  return { ...DEFAULT_MODERATION };
}

/** Realtime listener for moderation mode. Returns unsubscribe. */
export function subscribeModerationMode(cb) {
  return onSnapshot(
    doc(db, "settings", "moderation"),
    (snap) => {
      cb(snap.exists() ? sanitizeModeration(snap.data()) : { ...DEFAULT_MODERATION }, null);
    },
    (err) => cb({ ...DEFAULT_MODERATION }, err)
  );
}

/** Save moderation mode (admin). */
export async function saveModerationMode(mode) {
  await setDoc(
    doc(db, "settings", "moderation"),
    {
      mode: mode === "manual" ? "manual" : "ai",
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );
}

/**
 * reuploadDraft.js — sessionStorage draft for the MyUploads → Upload
 * "Re-upload" flow. Holds a rejected upload's form values so /upload can
 * pre-fill them. Session-scoped (dies with the tab); no mock data.
 */

const REUPLOAD_KEY = "papervault:reupload:draft";

/**
 * Stash a rejected upload's form values for pre-fill on /upload.
 * @param {Object} upload — Firestore upload doc
 * @returns {boolean} true if stashed
 */
export function stashReuploadDraft(upload) {
  if (!upload) return false;
  try {
    sessionStorage.setItem(
      REUPLOAD_KEY,
      JSON.stringify({
        subjectId: typeof upload.subjectId === "string" ? upload.subjectId : "",
        code: typeof upload.subjectCode === "string" ? upload.subjectCode : "",
        examType: typeof upload.examType === "string" ? upload.examType : "",
        year: Number.isFinite(Number(upload.year)) ? Number(upload.year) : "",
        slot: typeof upload.slot === "string" ? upload.slot : "",
        faculty: typeof upload.faculty === "string" ? upload.faculty : "",
      })
    );
    return true;
  } catch {
    return false;
  }
}

/** Read + clear the re-upload draft (consumed once by Upload.jsx). */
export function consumeReuploadDraft() {
  try {
    const raw = sessionStorage.getItem(REUPLOAD_KEY);
    sessionStorage.removeItem(REUPLOAD_KEY);
    if (!raw) return null;
    const draft = JSON.parse(raw);
    if (!draft || typeof draft !== "object" || Array.isArray(draft)) return null;
    const str = (v) => (typeof v === "string" ? v : "");
    return {
      subjectId: str(draft.subjectId),
      code: str(draft.code),
      examType: str(draft.examType),
      year: Number.isFinite(Number(draft.year)) && draft.year !== "" ? Number(draft.year) : "",
      slot: str(draft.slot),
      faculty: str(draft.faculty),
    };
  } catch {
    return null;
  }
}

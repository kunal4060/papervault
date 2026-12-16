/** Shared PDF upload validation — paper upload + admin note/syllabus uploads. */
export const MAX_PDF_BYTES = 25 * 1024 * 1024; // 25MB (BACKEND_PLAN §7 FILE_TOO_LARGE)
const MIN_PDF_BYTES = 1024; // header-only / truncated files are not papers

/** Sync checks: presence, type/extension, size. Returns error string or null. */
export function pdfFileError(file) {
  if (!file) return "Please select a PDF file.";
  const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name || "");
  if (!isPdf) return "INVALID_FILE — Only PDF documents are permitted.";
  if (file.size < MIN_PDF_BYTES) return "INVALID_FILE — File is empty or truncated.";
  if (file.size > MAX_PDF_BYTES)
    return `FILE_TOO_LARGE — File is ${(file.size / 1024 / 1024).toFixed(1)}MB, maximum allowed is 25MB.`;
  return null;
}

/** Magic-byte sniff: first 5 bytes must be "%PDF-" (anti extension/MIME spoofing). */
export async function isRealPdf(file) {
  try {
    const buf = await file.slice(0, 5).arrayBuffer();
    return String.fromCharCode(...new Uint8Array(buf)) === "%PDF-";
  } catch {
    return false;
  }
}

/** Full check (sync + magic). Returns error string or null. */
export async function validatePdfFile(file) {
  const err = pdfFileError(file);
  if (err) return err;
  if (!(await isRealPdf(file)))
    return "INVALID_FILE — File does not appear to be a valid PDF document.";
  return null;
}

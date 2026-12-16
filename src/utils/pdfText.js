/**
 * PaperVault PDF text extraction (upload flow §4 step 4).
 *
 * Uses Mozilla PDF.js (pdfjs-dist) with Vite worker URL handling.
 * Extracts text from an uploaded PDF file for duplicate detection and AI analysis.
 * Returns an empty string when extraction fails. Never fabricates text.
 */
import * as pdfjs from "pdfjs-dist";
import pdfjsWorker from "pdfjs-dist/build/pdf.worker.min.mjs?url";

// Configure PDF.js worker for the current Vite environment
if (typeof window !== "undefined" && pdfjs?.GlobalWorkerOptions) {
  pdfjs.GlobalWorkerOptions.workerSrc = pdfjsWorker;
}

/**
 * Extract up to `maxChars` characters of text from a PDF file.
 * @param {File} file — the uploaded PDF
 * @param {number} [maxChars=2000]
 * @returns {Promise<string>} extracted text ("" when extraction fails)
 */
export async function extractText(file, maxChars = 2000, maxPages = 10) {
  let pdf = null;
  try {
    if (!file || typeof file.arrayBuffer !== "function") return "";
    const arrayBuffer = await file.arrayBuffer();
    const loadingTask = pdfjs.getDocument({
      data: arrayBuffer,
      useSystemFonts: true,
      isEvalSupported: false,
    });
    pdf = await loadingTask.promise;
    let out = "";
    const n = Math.min(pdf.numPages, maxPages);
    for (let p = 1; p <= n && out.length < maxChars; p++) {
      const page = await pdf.getPage(p);
      try {
        const content = await page.getTextContent();
        out +=
          content.items
            .map((it) => (typeof it?.str === "string" ? it.str : ""))
            .join(" ") + "\n";
      } finally {
        page.cleanup?.();
      }
    }
    const text = out.replace(/\s+/g, " ").trim().slice(0, maxChars);
    if (text.length > 50) return text;
    // Scanned PDF with no text layer → report and fall through.
  } catch (err) {
    console.warn("[pdfText] extraction failed:", err?.message || err);
  } finally {
    // Always release the pdf.js worker/document, even on error.
    if (pdf) await pdf.destroy().catch(() => {});
  }
  console.warn("[pdfText] no text extracted");
  return "";
}

/**
 * Extract FULL text (for AI paper analysis, §5B). More pages, larger cap.
 * @param {File} file
 * @param {number} [maxChars=12000]
 * @returns {Promise<string>}
 */
export async function extractFullText(file, maxChars = 12000) {
  // Actually read more pages than the dedup path (was capped at 10).
  return extractText(file, maxChars, 50);
}

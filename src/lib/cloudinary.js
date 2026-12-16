/**
 * PaperVault Cloudinary storage layer (FREE tier — no card, no Blaze needed).
 *
 * Replaces Firebase Storage (src/firebase/storage.js) which needs the Blaze
 * pay-as-you-go plan. Cloudinary free tier: ~25 GB storage/bandwidth per month.
 *
 * Setup (one-time, by Tim):
 *   1. Free account banao: https://cloudinary.com (no card)
 *   2. Dashboard se "Cloud name" copy karo
 *   3. Settings → Upload → Upload presets → "Add upload preset"
 *      - Signing Mode: **Unsigned** (static site — preset name is PUBLIC,
 *        restrictions below are the only real enforcement; see
 *        CLOUDINARY_SETUP.md for the full locked-down preset spec)
 *      - Asset folder: papervault/uploads
 *      - Disallow public ID: ON, Use filename as public ID: OFF,
 *        Append unique suffix: ON, Overwrite: OFF
 *      - Allowed formats: pdf (ONLY — blank = all formats, never leave blank)
 *   4. .env me daalo:
 *        VITE_CLOUDINARY_CLOUD_NAME=xxxx
 *        VITE_CLOUDINARY_UPLOAD_PRESET=xxxx
 *
 * PDFs `raw` resource type se upload hote hain (no transformation counted).
 * Same function signatures as the old firebase/storage.js — callers ko sirf
 * import badalna hai.
 */

import { auth } from "../firebase/config.js";
import { validatePdfFile } from "../utils/validatePdf.js";

const CLOUD_NAME = import.meta.env.VITE_CLOUDINARY_CLOUD_NAME || "xndxfpxi";
const UPLOAD_PRESET =
  import.meta.env.VITE_CLOUDINARY_UPLOAD_PRESET || "ahgnlkdd";

/** True jab Cloudinary upload ke liye ready hai. */
export const CLOUDINARY_CONNECTED = Boolean(CLOUD_NAME && UPLOAD_PRESET);

// NOTE: cloud name + unsigned preset above are PUBLIC by design (static site,
// no backend to hold a secret). They are not credentials. Protection comes
// from the locked-down preset in the Cloudinary console (pdf-only, disallow
// public ID, fixed folder — CLOUDINARY_SETUP.md) + unguessable public_ids
// below. NEVER put the Cloudinary API secret in a VITE_ var or in this file.

/** Unguessable suffix so nobody can pre-claim a predictable official id. */
function randomId() {
  if (crypto?.randomUUID) return crypto.randomUUID().replace(/-/g, "");
  const buf = new Uint8Array(16);
  crypto.getRandomValues(buf);
  return [...buf].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** One safe public_id path segment (no slashes / traversal / spaces). */
function segment(value) {
  const clean = String(value ?? "").replace(/[^A-Za-z0-9_-]/g, "_");
  return clean || "unknown";
}

function assertReady() {
  if (!CLOUDINARY_CONNECTED) {
    throw new Error(
      "CLOUDINARY_NOT_CONFIGURED — VITE_CLOUDINARY_CLOUD_NAME aur " +
        "VITE_CLOUDINARY_UPLOAD_PRESET .env me set karo (CLOUDINARY_SETUP.md dekho)."
    );
  }
}

/**
 * Ek PDF Cloudinary pe upload karo (unsigned preset).
 * @param {File} file
 * @param {string} publicId  e.g. "papervault/papers/CSE3002/CSE3002_CAT-2_2025_F1"
 * @returns {Promise<{path:string, url:string, size:number}>}
 */
async function uploadPDF(file, publicId, { signal } = {}) {
  assertReady();
  // Defense in depth: app path requires a signed-in user (Upload page and
  // admin pages are already gated; this covers every caller). This does NOT
  // stop direct preset abuse — only the console preset restrictions do.
  await auth.authStateReady();
  if (!auth.currentUser) {
    throw new Error("AUTH_REQUIRED — PDF upload ke liye login zaroori hai.");
  }
  const fileErr = await validatePdfFile(file);
  if (fileErr) throw new Error(fileErr);

  const form = new FormData();
  form.append("file", file);
  form.append("upload_preset", UPLOAD_PRESET);
  form.append("public_id", publicId);
  form.append("resource_type", "raw");
  // Deliberately NO overwrite / invalidate / use_filename / folder params:
  // unsigned uploads force overwrite=false, and naming/folder policy must
  // come from the locked-down preset, not from client-supplied params.

  const res = await fetch(
    `https://api.cloudinary.com/v1_1/${CLOUD_NAME}/raw/upload`,
    { method: "POST", body: form, signal }
  );
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(
      "CLOUDINARY_UPLOAD_FAILED — " + (err?.error?.message || `HTTP ${res.status}`)
    );
  }
  const data = await res.json();
  // overwrite=false + id already taken => Cloudinary returns the EXISTING
  // asset instead of uploading. Never store that URL as if it were our file
  // (pre-claimed-id substitution). With random ids this should never fire.
  if (data.existing || !data.public_id || !data.secure_url) {
    throw new Error(
      "CLOUDINARY_ASSET_EXISTS — ye file id pehle se maujood hai, dobara try karo."
    );
  }
  return { path: data.public_id, url: data.secure_url, size: file.size };
}

/**
 * Question-paper PDF upload karo.
 * @param {File} file
 * @param {string} subjectCode e.g. "CSE3002"
 * @param {string} fileName    e.g. "CSE3002_CAT-2_2025_F1.pdf"
 * @returns {Promise<{path:string, url:string, size:number}>}
 */
export async function uploadPaperPDF(file, subjectCode, fileName, options) {
  const base = segment(fileName.replace(/\.pdf$/i, ""));
  return uploadPDF(
    file,
    `papervault/papers/${segment(subjectCode)}/${base}-${randomId()}`,
    options
  );
}

/**
 * Admin note PDF upload karo.
 * @param {File} file
 * @param {string} subjectCode
 * @param {number} moduleNum
 * @param {string} fileName
 * @returns {Promise<{path:string, url:string, size:number}>}
 */
export async function uploadNotePDF(file, subjectCode, moduleNum, fileName, options) {
  const base = segment(fileName.replace(/\.pdf$/i, ""));
  return uploadPDF(
    file,
    `papervault/notes/${segment(subjectCode)}/m${segment(moduleNum)}/${base}-${randomId()}`,
    options
  );
}

/**
 * Official syllabus PDF upload karo.
 * @param {File} file
 * @param {string} subjectCode e.g. "CSE3002"
 * @returns {Promise<{path:string, url:string, size:number}>}
 */
export async function uploadSyllabusPDF(file, subjectCode, options) {
  // Random suffix (was a fixed ".../syllabus" id): a fixed id could be
  // pre-claimed, and legit re-uploads silently kept the old PDF. The new
  // URL is saved to Firestore by the caller, so nothing depends on the id.
  return uploadPDF(
    file,
    `papervault/syllabus/${segment(subjectCode)}/syllabus-${randomId()}`,
    options
  );
}

/**
 * PaperVault Cloudinary storage layer (FREE tier — no card, no Blaze needed).
 *
 * Replaces Firebase Storage (src/firebase/storage.js) which needs the Blaze
 * pay-as-you-go plan. Cloudinary free tier: ~25 GB storage/bandwidth per month.
 *
 * Setup (one-time):
 *   1. Free account banao: https://cloudinary.com (no card)
 *   2. Dashboard se "Cloud name" copy karo
 *   3. Settings → Upload → Upload presets → "Add upload preset"
 *      - Signing Mode: **Unsigned**
 *      - Folder: papervault  (optional)
 *      - Allowed formats: pdf (ya blank = all)
 *      - Overwrite: OFF; unique filename/public-id enforcement ON if offered
 *   4. Env me daalo (local `.env` AND GitHub Pages build — repo secrets
 *      VITE_CLOUDINARY_CLOUD_NAME / VITE_CLOUDINARY_UPLOAD_PRESET wired into
 *      the deploy workflow build env):
 *        VITE_CLOUDINARY_CLOUD_NAME=xxxx
 *        VITE_CLOUDINARY_UPLOAD_PRESET=xxxx
 *
 * SECURITY NOTES (audit fix):
 *  - NO hardcoded cloud-name/preset fallbacks: missing env throws
 *    CLOUDINARY_NOT_CONFIGURED. Deploy MUST set both VITE_CLOUDINARY_*
 *    secrets or uploads break (fail loud, not silent).
 *  - An unsigned preset is public by design (extractable from the bundle);
 *    the signed-in check below only stops casual in-app abuse, it is NOT a
 *    security boundary. Real protection = preset restrictions (pdf only,
 *    folder, max size, overwrite off) in the Cloudinary console, and
 *    long-term signed uploads minted by a backend verifying the Firebase
 *    ID token.
 *  - Public IDs get an unguessable random suffix so nobody can predict
 *    (and, if overwrite were ever enabled, replace) another paper's file.
 *    Callers persist the returned `url`/`path`, so nothing else changes.
 *
 * PDFs `raw` resource type se upload hote hain (no transformation counted).
 * Same function signatures as the old firebase/storage.js — callers ko sirf
 * import badalna hai.
 */

import { getAuth } from "firebase/auth";

const CLOUD_NAME = import.meta.env.VITE_CLOUDINARY_CLOUD_NAME || "";
const UPLOAD_PRESET = import.meta.env.VITE_CLOUDINARY_UPLOAD_PRESET || "";

/** True jab Cloudinary upload ke liye ready hai. */
export const CLOUDINARY_CONNECTED = Boolean(CLOUD_NAME && UPLOAD_PRESET);

function assertReady() {
  if (!CLOUDINARY_CONNECTED) {
    throw new Error(
      "CLOUDINARY_NOT_CONFIGURED — VITE_CLOUDINARY_CLOUD_NAME aur " +
        "VITE_CLOUDINARY_UPLOAD_PRESET env me set karo (local .env + " +
        "GitHub Pages build secrets; CLOUDINARY_SETUP.md dekho)."
    );
  }
}

/**
 * Uploads require a signed-in Firebase user. Reads the default app's auth
 * instance directly (no caller change, no import cycle with config.js —
 * every upload caller already loads the Firebase app via db/auth).
 */
function requireSignedInUser() {
  let user = null;
  try {
    user = getAuth().currentUser;
  } catch {
    user = null; // default Firebase app not initialised yet
  }
  if (!user) {
    throw new Error("CLOUDINARY_AUTH_REQUIRED — PDF upload ke liye login zaroori hai.");
  }
  return user;
}

/** Unguessable suffix so public_ids are not predictable overwrite targets. */
function randomSuffix() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  // Insecure-context fallback (crypto.randomUUID needs a secure context).
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

/**
 * Ek PDF Cloudinary pe upload karo (unsigned preset, signed-in users only).
 * @param {File} file
 * @param {string} publicId  e.g. "papervault/papers/CSE3002/CSE3002_CAT-2_2025_F1"
 *   A random suffix is appended; the effective id comes back as `path`.
 * @returns {Promise<{path:string, url:string, size:number}>}
 */
async function uploadPDF(file, publicId) {
  assertReady();
  requireSignedInUser();
  const form = new FormData();
  form.append("file", file);
  form.append("upload_preset", UPLOAD_PRESET);
  form.append("public_id", `${publicId}_${randomSuffix()}`);
  form.append("resource_type", "raw");

  const res = await fetch(
    `https://api.cloudinary.com/v1_1/${CLOUD_NAME}/raw/upload`,
    { method: "POST", body: form }
  );
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(
      "CLOUDINARY_UPLOAD_FAILED — " + (err?.error?.message || `HTTP ${res.status}`)
    );
  }
  const data = await res.json();
  return { path: data.public_id, url: data.secure_url, size: file.size };
}

/**
 * Question-paper PDF upload karo.
 * @param {File} file
 * @param {string} subjectCode e.g. "CSE3002"
 * @param {string} fileName    e.g. "CSE3002_CAT-2_2025_F1.pdf"
 * @returns {Promise<{path:string, url:string, size:number}>}
 */
export async function uploadPaperPDF(file, subjectCode, fileName) {
  const base = fileName.replace(/\.pdf$/i, "");
  return uploadPDF(file, `papervault/papers/${subjectCode}/${base}`);
}

/**
 * Admin note PDF upload karo.
 * @param {File} file
 * @param {string} subjectCode
 * @param {number} moduleNum
 * @param {string} fileName
 * @returns {Promise<{path:string, url:string, size:number}>}
 */
export async function uploadNotePDF(file, subjectCode, moduleNum, fileName) {
  const base = fileName.replace(/\.pdf$/i, "");
  return uploadPDF(file, `papervault/notes/${subjectCode}/m${moduleNum}/${base}`);
}

/**
 * Official syllabus PDF upload karo.
 * @param {File} file
 * @param {string} subjectCode e.g. "CSE3002"
 * @returns {Promise<{path:string, url:string, size:number}>}
 */
export async function uploadSyllabusPDF(file, subjectCode) {
  return uploadPDF(file, `papervault/syllabus/${subjectCode}/syllabus`);
}

/**
 * File ka download URL nikalo.
 * Cloudinary URLs permanent hote hain — Firestore me `url` field me full
 * secure_url save karo; ye function purane path-style callers ke liye hai.
 * @param {string} pathOrUrl  public_id ya full https URL
 * @returns {Promise<string>} download URL
 */
export async function getFileUrl(pathOrUrl) {
  if (/^https?:\/\//i.test(pathOrUrl)) return pathOrUrl;
  assertReady();
  return `https://res.cloudinary.com/${CLOUD_NAME}/raw/upload/${pathOrUrl}`;
}

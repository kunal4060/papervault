/**
 * PaperVault Gemini client wrapper. BACKEND_PLAN.md §5.
 *
 * SECURITY — READ BEFORE ADDING A KEY:
 * Vite inlines VITE_* env vars into the PUBLIC JS bundle, so the key is
 * visible to anyone who opens the site. HTTP referrer restrictions in
 * Google Cloud Console (APIs & Services → Credentials → this key →
 * Application restrictions → HTTP referrers → https://kunal4060.github.io/*,
 * API restrictions → Generative Language API only) stop CASUAL reuse
 * (another website embedding the key), but they are NOT a hard security
 * boundary: the Referer header is client-supplied and trivially spoofed by
 * any non-browser client (curl / script) replaying the extracted key.
 * The real protections are: API restriction + quota caps in Cloud Console
 * + the call-site cost controls in this codebase (sign-in gating, caching,
 * output caps) + (later, if abuse is observed) a server-side proxy that
 * verifies the Firebase ID token and rate-limits per user.
 * NEVER put an unrestricted key in VITE_GEMINI_API_KEY. See AI_KEY_SETUP.md.
 *
 * Behavior:
 *  - VITE_GEMINI_API_KEY present → real call to the Generative Language API.
 *  - No key → functions THROW an honest error. Never returns fabricated data.
 */

const API_KEY =
  (typeof import.meta !== "undefined" &&
    import.meta.env?.VITE_GEMINI_API_KEY) ||
  (typeof process !== "undefined" && process.env?.VITE_GEMINI_API_KEY) ||
  "";
const MODEL = "gemini-3.8-flash";
const ENDPOINT = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`;
const TIMEOUT_MS = 20_000;

/** True when a real key is configured. */
export const GEMINI_CONNECTED = Boolean(API_KEY);

function requireKey() {
  if (!GEMINI_CONNECTED) {
    throw new Error("Gemini API key not configured — set VITE_GEMINI_API_KEY");
  }
}

// In-flight dedupe + session cache: identical prompts (double-clicks,
// re-renders, revisits within the session) share one API call instead of
// burning quota per click. Keyed by SHA-256 of model + options + prompt.
const callCache = new Map(); // cacheKey -> Promise<{text, data}>

async function cacheKeyFor(prompt, jsonMode, maxOutputTokens) {
  const raw = `${MODEL}\n${jsonMode}\n${maxOutputTokens}\n${prompt}`;
  try {
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(raw)
    );
    return [...new Uint8Array(digest)]
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  } catch {
    return raw; // non-secure context etc. — prompt itself still dedupes
  }
}

/**
 * Send a prompt to Gemini.
 * @param {string} prompt
 * @param {{ jsonMode?: boolean, signal?: AbortSignal,
 *           maxOutputTokens?: number }} [opts]
 *   jsonMode — ask for a JSON response.
 *   signal — caller cancellation (e.g. upload cancel); bypasses the
 *     shared cache so aborting one caller can't kill another's call.
 *   maxOutputTokens — output cap (quota control); default 1024 for JSON
 *     verdict/analysis calls, 512 for plain-text summaries.
 * @returns {Promise<{ text: string, data: any|null }>}
 *   `data` is the parsed JSON when jsonMode is true and parsing succeeds.
 * @throws when the API key is not configured, on timeout, or on HTTP error
 *   (HTTP 429 throws a distinct quota error; never auto-retried).
 */
export async function callGemini(
  prompt,
  { jsonMode = true, signal, maxOutputTokens } = {}
) {
  requireKey();
  const cap = maxOutputTokens ?? (jsonMode ? 1024 : 512);

  if (!signal) {
    const key = await cacheKeyFor(prompt, jsonMode, cap);
    const hit = callCache.get(key);
    if (hit) return hit;
    const pending = doCallGemini(prompt, { jsonMode, maxOutputTokens: cap });
    callCache.set(key, pending);
    // Cache successes for the session; failures may be retried by the user.
    pending.catch(() => {
      if (callCache.get(key) === pending) callCache.delete(key);
    });
    return pending;
  }
  return doCallGemini(prompt, { jsonMode, signal, maxOutputTokens: cap });
}

async function doCallGemini(prompt, { jsonMode, signal, maxOutputTokens }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  const onCallerAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener("abort", onCallerAbort, { once: true });
  }

  let res;
  try {
    res = await fetch(ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        // Header transport (not ?key= in the URL): keeps the key out of
        // URLs, logs and referrer leakage. Still visible in DevTools.
        "x-goog-api-key": API_KEY,
      },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          maxOutputTokens,
          ...(jsonMode ? { responseMimeType: "application/json" } : {}),
        },
      }),
      signal: controller.signal,
    });
  } catch (err) {
    if (err?.name === "AbortError" && signal?.aborted) throw err;
    if (err?.name === "AbortError") {
      const e = new Error("Gemini request timed out — please retry.");
      e.code = "GEMINI_TIMEOUT";
      throw e;
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener("abort", onCallerAbort);
  }

  if (!res.ok) {
    if (res.status === 429) {
      // Distinct quota error; do NOT auto-retry (retry storms burn quota).
      const e = new Error(
        "Gemini quota exceeded (HTTP 429) — AI check unavailable, manual review applies."
      );
      e.code = "GEMINI_QUOTA";
      throw e;
    }
    throw new Error(`Gemini API error: ${res.status}`);
  }
  const json = await res.json();
  const text = json?.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
  return { text, data: jsonMode ? safeParse(text) : null };
}

/** Extract JSON from a model response (handles ```json fences). */
function safeParse(text) {
  try {
    const cleaned = text
      .replace(/```json\s*/gi, "")
      .replace(/```\s*$/g, "")
      .trim();
    return JSON.parse(cleaned);
  } catch {
    return null;
  }
}

/**
 * Ask Gemini for a structured JSON answer.
 * @param {string} prompt — must instruct JSON-only output
 * @param {{ signal?: AbortSignal, maxOutputTokens?: number }} [opts]
 * @returns {Promise<any>} parsed JSON
 * @throws when the API key is not configured or the response is unparseable.
 */
export async function generateJSON(prompt, opts = {}) {
  requireKey();
  const { data } = await callGemini(prompt, { jsonMode: true, ...opts });
  if (data === null) {
    throw new Error("Gemini returned unparseable JSON.");
  }
  return data;
}

// NOTE: getEmbedding()/cosineSimilarity() were removed (patch 08): no paper
// ever stored a textEmbedding, so the embedding call on every upload was
// computed and discarded — pure quota burn. Duplicate detection now uses
// free local text similarity; Gemini runs only in the doubtful band.

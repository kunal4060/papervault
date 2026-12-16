/**
 * PaperVault Gemini client wrapper. BACKEND_PLAN.md §5.
 *
 * SECURITY — READ BEFORE ADDING A KEY:
 * Vite inlines VITE_* env vars into the PUBLIC JS bundle, so the key is
 * visible to anyone who opens the site. That is ONLY acceptable because the
 * key MUST have HTTP referrer restrictions in Google Cloud Console
 * (APIs & Services → Credentials → this key → Application restrictions →
 * HTTP referrers → https://kunal4060.github.io/*, API restrictions →
 * Generative Language API only). With that restriction, a stolen key is
 * useless outside the site — this is Google's documented pattern for
 * browser-side API keys.
 * NEVER put an unrestricted key in VITE_GEMINI_API_KEY. See AI_KEY_SETUP.md.
 * TODO(security): the key MUST move behind a backend proxy / Cloud
 * Function (§6: same request/response contract, frontend unchanged) so it
 * never ships to browsers at all. Until then: referrer-restricted key only,
 * sent in the x-goog-api-key HEADER (never the ?key= query string, which
 * leaks into logs/history/proxies), plus the timeout/retry/rate-limit
 * guards below.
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

/** True when a real key is configured. */
export const GEMINI_CONNECTED = Boolean(API_KEY);

function requireKey() {
  if (!GEMINI_CONNECTED) {
    throw new Error("Gemini API key not configured — set VITE_GEMINI_API_KEY");
  }
}

const REQUEST_TIMEOUT_MS = 30_000;
// Simple client-side rate-limit guard (per tab): at most 20 Gemini calls
// per rolling minute and >=500ms between calls. This only blunts accidental
// loops / casual abuse from this client — real quota protection needs the
// backend proxy above.
const RATE_LIMIT_MAX_CALLS = 20;
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MIN_GAP_MS = 500;
const callTimestamps = [];

async function rateLimitGuard() {
  const now = Date.now();
  while (
    callTimestamps.length &&
    now - callTimestamps[0] >= RATE_LIMIT_WINDOW_MS
  ) {
    callTimestamps.shift();
  }
  if (callTimestamps.length >= RATE_LIMIT_MAX_CALLS) {
    throw new Error(
      "Gemini rate limit: too many requests — try again in a minute."
    );
  }
  const last = callTimestamps[callTimestamps.length - 1];
  if (last && now - last < RATE_LIMIT_MIN_GAP_MS) {
    await new Promise((r) =>
      setTimeout(r, RATE_LIMIT_MIN_GAP_MS - (now - last))
    );
  }
  callTimestamps.push(Date.now());
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * POST to the Generative Language API with the key in the x-goog-api-key
 * header, a 30s AbortController timeout per attempt, and ONE retry with
 * backoff on 429/5xx (honouring Retry-After, capped at 5s). Network and
 * timeout errors are not retried, so worst case stays bounded (~65s).
 * @returns {Promise<Response>} an ok response
 */
async function geminiFetch(endpoint, payload) {
  await rateLimitGuard();
  let lastError = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": API_KEY,
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      if (res.ok) return res;
      lastError = new Error(`Gemini API error: ${res.status}`);
      lastError.status = res.status;
      const retryable = res.status === 429 || res.status >= 500;
      if (!retryable || attempt === 1) throw lastError;
      const retryAfter = Number(res.headers?.get?.("Retry-After"));
      const backoff =
        Number.isFinite(retryAfter) && retryAfter > 0
          ? Math.min(retryAfter * 1000, 5000)
          : 800 + Math.random() * 400;
      await sleep(backoff);
    } catch (err) {
      if (err?.name === "AbortError") {
        throw new Error(
          `Gemini API error: timeout after ${REQUEST_TIMEOUT_MS / 1000}s`
        );
      }
      throw err; // HTTP error above, or network failure (not retried)
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError ?? new Error("Gemini API error: unknown");
}

/**
 * Send a prompt to Gemini.
 * @param {string} prompt
 * @param {{ jsonMode?: boolean }} [opts] — ask for a JSON response
 * @returns {Promise<{ text: string, data: any|null }>}
 *   `data` is the parsed JSON when jsonMode is true and parsing succeeds.
 * @throws when the API key is not configured.
 */
export async function callGemini(prompt, { jsonMode = true } = {}) {
  requireKey();
  const res = await geminiFetch(ENDPOINT, {
    contents: [{ parts: [{ text: prompt }] }],
    generationConfig: jsonMode
      ? { responseMimeType: "application/json" }
      : undefined,
  });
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

// ---------------------------------------------------------------------------
// Embedding + convenience wrappers (BACKEND_PLAN.md §5.1 contract).
// ---------------------------------------------------------------------------

const EMBED_MODEL = "text-embedding-004";
const EMBED_ENDPOINT = `https://generativelanguage.googleapis.com/v1beta/models/${EMBED_MODEL}:embedContent`;

/**
 * Get an embedding vector for a text snippet (dedup similarity).
 * @param {string} text — keep short (~2000 chars)
 * @returns {Promise<number[]>} embedding vector
 * @throws when the API key is not configured.
 */
export async function getEmbedding(text) {
  requireKey();
  const res = await geminiFetch(EMBED_ENDPOINT, {
    content: { parts: [{ text: String(text ?? "").slice(0, 8000) }] },
  });
  const json = await res.json();
  const values = json?.embedding?.values;
  if (!Array.isArray(values)) {
    throw new Error("Gemini embed error: malformed response");
  }
  return values;
}

/**
 * Ask Gemini for a structured JSON answer.
 * @param {string} prompt — must instruct JSON-only output
 * @returns {Promise<any>} parsed JSON
 * @throws when the API key is not configured or the response is unparseable.
 */
export async function generateJSON(prompt) {
  requireKey();
  const { data } = await callGemini(prompt, { jsonMode: true });
  if (data === null) {
    throw new Error("Gemini returned unparseable JSON.");
  }
  return data;
}

/**
 * Cosine similarity between two embedding vectors.
 * @param {number[]} a
 * @param {number[]} b
 * @returns {number} 0..1 (1 = identical)
 */
export function cosineSimilarity(a, b) {
  if (!a?.length || !b?.length || a.length !== b.length) return 0;
  let dot = 0,
    na = 0,
    nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return 0;
  // Clamp: floating error can push slightly outside [-1, 1].
  return Math.min(1, Math.max(0, dot / (Math.sqrt(na) * Math.sqrt(nb))));
}

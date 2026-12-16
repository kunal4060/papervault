# PaperVault — Gemini API Key Setup (AI features)

AI features (duplicate-check verdict, paper AI analysis on approval) are
**fully wired in code** and degrade honestly without a key:

- Upload → "AI check unavailable — manual review ke liye bheja gaya."
- Moderation → approval succeeds; admin sees an "AI analysis not saved"
  notice instead of silence.

To turn AI on, the key must reach the build **without ever being committed**.
Vite inlines `VITE_*` vars into the public JS bundle, so the key is visible
to any visitor. A referrer-restricted key (Google's documented browser-key
pattern) stops casual reuse from another website, but it is **not** a hard
security boundary: the `Referer` header is client-supplied and trivially
spoofed by a non-browser client (curl/script) replaying the extracted key.
Real protection = referrer restriction + Generative Language API-only
restriction + quota caps (Step 1b) + code-side cost controls (sign-in
gating, caching, output caps). If quota abuse is ever observed, move to
the server-side proxy (Option B) with Firebase ID-token verification and
per-user rate limits.

## Step 1 — Restrict the key (Google Cloud Console, ~2 min, one-time)

1. Go to https://console.cloud.google.com/apis/credentials (Kunal's Google
   account — the one that owns the Gemini API key).
2. Click the API key used for PaperVault.
3. **Application restrictions** → `HTTP referrers (web sites)` → Add:
   - `https://kunal4060.github.io/*`
   - Do NOT add localhost to this production key. For local dev, create a
     **separate** key restricted to `http://localhost:*/*` and use it only
     in your local `.env`.
4. **API restrictions** → `Restrict key` → select **Generative Language API**
   only.
5. Save. Wait ~1 minute for propagation.

> Without this step, anyone could copy the key from the site's JS and burn
> the quota. Never skip it. Even with it, a spoofed `Referer` bypasses the
> restriction — that's why the quota cap below matters.

## Step 1b — Cap the blast radius (quota)

APIs & Services → Generative Language API → Quotas → lower the per-minute /
per-day request quotas to a sane ceiling for PaperVault's traffic (tens/day,
not thousands). If billing is linked to the project, also set a budget
alert (Billing → Budgets & alerts). Check the Credentials page for any
other unrestricted keys in the project and restrict or delete them.

## Step 2 — Add the key as a GitHub repo secret (one-time)

1. Repo → Settings → Secrets and variables → Actions → New repository secret.
2. Name: `VITE_GEMINI_API_KEY`, value: the key. Save.
3. The deploy workflow (`.github/workflows/deploy.yml`) already injects it
   at build time. Merge/redeploy `main` once.

## Step 3 — Verify

- Upload a test paper → duplicate check should show "AI check" in the
  verdict when similarity is in the doubtful band.
- Admin → Moderation → approve a paper with syllabus modules present →
  paper detail page shows the AI Analysis panel.

## Option B — server-side proxy (no key in bundle at all)

If you ever want zero key exposure: put a tiny proxy on Cloudflare Workers
(free, 100k req/day) that holds the key server-side and forwards
`generateContent`. Frontend then calls the worker URL instead of Google
directly — `src/ai/gemini.js` keeps the same function signatures, only
`ENDPOINT` changes. Needs a Cloudflare account (new signup). **Warning:** an
open proxy is just a new public endpoint — it MUST verify the Firebase ID
token and enforce per-user rate limits, or quota theft moves, not ends.
(Firebase Cloud Functions is the alternative, but deploying functions
requires the Blaze plan — linked billing — even if usage stays in the
no-cost allowance; only with a budget alert set.)

## Rotation

If the key was ever deployed unrestricted, or leaks (committed, pasted in
chat): rotate in this order — create a NEW key first, restrict it (Steps
1 + 1b), update the GitHub secret (Step 2), redeploy, verify the site's AI
features work, THEN delete the old key in Cloud Console. Never delete
first (breaks the live site) and never reuse a possibly-exposed key.

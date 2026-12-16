/**
 * PaperVault — build-time prerender of subject pages (SEO/GEO unlock).
 *
 * Reads src/data/seoSubjects.json (stable union of ALL imported papers —
 * NEVER replace this file with a per-batch import manifest) and writes one
 * static HTML file per subject to dist/papers/<CODE>/index.html AFTER
 * `vite build` runs. Each page contains:
 *   - real <title>, meta description, OG tags, canonical (github.io)
 *   - <h1> with the subject name + crawlable paper list as plain HTML
 *   - JSON-LD ItemList schema
 *   - the SPA bundle, so opening the page in a browser hydrates into the
 *     full app (BrowserRouter takes over from the real URL; the Papers
 *     route chunk is lazy and replaces this static markup on mount).
 *
 * Manifest honesty: seoSubjects.json entries carry only
 * {subjectCode, subjectName, examType, year, title} — no fileUrl and no
 * filename, and many entries are exact duplicates (slot/filename were
 * stripped when the manifest was generated). So this script must NOT
 * emit paper counts derived from entry counts, and must NOT emit links
 * (they would be empty hrefs). It lists each distinct
 * (examType, year, title) row once, as plain text.
 *
 * Run: `node scripts/prerender-subjects.mjs` (wired into `npm run build`).
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");
const DIST = join(ROOT, "dist");
const BASE = "/papervault";
const ORIGIN = "https://kunal4060.github.io";

const esc = (s) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

/** JSON for inline <script>: escape </script> and friends. */
const jsonLd = (obj) =>
  JSON.stringify(obj)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");

/** Subject codes become directory names — allow only safe characters. */
const SAFE_CODE = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

function main() {
  const indexHtml = join(DIST, "index.html");
  if (!existsSync(indexHtml)) {
    console.error("prerender: dist/index.html missing — run `vite build` first.");
    process.exit(1);
  }
  const built = readFileSync(indexHtml, "utf8");

  // SPA asset paths (hashed names) — reuse in every prerendered page.
  const jsMatch = built.match(/<script type="module"[^>]*src="([^"]+)"[^>]*><\/script>/);
  const cssMatch = built.match(/<link rel="stylesheet"[^>]*href="([^"]+)"[^>]*>/);
  const jsSrc = jsMatch ? jsMatch[1] : null;
  const cssHref = cssMatch ? cssMatch[1] : null;
  // Carry over modulepreload hints (vendor/firebase chunks) so the
  // prerendered page boots the SPA as fast as index.html does.
  const preloads = [
    ...built.matchAll(/<link rel="modulepreload"[^>]*href="([^"]+)"[^>]*>/g),
  ].map((m) => m[1]);
  if (!jsSrc) {
    console.error("prerender: could not find module script in dist/index.html");
    process.exit(1);
  }

  const manifest = JSON.parse(readFileSync(join(ROOT, "src/data/seoSubjects.json"), "utf8"));
  const subjects = new Map();
  for (const p of manifest) {
    const code = String(p?.subjectCode ?? "").trim();
    if (!SAFE_CODE.test(code)) continue; // skip malformed / unsafe codes
    if (!subjects.has(code)) {
      subjects.set(code, {
        name: String(p.subjectName ?? "").trim() || code,
        rows: new Map(), // dedupe key -> {examType, year, title}
      });
    }
    const examType = String(p.examType ?? "").trim() || "Exam";
    const year = Number.isFinite(p.year) ? p.year : null;
    const title =
      String(p.title ?? "").trim() ||
      `${code} ${examType}${year ? ` ${year}` : ""}`;
    const key = `${examType}|${year ?? ""}|${title}`;
    subjects.get(code).rows.set(key, { examType, year, title });
  }

  let n = 0;
  for (const [code, subj] of subjects) {
    const rows = [...subj.rows.values()];
    // examType → rows (newest year first)
    const byExam = new Map();
    for (const r of rows) {
      if (!byExam.has(r.examType)) byExam.set(r.examType, []);
      byExam.get(r.examType).push(r);
    }
    for (const arr of byExam.values()) {
      arr.sort((a, b) => (b.year ?? 0) - (a.year ?? 0) || a.title.localeCompare(b.title));
    }

    const examSections = [...byExam.entries()]
      .map(([exam, arr]) => {
        const items = arr
          .map(
            (r) =>
              `<li>${esc(r.title)}${r.year ? ` <span>· ${esc(String(r.year))}</span>` : ""}</li>`
          )
          .join("\n");
        const heading = exam === "UNKNOWN" ? "Exam papers" : `${exam} papers`;
        return `<section><h2>${esc(heading)}</h2><ul>${items}</ul></section>`;
      })
      .join("\n");

    const examTypes = [...byExam.keys()]
      .map((e) => (e === "UNKNOWN" ? "exam" : e))
      .join(", ");
    const title = `${code} ${subj.name} — Previous Year Papers | PaperVault`;
    // No paper counts: manifest entry counts are not paper counts.
    const desc = `Download ${code} (${subj.name}) VIT-AP previous year question papers (${examTypes}) with AI topic analysis. Free for every student.`;
    const pageUrl = `${ORIGIN}${BASE}/papers/${encodeURIComponent(code)}/`;

    const itemList = {
      "@context": "https://schema.org",
      "@type": "ItemList",
      name: `${code} ${subj.name} — Previous Year Papers`,
      url: pageUrl,
      numberOfItems: rows.length,
      itemListElement: rows.slice(0, 100).map((r, i) => ({
        "@type": "ListItem",
        position: i + 1,
        item: {
          "@type": "LearningResource",
          name: r.title,
          url: pageUrl,
          educationalLevel: "Undergraduate",
          teaches: `${code} ${subj.name}`,
        },
      })),
    };

    const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<script>(function(l){if(l.search[1]==="/"){var d=l.search.slice(1).split("&").map(function(s){return s.replace(/~and~/g,"&")}).join("?");window.history.replaceState(null,null,l.pathname.slice(0,-1)+d+l.hash)}})(window.location);</script>
<link rel="icon" type="image/svg+xml" href="${BASE}/favicon.svg" />
<link rel="icon" type="image/png" sizes="192x192" href="${BASE}/images/papervault-icon-192.png" />
<link rel="apple-touch-icon" href="${BASE}/images/papervault-icon-192.png" />
<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
<meta name="theme-color" content="#050505" />
<meta name="robots" content="index, follow" />
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}" />
<link rel="canonical" href="${pageUrl}" />
<meta property="og:type" content="website" />
<meta property="og:site_name" content="PaperVault" />
<meta property="og:title" content="${esc(title)}" />
<meta property="og:description" content="${esc(desc)}" />
<meta property="og:url" content="${pageUrl}" />
<meta property="og:image" content="${ORIGIN}${BASE}/images/papervault-logo.png" />
<meta property="og:image:type" content="image/png" />
<meta property="og:image:width" content="1024" />
<meta property="og:image:height" content="1024" />
<meta property="og:image:alt" content="PaperVault logo" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:title" content="${esc(title)}" />
<meta name="twitter:description" content="${esc(desc)}" />
<meta name="twitter:image" content="${ORIGIN}${BASE}/images/papervault-logo.png" />
<meta name="twitter:image:alt" content="PaperVault logo" />
<script type="application/ld+json">${jsonLd(itemList)}</script>
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
<link href="https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@500;700;800&family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@500;600&display=swap" rel="stylesheet" />
${preloads.map((href) => `<link rel="modulepreload" crossorigin href="${esc(href)}" />`).join("\n")}
${cssHref ? `<link rel="stylesheet" href="${esc(cssHref)}" />` : ""}
<style>html{background:#050505;color:#E8E8E8}body{margin:0;font-family:Inter,system-ui,sans-serif}a{color:#FFFFFF}main{max-width:900px;margin:0 auto;padding:32px 20px}h1{font-family:'Space Grotesk',sans-serif;font-size:28px}h2{font-size:18px;margin-top:28px;color:#FFFFFF}ul{line-height:1.9;font-size:14px;word-break:break-word}li span{color:#A3A3A3}</style>
</head>
<body>
<div id="root"><main>
<p><a href="${BASE}/">PaperVault</a> · <a href="${BASE}/papers">All subjects</a></p>
<h1>${esc(code)} — ${esc(subj.name)}</h1>
<p>Previous year question papers (${esc(examTypes)}) with AI topic analysis.</p>
${examSections}
<p>Free for every VIT-AP student.</p>
</main></div>
<script type="module" src="${esc(jsSrc)}"></script>
</body>
</html>`;

    const dir = join(DIST, "papers", code);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "index.html"), html);
    n++;
  }
  console.log(`prerender: wrote ${n} subject pages → dist/papers/*/index.html`);

  // Sitemap: root + har prerendered subject page (crawlable URLs only).
  const today = new Date().toISOString().slice(0, 10);
  const urls = [
    `  <url><loc>${ORIGIN}${BASE}/</loc><changefreq>daily</changefreq><priority>1.0</priority><lastmod>${today}</lastmod></url>`,
    ...[...subjects.keys()].map(
      (code) =>
        `  <url><loc>${ORIGIN}${BASE}/papers/${encodeURIComponent(code)}/</loc><changefreq>weekly</changefreq><priority>0.8</priority><lastmod>${today}</lastmod></url>`
    ),
  ];
  writeFileSync(
    join(DIST, "sitemap.xml"),
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`
  );
  console.log(`prerender: wrote sitemap.xml (${urls.length} urls)`);
}

main();

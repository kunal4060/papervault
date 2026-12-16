import { Suspense, lazy, useEffect } from "react";
import {
  BrowserRouter,
  Routes,
  Route,
  Navigate,
  Link,
  useLocation,
  useNavigate,
  useParams,
} from "react-router-dom";
import Home from "./pages/Home.jsx";

// Route-level code splitting: Home is the landing page and stays eager.
// Every other page (admin, chat, upload incl. pdfjs, paper detail, …)
// loads on demand so first paint doesn't pay for them.
const Papers = lazy(() => import("./pages/Papers.jsx"));
const PaperDetail = lazy(() => import("./pages/PaperDetail.jsx"));
const Syllabus = lazy(() => import("./pages/Syllabus.jsx"));
const Upload = lazy(() => import("./pages/Upload.jsx"));
const MyUploads = lazy(() => import("./pages/MyUploads.jsx"));
const Requests = lazy(() => import("./pages/Requests.jsx"));
const Chat = lazy(() => import("./pages/Chat.jsx"));
const AdminGate = lazy(() => import("./pages/admin/AdminGate.jsx"));

/**
 * PaperVault — react-router (BrowserRouter) routing.
 *
 * Routes:
 *   /                                → Home
 *   /papers                          → papers subject grid
 *   /papers/:subjectId               → subject detail (year tabs, AI analysis)
 *   /papers/paper-xxx                → (legacy) paper detail — redirects to /paper/xxx
 *   /paper/:paperId                  → paper detail
 *   /syllabus /syllabus/:subjectId    → syllabus
 *   /upload                          → upload flow
 *   /my-uploads                      → upload history
 *   /requests                        → paper requests
 *   /chat                            → community chat
 *   /admin[/moderation|subjects|syllabus|notes|papers|users]
 *   *                                → 404 page
 *
 * Old hash URLs (#/papers, #/paper/xyz, ...) are redirected to real paths
 * by <HashRedirect/> so existing shared/WhatsApp links keep working.
 * GitHub Pages serves public/404.html on unknown paths (spa-github-pages
 * pattern) which restores the URL before React mounts — see index.html.
 * Prerendered subject pages (dist/papers/<CODE>/index.html) load this same
 * bundle; BrowserRouter reads the real URL and the lazy Papers chunk then
 * replaces the static SEO markup.
 */

// SEO: har route pe document title + meta description update karo.
const ROUTE_META = {
  "/": ["PaperVault — VIT-AP Papers & Notes", "VIT-AP previous year question papers (CAT-1, CAT-2, FAT), syllabus and verified notes. Free for every student."],
  "/papers": ["Browse Papers — PaperVault", "Browse VIT-AP question papers by subject — CAT-1, CAT-2 and FAT papers with AI topic analysis."],
  "/paper": ["Paper Details — PaperVault", "View and download a VIT-AP question paper with AI-powered topic weightage and marks pattern analysis."],
  "/syllabus": ["Notes Library — PaperVault", "VIT-AP subject notes with module-wise breakdowns and topic-wise study material."],
  "/upload": ["Upload a Paper — PaperVault", "Contribute VIT-AP question papers to the vault — moderated and free for every student."],
  "/my-uploads": ["My Uploads — PaperVault", "Track your PaperVault paper uploads and their moderation status."],
  "/requests": ["Request a Paper — PaperVault", "Request a missing VIT-AP question paper — the community helps find it."],
  "/chat": ["Community Chat — PaperVault", "Discuss papers, syllabus and exams with fellow VIT-AP students."],
  "/admin": ["Admin — PaperVault", "PaperVault administration."],
};

const NOT_FOUND_META = [
  "Page Not Found — PaperVault",
  "This page does not exist in the PaperVault archive. Browse VIT-AP question papers by subject instead.",
];

/** decodeURIComponent that never throws on malformed % escapes. */
function safeDecode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function applyMeta(title, desc) {
  document.title = title;
  const tag = document.querySelector('meta[name="description"]');
  if (tag) tag.setAttribute("content", desc);
}

function RouteMeta() {
  const { pathname } = useLocation();

  useEffect(() => {
    // /papers/:subjectId → dynamic subject title
    const m = pathname.match(/^\/papers\/([^/]+)\/?$/);
    if (m && !m[1].startsWith("paper-")) {
      const code = safeDecode(m[1]).toUpperCase();
      applyMeta(
        `${code} Papers — PaperVault`,
        `${code} VIT-AP previous year question papers (CAT-1, CAT-2, FAT) with AI topic weightage analysis. Free download.`
      );
      return;
    }
    // /syllabus/:subjectId → dynamic subject title
    const sm = pathname.match(/^\/syllabus\/([^/]+)\/?$/);
    if (sm) {
      const code = safeDecode(sm[1]).toUpperCase();
      applyMeta(
        `${code} Notes — PaperVault`,
        `${code} VIT-AP syllabus with module-wise breakdown and study notes.`
      );
      return;
    }
    const first = pathname.split("/").filter(Boolean)[0];
    const seg = first ? `/${first}` : "/";
    const [title, desc] = ROUTE_META[seg] ?? NOT_FOUND_META;
    applyMeta(title, desc);
  }, [pathname]);

  return null;
}

/** Purani #/ wali links ko naye real paths pe redirect karo. */
function HashRedirect() {
  const navigate = useNavigate();
  useEffect(() => {
    const redirectFromHash = () => {
      const h = window.location.hash;
      if (h && h.startsWith("#/")) {
        const path = h.slice(1); // "#/papers?q=x" → "/papers?q=x"
        window.history.replaceState(null, "", window.location.pathname + window.location.search);
        navigate(path, { replace: true });
      }
    };
    redirectFromHash();
    // Hash can also change after mount (pasted link, back/forward).
    window.addEventListener("hashchange", redirectFromHash);
    return () => window.removeEventListener("hashchange", redirectFromHash);
  }, [navigate]);
  return null;
}

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return null;
}

/** Theme-consistent loading state while a lazy route chunk downloads. */
function RouteFallback() {
  return (
    <div
      className="flex min-h-screen flex-col items-center justify-center gap-4 bg-canvas px-4 text-center"
      role="status"
      aria-label="Loading page"
    >
      <span
        className="h-8 w-8 animate-spin rounded-full border-2 border-hairline border-t-white"
        aria-hidden="true"
      />
      <span className="coord-marker">Opening the vault…</span>
    </div>
  );
}

function NotFound() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-canvas px-4 py-16 text-text">
      <div className="metallic-card w-full max-w-md rounded-3xl p-8 text-center md:p-10">
        <p className="coord-marker">Error // 404</p>
        <h1 className="mt-3 font-display text-3xl font-extrabold tracking-tight text-white">
          This shelf is empty.
        </h1>
        <p className="mt-3 text-sm leading-relaxed text-text-muted">
          The page you are looking for does not exist in the archive — it may
          have been moved, or the link may be incomplete.
        </p>
        <div className="mt-7 flex flex-col justify-center gap-3 sm:flex-row">
          <Link
            to="/papers"
            className="metallic-button inline-flex min-h-[48px] items-center justify-center rounded-xl px-6 text-sm font-bold text-black"
          >
            Browse Papers
          </Link>
          <Link
            to="/"
            className="metallic-button-secondary inline-flex min-h-[48px] items-center justify-center rounded-xl px-6 text-sm font-semibold"
          >
            Go Home
          </Link>
        </div>
      </div>
    </main>
  );
}

function SubjectRoute() {
  const { subjectId } = useParams();
  return <Papers key={subjectId} subjectId={subjectId} />;
}

function PaperRoute() {
  const { paperId } = useParams();
  return <PaperDetail key={paperId} paperId={paperId} />;
}

function SyllabusRoute() {
  const { subjectId } = useParams();
  return <Syllabus subjectId={subjectId ?? null} />;
}

function LegacyPaperInPapers() {
  // /papers/paper-xxx purana pattern → /paper/xxx
  // The route param is named paperId (the part after "paper-"), NOT
  // subjectId — reading subjectId here redirected to /paper/undefined.
  const { paperId } = useParams();
  if (!paperId) return <Navigate to="/papers" replace />;
  return <Navigate to={`/paper/${encodeURIComponent(paperId)}`} replace />;
}

export default function App() {
  return (
    <BrowserRouter basename="/papervault">
      <ScrollToTop />
      <HashRedirect />
      <RouteMeta />
      <Suspense fallback={<RouteFallback />}>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/papers" element={<Papers />} />
          <Route path="/papers/paper-:paperId" element={<LegacyPaperInPapers />} />
          <Route path="/papers/:subjectId" element={<SubjectRoute />} />
          <Route path="/paper/:paperId" element={<PaperRoute />} />
          <Route path="/syllabus" element={<SyllabusRoute />} />
          <Route path="/syllabus/:subjectId" element={<SyllabusRoute />} />
          <Route path="/upload" element={<Upload />} />
          <Route path="/my-uploads" element={<MyUploads />} />
          <Route path="/requests" element={<Requests />} />
          <Route path="/chat" element={<Chat />} />
          <Route path="/admin/*" element={<AdminGate key="admin" />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  );
}

import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import Navbar from "../components/Navbar.jsx";
import SearchHero from "../components/SearchHero.jsx";
import SubjectCard from "../components/SubjectCard.jsx";
import {
  SectionHeading,
  PaperRow,
  ExamCountdown,
  StatStrip,
  HowItWorks,
  UploadCta,
  Footer,
} from "../components/sections.jsx";
import {
  FloatingParticleField,
  DepthLayer,
  FloatingRing,
  FloatingFrame,
  FloatingGrid,
  FloatingLine,
  SpatialDecoration,
  FloatingDocument,
  FloatingPaperStack,
} from "../components/3d/FloatingSpace.jsx";
import { useSubjects } from "../hooks/useSubjects.js";
import { getStats, getSubjects, getTrendingPapers, subscribeExamCountdown, DEFAULT_EXAM_COUNTDOWN } from "../firebase/db.js";

/** Format "2026-10-31" → "31 Oct"; pair → "31 Oct – 6 Nov 2026". */
function formatDateRange(startDate, endDate) {
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const parse = (iso) => {
    if (typeof iso !== "string") return null;
    const [y, m, d] = iso.split("-").map(Number);
    if (!y || !m || !d || m < 1 || m > 12 || d < 1 || d > 31) return null;
    return { y, m, d, label: `${d} ${months[m - 1]}` };
  };
  const s = parse(startDate);
  const e = parse(endDate);
  if (!s) return "";
  if (!e || startDate === endDate) return `${s.label} ${s.y}`;
  // Year boundary (e.g. 30 Dec 2026 – 5 Jan 2027): show both years.
  if (s.y !== e.y) return `${s.label} ${s.y} – ${e.label} ${e.y}`;
  return `${s.label} – ${e.label} ${s.y}`;
}

/** Build the banner countdown from admin settings. Null = exam over, hide. */
function buildCountdown(settings) {
  if (!settings || typeof settings !== "object") return null;
  if (typeof settings.startDate !== "string" || !settings.startDate) return null;
  const startsAt = new Date(`${settings.startDate}T00:00:00+05:30`);
  if (Number.isNaN(startsAt.getTime())) return null;
  const daysLeft = Math.ceil((startsAt - Date.now()) / 86400000);
  if (!Number.isFinite(daysLeft) || daysLeft < 0) return null; // exam khatam — banner mat dikhao
  const range = formatDateRange(settings.startDate, settings.endDate);
  return {
    exam: typeof settings.examType === "string" && settings.examType ? settings.examType : "Exams",
    daysLeft,
    dateLabel:
      typeof settings.label === "string" && settings.label.trim()
        ? settings.label.trim()
        : range
          ? `${range} · All slots`
          : "All slots",
  };
}

// Search → /papers with query params (subject grid pre-filters).
// Exam preference sessionStorage me bhi save — subject detail page
// khulne pe exam filter pre-apply hoga.
function handleSearch(navigate, q, exam) {
  const params = new URLSearchParams();
  if (typeof q === "string" && q.trim()) params.set("q", q.trim());
  try {
    if (exam && exam !== "All") {
      params.set("exam", exam);
      // Timestamped so Papers can ignore (and clear) a stale preference.
      sessionStorage.setItem(
        "papervault:exam-pref",
        JSON.stringify({ exam, at: Date.now() })
      );
    } else {
      sessionStorage.removeItem("papervault:exam-pref");
    }
  } catch {}
  const qs = params.toString();
  navigate(`/papers${qs ? `?${qs}` : ""}`);
}

export default function Home() {
  const navigate = useNavigate();
  const { data: hookSubjects, loading: subjectsLoading, error: subjectsError } = useSubjects();
  const [subjectsOverride, setSubjectsOverride] = useState(null);
  const [subjectsRetrying, setSubjectsRetrying] = useState(false);
  const subjects = subjectsOverride ?? hookSubjects;
  const [stats, setStats] = useState(null);
  const [statsFailed, setStatsFailed] = useState(false);
  const [trending, setTrending] = useState([]);
  const [trendingLoading, setTrendingLoading] = useState(true);
  const [trendingError, setTrendingError] = useState(false);
  const [trendingReloadKey, setTrendingReloadKey] = useState(0);
  const [countdownSettings, setCountdownSettings] = useState(DEFAULT_EXAM_COUNTDOWN);

  useEffect(() => {
    // Exam countdown — admin settings se live (fallback: defaults).
    const unsub = subscribeExamCountdown((settings) => {
      setCountdownSettings(settings);
    });
    return unsub;
  }, []);

  useEffect(() => {
    let cancelled = false;
    getStats()
      .then((s) => {
        if (!cancelled) setStats(s && typeof s === "object" ? s : null);
      })
      .catch(() => {
        // stats fail → "—" dikhega, misleading zeros nahi
        if (!cancelled) setStatsFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setTrendingLoading(true);
    setTrendingError(false);
    getTrendingPapers(6)
      .then((rows) => {
        if (!cancelled) {
          setTrending(
            (Array.isArray(rows) ? rows : []).map((p) => ({
              ...p,
              downloads: Number(p.downloads) || 0,
            }))
          );
          setTrendingLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setTrendingError(true);
          setTrendingLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [trendingReloadKey]);

  async function retrySubjects() {
    if (subjectsRetrying) return;
    setSubjectsRetrying(true);
    try {
      const rows = await getSubjects();
      setSubjectsOverride(Array.isArray(rows) ? rows : []);
    } catch {
      /* error state stays; user can retry again */
    } finally {
      setSubjectsRetrying(false);
    }
  }

  const popular = useMemo(
    () =>
      (Array.isArray(subjects) ? subjects : [])
        .map((s) => ({
          ...s,
          codes: Array.isArray(s.codes)
            ? s.codes.filter((c) => typeof c === "string")
            : [],
        }))
        // Most papers first when counts exist; stable order otherwise.
        .sort((a, b) => (Number(b.paperCount) || 0) - (Number(a.paperCount) || 0))
        .slice(0, 8),
    [subjects]
  );
  const safeStats = {
    papers: Number(stats?.papers) || 0,
    subjects: Number(stats?.subjects) || 0,
    notes: Number(stats?.notes) || 0,
  };

  return (
    <div className="relative min-h-screen overflow-x-hidden bg-canvas text-text selection:bg-white selection:text-black">
      {/* Background persistent cosmic stardust */}
      <FloatingParticleField count={18} opacity={0.16} className="pointer-events-none fixed inset-0 z-0" />

      {/* Global vertical guidelines */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0 mx-auto max-w-7xl px-4 opacity-5"
      >
        <div className="flex h-full w-full justify-between">
          <div className="h-full w-px bg-white" />
          <div className="hidden h-full w-px bg-white md:block" />
          <div className="h-full w-px bg-white" />
        </div>
      </div>

      <div className="relative z-10">
        <Navbar />
        <main>
          <SearchHero onSearch={(q, exam) => handleSearch(navigate, q, exam)} />
          <StatStrip stats={safeStats} failed={statsFailed || stats === null} />

          <div className="relative mx-auto max-w-6xl px-4 lg:max-w-7xl xl:max-w-[1400px]">
            {/* Exam Countdown with spatial depth */}
            <div className="relative py-6 md:py-8">
              <ExamCountdown countdown={buildCountdown(countdownSettings)} />
            </div>

            {/* Popular Subjects Section */}
            <section className="relative py-6 md:py-10">
              {/* Soft radial background lighting */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -inset-x-20 -inset-y-10 bg-[radial-gradient(ellipse_at_center,rgba(255,255,255,0.03),transparent_70%)]"
              />

              {/* Distant floating document silhouette */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -left-20 top-24 hidden opacity-20 lg:block select-none"
              >
                <FloatingDocument
                  title="ADVANCED ALGORITHMS"
                  code="CSE3001"
                  exam="FAT 2025"
                  scale={0.7}
                  rotation={-12}
                />
              </div>

              {/* Architectural grid fragment & orbital ring */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -right-20 -top-10 hidden overflow-hidden lg:block"
              >
                <FloatingGrid className="h-56 w-80" opacity={0.07} />
                <FloatingFrame
                  width={150}
                  height={90}
                  label="GRID // 02"
                  className="right-6 top-8 opacity-40"
                />
              </div>
              <FloatingRing
                size={440}
                tiltX={75}
                tiltY={-20}
                opacity={0.05}
                className="-right-28 -top-12 pointer-events-none hidden lg:block"
              />

              <SectionHeading
                eyebrow="Browse"
                title="Popular subjects"
                action={
                  <Link
                    to="/papers"
                    className="font-mono text-xs font-semibold uppercase tracking-wider text-white transition-colors hover:text-text-muted"
                  >
                    View All &rarr;
                  </Link>
                }
              />
              {subjectsLoading && !subjectsOverride ? (
                <div className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-4 lg:gap-5" aria-hidden="true">
                  {[0, 1, 2, 3].map((i) => (
                    <div key={i} className="metallic-card rounded-2xl p-4">
                      <div className="h-3 w-16 animate-pulse rounded bg-surface-plus" />
                      <div className="mt-3 h-4 w-3/4 animate-pulse rounded bg-surface-plus" />
                      <div className="mt-2 h-3 w-1/2 animate-pulse rounded bg-surface-plus" />
                    </div>
                  ))}
                </div>
              ) : subjectsError && !subjectsOverride ? (
                <div className="metallic-card rounded-2xl p-8 text-center">
                  <p className="text-sm text-text-dim">
                    Couldn't load subjects right now. Check your connection and try again.
                  </p>
                  <button
                    type="button"
                    onClick={retrySubjects}
                    disabled={subjectsRetrying}
                    className="mt-4 inline-flex min-h-[44px] items-center rounded-xl bg-accent px-5 text-sm font-semibold text-canvas disabled:opacity-50"
                  >
                    {subjectsRetrying ? "Retrying…" : "Retry"}
                  </button>
                </div>
              ) : popular.length === 0 ? (
                <div className="metallic-card rounded-2xl p-8 text-center">
                  <p className="text-sm text-text-dim">
                    No subjects in the archive yet — check back soon.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-4 lg:gap-5">
                  {popular.map((s) => (
                    <SubjectCard key={s.id} subject={s} />
                  ))}
                </div>
              )}
            </section>

            {/* Trending Section */}
            <section className="relative py-6 md:py-10">
              {/* Subtle orbital decoration & floating paper stack */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -left-16 top-0 hidden lg:block"
              >
                <SpatialDecoration variant="orbital" />
              </div>
              <FloatingRing
                size={360}
                tiltX={65}
                tiltY={25}
                opacity={0.07}
                dashed
                className="-left-20 -top-10 pointer-events-none hidden lg:block"
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -right-24 top-16 hidden opacity-25 lg:block select-none scale-75"
              >
                <FloatingPaperStack />
              </div>
              <FloatingFrame
                width={160}
                height={90}
                label="TRENDING // STATS"
                className="right-4 -bottom-6 hidden opacity-25 lg:block pointer-events-none"
              />

              <SectionHeading eyebrow="Trending" title="Most Downloaded This Week" />
              {trendingLoading ? (
                <div className="metallic-card rounded-2xl p-4 md:p-6" aria-hidden="true">
                  {[0, 1, 2].map((i) => (
                    <div key={i} className="flex items-center gap-3 border-b border-hairline py-3.5 last:border-b-0">
                      <div className="h-10 w-10 animate-pulse rounded-xl bg-surface-plus" />
                      <div className="min-w-0 flex-1">
                        <div className="h-3.5 w-3/4 animate-pulse rounded bg-surface-plus" />
                        <div className="mt-2 h-2.5 w-1/2 animate-pulse rounded bg-surface-plus" />
                      </div>
                    </div>
                  ))}
                </div>
              ) : trendingError ? (
                <div className="metallic-card rounded-2xl p-8 text-center">
                  <p className="text-sm text-text-dim">
                    Couldn't load trending papers right now. Check your connection and try again.
                  </p>
                  <button
                    type="button"
                    onClick={() => setTrendingReloadKey((k) => k + 1)}
                    className="mt-4 inline-flex min-h-[44px] items-center rounded-xl bg-accent px-5 text-sm font-semibold text-canvas"
                  >
                    Retry
                  </button>
                </div>
              ) : trending.length === 0 ? (
                <div className="metallic-card rounded-2xl p-8 text-center">
                  <p className="text-sm text-text-dim">
                    No trending papers recorded this week — be the first to contribute.
                  </p>
                </div>
              ) : (
                <div className="metallic-card relative overflow-hidden rounded-2xl p-4 md:p-6 lg:grid lg:grid-cols-2 lg:gap-x-10 lg:[&>*:nth-last-child(2)]:border-b-0">
                  {/* Internal ambient corner guide */}
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute right-3 top-3 hidden font-mono text-[9px] uppercase tracking-widest text-text-dim/40 sm:block"
                  >
                    INDEX // VERIFIED
                  </div>
                  {trending.map((p) => (
                    <PaperRow key={p.id} paper={p} />
                  ))}
                </div>
              )}
            </section>

            {/* How It Works Section */}
            <section className="relative py-6 md:py-10">
              {/* Depth guideline & spatial frame */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -right-8 top-12 hidden lg:block"
              >
                <FloatingLine length={240} vertical opacity={0.12} />
              </div>
              <FloatingFrame
                width={170}
                height={85}
                label="PIPELINE // 3-STEP"
                className="-left-12 -top-4 hidden opacity-25 lg:block pointer-events-none"
              />
              <SectionHeading title="How It Works" />
              <HowItWorks />
            </section>

            {/* Upload CTA Section */}
            <section className="relative py-6 md:py-10">
              <UploadCta />
            </section>
          </div>
        </main>
        <div className="mt-6">
          <Footer />
        </div>
      </div>
    </div>
  );
}

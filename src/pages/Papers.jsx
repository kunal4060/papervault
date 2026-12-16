import { Link, useSearchParams } from "react-router-dom";
import { useEffect, useMemo, useState } from "react";
import Navbar from "../components/Navbar.jsx";
import Icon from "../components/Icon.jsx";
import PaperCard from "../components/PaperCard.jsx";
import SubjectCard from "../components/SubjectCard.jsx";
import { useSubjects } from "../hooks/useSubjects.js";
import { usePapers } from "../hooks/usePapers.js";
import { resolveSubject } from "../firebase/db.js";

/**
 * PaperVault — Papers page (Archive Noir).
 *
 * /papers            → subject grid (code-wise), searchable
 * /papers/:subjectId → subject detail: year tabs, exam-type sub-groups,
 *                     sort options, subject AI analysis at the bottom.
 *
 * DETAILED_PLAN.md §3.2: ek subject ke alag-alag saal ke codes (MAT1001 vs
 * MAT1002) ek hi subject page pe aate hain — code se fragment nahi hota.
 */

const EXAM_ORDER = ["CAT-1", "CAT-2", "FAT", "Lab FAT"];
const OTHER_EXAM = "Other";
const ALL = "all";

const str = (v) => (typeof v === "string" ? v : "");
const strArray = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === "string") : []);

/**
 * Consume the Home-search exam preference exactly once. The stored value
 * is timestamped; a stale preference (left over from an earlier search in
 * this tab) is cleared without being applied.
 */
function consumeExamPref() {
  try {
    const raw = sessionStorage.getItem("papervault:exam-pref");
    if (!raw) return null;
    sessionStorage.removeItem("papervault:exam-pref");
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        const fresh = Date.now() - Number(parsed.at || 0) < 15 * 60 * 1000;
        return fresh && EXAM_ORDER.includes(parsed.exam) ? parsed.exam : null;
      }
    } catch {
      /* legacy plain-string preference */
    }
    return EXAM_ORDER.includes(raw) ? raw : null;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Small building blocks                                               */
/* ------------------------------------------------------------------ */

function PageHead({ eyebrow, title, sub }) {
  return (
    <div className="pt-6 md:pt-10">
      <p className="micro">{eyebrow}</p>
      <h1 className="mt-1.5 font-display text-[28px] font-bold leading-tight text-white md:mt-2 md:text-[38px] md:tracking-tight">
        {title}
      </h1>
      {sub ? (
        <p className="mt-1.5 max-w-2xl text-sm text-text-muted md:mt-2 md:text-[15px]">
          {sub}
        </p>
      ) : null}
    </div>
  );
}

function FilterChip({ active, onClick, children }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`group relative inline-flex min-h-[42px] shrink-0 items-center rounded-full border px-4 font-mono text-[13px] font-semibold transition-all duration-300 active:scale-95 ${
        active
          ? "border-white bg-white text-black shadow-[0_4px_20px_rgba(255,255,255,0.3)] -translate-y-0.5 scale-[1.04]"
          : "border-[#262626] bg-[#111111] text-[#888888] hover:border-[#555555] hover:text-white hover:bg-[#161616]"
      }`}
    >
      {active && (
        <span
          className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full bg-black"
          aria-hidden="true"
        />
      )}
      {children}
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* Subject grid (/papers)                                              */
/* ------------------------------------------------------------------ */

function SubjectGrid({ onRetry }) {
  // Home search se aaya query (?q=) → pre-fill, and keep reacting if the
  // URL query changes while this page is already open.
  const [searchParams] = useSearchParams();
  const qParam = searchParams.get("q") || "";
  const [query, setQuery] = useState(qParam);
  useEffect(() => {
    setQuery(qParam);
  }, [qParam]);

  // Subjects Firestore se (useSubjects hook) — active, code-wise sorted.
  const { data: rawSubjects, loading, error } = useSubjects();
  const subjects = useMemo(
    () =>
      (Array.isArray(rawSubjects) ? rawSubjects : []).map((s) => ({
        ...s,
        name: str(s.name),
        code: str(s.code),
        codes: strArray(s.codes),
      })),
    [rawSubjects]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return subjects;
    return subjects.filter((s) => {
      if (s.name.toLowerCase().includes(q)) return true;
      if (s.code.toLowerCase().includes(q)) return true;
      if (s.codes.some((c) => c.toLowerCase().includes(q))) return true;
      // Abbreviation match: "dsa" → "Data Structures and Algorithms"
      const abbr = s.name
        .split(/\s+/)
        .filter((w) => w && !/^(and|of|the|for|in|on)$/i.test(w))
        .map((w) => w[0])
        .join("")
        .toLowerCase();
      return abbr.includes(q);
    });
  }, [subjects, query]);

  return (
    <div className="mx-auto max-w-6xl px-4 pb-16 md:pb-24 lg:max-w-7xl xl:max-w-[1400px]">
      <PageHead
        eyebrow="Browse"
        title="Papers"
        sub="Browse by academic subject — filter by course code, select your subject, and explore semester archives."
      />

      <div className="relative mt-5">
        <Icon
          name="search"
          size={18}
          className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-text-dim"
        />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search course code… e.g. CSE3002"
          className="min-h-[48px] w-full rounded-xl border border-hairline bg-surface pl-11 pr-4 font-mono text-sm text-text placeholder:font-body placeholder:text-text-dim focus:border-accent focus:outline-none"
          aria-label="Search subject or course code"
        />
      </div>

      <div className="mt-6">
        {loading ? (
          <p className="text-sm text-text-dim">Loading archive subjects…</p>
        ) : error ? (
          <div className="rounded-xl border border-hairline bg-surface p-8 text-center">
            <p className="font-display text-lg font-bold text-text">
              Couldn't Load Subjects
            </p>
            <p className="mt-1 text-sm text-text-dim">
              Something went wrong while fetching the archive. Check your connection and try again.
            </p>
            <button
              type="button"
              onClick={onRetry}
              className="mt-4 inline-flex min-h-[44px] items-center rounded-[10px] bg-accent px-5 text-sm font-semibold text-canvas"
            >
              Retry
            </button>
          </div>
        ) : filtered.length === 0 ? (
          <div className="rounded-xl border border-hairline bg-surface p-8 text-center">
            <p className="font-display text-lg font-bold text-text">
              No subjects found
            </p>
            <p className="mt-1 text-sm text-text-dim">
              Verify your course code or submit a request to the community archive.
            </p>
            <Link
              to="/requests"
              className="mt-4 inline-flex min-h-[44px] items-center rounded-[10px] border border-hairline px-5 text-sm font-semibold text-text"
            >
              Request a Paper
            </Link>
          </div>
        ) : (
          <>
            <p className="micro mb-3">
              {filtered.length} subject{filtered.length === 1 ? "" : "s"}
            </p>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 md:gap-4 lg:grid-cols-4 xl:grid-cols-5">
              {filtered.map((s) => (
                <SubjectCard key={s.id} subject={s} />
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Subject AI analysis — aggregate of all papers (§5B "3-saal trend")   */
/* ------------------------------------------------------------------ */

const EXAM_TYPES = ["CAT-1", "CAT-2", "FAT", "Lab FAT"];

function SubjectAiAnalysis({ papers }) {
  const [examTab, setExamTab] = useState("CAT-1");

  const byExam = useMemo(() => {
    const result = {};
    for (const exam of EXAM_TYPES) {
      const totals = {};
      let analyzed = 0;
      for (const p of papers) {
        if (p.examType !== exam || !Array.isArray(p.aiAnalysis?.topics)) continue;
        analyzed += 1;
        for (const t of p.aiAnalysis.topics) {
          const k = t.module;
          if (!totals[k]) {
            totals[k] = {
              module: t.module,
              moduleTitle: t.moduleTitle,
              sum: 0,
              n: 0,
              qnums: new Set(),
            };
          }
          totals[k].sum += Number.isFinite(Number(t.percentage)) ? Number(t.percentage) : 0;
          totals[k].n += 1;
          (Array.isArray(t.questionNumbers) ? t.questionNumbers : []).forEach((q) => totals[k].qnums.add(q));
        }
      }
      result[exam] = {
        analyzed,
        topics: Object.values(totals)
          .map((t) => ({
            module: t.module,
            moduleTitle: t.moduleTitle,
            avg: Math.min(100, Math.round(t.sum / Math.max(1, analyzed))),
            qnums: [...t.qnums].sort((a, b) => String(a).localeCompare(String(b), undefined, { numeric: true })),
          }))
          .sort((a, b) => b.avg - a.avg),
      };
    }
    return result;
  }, [papers]);

  const aggregate = byExam[examTab];
  const hasAny = EXAM_TYPES.some((e) => byExam[e].analyzed > 0);
  if (!hasAny) return null;

  const top = aggregate.topics[0];
  const years = [...new Set(papers.filter((p) => p.examType === examTab && Array.isArray(p.aiAnalysis?.topics) && p.year != null).map((p) => p.year))].length;

  return (
    <section className="metallic-card mt-10 rounded-2xl p-5 md:mt-14 md:p-8">
      <div className="flex items-center gap-2">
        <Icon name="spark" size={18} className="text-white" />
        <p className="micro text-text-muted">Subject AI Intelligence</p>
      </div>
      <h2 className="mt-2 font-display text-xl font-bold text-white md:text-2xl">
        Historical <span className="hl">Topic Frequency</span> & Weightage
      </h2>

      {/* Exam-type tabs */}
      <div className="mt-4 flex gap-2 overflow-x-auto pb-1">
        {EXAM_TYPES.map((exam) => (
          <button
            key={exam}
            type="button"
            aria-pressed={examTab === exam}
            onClick={() => setExamTab(exam)}
            className={`inline-flex min-h-[42px] items-center rounded-full border px-4 py-1.5 font-mono text-[12px] font-semibold transition-all ${
              examTab === exam
                ? "border-white bg-white text-canvas shadow-[0_2px_12px_rgba(255,255,255,0.2)]"
                : "border-hairline bg-surface text-text-dim hover:border-hairline-bright hover:text-white"
            }`}
          >
            {exam}
            <span className="ml-1.5 opacity-70">{byExam[exam].analyzed}</span>
          </button>
        ))}
      </div>

      {aggregate.analyzed === 0 || aggregate.topics.length === 0 ? (
        <p className="mt-4 text-sm text-text-dim">
          No analyzed papers recorded for {examTab} yet.
        </p>
      ) : (
        <div className="lg:grid lg:grid-cols-[1fr_1.25fr] lg:gap-x-10">
          <p className="mt-3 text-sm leading-relaxed text-text-muted lg:col-start-1 lg:row-start-1 lg:mt-5 lg:text-[15px] lg:leading-relaxed">
            For {examTab} examinations, Module {top.module} ({top.moduleTitle}) accounts for an average of{" "}
            <span className="font-mono font-semibold text-white">
              {top.avg}%
            </span>{" "}
            of historical questions across the past{" "}
            <span className="font-mono font-semibold text-white">
              {years} year{years === 1 ? "" : "s"}
            </span>. Questions such as {top.qnums.slice(0, 3).join(", ")} frequently derive from this module.
          </p>

          <div className="mt-5 space-y-3.5 lg:col-start-2 lg:row-start-1 lg:row-span-2 lg:mt-5">
            {aggregate.topics.map((t, i) => (
              <div key={t.module}>
                <div className="flex items-baseline justify-between gap-2">
                  <p className="min-w-0 truncate text-[13px] text-white">
                    <span className="mr-1.5 font-mono text-[12px] font-semibold text-text-dim">
                      M{t.module}
                    </span>
                    {t.moduleTitle}
                  </p>
                  <p className="shrink-0 font-mono text-[13px] font-semibold text-white">
                    {t.avg}
                    <span className="text-text-dim">%</span>
                  </p>
                </div>
                <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-surface-plus">
                  <div
                    className={`h-full rounded-full transition-all duration-500 ${
                      i === 0 ? "bg-white shadow-[0_0_8px_rgba(255,255,255,0.4)]" : "bg-text-muted/60"
                    }`}
                    style={{ width: `${Math.min(100, t.avg)}%` }}
                  />
                </div>
                {t.qnums.length > 0 && (
                  <p className="mt-1 font-mono text-[11px] text-text-dim">
                    {t.qnums.join(" · ")}
                  </p>
                )}
              </div>
            ))}
          </div>

          <p className="mt-5 border-t border-hairline pt-3 text-[12px] text-text-dim lg:col-start-1 lg:row-start-2 lg:mt-6 lg:self-start">
            {examTab} aggregate · {aggregate.analyzed} paper
            {aggregate.analyzed === 1 ? "" : "s"} analyzed · Automatically updated upon document verification
          </p>
        </div>
      )}
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Subject detail (/papers/:subjectId)                                 */
/* ------------------------------------------------------------------ */

function groupPapers(papers, yearTab, examFilter, sort) {
  const examOf = (p) => (EXAM_ORDER.includes(p.examType) ? p.examType : OTHER_EXAM);
  const filtered = papers.filter(
    (p) =>
      (yearTab === ALL || p.year === yearTab) &&
      (examFilter === ALL || examOf(p) === examFilter)
  );
  const dl = (p) => Number(p.downloads) || 0;
  const sorted = [...filtered].sort((a, b) =>
    sort === "downloads"
      ? dl(b) - dl(a)
      : (b.year ?? -Infinity) - (a.year ?? -Infinity) || dl(b) - dl(a)
  );
  const groupsFor = (rows) =>
    [...EXAM_ORDER, OTHER_EXAM]
      .map((exam) => ({ exam, papers: rows.filter((p) => examOf(p) === exam) }))
      .filter((g) => g.papers.length > 0);

  if (yearTab !== ALL) {
    // single year → exam-type sub-groups (unknown exam types under "Other")
    return [{ year: yearTab, groups: groupsFor(sorted) }];
  }
  // all years → year sections, each with exam-type sub-groups
  const years = [...new Set(sorted.map((p) => p.year))].sort(
    (a, b) => (b ?? -Infinity) - (a ?? -Infinity)
  );
  return years.map((year) => ({
    year,
    groups: groupsFor(sorted.filter((p) => p.year === year)),
  }));
}

function SubjectDetail({ subjectId, onRetry }) {
  // Subject Firestore se — doc id YA course code dono chalte hain
  // (resolveSubject; inactive = not found).
  const [subject, setSubject] = useState(null);
  const [subjectLoading, setSubjectLoading] = useState(true);
  const [subjectError, setSubjectError] = useState(false);
  const [resolvedId, setResolvedId] = useState(null);
  useEffect(() => {
    let cancelled = false;
    setSubjectLoading(true);
    setSubjectError(false);
    setResolvedId(null);
    resolveSubject(subjectId)
      .then((s) => {
        if (!cancelled) {
          setSubject(s && s.active !== false ? s : null);
          setResolvedId(s && s.active !== false ? s.id : null);
          setSubjectLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setSubject(null);
          setResolvedId(null);
          setSubjectError(true);
          setSubjectLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [subjectId]);

  // Approved papers Firestore se (usePapers hook) — resolved doc id se.
  const { data: rawPapers, loading: papersLoading, error: papersError } = usePapers(resolvedId);
  const papers = useMemo(
    () =>
      (Array.isArray(rawPapers) ? rawPapers : []).map((p) => ({
        ...p,
        downloads: Number(p.downloads) || 0,
        year: Number.isFinite(Number(p.year)) && p.year != null && p.year !== ""
          ? Number(p.year)
          : null,
      })),
    [rawPapers]
  );
  const hasOtherExam = useMemo(
    () => papers.some((p) => !EXAM_ORDER.includes(p.examType)),
    [papers]
  );

  const [yearTab, setYearTab] = useState(ALL);
  // Home search se aaya exam preference (?exam=) → pre-apply, phir clear.
  const [searchParams] = useSearchParams();
  const [examFilter, setExamFilter] = useState(() => {
    // ?exam= on the URL wins; otherwise consume (and clear) the
    // timestamped Home-search preference — stale prefs never apply.
    const fromUrl = searchParams.get("exam");
    const pref = consumeExamPref();
    if (EXAM_ORDER.includes(fromUrl)) return fromUrl;
    return pref ?? ALL;
  });
  const [sort, setSort] = useState("newest");

  const years = useMemo(
    () =>
      [...new Set(papers.map((p) => p.year))]
        .filter((y) => y != null)
        .sort((a, b) => b - a),
    [papers]
  );
  const sections = useMemo(
    () => groupPapers(papers, yearTab, examFilter, sort),
    [papers, yearTab, examFilter, sort]
  );
  const visibleCount = sections.reduce(
    (n, s) => n + s.groups.reduce((m, g) => m + g.papers.length, 0),
    0
  );

  const loading = subjectLoading || papersLoading;

  if (loading) {
    return (
      <div className="mx-auto max-w-6xl px-4 pb-16 lg:max-w-7xl xl:max-w-[1400px]">
        <p className="pt-10 text-sm text-text-dim">Loading subject archive…</p>
      </div>
    );
  }

  if (!subject) {
    return (
      <div className="mx-auto max-w-6xl px-4 pb-16 lg:max-w-7xl xl:max-w-[1400px]">
        <div className="pt-6">
          <Link
            to="/papers"
            className="inline-flex min-h-[44px] items-center gap-1 text-sm font-semibold text-text-dim hover:text-text"
          >
            <Icon name="chevR" size={16} className="rotate-180" />
            Papers
          </Link>
        </div>
        <div className="mt-4 rounded-xl border border-hairline bg-surface p-8 text-center">
          <p className="font-display text-lg font-bold text-text">
            {subjectError ? "Couldn't Load This Subject" : "Subject Not Found"}
          </p>
          <p className="mt-1 text-sm text-text-dim">
            {subjectError
              ? "Something went wrong while fetching this subject. Check your connection and try again."
              : "This subject does not exist or has been archived."}
          </p>
          {subjectError && (
            <button
              type="button"
              onClick={onRetry}
              className="mt-4 inline-flex min-h-[44px] items-center rounded-[10px] bg-accent px-5 text-sm font-semibold text-canvas"
            >
              Retry
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl px-4 pb-16 lg:max-w-7xl xl:max-w-[1400px]">
      <div className="pt-6">
        <Link
          to="/papers"
          className="inline-flex min-h-[44px] items-center gap-1 text-sm font-semibold text-text-dim hover:text-text"
        >
          <Icon name="chevR" size={16} className="rotate-180" />
          Papers
        </Link>
      </div>

      {/* Header */}
      <div className="mt-1 md:mt-3">
        <h1 className="font-display text-[26px] font-bold leading-tight text-text md:text-[38px] md:tracking-tight">
          {subject.name}
        </h1>
        <div className="mt-3 flex flex-wrap gap-1.5 md:mt-4 md:gap-2">
          {[...new Set(strArray(subject.codes))].map((code) => (
            <span
              key={code}
              className="inline-flex items-center rounded-full border border-hairline bg-surface px-3 py-1 font-mono text-[12px] font-semibold text-text md:px-3.5 md:py-1.5 md:text-[13px]"
            >
              {code}
            </span>
          ))}
        </div>
        <p className="mt-2.5 text-[13px] text-text-dim md:mt-3 md:text-sm">
          <span className="font-mono font-semibold text-accent">
            {papers.length}
          </span>{" "}
          papers · {subject.program} · Sem {subject.semester}
        </p>
      </div>

      {/* Year tabs */}
      <div className="rail -mx-4 mt-6 flex gap-2 overflow-x-auto px-4 pb-1">
        <FilterChip active={yearTab === ALL} onClick={() => setYearTab(ALL)}>
          All years
        </FilterChip>
        {years.map((y) => (
          <FilterChip
            key={y}
            active={yearTab === y}
            onClick={() => setYearTab(y)}
          >
            <span className="font-mono">{y}</span>
          </FilterChip>
        ))}
      </div>

      {/* Exam filter + sort */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <div className="rail -ml-1 flex min-w-0 flex-1 gap-2 overflow-x-auto px-1 py-1">
          <FilterChip
            active={examFilter === ALL}
            onClick={() => setExamFilter(ALL)}
          >
            All
          </FilterChip>
          {EXAM_ORDER.map((exam) => (
            <FilterChip
              key={exam}
              active={examFilter === exam}
              onClick={() => setExamFilter(exam)}
            >
              {exam}
            </FilterChip>
          ))}
          {hasOtherExam && (
            <FilterChip
              active={examFilter === OTHER_EXAM}
              onClick={() => setExamFilter(OTHER_EXAM)}
            >
              {OTHER_EXAM}
            </FilterChip>
          )}
        </div>
        <button
          type="button"
          onClick={() => setSort(sort === "newest" ? "downloads" : "newest")}
          className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-full border border-hairline px-3.5 text-[12px] font-semibold text-text-dim hover:text-text"
          aria-label="Change sort order"
        >
          <Icon name="clock" size={14} />
          {sort === "newest" ? "Newest" : "Top downloaded"}
        </button>
      </div>

      {/* Papers */}
      <div className="mt-6">
        {papersError ? (
          <div className="rounded-xl border border-hairline bg-surface p-8 text-center">
            <p className="font-display text-lg font-bold text-text">
              Couldn't Load Papers
            </p>
            <p className="mt-1 text-sm text-text-dim">
              Something went wrong while fetching papers for this subject. Check your connection and try again.
            </p>
            <button
              type="button"
              onClick={onRetry}
              className="mt-4 inline-flex min-h-[44px] items-center rounded-[10px] bg-accent px-5 text-sm font-semibold text-canvas"
            >
              Retry
            </button>
          </div>
        ) : visibleCount === 0 ? (
          <div className="rounded-xl border border-hairline bg-surface p-8 text-center">
            <p className="font-display text-lg font-bold text-text">
              No papers found
            </p>
            <p className="mt-1 text-sm text-text-dim">
              No papers match the selected filter criteria.
            </p>
            <Link
              to="/requests"
              className="mt-4 inline-flex min-h-[44px] items-center rounded-[10px] bg-accent px-5 text-sm font-semibold text-canvas"
            >
              Request a Paper
            </Link>
          </div>
        ) : (
          <div className="space-y-8">
            {sections.map((sec) => (
              <section key={sec.year ?? "unknown-year"}>
                {yearTab === ALL && (
                  <div className="mb-3 flex items-baseline gap-2">
                    <h2 className="font-mono text-[15px] font-bold text-text">
                      {sec.year ?? "Year unknown"}
                    </h2>
                    <span className="micro">
                      {sec.groups.reduce((n, g) => n + g.papers.length, 0)}{" "}
                      papers
                    </span>
                  </div>
                )}
                <div className="space-y-6">
                  {sec.groups.map((g) => (
                    <div key={g.exam}>
                      <p className="micro mb-2.5">
                        {g.exam} · {g.papers.length} paper
                        {g.papers.length === 1 ? "" : "s"}
                      </p>
                      <div className="grid gap-3 md:grid-cols-2 md:gap-4 lg:grid-cols-3 xl:grid-cols-4">
                        {g.papers.map((p) => (
                          <PaperCard
                            key={p.id}
                            paper={p}
                            subjectName={subject.name}
                          />
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>

      {/* Subject AI analysis — sabse neeche (§3.2) */}
      <SubjectAiAnalysis papers={papers} />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Page root                                                           */
/* ------------------------------------------------------------------ */

export default function Papers({ subjectId = null }) {
  // Bumping the key remounts the view, re-running its data hooks (retry).
  const [retryKey, setRetryKey] = useState(0);
  const onRetry = () => setRetryKey((k) => k + 1);
  return (
    <div className="min-h-screen bg-canvas text-text">
      <Navbar />
      <main>
        {subjectId ? (
          <SubjectDetail key={retryKey} subjectId={subjectId} onRetry={onRetry} />
        ) : (
          <SubjectGrid key={retryKey} onRetry={onRetry} />
        )}
      </main>
    </div>
  );
}

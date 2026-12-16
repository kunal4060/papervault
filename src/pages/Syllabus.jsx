/**
 * PaperVault — Syllabus + Notes page (Direction A "Archive Noir").
 * 100% original. Mobile-first.
 *
 * Routes (hash router, parent wires):
 *   /syllabus            → subject list, sorted by CODE
 *   /syllabus/:subjectId → subject detail (syllabus PDF first, modules)
 *
 * Order (fixed, §3.2A): 1) Syllabus PDF card → 2) Module 1→N accordions →
 * 3) each module's notes → 4) AI % per module ("kidhar se zyada questions").
 */
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import Navbar from "../components/Navbar.jsx";
import { useSyllabus } from "../hooks/useSyllabus.js";
import { useSubjects } from "../hooks/useSubjects.js";
import {
  getSubjectDetail,
  resolveSubject,
} from "../firebase/db.js";
import {
  Button,
  Card,
  ErrorState,
  MicroLabel,
  Badge,
  Highlight,
} from "../components/atoms.jsx";
import { IcoDoc, IcoDownload, IcoEye, IcoChevron, IcoArrowLeft, IcoAlert } from "./admin/adminUi.jsx";

// ------------------------------------------------------- subject list ---
function SubjectList({ onOpen }) {
  const [q, setQ] = useState("");
  // Subjects Firestore se (useSubjects hook) — active, code-wise sorted.
  const { data: rawSubjects, loading, error, refetch } = useSubjects();
  const list = useMemo(() => {
    const query = q.trim().toLowerCase();
    return rawSubjects
      .filter(
        (s) =>
          !query ||
          (s.name ?? "").toLowerCase().includes(query) ||
          (s.code ?? "").toLowerCase().includes(query) ||
          (s.codes ?? []).some((c) => c.toLowerCase().includes(query))
      )
      .sort((a, b) => String(a.code ?? "").localeCompare(String(b.code ?? "")));
  }, [q, rawSubjects]);

  return (
    <div className="mx-auto max-w-4xl px-4 py-6 md:max-w-5xl md:py-10 lg:max-w-7xl xl:max-w-[1400px]">
      <MicroLabel className="mb-1">Vault · Course Notes</MicroLabel>
      <h1 className="font-display text-2xl font-bold md:text-[34px] md:tracking-tight">
        Syllabus & Course <Highlight soft>Notes</Highlight>
      </h1>
      <p className="mt-1 text-sm text-text-dim md:mt-2 md:text-[15px]">
        Select a subject to view official syllabi, module breakdowns, lecture notes, and topic weightage.
      </p>

      <div className="relative mt-5 md:mt-6 md:max-w-xl">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search course code or subject title… e.g. CSE3002"
          aria-label="Search subjects"
          className="min-h-[44px] w-full rounded-[10px] border border-hairline-bright bg-surface-plus px-4 font-mono text-sm text-text placeholder:font-body placeholder:text-text-dim focus:border-accent focus:outline-none"
        />
      </div>

      <div className="mt-4 grid grid-cols-1 gap-2.5 md:mt-6 lg:grid-cols-2 lg:gap-3 xl:grid-cols-3">
        {loading && (
          <p className="text-sm text-text-dim">Loading subjects…</p>
        )}
        {!loading && error && (
          <ErrorState title="Couldn't load subjects" onRetry={refetch} className="lg:col-span-2" />
        )}
        {!loading &&
          list.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => onOpen(s.id)}
              className="metallic-card flex w-full items-center gap-3 rounded-2xl p-4 text-left transition-all hover:scale-[1.01] md:gap-4 md:px-5 md:py-4"
            >
              <span className="shrink-0 rounded-lg border border-hairline-bright bg-surface-plus px-2.5 py-1 font-mono text-sm font-bold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.1)]">
                {s.code}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold text-white">
                  {s.name}
                </span>
                <span className="mt-0.5 block truncate font-mono text-[11px] text-text-dim">
                  {(s.codes ?? []).join(" · ")}
                  {s.paperCount != null
                    ? ` · ${s.paperCount} papers`
                    : ""}
                </span>
              </span>
              <IcoChevron className="h-4 w-4 -rotate-90 shrink-0 text-text-dim" />
            </button>
          ))}
        {!loading && !error && list.length === 0 && (
          <p className="rounded-[12px] border border-dashed border-hairline px-6 py-10 text-center text-sm text-text-dim lg:col-span-2">
            No matching subjects found. Check course code and try again.
          </p>
        )}
      </div>
    </div>
  );
}

// ------------------------------------------------- syllabus PDF card ---
function SyllabusPdfCard({ syllabus, code }) {
  if (!syllabus?.pdfUrl) {
    return (
      <div className="flex items-center gap-3 rounded-[12px] border border-dashed border-hairline bg-surface px-4 py-5">
        <IcoAlert className="h-5 w-5 shrink-0 text-text-dim" />
        <p className="text-sm text-text-dim">
          Official syllabus document has not yet been uploaded for this course.
        </p>
      </div>
    );
  }
  return (
    <Card className="flex items-center gap-4 p-4 md:p-5">
      <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[10px] bg-accent/10 text-accent">
        <IcoDoc className="h-6 w-6" />
      </div>
      <div className="min-w-0 flex-1">
        <MicroLabel>Official syllabus</MicroLabel>
        <p className="mt-0.5 truncate font-mono text-sm font-semibold text-text">
          {code}_syllabus.pdf
        </p>
        <p className="text-xs text-text-dim">
          Admin-verified · Updated{" "}
          {syllabus.updatedAt
            ? new Date(syllabus.updatedAt).toLocaleDateString("en-IN", {
                month: "short",
                year: "numeric",
              })
            : "—"}
        </p>
      </div>
      <a
        href={syllabus.pdfUrl}
        download
        aria-label="Download syllabus PDF"
        className="inline-flex min-h-[44px] shrink-0 items-center gap-2 rounded-[10px] bg-accent px-4 text-sm font-semibold text-[#0C0D10] transition-colors hover:bg-white"
      >
        <IcoDownload className="h-4 w-4" />
        <span className="hidden sm:inline">Download</span>
      </a>
    </Card>
  );
}

// ----------------------------------------------------------- note row ---
function NoteRow({ note }) {
  return (
    <div className="flex items-center gap-3 rounded-[10px] border border-hairline bg-canvas px-3.5 py-3">
      <IcoDoc className="h-5 w-5 shrink-0 text-text-dim" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold text-text">{note.title}</p>
        <p className="mt-0.5 flex items-center gap-2 text-xs text-text-dim">
          <span className="font-mono tabular-nums">{note.pages} pages</span>
          {note.verified && <Badge tone="moss">Verified</Badge>}
        </p>
      </div>
      <div className="flex shrink-0 gap-2">
        <a
          href={note.fileUrl}
          target="_blank"
          rel="noreferrer"
          aria-label={`Preview ${note.title}`}
          className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[10px] border border-hairline text-text transition-colors hover:border-text-dim hover:bg-surface-plus"
        >
          <IcoEye className="h-4 w-4" />
        </a>
        <a
          href={note.fileUrl}
          download
          aria-label={`Download ${note.title}`}
          className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[10px] bg-accent text-[#0C0D10] transition-colors hover:bg-white"
        >
          <IcoDownload className="h-4 w-4" />
        </a>
      </div>
    </div>
  );
}

// -------------------------------------------------------- module card ---
function ModuleCard({ module, notes, aiPct, open, onToggle }) {
  return (
    <div className="overflow-hidden rounded-[12px] border border-hairline bg-surface">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex w-full items-center gap-3 px-4 py-4 text-left transition-colors hover:bg-surface-plus md:px-5"
      >
        <span className="shrink-0 rounded-[6px] bg-surface-plus px-2 py-1 font-mono text-xs font-bold text-accent">
          M{module.number}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold text-text">
            {module.title}
          </span>
          {typeof aiPct === "number" && (
            <span className="mt-0.5 block font-mono text-[11px] font-semibold text-accent">
              {aiPct}% questions
            </span>
          )}
        </span>
        <IcoChevron open={open} className="h-4 w-4 shrink-0 text-text-dim" />
      </button>

      {open && (
        <div className="border-t border-hairline px-4 py-4">
          {/* AI % div-bar */}
          {typeof aiPct === "number" ? (
            <div className="mb-4">
              <div className="flex items-baseline justify-between">
                <MicroLabel>AI analysis · past papers</MicroLabel>
                <span className="font-display text-lg font-bold text-accent tabular-nums">
                  {aiPct}%
                </span>
              </div>
              <div
                className="mt-2 h-2 w-full overflow-hidden rounded-full bg-surface-plus"
                role="img"
                aria-label={`Approximately ${aiPct} percent of historical exam questions from this module`}
              >
                <div
                  className="h-full rounded-full bg-accent"
                  style={{ width: `${Math.min(100, Math.max(0, aiPct))}%` }}
                />
              </div>
              <p className="mt-1.5 text-xs text-text-dim">
                Historical examination <span className="hl-soft">average</span> — percentage of paper weightage sourced from this module.
              </p>
            </div>
          ) : (
            <p className="mb-4 text-xs text-text-dim">
              AI topic analysis is not currently available for this module.
            </p>
          )}

          {/* topics */}
          <MicroLabel>Topics</MicroLabel>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {(module.topics ?? []).map((t) => (
              <span
                key={t}
                className="rounded-full border border-hairline px-2.5 py-1 text-xs text-text-dim"
              >
                {t}
              </span>
            ))}
          </div>

          {/* notes */}
          <MicroLabel className="mt-4">
            Notes ({notes.length})
          </MicroLabel>
          <div className="mt-2 space-y-2">
            {notes.length > 0 ? (
              notes.map((n) => <NoteRow key={n.id} note={n} />)
            ) : (
              <p className="rounded-[10px] border border-dashed border-hairline px-4 py-4 text-center text-xs text-text-dim">
                No lecture notes currently uploaded for this module.
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------- subject detail ---
function SubjectDetail({ subjectId, onBack }) {
  // Subject Firestore se — doc id YA course code dono chalte hain
  // (resolveSubject; inactive = not found).
  const [subject, setSubject] = useState(null);
  const [subjectLoading, setSubjectLoading] = useState(true);
  const [resolvedId, setResolvedId] = useState(null);
  const [subjectError, setSubjectError] = useState(false);
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    let cancelled = false;
    setSubjectError(false);
    setSubjectLoading(true);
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
  }, [subjectId, nonce]);

  // Syllabus + notes: useSyllabus hook (Firestore-backed) — resolved doc id se.
  const { syllabus, notes, loading: sylLoading, error: sylError, refetch: refetchSyllabus } = useSyllabus(resolvedId);
  const [openModule, setOpenModule] = useState(1);

  // notes grouped by module (from the hook — firebase-backed)
  const notesByModule = useMemo(() => {
    const map = {};
    for (const n of notes) {
      (map[n.syllabusModule] ??= []).push(n);
    }
    return map;
  }, [notes]);

  // AI % per module: aggregate of papers' analyses (Firestore getSubjectDetail).
  const [aiByModule, setAiByModule] = useState({});
  useEffect(() => {
    let cancelled = false;
    if (!resolvedId) return;
    getSubjectDetail(resolvedId)
      .then((detail) => {
        if (cancelled) return;
        const map = {};
        for (const t of detail?.aggregateTopics ?? []) {
          map[t.module] = t.avgPercentage;
        }
        setAiByModule(map);
      })
      .catch(() => {
        /* AI % fail → modules still render, section hides gracefully */
      });
    return () => {
      cancelled = true;
    };
  }, [subjectId, resolvedId]);

  const loading = subjectLoading || sylLoading;

  if (!loading && subjectError) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-10 text-center">
        <ErrorState title="Couldn't load this subject" onRetry={() => setNonce((n) => n + 1)} />
        <Button variant="secondary" className="mt-4" onClick={onBack}>
          Subjects
        </Button>
      </div>
    );
  }

  if (!loading && !subject) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-10 text-center">
        <p className="text-text-dim">Subject record not found.</p>
        <Button variant="secondary" className="mt-4" onClick={onBack}>
          Subjects
        </Button>
      </div>
    );
  }

  const modules = syllabus?.modules ?? [];

  return (
    <div className="mx-auto max-w-4xl px-4 py-6 md:max-w-5xl md:py-10 lg:max-w-7xl xl:max-w-[1400px]">
      <button
        type="button"
        onClick={onBack}
        className="mb-4 inline-flex min-h-[44px] items-center gap-2 text-sm font-medium text-text-dim hover:text-text md:mb-6"
      >
        <IcoArrowLeft className="h-4 w-4" />
        Subjects
      </button>

      {loading ? (
        <div className="space-y-3" role="status" aria-label="Loading syllabus">
          {[1, 2, 3].map((i) => (
            <div
              key={i}
              className="h-20 animate-pulse rounded-[12px] border border-hairline bg-surface"
            />
          ))}
        </div>
      ) : sylError ? (
        <ErrorState title="Couldn't load syllabus & notes" onRetry={refetchSyllabus} />
      ) : (
        <div className="lg:grid lg:grid-cols-[320px_minmax(0,1fr)] lg:items-start lg:gap-10 xl:grid-cols-[360px_minmax(0,1fr)]">
          {/* Left — sticky subject identity + syllabus PDF (desktop) */}
          <div className="lg:sticky lg:top-24">
            <div className="mb-5 lg:mb-6">
              <span className="inline-block rounded-[6px] border border-accent/40 bg-accent/10 px-2.5 py-1 font-mono text-sm font-bold text-accent">
                {subject.code}
              </span>
              <h1 className="mt-2 font-display text-2xl font-bold md:text-[32px] md:leading-tight md:tracking-tight">
                {subject.name}
              </h1>
              <p className="mt-1 font-mono text-xs text-text-dim md:mt-2">
                {(subject.codes ?? []).join(" · ")} · Sem {subject.semester} ·{" "}
                {subject.program}
              </p>
            </div>

            {/* 1 — syllabus PDF FIRST */}
            <SyllabusPdfCard syllabus={syllabus} code={subject.code} />
          </div>

          {/* 2 — modules */}
          <div className="mt-6 min-w-0 space-y-3 lg:mt-0">
            <h2 className="font-display text-lg font-bold md:text-xl">
              Modules <span className="text-text-dim">({modules.length})</span>
            </h2>
            {modules.length === 0 && (
              <p className="rounded-[12px] border border-dashed border-hairline px-6 py-10 text-center text-sm text-text-dim">
                Syllabus modules have not yet been indexed for this subject.
              </p>
            )}
            {modules.map((m) => (
              <ModuleCard
                key={m.number}
                module={m}
                notes={notesByModule[m.number] ?? []}
                aiPct={aiByModule[m.number]}
                open={openModule === m.number}
                onToggle={() =>
                  setOpenModule((cur) => (cur === m.number ? null : m.number))
                }
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ page ---
export default function Syllabus({ subjectId }) {
  const navigate = useNavigate();
  // subjectId seedha URL se aata hai (App.jsx) — koi local state nahi.
  // SubjectList click → hash change → App re-render → naya subjectId.
  const openSubject = (id) => {
    navigate(`/syllabus/${id}`);
  };

  return (
    <div className="min-h-screen bg-canvas text-text">
      <Navbar />
      <main id="main">
      {subjectId ? (
        <SubjectDetail
          subjectId={subjectId}
          onBack={() => {
            navigate("/syllabus");
          }}
        />
      ) : (
        <SubjectList onOpen={openSubject} />
      )}
      </main>
    </div>
  );
}

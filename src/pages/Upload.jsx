/**
 * Upload.jsx — PaperVault paper upload page (Worker B).
 * Route: /upload (hash: #upload) — login REQUIRED.
 *
 * Login-gated form (DETAILED_PLAN §3.5): searchable subject dropdown WITH
 * course codes, exam-type radio chips (CAT-1 / CAT-2 / FAT / Lab FAT), year
 * select, slot input with suggestions, optional faculty, drag-drop PDF zone
 * (PDF only, ≤25MB).
 *
 * Submit → animated pipeline (Hash → Metadata → Similarity (local text
 * compare) → AI verdict (Gemini only if doubtful, AI mode only), §4 flow)
 * via checkDuplicate (src/ai/duplicateCheck.js). 3 outcomes:
 *   ✅ unique  → PENDING_REVIEW "review me bheja" + My Uploads link
 *   ❌ duplicate → DUPLICATE_EXACT / DUPLICATE_SIMILAR + existing paper link
 *   ⚠️ error   → BACKEND_PLAN §7 error codes + retry
 *
 * Live data: subjects + approved papers from Firestore, PDF upload to
 * Cloudinary (free tier), upload record via createUpload() — status:
 * "ai_approved" (AI mode + Gemini ran + unique, still needs admin
 * confirm), "pending" (manual mode, AI unavailable, or AI not needed);
 * duplicate ⇒ blocked in UI, no record created.
 * Design: Direction A "Archive Noir" (DESIGN.md v2). 100% original.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../hooks/useAuth.js";
import { getSubjects, getPapers, createUpload, getModerationMode } from "../firebase/db.js";
import { uploadPaperPDF } from "../lib/cloudinary.js"; // Cloudinary (free tier) — was firebase/storage.js
import { checkDuplicate } from "../ai/duplicateCheck.js";
import { sha256Hex } from "../utils/fileHash.js";
import { buildPaperFileName } from "../utils/fileName.js";
import { pdfFileError, validatePdfFile } from "../utils/validatePdf.js";
import Icon from "../components/Icon.jsx";
import Navbar from "../components/Navbar.jsx";
import {
  Button,
  Card,
  EXAM_TYPES,
  ExamChips,
  FieldLabel,
  Input,
  Select,
  ProgressSteps,
  LoginGate,
  OutcomeIcon,
} from "../components/atoms.jsx";
import { consumeReuploadDraft } from "./reuploadDraft.js";

const CURRENT_YEAR = new Date().getFullYear();
const YEARS = Array.from({ length: CURRENT_YEAR - 2019 }, (_, i) => CURRENT_YEAR - i);
const SLOT_SUGGESTIONS = ["A1", "B2", "C1", "D2", "E1", "F1", "G1", "G2"];

const PIPE_STEPS = [
  { key: "hash", label: "File Hash", desc: "SHA-256 exact bitwise duplicate check" },
  { key: "metadata", label: "Metadata Matching", desc: "Subject, exam type, year & slot verification" },
  { key: "similarity", label: "Similarity Scan", desc: "Local text comparison against existing archive documents" },
  { key: "verdict", label: "AI Verification", desc: "Gemini verdict only when similarity is doubtful (AI mode)" },
];

/* ------------------------- Subject code combobox ------------------------- */

/** One flat option per course code: "CSE3002 — Artificial Intelligence". */
function codeOptions(list) {
  const out = [];
  for (const s of list || []) {
    const codes = (s.codes && s.codes.length ? s.codes : [s.code]).filter(Boolean);
    for (const c of codes) out.push({ code: c, subject: s });
  }
  return out.sort((a, b) => a.code.localeCompare(b.code));
}

function SubjectCombobox({ value, onChange, error, options, loading }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const wrapRef = useRef(null);
  const all = useMemo(() => codeOptions(options), [options]);

  const selected = all.find((o) => o.code === value) || null;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return all;
    return all.filter(
      (o) =>
        o.code.toLowerCase().includes(q) ||
        o.subject.name.toLowerCase().includes(q)
    );
  }, [all, query]);

  // click-outside to close
  useEffect(() => {
    if (!open) return;
    const onDoc = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open ]);

  return (
    <div ref={wrapRef} className="relative">
      <button
        type="button"
        onClick={() => {
          setQuery("");
          setOpen(!open);
        }}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={selected ? `Subject (course code): ${selected.code} ${selected.subject.name}` : "Subject (course code)"}
        className={`flex min-h-[44px] w-full items-center justify-between gap-2 rounded-[10px] border bg-canvas px-3.5 text-sm transition-colors focus:outline-none ${
          error ? "border-brick/60" : "border-hairline-bright focus:border-accent-dim"
        }`}
      >
        {selected ? (
          <span className="flex min-w-0 items-baseline gap-2">
            <span className="font-mono font-semibold text-accent">{selected.code}</span>
            <span className="truncate text-text-dim">{selected.subject.name}</span>
          </span>
        ) : (
          <span className="text-text-dim">Search course code or subject…</span>
        )}
        <Icon name="chevR" size={16} className="rotate-90 text-text-dim" />
      </button>

      {open && (
        <div className="absolute inset-x-0 top-full z-30 mt-1.5 overflow-hidden rounded-[10px] border border-hairline bg-surface shadow-2xl">
          <div className="border-b border-hairline p-2">
            <Input
              ref={(el) => {
                if (el && window.matchMedia?.("(pointer: fine)").matches) el.focus();
              }}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="e.g., CSE3002 or Artificial Intelligence…"
              aria-label="Subject search"
              onKeyDown={(e) => e.key === "Escape" && setOpen(false)}
            />
          </div>
          <ul role="listbox" className="max-h-60 overflow-y-auto p-1.5">
            {loading && (
              <li className="px-3 py-6 text-center text-sm text-text-dim">
                Loading subjects…
              </li>
            )}
            {!loading && filtered.length === 0 && (
              <li className="px-3 py-6 text-center text-sm text-text-dim">
                No subjects found. Try another code or keyword.
              </li>
            )}
            {filtered.map((o) => (
              <li key={o.code}>
                <button
                  type="button"
                  role="option"
                  aria-selected={o.code === value}
                  onClick={() => {
                    onChange(o.code);
                    setOpen(false);
                  }}
                  className={`flex w-full items-baseline gap-2 rounded-lg px-3 py-2.5 text-left text-sm transition-colors hover:bg-surface-plus ${
                    o.code === value ? "bg-accent/10" : ""
                  }`}
                >
                  <span className="shrink-0 font-mono font-semibold text-accent">
                    {o.code}
                  </span>
                  <span className="truncate text-text">{o.subject.name}</span>
                  <span className="ml-auto hidden shrink-0 text-xs text-text-dim sm:inline">
                    {o.subject.program}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/* ------------------------------ Dropzone -------------------------------- */

function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function Dropzone({ file, onFile, onClear, error }) {
  const [drag, setDrag] = useState(false);
  const inputRef = useRef(null);

  return (
    <div>
      {!file ? (
        <button
          type="button"
          aria-label="Choose PDF file"
          onClick={() => inputRef.current?.click()}
          onDragOver={(e) => {
            e.preventDefault();
            setDrag(true);
          }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDrag(false);
            if (e.dataTransfer.files?.[0]) onFile(e.dataTransfer.files[0]);
          }}
          className={`metallic-card flex w-full flex-col items-center justify-center gap-2.5 rounded-2xl border border-dashed px-6 py-10 text-center transition-all lg:py-14 ${
            drag ? "border-white bg-white/5" : "border-hairline hover:border-hairline-bright"
          }`}
        >
          <span className={`flex h-12 w-12 items-center justify-center rounded-xl border ${drag ? "border-white bg-white/10 text-white" : "border-hairline bg-surface-plus text-text-dim"}`}>
            <Icon name="upload" size={20} />
          </span>
          <span className="text-sm font-semibold text-white">
            Drag & drop PDF here, or <span className="underline underline-offset-4 decoration-white/40">browse files</span>
          </span>
          <span className="text-xs text-text-dim">
            PDF files only · Maximum 25MB
          </span>
        </button>
      ) : (
        <div className="metallic-card flex items-center gap-3 rounded-2xl p-4">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-hairline-bright bg-surface-plus text-white">
            <Icon name="file" size={20} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate font-mono text-sm font-semibold text-white">{file.name}</p>
            <p className="text-xs text-text-dim">{formatSize(file.size)} · PDF</p>
          </div>
          <button
            type="button"
            onClick={onClear}
            aria-label="Remove file"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-text-dim hover:bg-surface-plus hover:text-text"
          >
            <Icon name="close" size={16} />
          </button>
        </div>
      )}
      <input
        ref={inputRef}
        type="file"
        accept=".pdf,application/pdf"
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.[0]) onFile(e.target.files[0]);
          e.target.value = "";
        }}
      />
      {error && (
        <p className="mt-1.5 flex items-center gap-1 text-xs font-medium text-brick">
          <Icon name="close" size={12} />
          {error}
        </p>
      )}
    </div>
  );
}

/* --------------------------------- Page ---------------------------------- */

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export default function Upload() {
  const navigate = useNavigate();
  const { user, loading, signIn, authError } = useAuth();

  const [code, setCode] = useState("");
  const [examType, setExamType] = useState("");
  const [year, setYear] = useState("");
  const [slot, setSlot] = useState("");
  const [faculty, setFaculty] = useState("");
  const [file, setFile] = useState(null);
  const [errors, setErrors] = useState({});
  const [reuploadNote, setReuploadNote] = useState(false);

  // pipeline state: "form" | "checking" | "success" | "duplicate" | "error"
  const [phase, setPhase] = useState("form");
  const [step, setStep] = useState(-1);
  const [verdict, setVerdict] = useState(null); // DuplicateCheckResponse
  const [autoName, setAutoName] = useState("");
  const [aiApproved, setAiApproved] = useState(false); // true when AI ran the check and found it unique
  const [fail, setFail] = useState(null); // { code, message }
  const runIdRef = useRef(0); // generation; bumped on start AND on cancel
  const abortRef = useRef(null); // AbortController of the current run
  const inFlightRef = useRef(false);

  // live subjects from Firestore
  const [subjectsList, setSubjectsList] = useState([]);
  const [subjectsLoading, setSubjectsLoading] = useState(true);

  useEffect(() => {
    let cancelledLoad = false;
    (async () => {
      try {
        const subs = await getSubjects();
        if (!cancelledLoad) setSubjectsList(subs);
      } catch (err) {
        console.error("[Upload] subjects load failed:", err);
      } finally {
        if (!cancelledLoad) setSubjectsLoading(false);
      }
    })();
    return () => {
      cancelledLoad = true;
    };
  }, []);

  // re-upload draft (from MyUploads "Re-upload")
  useEffect(() => {
    const draft = consumeReuploadDraft();
    if (draft) {
      setCode(draft.code || "");
      setExamType(draft.examType || "");
      setYear(draft.year ? String(draft.year) : "");
      setSlot(draft.slot || "");
      setFaculty(draft.faculty || "");
      setReuploadNote(true);
    }
  }, []);

  useEffect(() => () => {
    runIdRef.current += 1;
    abortRef.current?.abort();
  }, []);

  const selectedSubject = useMemo(() => {
    if (!code) return null;
    return (
      subjectsList.find((s) => {
        const codes = (s.codes && s.codes.length ? s.codes : [s.code]).filter(Boolean);
        return codes.includes(code);
      }) || null
    );
  }, [code, subjectsList]);

  /* ------------------------------- validation ------------------------------ */
  function validate(nextFile = file) {
    const e = {};
    if (!code) e.code = "Please select a subject.";
    else if (
      !subjectsList.some((s) => {
        const codes = (s.codes && s.codes.length ? s.codes : [s.code]).filter(Boolean);
        return codes.includes(code);
      })
    )
      e.code = "Course code not found in archive registry.";
    if (!EXAM_TYPES.includes(examType)) e.examType = "Please select an exam type.";
    if (!YEARS.includes(Number(year))) e.year = "Please select an academic year.";
    const slotClean = slot.trim().toUpperCase();
    if (!/^[A-Z]{1,3}\d{1,2}(\+[A-Z]{1,3}\d{1,2})?$/.test(slotClean) || slotClean.length > 8)
      e.slot = "Enter a valid slot (e.g., F1 or A1+TA1).";
    if (faculty.trim().length > 80) e.faculty = "Faculty name is too long (max 80 characters).";
    const fileErr = pdfFileError(nextFile);
    if (fileErr) e.file = fileErr;
    setErrors(e);
    return Object.keys(e).length === 0;
  }

  function handleFile(f) {
    const err = pdfFileError(f);
    if (err) {
      setFile(null);
      setErrors((p) => ({ ...p, file: err }));
      return;
    }
    setFile(f);
    setErrors((p) => ({ ...p, file: undefined }));
  }

  /* -------------------------------- pipeline ------------------------------- */
  async function runCheck() {
    if (inFlightRef.current) return; // double-submit guard (synchronous)
    if (!validate()) return;
    if (!selectedSubject) return; // validate() already flagged it
    inFlightRef.current = true;
    const runId = ++runIdRef.current;
    const controller = new AbortController();
    abortRef.current = controller;
    const isCurrent = () =>
      runId === runIdRef.current && !controller.signal.aborted;
    try {
      // Full PDF check (type/size + magic bytes) — covers any path that
      // bypassed handleFile, e.g. a re-upload draft.
      const fileErr = await validatePdfFile(file);
      if (fileErr) {
        if (!isCurrent()) return;
        setErrors((p) => ({ ...p, file: fileErr }));
        return;
      }
      if (!isCurrent()) return;
      setPhase("checking");
      setStep(-1);
      setVerdict(null);
      setFail(null);

      try {
        // Step 0 — Hash (§4 step 2: SHA-256, free, instant)
        setStep(0);
        await sleep(450);
        const fileHash = await sha256Hex(file);
        if (!isCurrent()) return;

        // Step 1 — Metadata (§4 step 3: text sample)
        setStep(1);
        await sleep(450);
        const { extractText } = await import("../utils/pdfText.js")
          .catch(() => ({ extractText: async () => "" })); // chunk fail = no text, same as extraction fail
        if (!isCurrent()) return;
        const textSample = await extractText(file, 2000);
        if (!isCurrent()) return;

        // Step 2 — Similarity (local text compare; simulated beat)
        setStep(2);
        await sleep(450);
        if (!isCurrent()) return;

        // Step 3 — AI verdict (checkDuplicate: hash → metadata/name →
        // local similarity → Gemini only if doubtful and AI mode on)
        setStep(3);
        const approved = await getPapers(selectedSubject.id);
        if (!isCurrent()) return;
        const existingPapers = approved.map((p) => ({
          id: p.id,
          fileHash: p.fileHash,
          fileName: p.fileName,
          textSample: p.textSample,
          subjectId: p.subjectId,
          examType: p.examType,
          year: p.year,
          slot: p.slot,
          title: p.title || `${p.subjectCode || ""} ${p.examType} ${p.year} (${p.slot})`,
        }));

        const slotClean = slot.trim().toUpperCase();
        const name = buildPaperFileName(code, examType, year, slotClean);

        // Moderation mode is read fresh at submit; anything but explicit
        // "ai" (missing doc / read error / manual) fails closed to manual.
        const { mode: moderationMode } = await getModerationMode();
        if (!isCurrent()) return;
        const aiEnabled = moderationMode === "ai";

        const res = await checkDuplicate({
          fileHash,
          fileName: name,
          subjectId: selectedSubject.id,
          examType,
          year: Number(year),
          slot: slotClean,
          textSample,
          aiEnabled,
          signal: controller.signal,
          existingPapers,
        });
        if (!isCurrent()) return;

        setVerdict(res);
        // AI-approved only when admin enabled AI mode AND AI actually ran
        // and cleared it. This one boolean drives UI + stored status/flag.
        const isAiApproved = aiEnabled && res.aiChecked === true && !res.isDuplicate;
        setAiApproved(isAiApproved);
        setAutoName(name);

        if (res.isDuplicate) {
          setPhase("duplicate");
        } else {
          // Unique → upload PDF to Cloudinary, then record for review (§7)
          try {
            const { url: fileUrl, path: filePath } = await uploadPaperPDF(file, code, name, {
              signal: controller.signal,
            });
            if (!isCurrent()) return; // ignore late completion; no record
            await createUpload({
              userId: user.uid,
              uploaderName: user.displayName ?? user.email ?? "Student",
              fileName: name,
              filePath,
              subjectId: selectedSubject.id,
              subjectCode: code,
              examType,
              year: Number(year),
              slot: slotClean,
              faculty: faculty.trim(),
              fileHash,
              fileUrl,
              fileSize: file.size,
              textSample,
              status: isAiApproved ? "ai_approved" : "pending",
              aiApproved: isAiApproved,
              moderationMode,
              aiVerdict: {
                isDuplicate: res.isDuplicate,
                reason: res.reason,
                aiChecked: res.aiChecked === true,
              },
            });
            if (!isCurrent()) return; // cancelled mid-write: don't hijack UI
          } catch (upErr) {
            if (!isCurrent() || upErr?.name === "AbortError") return;
            console.error("[Upload] storage/createUpload failed:", upErr);
            setFail({
              code: "UPLOAD_FAILED",
              message:
                "Document is unique, but storage upload failed. Please check your network connection and retry.",
            });
            setPhase("error");
            return;
          }
          setPhase("success");
        }
      } catch (err) {
        if (!isCurrent() || err?.name === "AbortError") return;
        console.error("[Upload] check failed:", err);
        setFail({
          code: "CHECK_FAILED",
          message:
            "An error occurred during duplicate verification. Please check your connection and retry.",
        });
        setPhase("error");
      }
    } finally {
      if (runId === runIdRef.current) {
        // A stale (cancelled/superseded) run must not clear the live
        // run's guard.
        inFlightRef.current = false;
        abortRef.current = null;
      }
    }
  }

  function cancelUpload() {
    runIdRef.current += 1; // stale-ifies the in-flight run forever; a
    // later resubmit gets a NEW generation and cannot revive it
    abortRef.current?.abort(); // actually stops the Cloudinary/Gemini fetch
    abortRef.current = null;
    inFlightRef.current = false; // safe to resubmit immediately: old run
    // is generation-stale + aborted + deduped by createUpload
    setPhase("form");
    setStep(-1);
    setVerdict(null);
    setFail(null);
    setAiApproved(false);
    setAutoName("");
  }

  function resetForm() {
    setCode("");
    setExamType("");
    setYear("");
    setSlot("");
    setFaculty("");
    setFile(null);
    setErrors({});
    setReuploadNote(false);
    setPhase("form");
    setStep(-1);
    setVerdict(null);
    setAutoName("");
    setAiApproved(false);
    setFail(null);
  }

  /* --------------------------------- render --------------------------------- */
  if (loading) {
    return (
      <div className="min-h-screen bg-canvas text-text">
        <Navbar />
        <div className="mx-auto max-w-2xl px-4 py-20 text-center">
          <span className="mx-auto block h-8 w-8 animate-spin rounded-full border-2 border-hairline border-t-accent" />
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen bg-canvas text-text">
        <Navbar />
        <LoginGate onSignIn={signIn} actionText="to upload question papers" error={authError} />
      </div>
    );
  }

  const errorCodeOf = (v) => {
    if (!v) return "DUPLICATE_SIMILAR";
    if (/exact file/i.test(v.reason)) return "DUPLICATE_EXACT";
    if (/similar|duplicate/i.test(v.reason)) return "DUPLICATE_SIMILAR";
    return "DUPLICATE_SIMILAR";
  };

  return (
    <div className="min-h-screen bg-canvas text-text">
      <Navbar />
    <main id="main" className="mx-auto max-w-2xl px-4 pb-16 pt-8 lg:max-w-5xl lg:pt-10">
      {/* header */}
      <div className="mb-6 lg:mb-8">
        <p className="micro mb-2">Contribute</p>
        <h1 className="font-display text-3xl font-bold tracking-tight text-text lg:text-4xl">
          Contribute to the <span className="hl-soft">Vault</span>
        </h1>
        <p className="mt-2 max-w-xl text-sm text-text-dim lg:text-[15px]">
          Uploaded papers undergo automated <span className="font-semibold text-text">duplicate detection</span> before being reviewed and published.
        </p>
      </div>

      {phase === "form" && (
        <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_300px] lg:items-start lg:gap-8">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            runCheck();
          }}
          className="min-w-0 space-y-5"
        >
          {reuploadNote && (
            <div className="flex items-start gap-2.5 rounded-[12px] border border-accent-dim bg-accent/5 px-4 py-3">
              <Icon name="upload" size={16} className="mt-0.5 shrink-0 text-accent" />
              <p className="text-xs text-text-dim">
                <span className="font-semibold text-text">Re-upload mode:</span> Previous submission details pre-filled. Please select the revised PDF document.
              </p>
            </div>
          )}

          <FieldLabel label="Subject (course code)" error={errors.code}>
            <SubjectCombobox
              value={code}
              onChange={(c) => { setCode(c); setErrors((p) => ({ ...p, code: undefined })); }}
              error={errors.code}
              options={subjectsList}
              loading={subjectsLoading}
            />
          </FieldLabel>

          <FieldLabel label="Exam type" error={errors.examType}>
            <ExamChips value={examType} onChange={(t) => { setExamType(t); setErrors((p) => ({ ...p, examType: undefined })); }} />
          </FieldLabel>

          <div className="grid grid-cols-2 gap-3 sm:gap-4">
            <FieldLabel label="Year" htmlFor="upload-year" error={errors.year}>
              <Select
                id="upload-year"
                value={year}
                onChange={(e) => { setYear(e.target.value); setErrors((p) => ({ ...p, year: undefined })); }}
              >
                <option value="">Select…</option>
                {YEARS.map((y) => (
                  <option key={y} value={y}>{y}</option>
                ))}
              </Select>
            </FieldLabel>
            <FieldLabel label="Slot" htmlFor="upload-slot" hint="e.g. F1, B2 — as indicated on schedule" error={errors.slot}>
              <Input
                id="upload-slot"
                list="slot-suggestions"
                value={slot}
                onChange={(e) => { setSlot(e.target.value); setErrors((p) => ({ ...p, slot: undefined })); }}
                placeholder="F1"
                maxLength={8}
                className="font-mono uppercase"
              />
              <datalist id="slot-suggestions">
                {SLOT_SUGGESTIONS.map((s) => (
                  <option key={s} value={s} />
                ))}
              </datalist>
            </FieldLabel>
          </div>

          <FieldLabel label="Faculty (optional)" htmlFor="upload-faculty" error={errors.faculty}>
            <Input
              id="upload-faculty"
              value={faculty}
              onChange={(e) => { setFaculty(e.target.value); setErrors((p) => ({ ...p, faculty: undefined })); }}
              placeholder="e.g. Dr. Rajesh Kumar"
              maxLength={80}
            />
          </FieldLabel>

          <div>
            <span className="micro mb-2 block" aria-hidden="true">PDF file</span>
            <Dropzone file={file} onFile={handleFile} onClear={() => setFile(null)} error={errors.file} />
          </div>

          <Button type="submit" className="w-full">
            <Icon name="spark" size={16} />
            Verify Document & Submit
          </Button>
          <p className="text-center text-xs text-text-dim lg:text-left">
            Pipeline order: Hash verification → Metadata match → Similarity scan → AI verification. Fast & automated.
          </p>
        </form>

        {/* desktop sidebar — how the check works + tips */}
        <aside className="hidden lg:sticky lg:top-24 lg:block">
          <Card className="p-5">
            <p className="micro mb-4">Verification Pipeline</p>
            <ol className="space-y-4">
              {PIPE_STEPS.map((s, i) => (
                <li key={s.key} className="flex gap-3">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-hairline bg-canvas font-mono text-[11px] font-bold text-accent">
                    {i + 1}
                  </span>
                  <div className="min-w-0">
                    <p className="text-[13px] font-semibold text-text">{s.label}</p>
                    <p className="mt-0.5 text-xs leading-relaxed text-text-dim">{s.desc}</p>
                  </div>
                </li>
              ))}
            </ol>
          </Card>
          <Card className="mt-4 p-5">
            <p className="micro mb-2">Academic Standard</p>
            <p className="text-xs leading-relaxed text-text-dim">
              Upload clear, high-resolution scans for rapid indexing and text extraction.
              Canonical filename format:{" "}
              <span className="font-mono text-text-dim">CSE3002-CAT2-2025-F1.pdf</span>
            </p>
          </Card>
        </aside>
        </div>
      )}

      {/* ------------------------------ checking ------------------------------ */}
      {phase === "checking" && (
        <Card className="p-6">
          <div className="mb-5">
            <p className="micro mb-2">Automated Verification</p>
            <h2 className="font-display text-lg font-bold text-text">
              Verifying document authenticity…
            </h2>
            <p className="mt-1 font-mono text-xs text-text-dim">
              {file?.name}
            </p>
          </div>
          <ProgressSteps steps={PIPE_STEPS} current={step} state="running" />
          <Button variant="secondary" className="mt-4 w-full" onClick={cancelUpload}>
            Cancel
          </Button>
        </Card>
      )}

      {/* ------------------------------ success ------------------------------ */}
      {phase === "success" && (
        <Card className="p-8 text-center">
          <OutcomeIcon tone="success">
            <Icon name="check" size={26} />
          </OutcomeIcon>
          <h2 className="font-display text-xl font-bold text-text">
            {aiApproved ? "AI Approved — Queued for Publishing" : "Unique Document — Queued for Review"}
          </h2>
          <p className="mt-2 text-sm text-text-dim">
            {aiApproved
              ? "Automated verification confirmed uniqueness and auto-approved this document. A moderator will finalize publishing."
              : "Your document is queued for moderator verification and will be published once approved."}
            <span className="mt-2 block font-mono text-xs text-text-dim">status: {aiApproved ? "AI_APPROVED" : "PENDING_REVIEW"}</span>
          </p>
          <div className="mt-5 rounded-[10px] border border-hairline bg-canvas px-4 py-3">
            <p className="micro mb-1">Canonical Filename</p>
            <p className="truncate font-mono text-sm font-semibold text-accent">{autoName}</p>
          </div>
          <div className="mt-6 flex flex-col gap-2.5 sm:flex-row">
            <Button className="flex-1" onClick={() => navigate("/my-uploads")}>
              <Icon name="clock" size={16} />
              View My Uploads
            </Button>
            <Button variant="secondary" className="flex-1" onClick={resetForm}>
              Upload Another Paper
            </Button>
          </div>
        </Card>
      )}

      {/* ------------------------------ duplicate ------------------------------ */}
      {phase === "duplicate" && verdict && (
        <Card className="p-8 text-center">
          <OutcomeIcon tone="danger">
            <Icon name="close" size={26} />
          </OutcomeIcon>
          <h2 className="font-display text-xl font-bold text-text">
            Duplicate Detected
          </h2>
          <p className="mt-2 text-sm text-text-dim">{verdict.reason}</p>
          <p className="mt-1 font-mono text-xs text-text-dim">
            code: {errorCodeOf(verdict)}
          </p>
          {verdict.duplicateOf && (
            <div className="mt-5 rounded-[10px] border border-brick/30 bg-brick/5 px-4 py-3.5 text-left">
              <p className="micro mb-1.5">Existing Archived Document</p>
              <p className="font-mono text-sm font-semibold text-text">
                {verdict.duplicateTitle}
              </p>
              <button
                type="button"
                onClick={() => navigate(`/paper/${verdict.duplicateOf}`)}
                className="mt-2 inline-flex min-h-[44px] items-center gap-1.5 text-sm font-semibold text-accent"
              >
                <Icon name="eye" size={16} />
                View Existing Paper
                <Icon name="chevR" size={14} />
              </button>
            </div>
          )}
          <div className="mt-6 flex flex-col gap-2.5 sm:flex-row">
            <Button variant="secondary" className="flex-1" onClick={resetForm}>
              Return to Form
            </Button>
            <Button className="flex-1" onClick={() => navigate("/my-uploads")}>
              My Uploads
            </Button>
          </div>
        </Card>
      )}

      {/* -------------------------------- error -------------------------------- */}
      {phase === "error" && fail && (
        <Card className="p-8 text-center">
          <OutcomeIcon tone="info">
            <Icon name="close" size={26} />
          </OutcomeIcon>
          <h2 className="font-display text-xl font-bold text-text">
            Upload Encountered an Issue
          </h2>
          <p className="mt-2 text-sm text-text-dim">{fail.message}</p>
          <p className="mt-1 font-mono text-xs text-text-dim">code: {fail.code}</p>
          <div className="mt-6 flex flex-col gap-2.5 sm:flex-row">
            <Button className="flex-1" onClick={runCheck}>
              Retry Verification
            </Button>
            <Button variant="secondary" className="flex-1" onClick={resetForm}>
              Edit Submission
            </Button>
          </div>
        </Card>
      )}
    </main>
    </div>
  );
}

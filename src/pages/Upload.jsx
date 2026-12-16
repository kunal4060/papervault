/**
 * Upload.jsx — PaperVault paper upload page (Worker B).
 * Route: /upload (hash: #upload) — login REQUIRED.
 *
 * Login-gated form (DETAILED_PLAN §3.5): searchable subject dropdown WITH
 * course codes, exam-type radio chips (CAT-1 / CAT-2 / FAT / Lab FAT), year
 * select, slot input with suggestions, optional faculty, drag-drop PDF zone
 * (PDF only, ≤25MB).
 *
 * Submit → animated pipeline (Hash → Metadata → Similarity → AI verdict,
 * §4 flow) via checkDuplicate (src/ai/duplicateCheck.js — hash + metadata
 * only when no Gemini key, honest "manual review" fallback). 3 outcomes:
 *   ✅ unique  → PENDING_REVIEW "review me bheja" + My Uploads link
 *   ❌ duplicate → DUPLICATE_EXACT / DUPLICATE_SIMILAR + existing paper link
 *   ⚠️ error   → BACKEND_PLAN §7 error codes + retry
 *
 * Live data: subjects + approved papers from Firestore, PDF upload to
 * Cloudinary (free tier), upload record via createUpload() — status:
 * "ai_approved" (AI mode + Gemini ran + unique), "pending" (manual mode or
 * AI unavailable), "rejected" (AI duplicate detected).
 * Design: Direction A "Archive Noir" (DESIGN.md v2). 100% original.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../hooks/useAuth.js";
import { getSubjects, getPapers, createUpload } from "../firebase/db.js";
import { uploadPaperPDF } from "../lib/cloudinary.js"; // Cloudinary (free tier) — was firebase/storage.js
import { checkDuplicate } from "../ai/duplicateCheck.js";
import { sha256Hex } from "../utils/fileHash.js";
import { extractText } from "../utils/pdfText.js";
import { buildPaperFileName } from "../utils/fileName.js";
import Icon from "../components/Icon.jsx";
import Navbar from "../components/Navbar.jsx";
import {
  Button,
  Card,
  ExamChips,
  FieldLabel,
  Input,
  Select,
  ProgressSteps,
  LoginGate,
  OutcomeIcon,
} from "../components/atoms.jsx";
import { consumeReuploadDraft } from "./reuploadDraft.js";

const MAX_BYTES = 25 * 1024 * 1024; // 25MB (BACKEND_PLAN §7 FILE_TOO_LARGE)

/**
 * Magic-byte sniff: file ke pehle 5 bytes "%PDF-" hone chahiye.
 * Extension/MIME type spoofing se bachne ke liye (client-side first check;
 * asli enforcement Cloudinary preset ke "Allowed formats" se hota hai).
 */
async function isRealPdf(file) {
  try {
    if (!file || !file.size) return false;
    const buf = await file.slice(0, 5).arrayBuffer();
    const head = String.fromCharCode(...new Uint8Array(buf));
    if (head !== "%PDF-") return false;
    // Truncated downloads keep the header but lose the %%EOF trailer.
    const tailStart = Math.max(0, file.size - 1024);
    const tail = await file.slice(tailStart).arrayBuffer();
    const tailText = new TextDecoder("latin1").decode(new Uint8Array(tail));
    return tailText.includes("%%EOF");
  } catch {
    return false;
  }
}
const CURRENT_YEAR = new Date().getFullYear();
// Next year included (papers for an exam early next year), back to 2019.
const YEARS = Array.from(
  { length: CURRENT_YEAR + 1 - 2019 + 1 },
  (_, i) => CURRENT_YEAR + 1 - i
);
const EXAM_TYPES = ["CAT-1", "CAT-2", "FAT", "Lab FAT"];

/** " f-1 " / "f 1" / "F1" → "F1" — one canonical slot form everywhere. */
function normalizeSlot(v) {
  return String(v ?? "").trim().toUpperCase().replace(/[\s-]+/g, "");
}
const SLOT_SUGGESTIONS = ["A1", "B2", "C1", "D2", "E1", "F1", "G1", "G2"];

const PIPE_STEPS = [
  { key: "hash", label: "File Hash", desc: "SHA-256 exact bitwise duplicate check" },
  { key: "metadata", label: "Metadata Matching", desc: "Subject, exam type, year & slot verification" },
  { key: "similarity", label: "Similarity Scan", desc: "Content comparison against existing archive documents" },
  { key: "verdict", label: "AI Verification", desc: "Intelligent duplicate detection model" },
];

/* ------------------------- Subject code combobox ------------------------- */

/** One flat option per course code: "CSE3002 — Artificial Intelligence". */
function codeOptions(list) {
  const out = [];
  const seen = new Set();
  for (const s of list || []) {
    const codes = (Array.isArray(s.codes) && s.codes.length ? s.codes : [s.code])
      .filter((c) => typeof c === "string" && c.trim());
    for (const c of codes) {
      if (seen.has(c)) continue; // duplicate course code → first subject wins, no dup keys
      seen.add(c);
      out.push({ code: c, subject: s });
    }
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
        String(o.subject.name ?? "").toLowerCase().includes(q)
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
        className={`flex min-h-[44px] w-full items-center justify-between gap-2 rounded-[10px] border bg-canvas px-3.5 text-sm transition-colors focus:outline-none ${
          error ? "border-brick/60" : "border-hairline focus:border-accent-dim"
        }`}
      >
        {selected ? (
          <span className="flex min-w-0 items-baseline gap-2">
            <span className="font-mono font-semibold text-accent">{selected.code}</span>
            <span className="truncate text-text-dim">{selected.subject.name}</span>
          </span>
        ) : (
          <span className="text-text-dim/70">Search course code or subject…</span>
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

function Dropzone({ file, onFiles, onClear, error, note }) {
  const [drag, setDrag] = useState(false);
  const inputRef = useRef(null);

  return (
    <div>
      {!file ? (
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          onDragOver={(e) => {
            e.preventDefault();
            setDrag(true);
          }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDrag(false);
            if (e.dataTransfer.files?.length) onFiles([...e.dataTransfer.files]);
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
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-text-dim hover:bg-surface-plus hover:text-text"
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
          if (e.target.files?.length) onFiles([...e.target.files]);
          e.target.value = "";
        }}
      />
      {error && (
        <p className="mt-1.5 flex items-center gap-1 text-xs font-medium text-brick">
          <Icon name="close" size={12} />
          {error}
        </p>
      )}
      {!error && note && (
        <p className="mt-1.5 text-xs font-medium text-accent">{note}</p>
      )}
    </div>
  );
}

/* --------------------------------- Page ---------------------------------- */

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
  const [submitting, setSubmitting] = useState(false);
  const [fileNote, setFileNote] = useState("");
  const [reviewWarning, setReviewWarning] = useState("");
  // Per-run cancellation token: Cancel/unmount/reset bumps runRef, and the
  // pipeline re-checks it after every await, so a stale run can never
  // create a record or hijack the UI. submittingRef holds the live token.
  const runRef = useRef(0);
  const submittingRef = useRef(0);

  // live subjects from Firestore
  const [subjectsList, setSubjectsList] = useState([]);
  const [subjectsLoading, setSubjectsLoading] = useState(true);
  const [subjectsError, setSubjectsError] = useState(false);
  const [subjectsReloadKey, setSubjectsReloadKey] = useState(0);

  useEffect(() => {
    let cancelledLoad = false;
    setSubjectsLoading(true);
    setSubjectsError(false);
    (async () => {
      try {
        const subs = await getSubjects();
        if (!cancelledLoad) setSubjectsList(Array.isArray(subs) ? subs : []);
      } catch (err) {
        console.error("[Upload] subjects load failed:", err);
        if (!cancelledLoad) setSubjectsError(true);
      } finally {
        if (!cancelledLoad) setSubjectsLoading(false);
      }
    })();
    return () => {
      cancelledLoad = true;
    };
  }, [subjectsReloadKey]);

  // re-upload draft (from MyUploads "Re-upload")
  useEffect(() => {
    const draft = consumeReuploadDraft();
    if (draft) {
      setCode(typeof draft.code === "string" ? draft.code : "");
      setExamType(EXAM_TYPES.includes(draft.examType) ? draft.examType : "");
      setYear(YEARS.includes(Number(draft.year)) ? String(Number(draft.year)) : "");
      setSlot(normalizeSlot(draft.slot));
      setFaculty(typeof draft.faculty === "string" ? draft.faculty : "");
      setReuploadNote(true);
    }
  }, []);

  // Unmount cancels any in-flight run.
  useEffect(() => () => {
    runRef.current += 1;
    submittingRef.current = 0;
  }, []);

  const selectedSubject = useMemo(() => {
    if (!code) return null;
    return (
      subjectsList.find((s) => {
        const codes = (Array.isArray(s.codes) && s.codes.length ? s.codes : [s.code])
          .filter((c) => typeof c === "string");
        return codes.includes(code);
      }) || null
    );
  }, [code, subjectsList]);

  /* ------------------------------- validation ------------------------------ */
  function fileError(f) {
    if (!f) return "Please select a PDF file.";
    const isPdf =
      f.type === "application/pdf" || /\.pdf$/i.test(f.name || "");
    if (!isPdf) return "INVALID_FILE — Only PDF documents are permitted."; // §7 code
    if (!f.size) return "INVALID_FILE — This file is empty (0 bytes). Please select the complete PDF.";
    if (f.size > MAX_BYTES)
      return `FILE_TOO_LARGE — File is ${formatSize(f.size)}, maximum allowed is 25MB.`; // §7 code
    return "";
  }

  function validate(nextFile = file) {
    const e = {};
    if (!code) e.code = "Please select a subject.";
    else if (subjectsLoading) e.code = "Subjects are still loading — please wait a moment.";
    else if (subjectsError) e.code = "Couldn't load subjects. Use Retry above, then submit.";
    else if (
      !subjectsList.some((s) => {
        const codes = (Array.isArray(s.codes) && s.codes.length ? s.codes : [s.code])
          .filter((c) => typeof c === "string");
        return codes.includes(code);
      })
    )
      e.code = "Course code not found in archive registry.";
    if (!examType) e.examType = "Please select an exam type.";
    else if (!EXAM_TYPES.includes(examType))
      e.examType = "Please select a valid exam type.";
    if (!year) e.year = "Please select an academic year.";
    else if (!YEARS.includes(Number(year)))
      e.year = `Please select a year between 2019 and ${CURRENT_YEAR + 1}.`;
    const slotClean = normalizeSlot(slot);
    if (!slotClean) e.slot = "Please enter examination slot (e.g., F1).";
    else if (!/^[A-Z0-9]{1,6}$/.test(slotClean))
      e.slot = "Slot should look like F1 or B2 (letters and numbers only).";
    const fe = fileError(nextFile);
    if (fe) e.file = fe;
    setErrors(e);
    return Object.keys(e).length === 0;
  }

  function handleFiles(files) {
    const list = Array.isArray(files) ? files : [];
    if (!list.length) return;
    const f = list[0];
    setFileNote(
      list.length > 1
        ? `Only one paper can be uploaded at a time — using "${f.name}" and ignoring ${list.length - 1} other file${list.length > 2 ? "s" : ""}.`
        : ""
    );
    // Immediate feedback on pick/drop instead of waiting for submit.
    const fe = fileError(f);
    if (fe) {
      setFile(null);
      setErrors((p) => ({ ...p, file: fe }));
      return;
    }
    setFile(f);
    setErrors((p) => ({ ...p, file: undefined }));
  }

  function cancelRun() {
    runRef.current += 1; // invalidate the in-flight run's token
    submittingRef.current = 0;
    setSubmitting(false);
    setPhase("form");
    setStep(-1);
  }

  /* -------------------------------- pipeline ------------------------------- */
  async function runCheck() {
    if (submittingRef.current) return; // double-click / Enter double-submit guard
    if (!validate()) return;
    if (!selectedSubject || !file || !user) return; // validate() already flagged it
    const token = runRef.current + 1;
    runRef.current = token;
    submittingRef.current = token;
    setSubmitting(true);
    const isCurrent = () => runRef.current === token;
    // Snapshot the form so later edits (e.g. after Cancel) can't leak into
    // this run's duplicate check or upload record.
    const snap = {
      code,
      examType,
      year: Number(year),
      slot: normalizeSlot(slot),
      faculty: faculty.trim(),
      file,
      subject: selectedSubject,
      user,
    };
    try {
      // Magic-byte sniff: verify %PDF- header + %%EOF trailer (anti-spoof/truncation)
      if (!(await isRealPdf(snap.file))) {
        if (!isCurrent()) return;
        setErrors((p) => ({ ...p, file: "INVALID_FILE — File does not appear to be a complete PDF document." }));
        return;
      }
      if (!isCurrent()) return;
      setPhase("checking");
      setStep(-1);
      setVerdict(null);
      setFail(null);
      setReviewWarning("");

      // Step 0 — Hash (§4 step 2: SHA-256, free, instant)
      setStep(0);
      const fileHash = await sha256Hex(snap.file);
      if (!isCurrent()) return;

      // Step 1 — Metadata (§4 step 3: text sample)
      setStep(1);
      const textSample = await extractText(snap.file, 2000);
      if (!isCurrent()) return;

      // Step 2 — Similarity (embedding compare inside checkDuplicate)
      setStep(2);

      // Step 3 — AI verdict (checkDuplicate: hash → metadata → embedding → Gemini)
      setStep(3);
      const approved = await getPapers(snap.subject.id);
      if (!isCurrent()) return;
      const existingPapers = (Array.isArray(approved) ? approved : []).map((p) => ({
        id: p.id,
        fileHash: p.fileHash,
        subjectId: p.subjectId,
        examType: p.examType,
        year: p.year,
        slot: normalizeSlot(p.slot),
        title: p.title || `${p.subjectCode || ""} ${p.examType} ${p.year} (${p.slot})`,
      }));

      const res = await checkDuplicate({
        fileHash,
        subjectId: snap.subject.id,
        examType: snap.examType,
        year: snap.year,
        slot: snap.slot,
        textSample,
        existingPapers,
      });
      if (!isCurrent()) return;
      if (!res || typeof res !== "object") throw new Error("Empty duplicate-check result");

      // Hard duplicate blocks; a soft metadata match (needsReview/warning)
      // does not — the paper is recorded and flagged for a moderator.
      const isDuplicate = res.isDuplicate === true;
      const warningText =
        typeof res.warning === "string" && res.warning.trim()
          ? res.warning.trim()
          : res.needsReview === true || res.warning === true
            ? (typeof res.reason === "string" && res.reason) ||
              "A paper with matching subject, exam, year and slot already exists."
            : "";
      const needsReview = !isDuplicate && !!warningText;

      setVerdict(res);
      setReviewWarning(needsReview ? warningText : "");
      // AI actually ran the duplicate verdict and found it unique → show the
      // AI-approved success variant. A soft-flagged paper is never auto-approved.
      setAiApproved(res.aiChecked === true && !isDuplicate && !needsReview);
      const name = buildPaperFileName(snap.code, snap.examType, snap.year, snap.slot);
      setAutoName(name);

      if (isDuplicate) {
        setPhase("duplicate");
      } else {
        // Unique (or soft-flagged) → upload PDF to Storage, then record (§7)
        try {
          const { url: fileUrl } = await uploadPaperPDF(snap.file, snap.code, name);
          if (!isCurrent()) return; // cancelled: no record is created
          await createUpload({
            userId: snap.user.uid,
            uploaderName: snap.user.displayName ?? snap.user.email ?? "Student",
            fileName: name,
            subjectId: snap.subject.id,
            subjectCode: snap.code,
            examType: snap.examType,
            year: snap.year,
            slot: snap.slot,
            faculty: snap.faculty,
            fileHash,
            fileUrl,
            fileSize: snap.file.size,
            textSample,
            aiVerdict: {
              isDuplicate,
              reason: typeof res.reason === "string" ? res.reason : "",
              ...(needsReview ? { needsReview: true, warning: warningText } : {}),
            },
          });
          if (!isCurrent()) return;
        } catch (upErr) {
          if (!isCurrent()) return;
          console.error("[Upload] storage/createUpload failed:", upErr);
          setFail({
            code: "UPLOAD_FAILED",
            message:
              "Document is unique, but storage upload failed. Please check your network connection and retry.",
          });
          setPhase("error");
          return;
        }
        if (!isCurrent()) return;
        setPhase("success");
      }
    } catch (err) {
      if (!isCurrent()) return;
      console.error("[Upload] check failed:", err);
      setFail({
        code: "CHECK_FAILED",
        message:
          "An error occurred during duplicate verification. Please check your connection and retry.",
      });
      setPhase("error");
    } finally {
      if (submittingRef.current === token) {
        submittingRef.current = 0;
        setSubmitting(false);
      }
    }
  }

  function resetForm() {
    runRef.current += 1;
    submittingRef.current = 0;
    setSubmitting(false);
    setCode("");
    setExamType("");
    setYear("");
    setSlot("");
    setFaculty("");
    setFile(null);
    setFileNote("");
    setErrors({});
    setReuploadNote(false);
    setPhase("form");
    setStep(-1);
    setVerdict(null);
    setAutoName("");
    setAiApproved(false);
    setReviewWarning("");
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
        <LoginGate
          onSignIn={() => { try { Promise.resolve(signIn()).catch(() => {}); } catch { /* authError shows it */ } }}
          actionText="to upload question papers"
          error={authError}
        />
      </div>
    );
  }

  const errorCodeOf = (v) => {
    const reason = typeof v?.reason === "string" ? v.reason : "";
    if (/exact/i.test(reason)) return "DUPLICATE_EXACT";
    return "DUPLICATE_SIMILAR";
  };

  return (
    <div className="min-h-screen bg-canvas text-text">
      <Navbar />
    <div className="mx-auto max-w-2xl px-4 pb-16 pt-8 lg:max-w-5xl lg:pt-10">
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
          {subjectsError && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-brick/30 bg-brick/5 px-4 py-3">
              <p className="text-xs text-text-dim">
                <span className="font-semibold text-text">Couldn't load subjects.</span>{" "}
                Check your connection and retry — the form needs the subject list to submit.
              </p>
              <Button
                variant="secondary"
                className="!min-h-[44px] !px-4 !text-[13px]"
                onClick={() => setSubjectsReloadKey((k) => k + 1)}
              >
                Retry
              </Button>
            </div>
          )}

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
            <FieldLabel label="Year" error={errors.year}>
              <Select
                value={year}
                onChange={(e) => { setYear(e.target.value); setErrors((p) => ({ ...p, year: undefined })); }}
              >
                <option value="">Select…</option>
                {YEARS.map((y) => (
                  <option key={y} value={y}>{y}</option>
                ))}
              </Select>
            </FieldLabel>
            <FieldLabel label="Slot" hint="e.g. F1, B2 — as indicated on schedule" error={errors.slot}>
              <Input
                list="slot-suggestions"
                value={slot}
                onChange={(e) => { setSlot(e.target.value); setErrors((p) => ({ ...p, slot: undefined })); }}
                onBlur={() => setSlot((v) => normalizeSlot(v))}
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

          <FieldLabel label="Faculty (optional)">
            <Input
              value={faculty}
              onChange={(e) => setFaculty(e.target.value)}
              placeholder="e.g. Dr. Rajesh Kumar"
              maxLength={80}
            />
          </FieldLabel>

          <div>
            <label className="micro mb-2 block">PDF file</label>
            <Dropzone file={file} onFiles={handleFiles} onClear={() => { setFile(null); setFileNote(""); }} error={errors.file} note={fileNote} />
          </div>

          <Button
            type="submit"
            disabled={submitting || subjectsLoading}
            className="w-full disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Icon name="spark" size={16} />
            {submitting ? "Verifying…" : "Verify Document & Submit"}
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
              <span className="font-mono text-text-dim/80">CSE3002-CAT2-2025-F1.pdf</span>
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
          <Button variant="secondary" className="mt-4 w-full" onClick={cancelRun}>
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
            <span className="mt-2 block font-mono text-xs text-text-dim/80">status: {aiApproved ? "AI_APPROVED" : "PENDING_REVIEW"}</span>
          </p>
          {reviewWarning && (
            <div className="mt-5 rounded-[10px] border border-accent-dim/60 bg-accent/5 px-4 py-3 text-left">
              <p className="micro mb-1">Possible Match — Moderator Review</p>
              <p className="text-sm text-text-dim">{reviewWarning}</p>
              <p className="mt-1 text-xs text-text-dim">
                Your paper was still submitted and flagged for a moderator to compare.
              </p>
            </div>
          )}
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
          <p className="mt-2 text-sm text-text-dim">{typeof verdict.reason === "string" ? verdict.reason : "This document matches an existing archive entry."}</p>
          <p className="mt-1 font-mono text-xs text-text-dim/80">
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
                onClick={() => navigate(`/paper/${encodeURIComponent(verdict.duplicateOf)}`)}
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
          <p className="mt-1 font-mono text-xs text-text-dim/80">code: {fail.code}</p>
          <div className="mt-6 flex flex-col gap-2.5 sm:flex-row">
            <Button className="flex-1 disabled:cursor-not-allowed disabled:opacity-50" disabled={submitting} onClick={runCheck}>
              Retry Verification
            </Button>
            <Button variant="secondary" className="flex-1" onClick={resetForm}>
              Edit Submission
            </Button>
          </div>
        </Card>
      )}
    </div>
    </div>
  );
}

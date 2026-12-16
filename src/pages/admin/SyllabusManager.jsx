/**
 * PaperVault — Admin Syllabus Manager (Direction A "Archive Noir").
 * 100% original. Mobile-first. Live Firestore data — no mock seeds.
 * Route: /admin/syllabus
 *
 * Subject select → modules editor (number, title, topics) +
 * syllabus PDF upload. Yehi modules AI analysis ka reference bante hain.
 *
 * doc("syllabus", subjectId): setDoc on save.
 * PDF → Storage syllabus/{code}/syllabus.pdf, pdfUrl saved on the doc.
 */
import { useEffect, useRef, useState } from "react";
import { AdminShell, CodeChip, IcoDoc, IcoPlus, IcoTrash, IcoUpload } from "./adminUi.jsx";
import {
  Button,
  Card,
  MicroLabel,
  Input,
  TextArea,
  FieldLabel,
  Select,
} from "../../components/atoms.jsx";
import { getAllSubjects, getSyllabus, saveSyllabus } from "../../firebase/db.js";
import { uploadSyllabusPDF } from "../../lib/cloudinary.js";

function ModuleEditor({ module, onChange, onRemove }) {
  // Keep the raw text locally: deriving it from the parsed topics on
  // every keystroke eats the comma/space being typed, so a second
  // topic could never be entered. Sync only when the topics change
  // from outside (subject switch / module removal shifting rows).
  const [topicsText, setTopicsText] = useState(() => (module.topics ?? []).join(", "));
  const lastSentRef = useRef((module.topics ?? []).join(", "));
  useEffect(() => {
    const incoming = (module.topics ?? []).join(", ");
    if (incoming !== lastSentRef.current) {
      lastSentRef.current = incoming;
      setTopicsText(incoming);
    }
  }, [module.topics]);
  return (
    <div className="rounded-[12px] border border-hairline bg-surface p-4">
      <div className="flex items-center justify-between gap-2">
        <span className="rounded-[6px] bg-surface-plus px-2 py-1 font-mono text-xs font-bold text-accent">
          M{module.number}
        </span>
        <button
          type="button"
          onClick={onRemove}
          aria-label={`Remove module ${module.number}`}
          className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[8px] text-text-dim hover:bg-brick/10 hover:text-brick"
        >
          <IcoTrash className="h-4 w-4" />
        </button>
      </div>
      <div className="mt-3">
        <FieldLabel>Title</FieldLabel>
        <Input
          value={module.title}
          onChange={(e) => onChange({ ...module, title: e.target.value })}
          placeholder="e.g. Stacks & Queues"
        />
      </div>
      <div className="mt-3">
        <FieldLabel>
          Topics <span className="normal-case">(comma separated)</span>
        </FieldLabel>
        <TextArea
          value={topicsText}
          onChange={(e) => {
            setTopicsText(e.target.value);
            const topics = e.target.value
              .split(",")
              .map((t) => t.trim())
              .filter(Boolean);
            lastSentRef.current = topics.join(", ");
            onChange({ ...module, topics });
          }}
          className="min-h-[80px]"
          placeholder="stack, queue, infix to postfix, applications"
        />
      </div>
    </div>
  );
}

export default function SyllabusManager() {
  const [subjects, setSubjects] = useState([]);
  const [subjectId, setSubjectId] = useState("");
  const [modules, setModules] = useState([]);
  const [pdfName, setPdfName] = useState(null);
  const [pdfUrl, setPdfUrl] = useState("");
  const [saved, setSaved] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  // Which subject the modules/pdf in state actually belong to. Save is
  // only allowed when this matches the selected subject, so a rapid
  // switch can never write subject A's modules under subject B.
  const [loadedFor, setLoadedFor] = useState("");
  const [syllabusLoading, setSyllabusLoading] = useState(false);
  const loadSeqRef = useRef(0);
  const busyRef = useRef(false);
  // Mirror of subjectId for async completions (state closure is stale).
  const subjectIdRef = useRef("");

  const subject = subjects.find((s) => s.id === subjectId);
  const ready = loadedFor === subjectId && subjectId !== "" && !syllabusLoading;

  const loadSyllabus = async (id) => {
    const seq = ++loadSeqRef.current;
    setSyllabusLoading(true);
    setLoadedFor("");
    setModules([]);
    setPdfUrl("");
    setPdfName(null);
    try {
      const doc = await getSyllabus(id);
      if (seq !== loadSeqRef.current) return; // switched meanwhile
      setModules(doc?.modules ?? []);
      setPdfUrl(doc?.pdfUrl ?? "");
      setPdfName(doc?.pdfUrl ? doc.pdfUrl.split("/").pop() ?? null : null);
      setLoadedFor(id);
    } catch (e) {
      if (seq !== loadSeqRef.current) return;
      console.error("[SyllabusManager] failed to load syllabus:", e);
      setError(
        e?.message ? `Failed to load syllabus: ${e.message}` : "Failed to load syllabus."
      );
    } finally {
      if (seq === loadSeqRef.current) setSyllabusLoading(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const all = await getAllSubjects();
        if (cancelled) return;
        const active = all
          .filter((s) => s.active)
          .sort((a, b) => String(a.code ?? "").localeCompare(String(b.code ?? "")));
        setSubjects(active);
        const first = active[0]?.id ?? "";
        subjectIdRef.current = first;
        setSubjectId(first);
        if (first) await loadSyllabus(first);
      } catch (e) {
        if (!cancelled) {
          setError(
            e?.message ? `Failed to load subjects: ${e.message}` : "Failed to load subjects."
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
      loadSeqRef.current += 1;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const switchSubject = async (id) => {
    subjectIdRef.current = id;
    setSubjectId(id);
    setSaved(false);
    setError("");
    await loadSyllabus(id);
  };

  const addModule = () =>
    setModules((ms) => [
      ...ms,
      { number: ms.length + 1, title: "", topics: [] },
    ]);

  const save = async () => {
    if (!ready || busyRef.current) return;
    busyRef.current = true;
    // Snapshot: the write targets the subject these modules belong to,
    // even if the admin switches subject while it is in flight.
    const targetId = subjectId;
    const snapshot = { modules, pdfUrl };
    setSaving(true);
    setError("");
    try {
      await saveSyllabus(targetId, snapshot);
      if (subjectIdRef.current === targetId) {
        setSaved(true);
        setTimeout(() => setSaved(false), 2500);
      }
    } catch (e) {
      console.error("[SyllabusManager] syllabus save failed:", e);
      setError(e?.message ? `Failed to save syllabus: ${e.message}` : "Failed to save syllabus.");
    } finally {
      busyRef.current = false;
      setSaving(false);
    }
  };

  const uploadPdf = async (e) => {
    const f = e.target.files?.[0];
    if (!f || !subject || !ready || busyRef.current) {
      e.target.value = "";
      return;
    }
    busyRef.current = true;
    // Snapshot subject + modules: a mid-upload subject switch must not
    // attach this PDF (or these modules) to the newly selected subject.
    const targetId = subjectId;
    const targetCode = subject.code;
    const snapshotModules = modules;
    setUploading(true);
    setError("");
    try {
      const { url } = await uploadSyllabusPDF(f, targetCode);
      await saveSyllabus(targetId, { modules: snapshotModules, pdfUrl: url });
      if (subjectIdRef.current === targetId) {
        setPdfUrl(url);
        setPdfName(f.name);
        setSaved(true);
        setTimeout(() => setSaved(false), 2500);
      }
    } catch (err) {
      console.error("[SyllabusManager] syllabus PDF upload failed:", err);
      setError(
        err?.message ? `Failed to upload syllabus PDF: ${err.message}` : "Failed to upload syllabus PDF."
      );
    } finally {
      busyRef.current = false;
      setUploading(false);
      e.target.value = "";
    }
  };

  return (
    <AdminShell
      active="syllabus"
      title="Syllabus Manager"
      subtitle="Manage course modules and official syllabus PDFs for AI analysis reference"
      badge={0}
    >
      {error && (
        <div className="mb-4 rounded-[10px] border border-brick/40 bg-brick/5 px-4 py-3 text-sm text-brick">
          {error}
        </div>
      )}

      {loading ? (
        <p className="py-10 text-center text-sm text-text-dim">Loading…</p>
      ) : subjects.length === 0 ? (
        <p className="rounded-[12px] border border-dashed border-hairline px-6 py-10 text-center text-sm text-text-dim">
          No subjects available. Please create a subject first on the Subjects page.
        </p>
      ) : (
        <>
          <div>
            <FieldLabel htmlFor="sm-subject">Subject</FieldLabel>
            <Select
              id="sm-subject"
              value={subjectId}
              onChange={(e) => switchSubject(e.target.value)}
            >
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.code} — {s.name}
                </option>
              ))}
            </Select>
          </div>

          {/* syllabus PDF upload */}
          <Card className="mt-4 flex items-center gap-4 p-4">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[10px] bg-accent/10 text-accent">
              <IcoDoc className="h-6 w-6" />
            </div>
            <div className="min-w-0 flex-1">
              <MicroLabel>Official syllabus PDF</MicroLabel>
              <p className="mt-0.5 truncate font-mono text-sm text-text">
                {uploading ? "Uploading…" : syllabusLoading ? "Loading…" : (pdfName ?? "No PDF uploaded")}
              </p>
              {subject && (
                <p className="font-mono text-[11px] text-text-dim">
                  Storage: syllabus/<CodeChip>{subject.code}</CodeChip>/syllabus.pdf
                </p>
              )}
            </div>
            <label
              className={`inline-flex min-h-[44px] shrink-0 cursor-pointer items-center gap-2 rounded-[10px] border border-hairline px-4 text-sm font-semibold text-text transition-colors hover:border-text-dim hover:bg-surface-plus ${
                uploading ? "pointer-events-none opacity-50" : ""
              }`}
            >
              <IcoUpload className="h-4 w-4" />
              <span className="hidden sm:inline">
                {uploading ? "Uploading…" : "Upload"}
              </span>
              <input
                type="file"
                accept="application/pdf"
                className="sr-only"
                disabled={uploading || saving || !ready}
                onChange={uploadPdf}
              />
            </label>
          </Card>

          {/* modules editor */}
          <div className="mt-5 flex items-center justify-between">
            <MicroLabel>Modules ({modules.length})</MicroLabel>
            <Button variant="secondary" onClick={addModule} className="px-3" disabled={!ready || saving || uploading}>
              <IcoPlus className="h-4 w-4" />
              Module
            </Button>
          </div>
          <div className="mt-3 space-y-3">
            {modules.map((m, i) => (
              <ModuleEditor
                key={`${subjectId}-${i}`}
                module={m}
                onChange={(next) =>
                  setModules((ms) => ms.map((x, j) => (j === i ? next : x)))
                }
                onRemove={() =>
                  setModules((ms) =>
                    ms.filter((_, j) => j !== i).map((x, j) => ({ ...x, number: j + 1 }))
                  )
                }
              />
            ))}
            {syllabusLoading && (
              <p className="rounded-[12px] border border-dashed border-hairline px-6 py-10 text-center text-sm text-text-dim">
                Loading syllabus…
              </p>
            )}
            {!syllabusLoading && modules.length === 0 && (
              <p className="rounded-[12px] border border-dashed border-hairline px-6 py-10 text-center text-sm text-text-dim">
                No modules created for this subject yet — add the first module.
              </p>
            )}
          </div>

          <Button className="mt-5 w-full md:w-auto" onClick={save} disabled={saving || uploading || !ready}>
            {saving ? "Saving…" : saved ? "Saved" : "Save Syllabus"}
          </Button>
          {saved && !error && (
            <p className="mt-2 text-sm text-moss">Syllabus saved successfully.</p>
          )}
        </>
      )}
    </AdminShell>
  );
}

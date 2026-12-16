/**
 * PaperVault — Admin bulk import (PYQs Hub archive migration).
 * Route: /admin/bulk-import
 *
 * Two steps:
 *   1. Create subjects from the bundled manifest (skips codes that exist).
 *   2. Import papers: each manifest entry -> papers/{id} (status "approved",
 *      fileUrl = Cloudinary URL). Skips entries whose fileUrl already exists.
 *
 * Manifest: src/data/bulkManifest.json (generated offline; entries carry
 * Cloudinary URLs so this page only writes Firestore docs — no file
 * re-upload needed in the browser).
 *
 * 100% original, Direction A "Archive Noir". Mobile-first.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { AdminShell } from "./adminUi.jsx";
import { Button, Card, MicroLabel } from "../../components/atoms.jsx";
import {
  getAllSubjects,
  createSubject,
  getAllPapers,
  createPaper,
} from "../../firebase/db.js";
import MANIFEST from "../../data/bulkManifest.json";

const BULK_UPLOADER = "PYQs Hub archive";

// Entries without a real exam type / year must never be published as
// approved papers with examType "UNKNOWN" / year null — they are
// flagged and skipped until the manifest is fixed.
const VALID_EXAM_TYPES = new Set(["CAT-1", "CAT-2", "FAT", "Lab FAT"]);
const isImportable = (e) =>
  Boolean(e.fileUrl) && VALID_EXAM_TYPES.has(e.examType) && Number.isInteger(e.year);

function StepRow({ n, title, desc, action, disabled, busy, doneLabel }) {
  return (
    <Card className="p-5">
      <div className="flex items-start gap-3">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent font-display text-sm font-bold text-[#0C0D10]">
          {n}
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="font-display text-base font-bold text-text">{title}</h3>
          <p className="mt-1 text-sm text-text-dim">{desc}</p>
          <Button onClick={action} disabled={disabled} className="mt-4">
            {busy ? "Processing…" : doneLabel || "Start"}
          </Button>
        </div>
      </div>
    </Card>
  );
}

export default function BulkImport() {
  const [loading, setLoading] = useState(true);
  const [existingCodes, setExistingCodes] = useState(new Set());
  const [existingUrls, setExistingUrls] = useState(new Set());
  const [subjectState, setSubjectState] = useState({ status: "idle", done: 0, total: 0, error: "" });
  const [paperState, setPaperState] = useState({ status: "idle", done: 0, total: 0, error: "" });

  const subjects = useMemo(() => {
    const map = new Map();
    for (const e of MANIFEST) {
      if (!map.has(e.subjectCode)) {
        map.set(e.subjectCode, {
          code: e.subjectCode,
          name: e.subjectName,
          program: e.program,
        });
      }
    }
    return [...map.values()].sort((a, b) => a.code.localeCompare(b.code));
  }, []);

  const missingSubjects = useMemo(
    () => subjects.filter((s) => !existingCodes.has(s.code)),
    [subjects, existingCodes]
  );
  const flaggedPapers = useMemo(() => MANIFEST.filter((e) => !isImportable(e)), []);
  const missingPapers = useMemo(
    () => MANIFEST.filter((e) => isImportable(e) && !existingUrls.has(e.fileUrl)),
    [existingUrls]
  );
  // Synchronous in-flight guards: state updates lag a fast double-click.
  const runningRef = useRef({ subjects: false, papers: false });

  const refresh = async ({ silent = false, isCancelled = () => false } = {}) => {
    if (!silent) setLoading(true);
    try {
      const [subs, papers] = await Promise.all([getAllSubjects(), getAllPapers()]);
      if (!isCancelled()) {
        setExistingCodes(new Set(subs.flatMap((sub) => [sub.code, ...(sub.codes ?? [])]).filter(Boolean)));
        setExistingUrls(new Set(papers.map((paper) => paper.fileUrl).filter(Boolean)));
      }
      return { subs, papers };
    } catch (e) {
      if (!isCancelled()) {
        setSubjectState((prev) => ({ ...prev, error: e?.message || "Failed to load data" }));
      }
      return null;
    } finally {
      if (!silent && !isCancelled()) setLoading(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    refresh({ isCancelled: () => cancelled });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const createSubjects = async () => {
    if (runningRef.current.subjects) return;
    runningRef.current.subjects = true;
    let done = 0;
    let total = 0;
    const failures = [];
    try {
      // Fresh existence check (not page-load state) so a retry after a
      // partial run skips subjects already created instead of duplicating.
      const subs = await getAllSubjects();
      const existing = new Set(
        subs.flatMap((sub) => [sub.code, ...(sub.codes ?? [])]).filter(Boolean)
      );
      const queue = subjects.filter((sub) => !existing.has(sub.code));
      total = queue.length;
      setSubjectState({ status: "running", done: 0, total, error: "" });
      for (const sub of queue) {
        try {
          await createSubject({
            name: sub.name,
            code: sub.code,
            codes: [sub.code],
            program: sub.program,
            semester: null,
          });
          existing.add(sub.code);
          done += 1;
        } catch (e) {
          console.error("[BulkImport] subject create failed:", sub.code, e);
          failures.push(sub.code);
        }
        setSubjectState({ status: "running", done, total, error: "" });
      }
      setSubjectState({
        status: failures.length ? "error" : "done",
        done,
        total,
        error: failures.length
          ? `${failures.length} subject(s) failed (${failures.join(", ")}). Re-run to retry — existing subjects are skipped.`
          : "",
      });
    } catch (e) {
      setSubjectState({ status: "error", done, total, error: e?.message || "Operation failed" });
    } finally {
      runningRef.current.subjects = false;
      await refresh({ silent: true });
    }
  };

  const importPapers = async () => {
    if (runningRef.current.papers) return;
    runningRef.current.papers = true;
    let done = 0;
    let total = 0;
    const failures = [];
    const notes = [];
    try {
      // Fresh subject index + existing-paper check (by fileUrl and hash)
      // so a retry after a partial run never duplicates imported papers.
      const [subs, papers] = await Promise.all([getAllSubjects(), getAllPapers()]);
      const codeToId = {};
      for (const sub of subs) {
        codeToId[sub.code] = sub.id;
        for (const code of sub.codes ?? []) codeToId[code] ??= sub.id;
      }
      const existingUrlsFresh = new Set(papers.map((paper) => paper.fileUrl).filter(Boolean));
      const existingHashes = new Set(papers.map((paper) => paper.fileHash).filter(Boolean));
      const candidates = MANIFEST.filter(
        (e) =>
          isImportable(e) &&
          !existingUrlsFresh.has(e.fileUrl) &&
          !(e.sha256 && existingHashes.has(e.sha256))
      );
      const queue = candidates.filter((e) => codeToId[e.subjectCode]);
      const skippedNoSubject = candidates.length - queue.length;
      if (skippedNoSubject) {
        notes.push(`${skippedNoSubject} papers skipped — subject record missing (execute Step 1 first).`);
      }
      if (flaggedPapers.length) {
        notes.push(
          `${flaggedPapers.length} manifest entries flagged and skipped — missing/UNKNOWN exam type or year; fix the manifest, then re-run.`
        );
      }
      total = queue.length;
      setPaperState({ status: "running", done: 0, total, error: "" });
      for (const e of queue) {
        try {
          await createPaper({
            fileName: e.filename,
            subjectId: codeToId[e.subjectCode],
            subjectCode: e.subjectCode,
            examType: e.examType,
            year: e.year,
            slot: e.slot ?? "",
            faculty: "",
            fileUrl: e.fileUrl,
            fileSize: e.fileSize ?? 0,
            fileHash: e.sha256 ?? "",
            textSample: "",
            uploaderId: "bulk-import",
            uploaderName: BULK_UPLOADER,
            status: "approved",
          });
          existingUrlsFresh.add(e.fileUrl);
          if (e.sha256) existingHashes.add(e.sha256);
          done += 1;
        } catch (err) {
          console.error("[BulkImport] paper import failed:", e.filename, err);
          failures.push(e.filename);
        }
        if ((done + failures.length) % 5 === 0 || done + failures.length === total) {
          setPaperState({ status: "running", done, total, error: "" });
        }
      }
      if (failures.length) {
        notes.unshift(
          `${failures.length} paper(s) failed to import. Re-run to retry — already-imported papers are skipped.`
        );
      }
      setPaperState({
        status: failures.length ? "error" : "done",
        done,
        total,
        error: notes.join(" "),
      });
    } catch (e) {
      setPaperState({ status: "error", done, total, error: e?.message || "Operation failed" });
    } finally {
      runningRef.current.papers = false;
      await refresh({ silent: true });
    }
  };

  const bar = (done, total) => {
    const pct = total ? Math.round((done / total) * 100) : 0;
    return (
      <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-canvas">
        <div className="h-full rounded-full bg-accent transition-all" style={{ width: `${pct}%` }} />
      </div>
    );
  };

  return (
    <AdminShell active="bulk-import" title="Bulk Import" subtitle="PYQs Hub archive → PaperVault">
      <div className="space-y-4">
        <Card className="p-5">
          <MicroLabel>Manifest</MicroLabel>
          <div className="mt-2 grid grid-cols-3 gap-3 text-center">
            <div>
              <p className="font-display text-2xl font-bold text-text">{MANIFEST.length}</p>
              <p className="micro">papers</p>
            </div>
            <div>
              <p className="font-display text-2xl font-bold text-text">{subjects.length}</p>
              <p className="micro">subjects</p>
            </div>
            <div>
              <p className="font-display text-2xl font-bold text-text">{missingPapers.length}</p>
              <p className="micro">pending</p>
            </div>
          </div>
          <p className="mt-3 text-sm text-text-dim">
            PDF documents are hosted on Cloudinary storage. This utility synchronizes and creates
            matching subject and paper records in Firestore. Existing entries are safely skipped on re-run.
            {flaggedPapers.length > 0 &&
              ` ${flaggedPapers.length} entries are flagged (missing/UNKNOWN exam type or year) and will be skipped, not imported as approved.`}
          </p>
        </Card>

        {loading ? (
          <Card className="p-5"><p className="text-sm text-text-dim">Loading status…</p></Card>
        ) : (
          <>
            <StepRow
              n="1"
              title={`Create Subjects (${missingSubjects.length} new)`}
              desc="Generates subject entities from manifest in Firestore. Existing subject codes are skipped."
              action={createSubjects}
              disabled={subjectState.status === "running" || missingSubjects.length === 0}
              busy={subjectState.status === "running"}
              doneLabel={subjectState.status === "done" ? `Completed (${subjectState.done})` : missingSubjects.length === 0 ? "All subjects present" : "Create Subjects"}
            />
            {subjectState.status === "running" && bar(subjectState.done, subjectState.total)}
            {subjectState.error && <p className="text-[13px] text-brick">{subjectState.error}</p>}

            <StepRow
              n="2"
              title={`Import Papers (${missingPapers.length} pending)`}
              desc="Generates approved Firestore paper records. Please ensure Step 1 is completed first."
              action={importPapers}
              disabled={paperState.status === "running" || missingPapers.length === 0}
              busy={paperState.status === "running"}
              doneLabel={paperState.status === "done" ? `Completed (${paperState.done})` : missingPapers.length === 0 ? "All papers imported" : "Import Papers"}
            />
            {paperState.status === "running" && (
              <p className="text-sm text-text-dim">{paperState.done} / {paperState.total}{bar(paperState.done, paperState.total)}</p>
            )}
            {paperState.error && <p className="text-[13px] text-brick">{paperState.error}</p>}
          </>
        )}
      </div>
    </AdminShell>
  );
}

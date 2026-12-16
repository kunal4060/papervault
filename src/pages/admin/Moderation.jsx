/**
 * PaperVault — Admin Moderation queue (Direction A "Archive Noir").
 * 100% original. Mobile-first. Live Firestore data — no mock seeds.
 * Route: /admin/moderation
 *
 * Har row: PDF placeholder, metadata, uploader, AI verdict text,
 * Approve / Reject (reason select + custom input).
 *
 * Pending queue: uploads collection (status "pending" or "ai_approved").
 * Approve → createPaper() + updateUpload(status "approved", paperId).
 * Reject → updateUpload(status "rejected", rejectionReason).
 */
import { useEffect, useState } from "react";
import { AdminShell, CodeChip, EmptyState, IcoDoc, IcoCheck, IcoX } from "./adminUi.jsx";
import {
  Button,
  Card,
  MicroLabel,
  Badge,
  Select,
  TextArea,
  FieldLabel,
} from "../../components/atoms.jsx";
import { getPendingUploads, getRejectedUploads, getAllSubjects, getSyllabus, createPaper, updatePaper, updateUpload } from "../../firebase/db.js";
import { analyzePaper } from "../../ai/paperAnalysis.js";
import { GEMINI_CONNECTED } from "../../ai/gemini.js";
import { formatDate } from "../../utils/format.js";

const REJECT_REASONS = ["Duplicate", "Unreadable", "Wrong subject", "Other"];

// AI state derives from status (rules-enforced), not the spoofable
// aiApproved boolean a crafted client could set on a pending doc.
const isAiApproved = (item) => item.status === "ai_approved";

function VerdictBox({ verdict }) {
  if (!verdict) {
    return (
      <div className="rounded-[10px] border border-hairline bg-surface-plus px-3.5 py-3">
        <MicroLabel>AI verdict</MicroLabel>
        <p className="mt-1 text-sm text-text-dim">
          AI verification verdict is not available for this upload.
        </p>
      </div>
    );
  }
  // verdict shape: { isDuplicate, reason, aiChecked } (see Upload.jsx → createUpload)
  const dup = verdict.isDuplicate ?? verdict.duplicate ?? false;
  return (
    <div
      className={`rounded-[10px] border px-3.5 py-3 ${
        dup
          ? "border-brick/40 bg-brick/5"
          : "border-hairline bg-surface-plus"
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <MicroLabel>AI verdict</MicroLabel>
        {verdict.confidence != null && (
          <span className="font-mono text-[11px] text-text-dim tabular-nums">
            {Math.round(verdict.confidence * 100)}% confident
          </span>
        )}
      </div>
      <p className="mt-1 text-sm text-text">{verdict.reason}</p>
      {dup && verdict.duplicateOf && (
        <p className="mt-1.5 text-xs text-text-dim">
          Possible duplicate of:{" "}
          <span className="font-mono text-brick">{verdict.duplicateOf}</span>
        </p>
      )}
    </div>
  );
}

function QueueRow({ item, subjectName, onApprove, onReject, readOnly }) {
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState(REJECT_REASONS[0]);
  const [custom, setCustom] = useState("");
  const [busy, setBusy] = useState(false);

  const submitted = formatDate(item.createdAt);

  const doApprove = async () => {
    setBusy(true);
    try {
      await onApprove(item.id);
    } finally {
      // item queue se hata to ye row unmount hoga; error pe busy reset
      setBusy(false);
    }
  };
  const doReject = async () => {
    setBusy(true);
    try {
      await onReject(item.id, reason, custom);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="p-4 md:p-5">
      <div className="flex gap-4">
        {/* PDF placeholder */}
        <div className="flex h-20 w-16 shrink-0 flex-col items-center justify-center rounded-[10px] border border-hairline bg-canvas text-text-dim">
          <IcoDoc className="h-7 w-7" />
          <span className="mt-1 font-mono text-[9px] font-bold">PDF</span>
        </div>

        <div className="min-w-0 flex-1">
          <p className="truncate font-mono text-sm font-semibold text-text">
            {item.fileName ?? item.id}
          </p>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-text-dim">
            <CodeChip>{item.subjectCode ?? "—"}</CodeChip>
            <Badge tone={item.examType === "FAT" ? "amber" : "moss"}>
              {item.examType ?? "—"}
            </Badge>
            <span className="font-mono tabular-nums">{item.year ?? "—"}</span>
            {item.slot && <span className="font-mono">Slot {item.slot}</span>}
            {isAiApproved(item) && (
              <Badge tone="moss" title="Verified unique by AI — awaiting admin confirmation">
                AI Approved
              </Badge>
            )}
            {item.status === "rejected" && item.rejectionReason?.startsWith("AI:") && (
              <Badge tone="brick" title={item.rejectionReason}>
                AI Rejected
              </Badge>
            )}
          </div>
          <p className="mt-1.5 truncate text-xs text-text-dim">
            {subjectName ?? "—"}
            {item.faculty ? ` · ${item.faculty}` : ""}
          </p>
          <p className="mt-0.5 text-xs text-text-dim">
            Uploader:{" "}
            <span className="font-medium text-text">{item.uploaderName ?? "—"}</span>{" "}
            · {submitted}
          </p>
        </div>
      </div>

      <div className="mt-3">
        <VerdictBox verdict={item.aiVerdict} />
      </div>

      {/* PDF preview */}
      {item.fileUrl && (
        <a
          href={item.fileUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-3 inline-flex min-h-[44px] items-center gap-2 rounded-[10px] border border-hairline bg-canvas px-4 text-sm font-semibold text-accent hover:border-accent/50"
        >
          <IcoDoc className="h-4 w-4" />
          View PDF
        </a>
      )}

      {readOnly ? (
        <div className="mt-3 rounded-[10px] border border-brick/40 bg-brick/5 px-3.5 py-3">
          <MicroLabel>Rejection Reason</MicroLabel>
          <p className="mt-1 text-sm text-text">{item.rejectionReason ?? "—"}</p>
        </div>
      ) : !rejecting ? (
        <div className="mt-3 flex gap-2">
          <Button
            variant="primary"
            className="flex-1"
            onClick={doApprove}
            disabled={busy}
          >
            <IcoCheck className="h-4 w-4" />
            {busy ? "Saving…" : isAiApproved(item) ? "Confirm approve" : "Approve"}
          </Button>
          <Button
            variant="danger"
            className="flex-1"
            onClick={() => setRejecting(true)}
            disabled={busy}
          >
            <IcoX className="h-4 w-4" />
            Reject
          </Button>
        </div>
      ) : (
        <div className="mt-3 rounded-[10px] border border-brick/40 bg-brick/5 p-3.5">
          <FieldLabel htmlFor={`reason-${item.id}`}>Reject reason</FieldLabel>
          <Select
            id={`reason-${item.id}`}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          >
            {REJECT_REASONS.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </Select>
          <div className="mt-2.5">
            <FieldLabel htmlFor={`note-${item.id}`}>
              Custom note (uploader ko dikhega)
            </FieldLabel>
            <TextArea
              id={`note-${item.id}`}
              value={custom}
              onChange={(e) => setCustom(e.target.value)}
              placeholder="e.g. Ye paper CSE2001 CAT-1 2024 ka duplicate hai"
            />
          </div>
          <div className="mt-2.5 flex gap-2">
            <Button
              variant="secondary"
              className="flex-1"
              onClick={() => setRejecting(false)}
              disabled={busy}
            >
              Cancel
            </Button>
            <Button variant="danger" className="flex-1" onClick={doReject} disabled={busy}>
              {busy ? "Saving…" : "Confirm reject"}
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}

export default function Moderation() {
  const [queue, setQueue] = useState([]);
  const [rejected, setRejected] = useState([]);
  const [tab, setTab] = useState("all"); // all | pending | ai | rejected
  const [subjectMap, setSubjectMap] = useState({});
  const [done, setDone] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = async () => {
    setLoading(true);
    setError("");
    try {
      const [pending, rej, subjects] = await Promise.all([
        getPendingUploads(),
        getRejectedUploads(),
        getAllSubjects(),
      ]);
      setQueue(pending);
      setRejected(rej);
      const map = {};
      subjects.forEach((s) => {
        map[s.id] = s.name;
      });
      setSubjectMap(map);
    } catch (e) {
      setError(
        e?.message
          ? `Failed to load moderation queue: ${e.message}`
          : "Failed to load moderation queue."
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const handleApprove = async (id) => {
    const item = queue.find((q) => q.id === id);
    if (!item) return;
    try {
      const { id: paperId } = await createPaper({
        fileName: item.fileName,
        subjectId: item.subjectId,
        subjectCode: item.subjectCode,
        examType: item.examType,
        year: item.year,
        slot: item.slot,
        faculty: item.faculty ?? "",
        fileUrl: item.fileUrl,
        fileSize: item.fileSize ?? 0,
        fileHash: item.fileHash,
        textSample: item.textSample ?? "",
        uploaderId: item.userId,
        uploaderName: item.uploaderName ?? "Student",
        status: "approved",
        downloads: 0,
        views: 0,
      });
      await updateUpload(id, { status: "approved", paperId });
      try {
        if (item.aiAnalysis?.topics?.length) {
          // Analysis already exists — copy it, don't re-run Gemini.
          await updatePaper(paperId, { aiAnalysis: item.aiAnalysis });
        } else {
          if (!GEMINI_CONNECTED || !item.textSample || !item.subjectId) {
            throw new Error("AI analysis skipped: Gemini/textSample/subjectId missing");
          }
          const syllabus = await getSyllabus(item.subjectId);
          if (!syllabus?.modules?.length) {
            throw new Error("AI analysis skipped: no syllabus modules for subject");
          }
          const analysis = await analyzePaper({
            paperText: item.textSample,
            syllabusModules: syllabus.modules,
          });
          if (!analysis.topics?.length) {
            throw new Error("AI analysis returned no topics — not saved");
          }
          await updatePaper(paperId, {
            aiAnalysis: { ...analysis, analyzedAt: new Date().toISOString() },
          });
        }
      } catch (e) {
        // Approval already succeeded; surface the analysis failure instead
        // of swallowing it so it can be retried/backfilled.
        console.error("[Moderation] AI analysis save failed:", e);
        setDone((d) => [
          { id: `${id}-ai`, label: `${item.fileName ?? id} — approved, but AI analysis not saved (${e?.message ?? "unknown error"}).`, ok: false },
          ...d,
        ]);
      }
      setQueue((q) => q.filter((x) => x.id !== id));
      setDone((d) => [
        { id, label: `${item.fileName ?? id} — approved and published live.`, ok: true },
        ...d,
      ]);
    } catch (e) {
      setError(
        e?.message ? `Approval failed: ${e.message}` : "Approval failed."
      );
    }
  };

  const handleReject = async (id, reason, custom) => {
    const item = queue.find((q) => q.id === id);
    if (!item) return;
    try {
      const fullReason = custom.trim() ? `${reason} — ${custom.trim()}` : reason;
      await updateUpload(id, { status: "rejected", rejectionReason: fullReason });
      setQueue((q) => q.filter((x) => x.id !== id));
      setDone((d) => [
        {
          id,
          label: `${item.fileName ?? id} — rejected (${fullReason}).`,
          ok: false,
        },
        ...d,
      ]);
    } catch (e) {
      setError(
        e?.message ? `Rejection failed: ${e.message}` : "Rejection failed."
      );
    }
  };

  return (
    <AdminShell
      active="moderation"
      title="Moderation"
      subtitle="Review pending uploads with automated AI verification"
      badge={queue.length}
    >
      {error && (
        <div className="mb-4 rounded-[10px] border border-brick/40 bg-brick/5 px-4 py-3 text-sm text-brick">
          {error}
        </div>
      )}

      {done.length > 0 && (
        <div className="mb-4 space-y-2">
          {done.map((d) => (
            <div
              key={d.id}
              className={`rounded-[10px] border px-4 py-3 text-sm ${
                d.ok
                  ? "border-moss/40 bg-moss/5 text-text"
                  : "border-brick/40 bg-brick/5 text-text"
              }`}
            >
              {d.label}
            </div>
          ))}
        </div>
      )}

      {/* Tabs: All / Pending / AI Approved / Rejected */}
      <div className="mb-4 flex gap-2 overflow-x-auto pb-1" role="tablist" aria-label="Moderation queue tabs">
        {[
          { id: "all", label: "All", count: queue.length + rejected.length },
          { id: "pending", label: "Pending", count: queue.filter((q) => !isAiApproved(q)).length },
          { id: "ai", label: "AI Approved", count: queue.filter((q) => isAiApproved(q)).length },
          { id: "rejected", label: "Rejected", count: rejected.length },
        ].map((t) => {
          const isActive = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => setTab(t.id)}
              className={`inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-full border px-4 text-sm font-medium transition-colors ${
                isActive
                  ? "border-accent bg-accent/10 text-accent"
                  : "border-hairline text-text-dim hover:border-text-dim hover:text-text"
              }`}
            >
              {t.label}
              <span className="font-mono text-xs tabular-nums opacity-80">{t.count}</span>
            </button>
          );
        })}
      </div>

      {loading ? (
        <p className="py-10 text-center text-sm text-text-dim">Loading…</p>
      ) : tab === "rejected" ? (
        rejected.length === 0 ? (
          <EmptyState
            icon={<IcoX className="h-8 w-8" />}
            title="No rejected uploads"
            hint="Rejected submissions will be archived here for reference."
          />
        ) : (
          <div className="space-y-3">
            {rejected.map((item) => (
              <QueueRow
                key={item.id}
                item={item}
                subjectName={subjectMap[item.subjectId]}
                onApprove={handleApprove}
                onReject={handleReject}
                readOnly
              />
            ))}
          </div>
        )
      ) : (() => {
        const items =
          tab === "ai"
            ? queue.filter((q) => isAiApproved(q))
            : tab === "pending"
              ? queue.filter((q) => !isAiApproved(q))
              : queue;
        if (items.length === 0) {
          return (
            <EmptyState
              icon={<IcoCheck className="h-8 w-8" />}
              title="Queue is clear"
              hint="All pending submissions have been reviewed. New uploads will appear here."
            />
          );
        }
        return (
          <div className="space-y-3">
            {items.map((item) => (
              <QueueRow
                key={item.id}
                item={item}
                subjectName={subjectMap[item.subjectId]}
                onApprove={handleApprove}
                onReject={handleReject}
              />
            ))}
          </div>
        );
      })()}
    </AdminShell>
  );
}

/**
 * PaperVault — Admin Exam Countdown Settings (Direction A "Archive Noir").
 * 100% original. Mobile-first.
 * Route: /admin/exam
 *
 * Exam type dropdown + start/end date pickers + optional custom label.
 * Save → doc("settings", "examCountdown"). Home banner reads it live.
 */
import { useEffect, useState } from "react";
import { AdminShell } from "./adminUi.jsx";
import {
  Button,
  Card,
  MicroLabel,
  FieldLabel,
  Select,
  Input,
  TextArea,
} from "../../components/atoms.jsx";
import {
  getExamCountdown,
  saveExamCountdown,
  DEFAULT_EXAM_COUNTDOWN,
  getModerationMode,
  saveModerationMode,
  DEFAULT_MODERATION,
} from "../../firebase/db.js";

const EXAM_TYPES = ["CAT-1", "CAT-2", "FAT", "Lab FAT"];
const MODES = [
  { id: "ai", label: "AI Automated", hint: "AI checks duplicates and badges verified-unique papers in moderation. Admin still confirms before publishing." },
  { id: "manual", label: "Manual Review", hint: "AI is skipped. All submissions go to manual review (exact-duplicate files still blocked)." },
];

export default function ExamSettings() {
  const [examType, setExamType] = useState(DEFAULT_EXAM_COUNTDOWN.examType);
  const [startDate, setStartDate] = useState(DEFAULT_EXAM_COUNTDOWN.startDate);
  const [endDate, setEndDate] = useState(DEFAULT_EXAM_COUNTDOWN.endDate);
  const [label, setLabel] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");

  // Moderation mode (AI vs Manual)
  const [mode, setMode] = useState(DEFAULT_MODERATION.mode);
  const [modeSaving, setModeSaving] = useState(false);
  const [modeSaved, setModeSaved] = useState(false);
  const [modeError, setModeError] = useState("");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [s, m] = await Promise.all([getExamCountdown(), getModerationMode()]);
        if (!cancelled) {
          setExamType(s.examType);
          setStartDate(s.startDate);
          setEndDate(s.endDate);
          setLabel(s.label ?? "");
          setMode(m.mode === "ai" ? "ai" : "manual");
        }
      } catch (e) {
        if (!cancelled) {
          setError(e?.message ? `Failed to load settings: ${e.message}` : "Failed to load settings.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const today = new Date().toLocaleDateString("en-CA"); // YYYY-MM-DD local
  const stale = endDate && endDate < today;
  const valid = startDate && endDate && startDate <= endDate && !stale;

  const save = async () => {
    if (!valid || saving) return;
    setSaving(true);
    setError("");
    setSaved(false);
    try {
      await saveExamCountdown({
        examType,
        startDate,
        endDate,
        label: label.trim(),
      });
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } catch (e) {
      setError(e?.message ? `Failed to save settings: ${e.message}` : "Failed to save settings.");
    } finally {
      setSaving(false);
    }
  };

  const clearCountdown = async () => {
    if (saving) return;
    setSaving(true);
    setError("");
    setSaved(false);
    try {
      await saveExamCountdown({ examType, startDate: "", endDate: "", label: "" });
      setStartDate("");
      setEndDate("");
      setLabel("");
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } catch (e) {
      setError(e?.message ? `Failed to clear settings: ${e.message}` : "Failed to clear settings.");
    } finally {
      setSaving(false);
    }
  };

  const saveMode = async (next) => {
    if (modeSaving || next === mode) return;
    setModeSaving(true);
    setModeError("");
    setModeSaved(false);
    try {
      await saveModerationMode(next);
      setMode(next);
      setModeSaved(true);
      setTimeout(() => setModeSaved(false), 2500);
    } catch (e) {
      setModeError(e?.message ? `Failed to save mode: ${e.message}` : "Failed to save mode.");
    } finally {
      setModeSaving(false);
    }
  };

  return (
    <AdminShell
      active="exam"
      title="Exam Countdown"
      subtitle="Manage homepage examination countdown, dates, and moderation workflows"
      badge={0}
    >
      {error && (
        <div className="mb-4 rounded-[10px] border border-brick/40 bg-brick/5 px-4 py-3 text-sm text-brick">
          {error}
        </div>
      )}

      {saved && (
        <div className="mb-4 rounded-[10px] border border-moss/40 bg-moss/5 px-4 py-3 text-sm text-moss">
          Settings saved successfully — homepage banner updated.
        </div>
      )}

      {loading ? (
        <p className="py-10 text-center text-sm text-text-dim">Loading…</p>
      ) : (
        <Card className="max-w-xl p-4 md:p-5">
          <MicroLabel>Countdown settings</MicroLabel>

          <div className="mt-4 space-y-4">
            <div>
              <FieldLabel htmlFor="exam-type">Exam</FieldLabel>
              <Select
                id="exam-type"
                value={examType}
                onChange={(e) => setExamType(e.target.value)}
              >
                {EXAM_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </Select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <FieldLabel htmlFor="exam-start">Start date</FieldLabel>
                <Input
                  id="exam-start"
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="font-mono"
                />
              </div>
              <div>
                <FieldLabel htmlFor="exam-end">End date</FieldLabel>
                <Input
                  id="exam-end"
                  type="date"
                  value={endDate}
                  min={startDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="font-mono"
                />
              </div>
            </div>
            {startDate && endDate && startDate > endDate && (
              <p className="text-[13px] text-brick">
                End date cannot be prior to start date.
              </p>
            )}
            {stale && (
              <p className="text-[13px] text-brick">
                These dates are in the past — the homepage banner is hidden. Pick the next exam window.
              </p>
            )}

            <div>
              <FieldLabel htmlFor="exam-label">
                Custom label <span className="text-text-dim">(optional)</span>
              </FieldLabel>
              <TextArea
                id="exam-label"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="e.g. All examination slots · Morning & afternoon"
                rows={2}
              />
              <p className="mt-1 text-xs text-text-dim">
                Leave blank to automatically format based on selected date range.
              </p>
            </div>

            <Button
              onClick={save}
              disabled={saving || !valid}
              className="w-full"
            >
              {saving ? "Saving…" : "Save Countdown Settings"}
            </Button>
            <Button
              variant="secondary"
              onClick={clearCountdown}
              disabled={saving || (!startDate && !endDate && !label)}
              className="w-full"
            >
              Clear countdown
            </Button>
          </div>
        </Card>
      )}

      {!loading && (
        <Card className="mt-4 max-w-xl p-4 md:p-5">
          <MicroLabel>Moderation mode</MicroLabel>
          <p className="mt-1 text-xs text-text-dim">
            Determine how new document submissions are processed — automated or manual review.
          </p>

          {modeError && (
            <div className="mt-3 rounded-[10px] border border-brick/40 bg-brick/5 px-4 py-3 text-sm text-brick">
              {modeError}
            </div>
          )}
          {modeSaved && (
            <div className="mt-3 rounded-[10px] border border-moss/40 bg-moss/5 px-4 py-3 text-sm text-moss">
              Moderation mode saved — subsequent uploads will follow this policy.
            </div>
          )}

          <div className="mt-4 grid grid-cols-2 gap-2.5">
            {MODES.map((m) => {
              const isActive = mode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => saveMode(m.id)}
                  disabled={modeSaving}
                  aria-pressed={isActive}
                  className={`rounded-[10px] border p-3.5 text-left transition-colors ${
                    isActive
                      ? "border-accent bg-accent/10"
                      : "border-hairline bg-surface-plus hover:border-text-dim"
                  }`}
                >
                  <p className={`text-sm font-bold ${isActive ? "text-accent" : "text-text"}`}>
                    {m.label}
                    {isActive && modeSaving && "…"}
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-text-dim">{m.hint}</p>
                </button>
              );
            })}
          </div>
          <p className="mt-3 text-xs text-text-dim">
            Note: If AI services are unreachable, submissions gracefully fall back to manual review.
          </p>
        </Card>
      )}
    </AdminShell>
  );
}

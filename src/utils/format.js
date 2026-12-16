/**
 * PaperVault display formatters.
 */

const MONTHS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

/**
 * Normalize anything date-ish into a Date.
 * Accepts: Firestore Timestamp ({toDate()}), Date, epoch ms, ISO string.
 */
function toDate(ts) {
  // Note: epoch 0 is a valid timestamp — only null/undefined/"" are empty.
  if (ts == null || ts === "" || typeof ts === "boolean") return null;
  if (typeof ts?.toDate === "function") {
    const d = ts.toDate();
    return d instanceof Date && !Number.isNaN(d.getTime()) ? d : null;
  }
  // Raw Firestore Timestamp shape { seconds, nanoseconds }.
  if (typeof ts === "object" && typeof ts.seconds === "number") {
    const d = new Date(ts.seconds * 1000 + Math.floor((ts.nanoseconds ?? 0) / 1e6));
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (ts instanceof Date) return Number.isNaN(ts.getTime()) ? null : ts;
  if (typeof ts !== "number" && typeof ts !== "string") return null;
  const d = new Date(ts);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Format a timestamp as "8 Oct 2026".
 * @param {*} ts Firestore Timestamp | Date | number | string
 */
export function formatDate(ts) {
  const d = toDate(ts);
  if (!d) return "—";
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

/**
 * Format a timestamp as "8 Oct 2026, 7:30 PM" (for chat / history).
 * @param {*} ts
 */
export function formatDateTime(ts) {
  const d = toDate(ts);
  if (!d) return "—";
  let h = d.getHours();
  const ampm = h >= 12 ? "PM" : "AM";
  h = h % 12 || 12;
  const min = String(d.getMinutes()).padStart(2, "0");
  return `${formatDate(d)}, ${h}:${min} ${ampm}`;
}

/**
 * Format bytes as "2.4 MB" / "850 KB" / "312 B".
 * @param {number} bytes
 */
export function formatFileSize(bytes) {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes < 0)
    return "—";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 * 1024 * 1024)
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

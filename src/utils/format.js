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
  if (!ts) return null;
  if (typeof ts?.toDate === "function") return ts.toDate();
  if (ts instanceof Date) return ts;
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

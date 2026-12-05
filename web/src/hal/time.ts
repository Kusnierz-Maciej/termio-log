// Naive (time-zone-less) device times, kept in a Date's UTC fields. See models.ts.

/** A naive time from its wall-clock fields (month 1-12). */
export function naive(year: number, month: number, day: number, hour = 0, minute = 0, second = 0): Date {
  return new Date(Date.UTC(year, month - 1, day, hour, minute, second));
}

/** The browser's local wall-clock time as a naive time. */
export function naiveNow(): Date {
  return toNaive(new Date());
}

/** A real instant → the naive time showing the browser's local wall clock. */
export function toNaive(d: Date): Date {
  return naive(d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds());
}

const p2 = (n: number) => String(n).padStart(2, '0');

/** "yyyy-MM-dd". */
export function formatDate(d: Date): string {
  return `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}`;
}

/** "yyyy-MM-dd HH:mm:ss" (or without seconds). */
export function formatDateTime(d: Date, seconds = true): string {
  const t = `${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}`;
  return `${formatDate(d)} ${t}${seconds ? ':' + p2(d.getUTCSeconds()) : ''}`;
}

/** "HH:mm:ss". */
export function formatTime(d: Date): string {
  return `${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}:${p2(d.getUTCSeconds())}`;
}

/** C# round-trip ("O") format of an unspecified-kind DateTime: 2026-12-05T19:29:51.0000000. */
export function formatRoundTrip(d: Date): string {
  return `${formatDate(d)}T${formatTime(d)}.0000000`;
}

/**
 * "yyyy-MM-ddTHH:mm[:ss]" as given by <input type="datetime-local">, or the C# "O" form. A time
 * zone suffix (Z, +01:00) is ignored: device times are wall-clock times. Null if invalid.
 */
export function parseNaive(text: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?$/.exec(text.trim());
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1).map((v) => Number(v ?? 0));
  const r = naive(y, mo, d, h, mi, s);
  return r.getUTCMonth() === mo - 1 && r.getUTCDate() === d && h < 24 && mi < 60 && s < 60 ? r : null;
}

/** Value for <input type="datetime-local" step="1">. */
export function toInputValue(d: Date): string {
  return `${formatDate(d)}T${formatTime(d)}`;
}

/** C# TimeSpan "c" format: [d.]hh:mm:ss. */
export function formatTimeSpan(totalSeconds: number): string {
  const days = Math.floor(totalSeconds / 86400);
  const rest = totalSeconds % 86400;
  const t = `${p2(Math.floor(rest / 3600))}:${p2(Math.floor((rest % 3600) / 60))}:${p2(rest % 60)}`;
  return days > 0 ? `${days}.${t}` : t;
}

/** Parse [d.]hh:mm[:ss] into seconds; null if malformed. */
export function parseTimeSpan(text: string): number | null {
  const m = /^(?:(\d+)\.)?(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?$/.exec(text.trim());
  if (!m) return null;
  const [d, h, mi, s] = [m[1], m[2], m[3], m[4]].map((v) => Number(v ?? 0));
  if (h > 23 || mi > 59 || s > 59) return null;
  return d * 86400 + h * 3600 + mi * 60 + s;
}

/** Human duration, as the TUI's Ui.Duration: "3 d 4 h", "2 h 5 min", "4 min 3 s", "12 s". */
export function formatDuration(totalSeconds: number): string {
  const s = Math.floor(Math.abs(totalSeconds));
  if (s >= 86400) return `${Math.floor(s / 86400)} d ${Math.floor((s % 86400) / 3600)} h`;
  if (s >= 3600) return `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`;
  if (s >= 60) return `${Math.floor(s / 60)} min ${s % 60} s`;
  return `${s} s`;
}

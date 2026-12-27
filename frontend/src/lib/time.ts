// Everything shown to users is in US Central time. The API and databases use UTC
// (ISO strings ending in Z); day strings (YYYY-MM-DD) are Central calendar days.

export const TZ = 'America/Chicago';

const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });

/** Today's date in Central time, YYYY-MM-DD. */
export const todayCentral = (): string => dayFmt.format(new Date());

/** Central calendar day of a UTC timestamp. */
export const centralDay = (iso: string): string => dayFmt.format(new Date(iso));

/** Shift a YYYY-MM-DD day by n days (pure calendar arithmetic, no time zone involved). */
export const addDays = (day: string, n: number): string => {
  const [y, m, d] = day.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
};

/** Whether a string is a real calendar day: "2026-12-26", not "2026-13-45" or "2026-02-30". */
export const isDay = (s: string | null | undefined): s is string =>
  !!s && /^\d{4}-(0[1-9]|1[0-2])-\d{2}$/.test(s) && addDays(s, 0) === s;

// A plain day string has no time zone; format it as UTC so it never shifts.
const asDay = (day: string) => new Date(`${day}T12:00:00Z`);

/** "Monday, December 14" */
export const formatDayLong = (day: string) =>
  asDay(day).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric' });

/** "Mon 12/14" */
export const formatDayShort = (day: string) =>
  asDay(day).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'numeric', day: 'numeric' });

/** "12/6" */
export const formatMonthDay = (day: string) =>
  asDay(day).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'numeric', day: 'numeric' });

/** "12/25, 12:30 PM" in Central */
export const formatStamp = (iso: string) =>
  new Date(iso).toLocaleString('en-US', { timeZone: TZ, month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/** Tip time in Central: "7:30 PM" */
export const formatTime = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' });

/** "Dec 14, 3:15 PM" in Central */
export const formatDateTime = (iso: string) =>
  new Date(iso).toLocaleString('en-US', { timeZone: TZ, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/** Short zone label for the current date ("CST" / "CDT"). */
export const zoneLabel = (iso?: string) =>
  new Intl.DateTimeFormat('en-US', { timeZone: TZ, timeZoneName: 'short' })
    .formatToParts(iso ? new Date(iso) : new Date())
    .find(p => p.type === 'timeZoneName')?.value ?? 'CT';

// The current MVP's MySQL DATETIME values are stored as Asia/Seoul local time.
// It is NOT safe to use this conversion unchanged for arbitrary user time zones.
const LOCAL_TZ = 'Asia/Seoul';
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/;
const pad = (v) => String(v).padStart(2, '0');

export function validDate(s) {
  if (typeof s !== 'string' || !DATE_RE.test(s)) return false;
  const [year, month, day] = s.split('-').map(Number);
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() + 1 === month && d.getUTCDate() === day;
}
export function normalizeLocalTime(t) {
  if (typeof t !== 'string') return null;
  const m = t.match(TIME_RE);
  return m ? `${m[1]}:${m[2]}:${m[3] || '00'}` : null;
}
export function legacyDateTime(date, time) {
  const normalized = normalizeLocalTime(time);
  return validDate(date) && normalized ? `${date} ${normalized}` : null;
}
export function isoToSeoulDb(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return null;
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: LOCAL_TZ, year:'numeric', month:'2-digit', day:'2-digit',
    hour:'2-digit', minute:'2-digit', second:'2-digit', hourCycle:'h23'
  }).formatToParts(parsed).filter(p => p.type !== 'literal').map(p => [p.type,p.value]));
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second}`;
}
export function toDbDateTime(value, legacyDate, legacyTime) {
  return value !== undefined ? isoToSeoulDb(value) : legacyDateTime(legacyDate, legacyTime);
}
export function dbDateToIso(value) {
  if (!value) return null;
  const text = String(value).replace('T',' ').slice(0,19);
  return /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(text)
    ? `${text.replace(' ','T')}+09:00` : null;
}
export function utcDateToIso(value) {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();
  const raw = String(value).replace(' ','T');
  const d = new Date(raw.endsWith('Z') ? raw : `${raw}Z`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

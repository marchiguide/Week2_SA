// Recurrence rules for tasks, meetings and events
const RULES = ['daily', 'weekdays', 'weekly', 'monthly', 'yearly'];
const MAX_OCCURRENCES = 100;     // safety cap for generated series
const DEFAULT_HORIZON_DAYS = 180; // when no "until" date: generate ~6 months ahead

const pad = (n) => String(n).padStart(2, '0');
const toDate = (ymd) => { const [y, m, d] = ymd.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
const fmt = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const daysInMonth = (y, m) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();

/** Next date (YYYY-MM-DD) after `ymd` for a rule. `anchorDay` keeps e.g. "31st" across short months. */
function nextDate(ymd, rule, anchorDay) {
  const d = toDate(ymd);
  const anchor = anchorDay || d.getUTCDate();
  switch (rule) {
    case 'daily': d.setUTCDate(d.getUTCDate() + 1); return fmt(d);
    case 'weekdays':
      do { d.setUTCDate(d.getUTCDate() + 1); } while (d.getUTCDay() === 0 || d.getUTCDay() === 6);
      return fmt(d);
    case 'weekly': d.setUTCDate(d.getUTCDate() + 7); return fmt(d);
    case 'monthly': {
      const y = d.getUTCFullYear() + (d.getUTCMonth() === 11 ? 1 : 0);
      const m = (d.getUTCMonth() + 1) % 12;
      return fmt(new Date(Date.UTC(y, m, Math.min(anchor, daysInMonth(y, m)))));
    }
    case 'yearly': {
      const y = d.getUTCFullYear() + 1;
      const m = d.getUTCMonth();
      return fmt(new Date(Date.UTC(y, m, Math.min(anchor, daysInMonth(y, m)))));
    }
    default: return null;
  }
}

/** Day difference between two YYYY-MM-DD strings. */
const dayDiff = (a, b) => Math.round((toDate(b) - toDate(a)) / 86400000);
/** Shift a date or datetime string by n days, keeping the time part. */
function shiftDays(value, n) {
  if (!value) return value;
  const d = toDate(value.slice(0, 10));
  d.setUTCDate(d.getUTCDate() + n);
  return fmt(d) + value.slice(10);
}

/** All following occurrence dates after `firstYmd` (exclusive) up to `until` / horizon / cap. */
function occurrencesAfter(firstYmd, rule, until, todayYmd) {
  if (!RULES.includes(rule)) return [];
  const limit = until || shiftDays(todayYmd > firstYmd ? todayYmd : firstYmd, DEFAULT_HORIZON_DAYS);
  const anchor = toDate(firstYmd).getUTCDate();
  const out = [];
  let cur = firstYmd;
  while (out.length < MAX_OCCURRENCES - 1) {
    cur = nextDate(cur, rule, anchor);
    if (!cur || cur > limit) break;
    out.push(cur);
  }
  return out;
}

const LABEL = { daily: 'ทุกวัน', weekdays: 'ทุกวันทำงาน (จ–ศ)', weekly: 'ทุกสัปดาห์', monthly: 'ทุกเดือน', yearly: 'ทุกปี' };

module.exports = { RULES, LABEL, nextDate, shiftDays, dayDiff, occurrencesAfter, MAX_OCCURRENCES, DEFAULT_HORIZON_DAYS };

// Opening hours: validation, the text shown on the contact page, and the structured data Google reads.
// Plain JavaScript with no dependencies, so the website build can run on GitHub Actions without an install step.
// The admin screen has its own copy of formatHours (packages/shared/src/content.ts); a test keeps them identical.

export const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const SHORT = { mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat', sun: 'Sun' };
const FULL = { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' };
const TIME = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

/** null (not set) or all seven days, each {closed: true} or {open: 'HH:MM', close: 'HH:MM'} with open before close. */
export function validHours(h) {
  if (h === null || h === undefined) return true;
  if (typeof h !== 'object' || Array.isArray(h)) return false;
  const keys = Object.keys(h);
  if (keys.length !== 7 || !DAYS.every((d) => keys.includes(d))) return false;
  return DAYS.every((d) => {
    const v = h[d];
    if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
    const ks = Object.keys(v);
    if (ks.length === 1) return ks[0] === 'closed' && v.closed === true;
    return ks.length === 2 && typeof v.open === 'string' && typeof v.close === 'string'
      && TIME.test(v.open) && TIME.test(v.close) && v.open < v.close;
  });
}

function time12(t) {
  const [hh, mm] = t.split(':').map(Number);
  const suffix = hh < 12 ? 'am' : 'pm';
  const h = hh % 12 === 0 ? 12 : hh % 12;
  return `${h}:${String(mm).padStart(2, '0')} ${suffix}`;
}

const keyOf = (v) => (v.closed ? 'closed' : `${v.open}-${v.close}`);

/** "Mon–Fri 9:00 am–7:00 pm, Sat 9:00 am–5:00 pm, Sun closed". Consecutive days with the same hours are joined. */
export function formatHours(h) {
  if (!h) return '';
  const groups = [];
  for (const d of DAYS) {
    const k = keyOf(h[d]);
    const last = groups[groups.length - 1];
    if (last && last.key === k) last.days.push(d);
    else groups.push({ key: k, days: [d], value: h[d] });
  }
  if (groups.length === 1) {
    return groups[0].value.closed ? 'Closed' : `Every day ${time12(groups[0].value.open)}–${time12(groups[0].value.close)}`;
  }
  return groups
    .map((g) => {
      const days = g.days.length === 1 ? SHORT[g.days[0]] : `${SHORT[g.days[0]]}–${SHORT[g.days[g.days.length - 1]]}`;
      return g.value.closed ? `${days} closed` : `${days} ${time12(g.value.open)}–${time12(g.value.close)}`;
    })
    .join(', ');
}

/** Google's OpeningHoursSpecification entries: days with identical hours share one entry; closed days are left out. */
export function schemaHours(h) {
  if (!h) return [];
  const byKey = new Map();
  for (const d of DAYS) {
    if (h[d].closed) continue;
    const k = keyOf(h[d]);
    if (!byKey.has(k)) byKey.set(k, { days: [], open: h[d].open, close: h[d].close });
    byKey.get(k).days.push(d);
  }
  return [...byKey.values()].map((g) => ({
    '@type': 'OpeningHoursSpecification',
    dayOfWeek: g.days.map((d) => FULL[d]),
    opens: g.open,
    closes: g.close,
  }));
}

/** JSON written the way the existing pages write it (Python style: ", " and ": "), so the new text matches. */
export function pyJson(v) {
  if (Array.isArray(v)) return `[${v.map(pyJson).join(', ')}]`;
  if (v && typeof v === 'object') return `{${Object.entries(v).map(([k, x]) => `${JSON.stringify(k)}: ${pyJson(x)}`).join(', ')}}`;
  return JSON.stringify(v);
}

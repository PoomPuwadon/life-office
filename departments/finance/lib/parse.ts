// Pure helpers: amounts, dates as printed on Thai slips, recipient names and
// money. No I/O, so they are easy to test.

const BKK_OFFSET = 7 * 3600_000;

/** Thai digits (๐–๙) to Arabic. */
export const arabic = (s: string): string => s.replace(/[๐-๙]/g, d => String(d.charCodeAt(0) - 0x0e50));

/** "1,250.00 บาท", "฿ 89", "THB 1 250.5" → 1250, 89, 1250.5. Null if there is no single clear amount. */
export function parseAmount(text: string | null | undefined): number | null {
  if (!text) return null;
  const t = arabic(text).replace(/บาท|THB|฿|baht/gi, '').replace(/(\d)[,\s](?=\d{3}\b)/g, '$1').trim();
  const m = t.match(/-?\d+(?:\.\d{1,2})?/g);
  if (!m || m.length !== 1) return null;
  const v = Math.abs(Number(m[0]));
  return Number.isFinite(v) && v > 0 ? Math.round(v * 100) / 100 : null;
}

const THAI_MONTHS = [
  ['ม.ค.', 'มกราคม'], ['ก.พ.', 'กุมภาพันธ์'], ['มี.ค.', 'มีนาคม'], ['เม.ย.', 'เมษายน'], ['พ.ค.', 'พฤษภาคม'], ['มิ.ย.', 'มิถุนายน'],
  ['ก.ค.', 'กรกฎาคม'], ['ส.ค.', 'สิงหาคม'], ['ก.ย.', 'กันยายน'], ['ต.ค.', 'ตุลาคม'], ['พ.ย.', 'พฤศจิกายน'], ['ธ.ค.', 'ธันวาคม'],
];
const EN_MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

function monthFromName(name: string): number | null {
  const n = name.trim().toLowerCase();
  for (let i = 0; i < 12; i++) {
    const [abbr, full] = THAI_MONTHS[i];
    if (n === full || n === abbr || n === abbr.replace(/\./g, '') || n.replace(/\./g, '') === abbr.replace(/\./g, '')) return i + 1;
  }
  const en = EN_MONTHS.indexOf(n.slice(0, 3));
  return en >= 0 ? en + 1 : null;
}

const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const bkk = (y: number, mo: number, d: number, h: number, mi: number) => Date.UTC(y, mo - 1, d, h, mi) - BKK_OFFSET;

/**
 * Turns a printed year into a Common Era year. Buddhist-era years (2569) lose
 * 543. A two-digit year could be either (69 is BE 2569, 26 is CE 2026): the
 * reading closest to `near` wins, without going more than two days past it.
 */
function resolveYear(y: number, mo: number, d: number, near: number): number | null {
  if (y >= 2400) return y - 543;
  if (y >= 1900) return y;
  if (y >= 100) return null;
  const options = [2000 + y, 2500 + y - 543];
  const ok = options.filter(c => bkk(c, mo, d, 0, 0) <= near + 2 * 86400_000);
  const pool = ok.length ? ok : options;
  return pool.sort((a, b) => Math.abs(bkk(a, mo, d, 0, 0) - near) - Math.abs(bkk(b, mo, d, 0, 0) - near))[0];
}

export interface SlipDate { at: number; hasTime: boolean }

/**
 * Reads a date (and time) as printed on a slip or receipt, e.g.
 * "10 ต.ค. 69 14:32 น.", "10/10/2569 14:32", "2026-10-10", "10 Oct 2026", "6 oct".
 * `near` (epoch ms, usually the upload time) settles two-digit years.
 * Returns a Bangkok instant, or null if no real date is there.
 */
export function parseSlipDate(text: string | null | undefined, near: number): SlipDate | null {
  if (!text) return null;
  const t = arabic(text);
  const tm = t.match(/(\d{1,2}):(\d{2})(?::\d{2})?/) ?? t.match(/(\d{1,2})\.(\d{2})\s*น/);
  const rest = tm ? t.replace(tm[0], ' ') : t;
  let y: number | null = null, mo: number | null = null, d: number | null = null;
  let m: RegExpMatchArray | null;
  if ((m = rest.match(/(\d{4})-(\d{1,2})-(\d{1,2})/))) [y, mo, d] = [+m[1], +m[2], +m[3]];
  else if ((m = rest.match(/(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/))) [d, mo, y] = [+m[1], +m[2], +m[3]];
  else if ((m = rest.match(/(\d{1,2})\s*([\p{L}\p{M}.]+)\s*(\d{2,4})/u)) && monthFromName(m[2])) [d, mo, y] = [+m[1], monthFromName(m[2]), +m[3]];
  else if ((m = rest.match(/([A-Za-z]{3,})\.?\s+(\d{1,2}),?\s+(\d{4})/)) && monthFromName(m[1])) [mo, d, y] = [monthFromName(m[1]), +m[2], +m[3]];
  // No year ("6 oct", "Oct 6", "6 ต.ค."): the latest one that is not in the future.
  else if ((m = rest.match(/(\d{1,2})\s*([\p{L}\p{M}.]+)/u)) && monthFromName(m[2])) [d, mo] = [+m[1], monthFromName(m[2])];
  else if ((m = rest.match(/([A-Za-z]{3,})\.?\s+(\d{1,2})\b/)) && monthFromName(m[1])) [mo, d] = [monthFromName(m[1]), +m[2]];
  if (mo == null || d == null || mo < 1 || mo > 12) return null;
  if (y == null) {
    const thisYear = +bkkDay(near).slice(0, 4);
    y = bkk(thisYear, mo, d, 0, 0) <= near + 2 * 86400_000 ? thisYear : thisYear - 1;
  }
  const year = resolveYear(y, mo, d, near);
  if (year == null || d < 1 || d > daysIn(year, mo)) return null;
  const h = tm ? +tm[1] : 12, mi = tm ? +tm[2] : 0;
  if (h > 23 || mi > 59) return null;
  return { at: bkk(year, mo, d, h, mi), hasTime: !!tm };
}

const TITLES = /^(นาย|นางสาว|นาง|น\.ส\.|ด\.ช\.|ด\.ญ\.|เด็กชาย|เด็กหญิง|mr\.?|mrs\.?|ms\.?|miss)\s*/i;

/** The key a recipient is remembered by: no titles, masked account digits, case or extra spaces. */
export function recipientKey(name: string | null | undefined): string | null {
  if (!name) return null;
  let s = arabic(name).normalize('NFC').toLowerCase().trim();
  s = s.replace(TITLES, '');
  // Drop account numbers, masked or not, like xxx-x-x1234-x.
  s = s.split(/\s+/).filter(tok => !/^[x*\d-]+$/i.test(tok) || !/[\d*]|xx/i.test(tok)).join(' ');
  s = s.replace(/[\s.,]+/g, ' ').trim();
  return s || null;
}

/** ฿1,234 or ฿1,234.50. */
export function baht(v: number | null | undefined): string {
  const n = Number(v ?? 0);
  const whole = Math.abs(n - Math.round(n)) < 0.005;
  return `฿${n.toLocaleString('en-US', { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 })}`;
}

/** "October 2026" for '2026-10'. */
export function monthName(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return `${['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][m - 1]} ${y}`;
}

/** "10 Oct" for '2026-10-10'. */
export function shortDay(day: string): string {
  const [, m, d] = day.split('-').map(Number);
  return `${d} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1]}`;
}

/** Bangkok date (YYYY-MM-DD) of an instant. */
export const bkkDay = (ms: number): string => new Date(ms + BKK_OFFSET).toISOString().slice(0, 10);

export function addMonths(month: string, n: number): string {
  let [y, m] = month.split('-').map(Number);
  m += n;
  while (m > 12) { m -= 12; y++; }
  while (m < 1) { m += 12; y--; }
  return `${y}-${String(m).padStart(2, '0')}`;
}

export const monthDays = (month: string): number => daysIn(+month.slice(0, 4), +month.slice(5, 7));
export const monthEnd = (month: string): string => `${month}-${String(monthDays(month)).padStart(2, '0')}`;

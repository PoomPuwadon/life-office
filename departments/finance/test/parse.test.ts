import { describe, expect, it } from 'vitest';
import { baht, parseAmount, parseSlipDate, recipientKey } from '../lib/parse';

const NEAR = Date.parse('2026-10-12T03:00:00Z'); // 12 Oct 2026, 10:00 in Bangkok
const bkkIso = (ms: number) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 16);

describe('dates as printed on slips', () => {
  it('converts Buddhist-era years, full and two-digit, with Thai month names', () => {
    expect(bkkIso(parseSlipDate('10 ต.ค. 69 14:32 น.', NEAR)!.at)).toBe('2026-10-10T14:32');
    expect(bkkIso(parseSlipDate('10 ต.ค. 2569 - 14:32', NEAR)!.at)).toBe('2026-10-10T14:32');
    expect(bkkIso(parseSlipDate('1 มิ.ย. 69 08:05', NEAR)!.at)).toBe('2026-06-01T08:05');
    expect(bkkIso(parseSlipDate('28 กุมภาพันธ์ 2569 09:00', NEAR)!.at)).toBe('2026-02-28T09:00');
    expect(bkkIso(parseSlipDate('๑๐ ต.ค. ๖๙ ๑๔:๓๒ น.', NEAR)!.at)).toBe('2026-10-10T14:32');
  });

  it('reads numeric and English dates, and two-digit Common Era years', () => {
    expect(bkkIso(parseSlipDate('10/10/2569 14:32', NEAR)!.at)).toBe('2026-10-10T14:32');
    expect(bkkIso(parseSlipDate('10/10/26 14:32', NEAR)!.at)).toBe('2026-10-10T14:32');
    expect(bkkIso(parseSlipDate('2026-10-09 23:59', NEAR)!.at)).toBe('2026-10-09T23:59');
    expect(bkkIso(parseSlipDate('Oct 10, 2026 7:05', NEAR)!.at)).toBe('2026-10-10T07:05');
    expect(bkkIso(parseSlipDate('10 Oct 2026', NEAR)!.at)).toBe('2026-10-10T12:00');
    expect(parseSlipDate('10 Oct 2026', NEAR)!.hasTime).toBe(false);
  });

  it('gives a date with no year the latest year that is not in the future', () => {
    expect(bkkIso(parseSlipDate('6 oct', NEAR)!.at)).toBe('2026-10-06T12:00');
    expect(bkkIso(parseSlipDate('Oct 9', NEAR)!.at)).toBe('2026-10-09T12:00');
    expect(bkkIso(parseSlipDate('6 ต.ค. 14:00', NEAR)!.at)).toBe('2026-10-06T14:00');
    expect(bkkIso(parseSlipDate('20 oct', NEAR)!.at)).toBe('2025-10-20T12:00');
  });

  it('turns the 23:30 Bangkok time of a slip into the right instant (still that Bangkok day)', () => {
    expect(new Date(parseSlipDate('31 ต.ค. 69 23:30', NEAR)!.at).toISOString()).toBe('2026-10-31T16:30:00.000Z');
  });

  it('refuses what is not a real date', () => {
    expect(parseSlipDate(null, NEAR)).toBeNull();
    expect(parseSlipDate('31 ก.พ. 69', NEAR)).toBeNull();
    expect(parseSlipDate('no date here', NEAR)).toBeNull();
    expect(parseSlipDate('10 ต.ค. 69 25:10', NEAR)).toBeNull();
  });
});

describe('amounts', () => {
  it('reads one clear amount', () => {
    expect(parseAmount('1,250.00')).toBe(1250);
    expect(parseAmount('1,250.50 บาท')).toBe(1250.5);
    expect(parseAmount('฿ 89')).toBe(89);
    expect(parseAmount('12,345,678.90')).toBe(12345678.9);
    expect(parseAmount('๑,๒๕๐.๐๐')).toBe(1250);
  });

  it('gives up when there is no single clear amount', () => {
    expect(parseAmount(null)).toBeNull();
    expect(parseAmount('')).toBeNull();
    expect(parseAmount('0.00')).toBeNull();
    expect(parseAmount('1,250.00 fee 10.00')).toBeNull();
  });

  it('formats baht', () => {
    expect(baht(1250)).toBe('฿1,250');
    expect(baht(1250.5)).toBe('฿1,250.50');
  });
});

describe('recipient keys', () => {
  it('matches the same recipient with or without titles and account numbers', () => {
    const k = recipientKey('นาย สมชาย ใจดี');
    expect(k).toBe('สมชาย ใจดี');
    expect(recipientKey('สมชาย  ใจดี xxx-x-x1234-x')).toBe(k);
    expect(recipientKey('MR. JOHN SMITH')).toBe('john smith');
    expect(recipientKey('Max Coffee')).toBe('max coffee');
    expect(recipientKey('  ')).toBeNull();
  });
});

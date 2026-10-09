import { describe, expect, it } from 'vitest';
import { addMonths, atClock, bkkClock, bkkDay, inWindow, monthEnd, periodOf, weekStart } from '../src/time';

describe('Asia/Bangkok time', () => {
  it('rolls the day over at midnight Bangkok, 17:00 UTC', () => {
    expect(bkkDay(Date.parse('2026-10-11T16:59:59Z'))).toBe('2026-10-11');
    expect(bkkDay(Date.parse('2026-10-11T17:00:00Z'))).toBe('2026-10-12');
    expect(bkkClock(Date.parse('2026-10-11T17:30:00Z'))).toBe('00:30');
    expect(atClock('2026-10-12', '07:00')).toBe(Date.parse('2026-10-12T00:00:00Z'));
  });
  it('starts weeks on Monday and handles month ends', () => {
    expect(weekStart('2026-10-11')).toBe('2026-10-05'); // a Sunday
    expect(weekStart('2026-10-12')).toBe('2026-10-12'); // a Monday
    expect(periodOf('week', '2026-10-14')).toEqual({ key: '2026-10-12', start: '2026-10-12', end: '2026-10-18' });
    expect(monthEnd('2028-02')).toBe('2028-02-29');
    expect(addMonths('2026-12', 1)).toBe('2027-01');
  });
  it('knows quiet hours that wrap past midnight', () => {
    expect(inWindow('23:00', '22:30', '07:00')).toBe(true);
    expect(inWindow('06:59', '22:30', '07:00')).toBe(true);
    expect(inWindow('07:00', '22:30', '07:00')).toBe(false);
    expect(inWindow('13:00', '12:00', '14:00')).toBe(true);
  });
});

import { formatReceiptTime } from './receiptTime';

const NOW = new Date(2027, 0, 1, 13, 29).getTime();

describe('formatReceiptTime', () => {
  it('says Today and Yesterday', () => {
    expect(formatReceiptTime(new Date(2027, 0, 1, 9, 5).getTime(), NOW)).toMatch(/^Today, 9:05/);
    expect(formatReceiptTime(new Date(2026, 11, 31, 21, 45).getTime(), NOW)).toMatch(
      /^Yesterday, 9:45/,
    );
  });

  it('shows the date, with the year only when it differs', () => {
    const thisYear = formatReceiptTime(
      new Date(2027, 5, 3, 10, 0).getTime(),
      new Date(2027, 6, 1).getTime(),
    );
    expect(thisYear).toContain('3');
    expect(thisYear).not.toContain('2027');
    expect(formatReceiptTime(new Date(2026, 11, 20, 10, 0).getTime(), NOW)).toContain('2026');
  });
});

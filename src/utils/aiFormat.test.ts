import { describeLedgerEntry, expiresSoon, formatExpiry, formatLedgerAmount, threadSection } from './aiFormat';
import type { AiLedgerEntry } from '../types/ai';

const NOW = new Date('2026-12-28T10:00:00').getTime();
const DAY = 24 * 60 * 60 * 1000;
const iso = (ms: number) => new Date(ms).toISOString();

describe('formatExpiry', () => {
  it('counts days when close', () => {
    expect(formatExpiry(iso(NOW + 2 * 60 * 60 * 1000), NOW)).toBe('expires tomorrow');
    expect(formatExpiry(iso(NOW + 2.5 * DAY), NOW)).toBe('expires in 3 days');
    expect(formatExpiry(iso(NOW - DAY), NOW)).toBe('expires today');
  });

  it('gives a date when far, and nothing without one', () => {
    expect(formatExpiry(iso(NOW + 20 * DAY), NOW)).toMatch(/^expires /);
    expect(formatExpiry(null, NOW)).toBeNull();
    expect(formatExpiry('nope', NOW)).toBeNull();
  });

  it('flags three days or less as soon', () => {
    expect(expiresSoon(iso(NOW + 2 * DAY), NOW)).toBe(true);
    expect(expiresSoon(iso(NOW + 10 * DAY), NOW)).toBe(false);
  });
});

describe('threadSection', () => {
  it('groups pinned, today, yesterday and earlier', () => {
    expect(threadSection(true, NOW - 30 * DAY, NOW)).toBe('Pinned');
    expect(threadSection(false, NOW - 60 * 1000, NOW)).toBe('Today');
    expect(threadSection(false, NOW - DAY, NOW)).toBe('Yesterday');
    expect(threadSection(false, NOW - 5 * DAY, NOW)).toBe('Earlier');
  });
});

describe('ledger wording', () => {
  const entry = (reason: string, purpose: string | null = null): AiLedgerEntry =>
    ({ id: 1, modelKey: 'llama', delta: -1, reason, purpose, createdAt: iso(NOW) }) as AiLedgerEntry;

  it('says what happened in answers, never tokens or money', () => {
    expect(describeLedgerEntry(entry('grant'))).toBe('Won in the game');
    expect(describeLedgerEntry(entry('spend', 'group_ask'))).toBe('Answer in a group');
    expect(describeLedgerEntry(entry('spend', 'thread'))).toBe('Answer in Jewel AI');
    expect(describeLedgerEntry(entry('refund'))).toBe('Given back');
    expect(formatLedgerAmount(40, 'Llama')).toBe('+40 Llama');
    expect(formatLedgerAmount(-1, 'Llama')).toBe('−1 Llama');
  });
});

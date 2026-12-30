import type { AiLedgerEntry, AiModel } from '../types/ai';

const DAY_MS = 24 * 60 * 60 * 1000;

/** An expiry this close is flagged ("expires in 3 days"). */
export const EXPIRY_SOON_DAYS = 3;

/** "expires today", "expires in 3 days", or "expires 20 Jan". */
export function formatExpiry(iso: string | null, now = Date.now()): string | null {
  if (!iso) return null;
  const at = new Date(iso).getTime();
  if (Number.isNaN(at)) return null;
  const days = Math.ceil((at - now) / DAY_MS);
  if (days <= 0) return 'expires today';
  if (days === 1) return 'expires tomorrow';
  if (days <= EXPIRY_SOON_DAYS) return `expires in ${days} days`;
  const sameYear = new Date(at).getFullYear() === new Date(now).getFullYear();
  return `expires ${new Date(at).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    ...(sameYear ? {} : { year: 'numeric' }),
  })}`;
}

export function expiresSoon(iso: string | null, now = Date.now()): boolean {
  if (!iso) return false;
  const at = new Date(iso).getTime();
  return !Number.isNaN(at) && at - now <= EXPIRY_SOON_DAYS * DAY_MS;
}

/** "Open source" for Fast models, "Closed" for Smart ones. */
export function tierTag(model: Pick<AiModel, 'tier'> | undefined): string {
  return model?.tier === 'smart' ? 'Smart' : 'Fast';
}

export type ThreadSection = 'Pinned' | 'Today' | 'Yesterday' | 'Earlier';

/** Which list section a thread goes in. */
export function threadSection(isPinned: boolean, updatedTime: number, now = Date.now()): ThreadSection {
  if (isPinned) return 'Pinned';
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  if (updatedTime >= start.getTime()) return 'Today';
  if (updatedTime >= start.getTime() - DAY_MS) return 'Yesterday';
  return 'Earlier';
}

/** "9:42" today, "Mon" this week, else "12 Dec". */
export function formatThreadTime(ms: number, now = Date.now()): string {
  const d = new Date(ms);
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  if (ms >= start.getTime()) return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  if (ms >= start.getTime() - 6 * DAY_MS) return d.toLocaleDateString(undefined, { weekday: 'short' });
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

/** What a ledger row was, in the wallet's words: never tokens or money. */
export function describeLedgerEntry(entry: AiLedgerEntry): string {
  switch (entry.reason) {
    case 'grant':
      return 'Won in the game';
    case 'spend':
      switch (entry.purpose) {
        case 'group_ask':
          return 'Answer in a group';
        case 'direct_ask':
          return 'Answer in a chat';
        case 'private_ask':
          return 'Asked about a message';
        case 'catch_up':
          return 'Catch-up';
        default:
          return 'Answer in Jewel AI';
      }
    case 'refund':
      return 'Given back';
    case 'expire':
      return 'Expired';
    case 'revoke':
      return 'Taken back';
    default:
      return 'Change';
  }
}

/** "+40 Llama" / "−1 Llama". */
export function formatLedgerAmount(delta: number, modelName: string): string {
  return `${delta > 0 ? '+' : '−'}${Math.abs(delta)} ${modelName}`;
}

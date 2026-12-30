import type {
  AiAmountUnit,
  AiCreditGift,
  AiModality,
  Gift,
  StoryCardGift,
  CurrencyGift,
} from '../types/gifts';
import type { JewelEntry } from '../types/game';

/**
 * Pure helpers for the Game tab's gifts (CLAUDE.md "Game tab gifts"): which
 * gifts each tab and chip shows, in what order, whether one can be won, and
 * every string that names an AI amount.
 */

const SINGULAR: Record<AiAmountUnit, string> = {
  answers: 'answer',
  images: 'image',
  videos: 'video',
  minutes: 'minute',
  songs: 'song',
};

const numberFormat = new Intl.NumberFormat('en-IN');

/**
 * The one place an AI amount becomes text: "100 answers", "1 answer",
 * "20 images", "3 videos", "30 minutes of speech to text", "1 song". The unit
 * follows the modality (audio is minutes of speech, or songs for music) and is never "credits", "replies", "clips" or "min".
 * `modelName` goes between the number and the unit: "1,000 Llama answers".
 */
export function formatAiAmount(
  amount: number,
  unit: AiAmountUnit,
  unitDetail?: string,
  modelName?: string,
): string {
  const word = amount === 1 ? SINGULAR[unit] : unit;
  const parts = [numberFormat.format(amount), modelName, word, unitDetail].filter(Boolean);
  return parts.join(' ');
}

/**
 * An AI amount split for the Game tab card, which sets the number large and
 * the rest under it: { value: "100", unit: "answers" }, { value: "30", unit:
 * "minutes of speech to text" }. Same words as formatAiAmount.
 */
export function aiAmountParts(gift: AiCreditGift): { value: string; unit: string } {
  const { amount, unit, unitDetail } = gift.reward;
  const word = amount === 1 ? SINGULAR[unit] : unit;
  return { value: numberFormat.format(amount), unit: [word, unitDetail].filter(Boolean).join(' ') };
}

/**
 * A story card's line under its name on the Game tab: "New" until you own
 * it, "Set 3 of 8 collected" once you own it and more of its set, otherwise
 * "You own 1" / "You own 2".
 */
export function storyCardProgress(gift: StoryCardGift): string {
  if (gift.owned <= 0) return 'New';
  if (gift.owned === 1 && gift.setOwnedCount > 1) {
    return `Set ${gift.setOwnedCount} of ${gift.reward.setSize} collected`;
  }
  return `You own ${gift.owned}`;
}

/** A gift's stock on its card: "Unlimited", "12 left" or "Sold out". */
export function stockLabel(gift: Gift): string {
  if (gift.quantityLeft === null) return gift.inStock ? 'Unlimited' : 'Sold out';
  if (gift.quantityLeft <= 0) return 'Sold out';
  return `${numberFormat.format(gift.quantityLeft)} left`;
}

/** A gift's stock on its details page: as stockLabel, with the total when known ("12 of 50 left"). */
export function stockDetail(gift: Gift): string {
  const left = gift.quantityLeft;
  if (left === null || left <= 0 || gift.totalQuantity === null) return stockLabel(gift);
  return `${numberFormat.format(left)} of ${numberFormat.format(gift.totalQuantity)} left`;
}

/**
 * The heading of a gift's About text on its details page. An AI gift's text
 * says what its model can do, so it gets its own heading and sits right under
 * "You win"; other gifts keep "About" at the bottom.
 */
export function giftAboutTitle(gift: Gift): string {
  return gift.kind === 'ai_credit' ? 'What it can do' : 'About';
}

/** What a gift gives, as a card or "You win" line: "100 answers", "50 diamonds", "Hanuman's Leap". */
export function formatGiftAmount(gift: Gift): string {
  switch (gift.kind) {
    case 'ai_credit':
      return formatAiAmount(gift.reward.amount, gift.reward.unit, gift.reward.unitDetail);
    case 'currency': {
      const { amount, currency } = gift.reward;
      const word = currency === 'diamond' ? 'diamond' : 'coin';
      return `${numberFormat.format(amount)} ${amount === 1 ? word : `${word}s`}`;
    }
    case 'story_card':
      return gift.reward.name;
  }
}

/** The details page's button: "Win 100 answers", "Win 50 diamonds", "Win this card". */
export function winLabel(gift: Gift): string {
  if (gift.kind === 'story_card') return 'Win this card';
  return `Win ${formatGiftAmount(gift)}`;
}

function byPriority(a: Gift, b: Gift): number {
  return a.priority - b.priority || a.id - b.id;
}

/** The AI tab for one chip: that modality's models, open ones first, then closed, each by priority. */
export function aiGiftsFor(gifts: readonly Gift[], modality: AiModality): AiCreditGift[] {
  return gifts
    .filter((g): g is AiCreditGift => g.kind === 'ai_credit' && g.reward.modality === modality)
    .sort((a, b) => {
      const license = Number(a.reward.license === 'closed') - Number(b.reward.license === 'closed');
      return license || byPriority(a, b);
    });
}

/** Which modality chips have any gifts, in chip order. */
export function aiModalitiesWithGifts(gifts: readonly Gift[]): AiModality[] {
  const order: AiModality[] = ['text', 'image', 'video', 'audio'];
  return order.filter((m) => gifts.some((g) => g.kind === 'ai_credit' && g.reward.modality === m));
}

/** The Digital tab: story cards, then diamond packs, then coin packs, each by priority. */
export function digitalGifts(gifts: readonly Gift[]): (StoryCardGift | CurrencyGift)[] {
  const rank = (g: Gift) =>
    g.kind === 'story_card' ? 0 : g.kind === 'currency' && g.reward.currency === 'diamond' ? 1 : 2;
  return gifts
    .filter(
      (g): g is StoryCardGift | CurrencyGift => g.kind === 'story_card' || g.kind === 'currency',
    )
    .sort((a, b) => rank(a) - rank(b) || byPriority(a, b));
}

export interface RequirementRow {
  jeweltypeId: number;
  required: number;
  owned: number;
  met: boolean;
}

export type GiftCta = 'win' | 'collect' | 'level' | 'soon' | 'unavailable' | 'limit' | 'won';

export interface GiftReadiness {
  levelMet: boolean;
  rows: RequirementRow[];
  allJewelsMet: boolean;
  cta: GiftCta;
}

/** Whether `gift` can be won now, and if not, the first reason, in the order the details page shows them. */
export function giftReadiness(
  gift: Gift,
  level: number,
  jewels: readonly Pick<JewelEntry, 'jeweltype_id' | 'count'>[] | null | undefined,
): GiftReadiness {
  const rows = gift.requirements.map((r) => {
    const owned = jewels?.find((j) => j.jeweltype_id === r.jeweltypeId)?.count ?? 0;
    return { jeweltypeId: r.jeweltypeId, required: r.count, owned, met: owned >= r.count };
  });
  const levelMet = level >= gift.minLevel;
  const allJewelsMet = rows.every((r) => r.met);
  let cta: GiftCta;
  if (!gift.available) cta = 'soon';
  else if (!gift.repeatable && gift.wins > 0) cta = 'won';
  else if (!gift.inStock) cta = 'unavailable';
  else if (gift.weeklyCap !== null && gift.winsThisWeek >= gift.weeklyCap) cta = 'limit';
  else if (!levelMet) cta = 'level';
  else if (!allJewelsMet) cta = 'collect';
  else cta = 'win';
  return { levelMet, rows, allJewelsMet, cta };
}

/** "Open source" / "Closed": the only thing that sets a closed model's card apart. */
/**
 * The level a gift's Reach level row names: its `minLevel`, or 1 for a gift
 * open to every level (levels start at 1), so every gift states one.
 */
export function giftLevel(gift: Gift): number {
  return Math.max(1, gift.minLevel);
}

export function licenseTag(gift: AiCreditGift): string {
  return gift.reward.license === 'closed' ? 'Closed' : 'Open source';
}

export function rarityLabel(rarity: StoryCardGift['reward']['rarity']): string {
  return rarity.charAt(0).toUpperCase() + rarity.slice(1);
}

/** A fresh redeem id: 24 characters of [A-Za-z0-9], one per tap on Win. */
export function newRedeemRequestId(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let id = '';
  for (let i = 0; i < 24; i++) id += chars[Math.floor(Math.random() * chars.length)];
  return id;
}

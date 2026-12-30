/**
 * The Game tab's gifts, from ServerProjextX `GET /gifts/catalog` (CLAUDE.md
 * "Game tab gifts"). A gift is a currency pack, a story card or an AI model's
 * answers/images/videos/minutes. Kinds this app doesn't know are dropped by
 * the parser (gameserver/giftCatalogApi.ts), so the server can add kinds
 * without breaking older apps.
 */

export type GiftKind = 'currency' | 'story_card' | 'ai_credit';

export interface GiftRequirement {
  jeweltypeId: number;
  count: number;
}

interface GiftBase {
  id: number;
  name: string;
  priority: number;
  /** "Level N or above"; 0 = any level. */
  minLevel: number;
  requirements: GiftRequirement[];
  about: string | null;
  repeatable: boolean;
  /** False = "Coming soon" (an AI gift before its model is switched on). */
  available: boolean;
  inStock: boolean;
  /** Stock left, or null when the gift is unlimited. */
  quantityLeft: number | null;
  /** Stock the gift started with, or null when unlimited (or unknown). */
  totalQuantity: number | null;
  weeklyCap: number | null;
  winsThisWeek: number;
  /** Wins ever, by this user. */
  wins: number;
}

export type AiModality = 'text' | 'image' | 'video' | 'audio';
export type AiAmountUnit = 'answers' | 'images' | 'videos' | 'minutes' | 'songs';

export interface AiCreditReward {
  modelId: string;
  name: string;
  maker: string;
  modality: AiModality;
  license: 'open' | 'closed';
  amount: number;
  unit: AiAmountUnit;
  /** E.g. "of speech to text"; appended after the unit. */
  unitDetail?: string;
  logoUrl?: string;
  monogram: string;
  validDays: number;
  tags: string[];
}

export type CardRarity = 'common' | 'rare' | 'epic' | 'legendary';

export interface StoryCardReward {
  cardId: string;
  name: string;
  nameDevanagari?: string;
  setId: string;
  setName: string;
  setSize: number;
  rarity: CardRarity;
  artUrl?: string;
  /**
   * The stand-in art panel's colors (#rrggbb), per card, until `artUrl`
   * exists. Absent: the app tints the panel from the card's rarity.
   */
  artColors?: StoryCardArtColors;
}

export interface StoryCardArtColors {
  background: string;
  border: string;
  ink: string;
}

export interface CurrencyReward {
  currency: 'diamond' | 'coin';
  amount: number;
}

export interface AiCreditGift extends GiftBase {
  kind: 'ai_credit';
  reward: AiCreditReward;
}

export interface StoryCardGift extends GiftBase {
  kind: 'story_card';
  reward: StoryCardReward;
  /** How many copies of this card the user owns. */
  owned: number;
  /** Distinct cards of this card's set the user owns. */
  setOwnedCount: number;
}

export interface CurrencyGift extends GiftBase {
  kind: 'currency';
  reward: CurrencyReward;
}

export type Gift = AiCreditGift | StoryCardGift | CurrencyGift;

/** The Game tab's two gift tabs. */
export type GiftTab = 'ai' | 'digital';

/** A failed `POST /gifts/redeem`: the server's `code`, or `network`. */
export type RedeemGiftErrorCode =
  | 'level_too_low'
  | 'missing_jewels'
  | 'sold_out'
  | 'already_won'
  | 'weekly_limit'
  | 'not_available'
  | 'not_found'
  | 'network'
  | 'unknown';

export type RedeemGiftResult =
  | { ok: true; diamonds: number; coins: number; owned?: number; setOwnedCount?: number }
  | { ok: false; code: RedeemGiftErrorCode; message: string };

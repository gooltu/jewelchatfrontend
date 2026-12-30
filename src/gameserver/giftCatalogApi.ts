import { gameserverClient } from './client';
import type {
  AiCreditReward,
  CurrencyReward,
  Gift,
  GiftRequirement,
  StoryCardArtColors,
  StoryCardReward,
} from '../types/gifts';

interface GiftCatalogResponse {
  error: boolean;
  gifts: unknown[];
}

const AI_UNITS = { text: 'answers', image: 'images', video: 'videos', audio: 'minutes' } as const;

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
const str = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const int = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);
const optStr = (v: unknown): string | undefined => (str(v) ? v : undefined);

function parseRequirements(v: unknown): GiftRequirement[] | null {
  if (!Array.isArray(v)) return null;
  const out: GiftRequirement[] = [];
  for (const r of v) {
    if (!isObj(r) || !int(r.jeweltypeId) || !int(r.count)) return null;
    out.push({ jeweltypeId: r.jeweltypeId, count: r.count });
  }
  return out;
}

function parseAiReward(r: Record<string, unknown>): AiCreditReward | null {
  const modality = r.modality;
  if (modality !== 'text' && modality !== 'image' && modality !== 'video' && modality !== 'audio')
    return null;
  if (!str(r.modelId) || !str(r.name) || !str(r.maker) || !int(r.amount) || r.amount < 1)
    return null;
  return {
    modelId: r.modelId,
    name: r.name,
    maker: r.maker,
    modality,
    license: r.license === 'closed' ? 'closed' : 'open',
    amount: r.amount,
    // The unit follows the modality (CLAUDE.md "Wording for AI amounts"); the
    // server's text is only trusted to pick songs (music) over minutes (speech).
    unit: modality === 'audio' && r.unit === 'songs' ? 'songs' : AI_UNITS[modality],
    unitDetail: optStr(r.unitDetail),
    logoUrl: optStr(r.logoUrl),
    monogram: str(r.monogram) ? r.monogram : r.name.slice(0, 1),
    validDays: int(r.validDays) ? r.validDays : 0,
    tags: Array.isArray(r.tags) ? r.tags.filter(str) : [],
  };
}

function parseCardReward(r: Record<string, unknown>): StoryCardReward | null {
  const rarity = r.rarity;
  if (rarity !== 'common' && rarity !== 'rare' && rarity !== 'epic' && rarity !== 'legendary')
    return null;
  if (!str(r.cardId) || !str(r.name) || !str(r.setId) || !str(r.setName) || !int(r.setSize))
    return null;
  return {
    cardId: r.cardId,
    name: r.name,
    nameDevanagari: optStr(r.nameDevanagari),
    setId: r.setId,
    setName: r.setName,
    setSize: r.setSize,
    rarity,
    artUrl: optStr(r.artUrl),
    artColors: parseArtColors(r.artColors),
  };
}

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

/** A card's optional stand-in art colors: all three as #rrggbb, or none. */
function parseArtColors(v: unknown): StoryCardArtColors | undefined {
  if (typeof v !== 'object' || v === null) return undefined;
  const { background, border, ink } = v as Record<string, unknown>;
  const ok = (c: unknown): c is string => typeof c === 'string' && HEX_COLOR.test(c);
  return ok(background) && ok(border) && ok(ink) ? { background, border, ink } : undefined;
}

function parseCurrencyReward(r: Record<string, unknown>): CurrencyReward | null {
  if ((r.currency !== 'diamond' && r.currency !== 'coin') || !int(r.amount) || r.amount < 1)
    return null;
  return { currency: r.currency, amount: r.amount };
}

/** One catalog row, or null for an unknown kind or a malformed row (dropped). */
export function parseGift(raw: unknown): Gift | null {
  if (!isObj(raw) || !int(raw.id) || !isObj(raw.reward)) return null;
  const requirements = parseRequirements(raw.requirements);
  if (!requirements) return null;
  const base = {
    id: raw.id,
    name: str(raw.name) ? raw.name : '',
    priority: int(raw.priority) ? raw.priority : 0,
    minLevel: int(raw.minLevel) ? raw.minLevel : 0,
    requirements,
    about: str(raw.about) ? raw.about : null,
    repeatable: raw.repeatable !== false,
    available: raw.available === true,
    inStock: raw.inStock !== false,
    quantityLeft: int(raw.quantityLeft) && raw.quantityLeft >= 0 ? raw.quantityLeft : null,
    totalQuantity: int(raw.totalQuantity) && raw.totalQuantity >= 0 ? raw.totalQuantity : null,
    weeklyCap: int(raw.weeklyCap) ? raw.weeklyCap : null,
    winsThisWeek: int(raw.winsThisWeek) ? raw.winsThisWeek : 0,
    wins: int(raw.wins) ? raw.wins : 0,
  };
  switch (raw.kind) {
    case 'ai_credit': {
      const reward = parseAiReward(raw.reward);
      return reward ? { ...base, kind: 'ai_credit', reward } : null;
    }
    case 'story_card': {
      const reward = parseCardReward(raw.reward);
      return reward
        ? {
            ...base,
            kind: 'story_card',
            reward,
            owned: int(raw.owned) ? raw.owned : 0,
            setOwnedCount: int(raw.setOwnedCount) ? raw.setOwnedCount : 0,
          }
        : null;
    }
    case 'currency': {
      const reward = parseCurrencyReward(raw.reward);
      return reward ? { ...base, kind: 'currency', reward } : null;
    }
    default:
      return null;
  }
}

/** Wraps GET /gifts/catalog. Returns null on an error response. */
export async function getGiftCatalog(): Promise<Gift[] | null> {
  const { data } = await gameserverClient.get<GiftCatalogResponse>('/gifts/catalog');
  if (data.error || !Array.isArray(data.gifts)) return null;
  return data.gifts.map(parseGift).filter((g): g is Gift => g !== null);
}

import type { SVGIconName } from '@components/design-system';

/**
 * Real gameserver /getGiftTasks response row — one "WIN GIFTS" card on the
 * Game tab. `current_qty` is the remaining stock (decremented server-side on
 * every redeem). `cash`/`money` are carried through to match the wire shape
 * but unused — this version of JewelChat has no cash gifts.
 */
export interface GiftTask {
  id: number;
  priority: number;
  enabled: number;
  cash: number;
  productname: string;
  productdetail: string;
  product_pic: string;
  money: string;
  /** The product's cost when bought outright (GiftTaskDetailScreen's "Buy it now" panel). A decimal string or number, depending on the DB column type. */
  product_value: string | number;
  total_qty: number;
  current_qty: number;
  /** Added to the user's last-week level to get their target level for this gift (see GiftTaskUser.level). */
  plus_level: number;
  productlinks: string;
  created_at: string;
}

/** Real gameserver /getGiftTasksElements response row — one jewel requirement for a gift task. */
export interface GiftTaskElement {
  id: number;
  gifttask_id: number;
  jeweltype_id: number;
  count: number;
}

/**
 * Real gameserver /getGiftTaskLevel (and /checkGiftTaskCompletion) row — the
 * signed-in user's progress record for one gift task in the current weekly
 * cycle, created server-side on first fetch. `level` is the level the user
 * must reach to redeem.
 */
export interface GiftTaskUser {
  id: number;
  gifttask_id: number;
  user_id: number;
  cycle: number;
  level: number;
  done: number;
  expiration_at: string;
  giftwon_at: string | null;
  status: string | null;
}

/** One row of the Profile tab's "WIN GAME DIAMONDS" checklist. `jewelIcon` is
 * omitted for the referral rows, which have no collectible-jewel art.
 * `reward` is either a diamond payout (claimable once `progress` reaches 1)
 * or, for rows gated behind a higher level than the user has reached yet, the
 * level required to unlock the row at all, with the diamonds it will pay. */
export interface DiamondChecklistItem {
  id: string;
  /** UserAchievement row id (`userAchievements.id`), sent to POST /redeemAchievement. */
  userAchievementId: number;
  jewelIcon?: SVGIconName;
  text: string;
  /** 0–1 fraction toward completing the row. */
  progress: number;
  reward: { kind: 'diamonds'; amount: number } | { kind: 'level'; required: number; amount: number };
}

export interface ProfileSummary {
  username: string;
  avatarUri?: string;
}

/**
 * Real gameserver /getGameState response shape. `scores` has four
 * confirmed fields (level/points/max_level_points used to drive the header
 * gamebar — see useGamebarStats.ts; storesize is the jewelbox capacity
 * shown in the Jewel Store's progress bar — see JewelStoreSheet.tsx) plus
 * an index signature for whatever else the backend sends that isn't
 * modeled yet. `jewels` is a flat array with one row per jewel type
 * (`jeweltype_id` 0..17 — the design-system's j3..j17 icon set only covers
 * 3..17, see useJewelCounts.ts). Distinct from the mock UI types above
 * (Game tab placeholder data).
 */
export interface GameScores {
  level: number;
  points: number;
  max_level_points: number;
  storesize: number;
  [key: string]: unknown;
}

export interface JewelEntry {
  id: number;
  user_id: number;
  jeweltype_id: number;
  count: number;
  total_count: number;
  updated_at: string;
}

/**
 * The 15 "collectible jewel" types shown in the Jewel Store grid (j3..j17
 * icons) and picked from chat bubbles. game.jewels also carries entries for
 * jeweltype_id 0/1/2 (diamonds/coins/etc — the Profile tab's wallet, see
 * useWalletCounts.ts) which are a different currency and must never be
 * folded into a jewel-box capacity count.
 */
export const PICKABLE_JEWEL_TYPES = [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17] as const;

/** Sum of only the pickable jewel types' counts — see PICKABLE_JEWEL_TYPES. */
export function sumPickableJewels(jewels: JewelEntry[] | null | undefined): number {
  const pickableTypes: readonly number[] = PICKABLE_JEWEL_TYPES;
  return (jewels ?? [])
    .filter((jewel) => pickableTypes.includes(jewel.jeweltype_id))
    .reduce((sum, jewel) => sum + jewel.count, 0);
}

/**
 * The design-system's svgIcons set only defines `j3`-`j17` (see
 * PICKABLE_JEWEL_TYPES) plus `diamond`/`coin`/`xp`/`logo` — a jeweltype_id
 * outside that range has no icon and would crash SVGImageIcon ("Element
 * type is invalid... got undefined") if passed straight through as
 * `j${jeweltypeId}`. Resolve defensively instead of trusting a jeweltype_id
 * is always in the pickable 3-17 range. Shared by FactoryScreen.tsx and
 * useAchievementChecklist.ts.
 */
export function resolveJewelIcon(jeweltypeId: number): SVGIconName | null {
  if (jeweltypeId === 0) return 'diamond';
  if (jeweltypeId === 1) return 'coin';
  const pickableTypes: readonly number[] = PICKABLE_JEWEL_TYPES;
  if (pickableTypes.includes(jeweltypeId)) return `j${jeweltypeId}` as SVGIconName;
  return null;
}

export interface GameState {
  scores: GameScores;
  jewels: JewelEntry[];
}

/** Real gameserver /getTasks response row — backs the Game tab's horizontal task cards. */
export interface GameTask {
  id: number;
  task_id: number;
  is_bomb: number;
  coins: number;
  points: number;
  done: number;
  created_at: string;
  completed_at: string | null;
}

/** Real gameserver /getTaskElements response row — one jewel requirement for a task (keyed by GameTask.task_id, not GameTask.id). */
export interface TaskElement {
  id: number;
  task_id: number;
  jeweltype_id: number;
  count: number;
}

/**
 * One entry in game.pickedJewels — queued locally until POST /bulkPickJewelVerified flushes
 * it. `code` is the shared verification code from the /getJewels batch this jewel's
 * jeweltype_id was drawn from (see ChatMessage.JEWEL_CODE) — the backend only credits
 * a pick once it verifies `code` against that jewel.
 */
export interface PickedJewel {
  type: number;
  code: string;
}

/** A user's total jewel count (sum of game.jewels + queued game.pickedJewels) may never reach this. */
export const MAX_JEWEL_CAPACITY = 25;

/** Real gameserver /getFactories response row — a factory's static definition (catalog data, not per-user state). */
export interface FactoryDefinition {
  factory_id: number;
  jeweltype_id: number;
  count: number;
  level: number;
  /** Diamonds required to stop a running factory early (FactoryScreen's Stop button label). */
  diamond: number;
  /** Seconds. */
  duration: number;
}

/** Real gameserver /getFactories response row — one jewel material a factory consumes, keyed by factory_id. */
export interface FactoryMaterial {
  id: number;
  factory_id: number;
  jeweltype_id: number;
  count: number;
}

/**
 * A user's per-factory run state, keyed by factory_id — normalized for
 * Redux, NOT the raw /getUserFactory wire shape (see getUserFactoryApi.ts,
 * which parses each row's UTC "YYYY-MM-DD HH:mm:ss" start_time string into
 * this epoch-ms number so FactoryScreen's countdown can treat every
 * source of start_time — the initial fetch and a fresh POST /startFactory
 * response — identically).
 */
export interface UserFactory {
  id: number;
  factory_id: number;
  user_id: number;
  is_on: number;
  /** Epoch milliseconds. */
  start_time: number;
}

/** Real gameserver /getAchievements response row — an achievement's static definition (catalog data, not per-user state). `note` is carried through but not yet surfaced anywhere in the UI. */
export interface Achievement {
  achievement_id: number;
  /** Diamond reward for completing this achievement. */
  diamond: number;
  text: string;
  note: string;
}

/**
 * Real gameserver /getUsersAchievement response row — the signed-in user's
 * progress on one achievement, keyed by achievement_id. `level` is NOT a
 * 0-1 fraction — see SettingsScreen.tsx's computeAchievementProgress for
 * how it becomes the checklist row's target/denominator (differs by
 * achievement_id; some current_value sources aren't wired up yet).
 */
export interface UserAchievement {
  id: number;
  achievement_id: number;
  user_id: number;
  level: number;
}

/**
 * A referred user (the "children" array — see useAchievementChecklist.ts's
 * doc comment for why achievements 3-17 need this: their current_value is
 * a count of children whose level has reached a per-achievement
 * threshold). No backend flow wired up yet — childrenSlice.ts starts as an
 * empty array until the referrals feature lands.
 */
export interface Child {
  id: number;
  phone: string;
  name: string;
  level: number;
}

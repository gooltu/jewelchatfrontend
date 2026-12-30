import { useMemo } from 'react';
import { useAppSelector } from '@store/hooks';
import type { SVGIconName } from '@components/design-system';
import {
  resolveJewelIcon,
  type Achievement,
  type Child,
  type DiamondChecklistItem,
  type JewelEntry,
  type UserAchievement,
} from '@app-types/game';

/** Matches the `<img src='tN' />` token some achievement texts embed to reference a jewel type inline (e.g. "Collect <x> <img src='t3' />"). */
const JEWEL_IMG_TAG_PATTERN = /<img\s+src=['"]t(\d+)['"]\s*\/>/i;

/** Strips a `<img src='tN' />` token out of achievement text (the UI renders the jewel as a real icon via DiamondChecklistItem.jewelIcon instead, same slot ChecklistRow already had for this). */
function extractJewelIcon(text: string): { text: string; jewelIcon: SVGIconName | null } {
  const match = text.match(JEWEL_IMG_TAG_PATTERN);
  if (!match) return { text, jewelIcon: null };
  return {
    text: text.replace(JEWEL_IMG_TAG_PATTERN, '').replace(/\s+/g, ' ').trim(),
    jewelIcon: resolveJewelIcon(Number(match[1])),
  };
}

/**
 * The level a referred user (child) must reach to count toward referral
 * achievements 18-32: 5 for id 18, then +5 per id up to 75 for id 32. Matches
 * ServerProjextX controllers/achievements.js (redeemAchievement cases 18-32),
 * which is what actually decides the payout.
 */
export function childLevelThreshold(achievementId: number): number {
  return 5 * (achievementId - 17);
}

/**
 * Derives each achievement row's `current`/`max` progress values, mirroring
 * the server's checks in ServerProjextX controllers/achievements.js
 * (redeemAchievement). `level` (from UserAchievement) is NOT a 0-1 fraction:
 *
 *  - id 1, 2, 18-32: `level` itself IS the target/max.
 *      - id 2's current_value is game.jewels[jeweltype_id===2].total_count
 *        (every one ever collected, as the server counts it).
 *      - id 1's current_value is invitees.length.
 *      - id 18-32's current_value is a count of `children` (referrals)
 *        whose own level has reached childLevelThreshold(id).
 *  - id 3-17: max = level * 10; current_value is
 *    game.jewels[jeweltype_id===id].total_count — id lines up
 *    1:1 with jeweltype_id (both range 3-17, see PICKABLE_JEWEL_TYPES).
 */
function computeCurrentAndMax(
  achievementId: number,
  level: number,
  jewels: JewelEntry[] | null | undefined,
  children: Child[],
  invitees: unknown[],
): { current: number; max: number } {
  if (level <= 0) return { current: 0, max: 0 };

  if (achievementId === 2) {
    return { current: jewels?.find((j) => j.jeweltype_id === 2)?.total_count ?? 0, max: level };
  }
  if (achievementId === 1) {
    return { current: invitees.length, max: level };
  }
  if (achievementId >= 18 && achievementId <= 32) {
    const threshold = childLevelThreshold(achievementId);
    const current = children.filter((child) => child.level >= threshold).length;
    return { current, max: level };
  }
  if (achievementId >= 3 && achievementId <= 17) {
    const totalCount = jewels?.find((j) => j.jeweltype_id === achievementId)?.total_count ?? 0;
    return { current: totalCount, max: level * 10 };
  }
  return { current: 0, max: 0 };
}

export interface AchievementChecklistInput {
  achievements: Achievement[] | null | undefined;
  userAchievements: UserAchievement[] | null | undefined;
  jewels: JewelEntry[] | null | undefined;
  children: Child[];
  invitees: unknown[];
  /** The player's game level (scores.level), or null before /getGameState has loaded. */
  playerLevel: number | null;
}

/**
 * Maps the real /getAchievements + /getUsersAchievement data into the
 * Profile tab's checklist row shape (DiamondChecklistItem) — see
 * computeCurrentAndMax for the progress derivation.
 *
 * userAchievements is the primary/driving list, not achievements: an
 * achievement_id the user hasn't started (no row in /getUsersAchievement)
 * has no row here either, so it isn't rendered at all.
 *
 * The server only pays out a row once the player's game level has reached
 * the row's `level` (it rejects with "Illegal action" otherwise; new
 * accounts start at game level 1 with every row at level 2, and each payout
 * raises the row's level by 5). Such a row gets a `{ kind: 'level' }` reward,
 * which the Profile tab renders as a disabled "Level N · amount" button with a diamond. While the
 * player's level isn't known yet, rows are locked too rather than offering a
 * "Win" the server may refuse.
 */
export function buildAchievementChecklist({
  achievements,
  userAchievements,
  jewels,
  children,
  invitees,
  playerLevel,
}: AchievementChecklistInput): DiamondChecklistItem[] {
  const items: DiamondChecklistItem[] = [];
  for (const userAchievement of userAchievements ?? []) {
    const achievement = achievements?.find((a) => a.achievement_id === userAchievement.achievement_id);
    if (!achievement) {
      // No catalog entry (text/diamond reward) for this achievement_id —
      // can't render a row without it.
      if (__DEV__) {
        console.log(
          '[useAchievementChecklist] no achievements catalog entry for achievement_id',
          userAchievement.achievement_id,
        );
      }
      continue;
    }
    const { current, max } = computeCurrentAndMax(
      userAchievement.achievement_id,
      userAchievement.level,
      jewels,
      children,
      invitees,
    );
    const progress = max > 0 ? Math.min(1, current / max) : 0;
    // Every achievement_id's `text` may contain a literal `<x>` token to
    // substitute with its target — `max` (== level for ids 1/2/18-32,
    // level*10 for ids 3-17 — see computeCurrentAndMax) — and/or a
    // `<img src='tN' />` token referencing a jewel type (see extractJewelIcon).
    const substituted = achievement.text.replace(/<x>/g, String(max));
    const { text, jewelIcon } = extractJewelIcon(substituted);
    const unlocked = playerLevel !== null && playerLevel >= userAchievement.level;
    items.push({
      id: String(achievement.achievement_id),
      userAchievementId: userAchievement.id,
      jewelIcon: jewelIcon ?? undefined,
      text,
      progress,
      reward: unlocked
        ? { kind: 'diamonds', amount: achievement.diamond }
        : { kind: 'level', required: userAchievement.level, amount: achievement.diamond },
    });
  }
  return items;
}

/** The Profile tab's achievement checklist, built from Redux by buildAchievementChecklist. */
export function useAchievementChecklist(): DiamondChecklistItem[] {
  const achievements = useAppSelector((state) => state.achievements.achievements);
  const userAchievements = useAppSelector((state) => state.userAchievements.userAchievements);
  const jewels = useAppSelector((state) => state.game.jewels);
  const children = useAppSelector((state) => state.children.children);
  const invitees = useAppSelector((state) => state.invitees.invitees);
  const playerLevel = useAppSelector((state) => state.game.scores?.level ?? null);
  return useMemo(
    () => buildAchievementChecklist({ achievements, userAchievements, jewels, children, invitees, playerLevel }),
    [achievements, userAchievements, jewels, children, invitees, playerLevel],
  );
}

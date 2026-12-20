import { isAxiosError } from 'axios';
import { gameserverClient } from './client';

interface RedeemAchievementResponse {
  error: boolean;
  message?: string;
  /** 100 when the achievement was paid out; below 100 when the server found it not complete yet (nothing credited). */
  percent?: number;
}

export type RedeemAchievementResult =
  | { ok: true }
  | { ok: false; reason: 'rejected'; message?: string }
  | { ok: false; reason: 'incomplete'; percent: number };

/**
 * Wraps POST /redeemAchievement { id } where `id` is the UserAchievement row id
 * (userAchievements.id, not achievement_id).
 *
 * The server answers `{ error: false, percent: 100 }` when it paid out, and
 * `{ error: false, percent: <100 }` when its own progress check says the
 * achievement isn't done yet (nothing credited). It rejects with
 * `{ error: true, message }` (HTTP 500/409), e.g. "Illegal action" when the
 * player's game level is below the achievement's level.
 */
export async function redeemAchievement(id: number): Promise<RedeemAchievementResult> {
  try {
    const { data } = await gameserverClient.post<RedeemAchievementResponse>('/redeemAchievement', {
      id,
    });
    if (data.error) return { ok: false, reason: 'rejected', message: data.message };
    if (typeof data.percent === 'number' && data.percent < 100) {
      return { ok: false, reason: 'incomplete', percent: data.percent };
    }
    return { ok: true };
  } catch (err) {
    const body = isAxiosError(err)
      ? (err.response?.data as RedeemAchievementResponse | undefined)
      : undefined;
    if (body?.error) return { ok: false, reason: 'rejected', message: body.message };
    throw err;
  }
}

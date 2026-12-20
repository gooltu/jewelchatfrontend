import { isAxiosError } from 'axios';
import { gameserverClient } from './client';

interface RedeemAchievementResponse {
  error: boolean;
  message?: string;
}

/**
 * Wraps POST /redeemAchievement { id } where `id` is the UserAchievement row id
 * (userAchievements.id, not achievement_id). Returns whether the redeem succeeded.
 */
export async function redeemAchievement(id: number): Promise<boolean> {
  try {
    const { data } = await gameserverClient.post<RedeemAchievementResponse>('/redeemAchievement', {
      id,
    });
    return !data.error;
  } catch (err) {
    const body = isAxiosError(err)
      ? (err.response?.data as RedeemAchievementResponse | undefined)
      : undefined;
    if (body?.error) return false;
    throw err;
  }
}

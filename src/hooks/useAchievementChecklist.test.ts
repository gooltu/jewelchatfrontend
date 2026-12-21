// buildAchievementChecklist: the Profile tab's "Win game diamonds" rows must
// only offer "Win" when ServerProjextX's /redeemAchievement would pay out.
import type { Achievement, Child, JewelEntry, UserAchievement } from '@app-types/game';
import { buildAchievementChecklist, childLevelThreshold } from './useAchievementChecklist';

jest.mock('@store/hooks', () => ({ useAppSelector: jest.fn() }));

const catalog: Achievement[] = [
  { achievement_id: 2, diamond: 1, text: 'Collect <x> referral jewels', note: '' },
  { achievement_id: 4, diamond: 2, text: "Collect <x> <img src='t4' />", note: '' },
  { achievement_id: 24, diamond: 3, text: '<x> referred users reached level 35', note: '' },
];

function jewel(type: number, count: number, totalCount: number): JewelEntry {
  return {
    id: type,
    user_id: 1,
    jeweltype_id: type,
    count,
    total_count: totalCount,
    updated_at: '',
  };
}

function row(id: number, achievementId: number, level: number): UserAchievement {
  return { id, achievement_id: achievementId, user_id: 1, level };
}

function child(level: number): Child {
  return { id: level, phone: '', name: '', level };
}

function build(overrides: Partial<Parameters<typeof buildAchievementChecklist>[0]>) {
  return buildAchievementChecklist({
    achievements: catalog,
    userAchievements: [],
    jewels: [],
    children: [],
    invitees: [],
    playerLevel: 10,
    ...overrides,
  });
}

describe('buildAchievementChecklist', () => {
  test('a complete row is locked behind its level while the player is below it', () => {
    const [item] = build({
      userAchievements: [row(11, 4, 2)],
      jewels: [jewel(4, 20, 20)],
      playerLevel: 1,
    });
    expect(item.progress).toBe(1);
    expect(item.reward).toEqual({ kind: 'level', required: 2, amount: 2 });
  });

  test('a locked row still shows total_count against its level max', () => {
    const [item] = build({
      userAchievements: [row(11, 4, 2)],
      jewels: [jewel(4, 1, 5)], // holds 1, has collected 5 of 2 * 10
      playerLevel: 1,
    });
    expect(item.progress).toBe(0.25);
    expect(item.reward).toEqual({ kind: 'level', required: 2, amount: 2 });
  });

  test('the same row offers its diamonds once the player reaches that level', () => {
    const [item] = build({
      userAchievements: [row(11, 4, 2)],
      jewels: [jewel(4, 20, 20)],
      playerLevel: 2,
    });
    expect(item).toMatchObject({
      id: '4',
      userAchievementId: 11,
      text: 'Collect 20',
      jewelIcon: expect.any(String),
      progress: 1,
      reward: { kind: 'diamonds', amount: 2 },
    });
  });

  test('rows stay locked until the player level has loaded', () => {
    const [item] = build({ userAchievements: [row(11, 4, 2)], playerLevel: null });
    expect(item.reward).toEqual({ kind: 'level', required: 2, amount: 2 });
  });

  test('achievement 2 counts every referral jewel ever collected (total_count)', () => {
    const [item] = build({ userAchievements: [row(12, 2, 7)], jewels: [jewel(2, 1, 7)] });
    expect(item.progress).toBe(1);
  });

  test('referral achievements use the server levels (5 per id step, 35 for id 24)', () => {
    expect(childLevelThreshold(18)).toBe(5);
    expect(childLevelThreshold(24)).toBe(35);
    expect(childLevelThreshold(32)).toBe(75);
    const [item] = build({
      userAchievements: [row(13, 24, 2)],
      children: [child(35), child(36), child(34)],
    });
    expect(item.progress).toBe(1);
  });

  test('skips rows with no catalog entry', () => {
    expect(build({ userAchievements: [row(14, 99, 2)] })).toEqual([]);
  });
});

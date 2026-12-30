// Game control for the E2E game suite, through the JewelChat admin API (the same
// endpoints the JewelChatAdmin app uses). Mounted on the bot server so Maestro
// flows reach it through scripts/bot.js, and so the admin credentials stay in
// this process (E2E_ADMIN_EMAIL / E2E_ADMIN_PASSWORD from e2e/.env.local).
//
// Every route acts on the device under test only, never on a user id or phone
// taken from the request. The server also refuses game control outside the
// 90000000NN test pool.
//
// Routes (POST, JSON body):
//   /game-state                    -> { scores, jewels: { [type]: count }, pickable, tasks, futuretasks }
//   /game-set-jewels  { jewels }   "3:5,6:0" -> sets those counts
//   /game-queue       { tasks }    "10,bomb125:1" -> replaces the upcoming-task queue
//                                  (bomb<id>:<minutes>); { activate: true } also starts the first
//   /game-activate                 starts the next queued task now
//   /game-wait        { jewel, count|atLeast, pickableAtLeast, level, pointsAtLeast,
//                       taskDone, task+bombStatus, timeoutMs }
//                                  -> polls /game-state until every given condition holds (408 on timeout)
//   /game-gift-setup  { giftKind, jewels, qty }
//                                  creates/updates this device's "E2E test gift NN" (giftKind
//                                  currency: 5 diamonds, the default) or "E2E test gift NN card"
//                                  (story_card), enabled; qty "unlimited" = no stock limit
//   /game-gift-off                 disables both

const TEST_NUMBER = /^90000000\d\d$/;
export const TEST_GIFT_PREFIX = 'E2E test gift';

export function gameRoutes({ cfg, getDevice, HttpError, log }) {
  if (!TEST_NUMBER.test(cfg.devicePhone)) {
    // Never control the game of anything but a reserved test account.
    return {};
  }
  const base = `${cfg.gameserver}/admin`;
  // One gift per device: the emulator and the simulator run their game cases at
  // the same time, and a stock-1 gift won on one would be gone on the other.
  const giftName = `${TEST_GIFT_PREFIX} ${cfg.devicePhone.slice(-2)}`;
  let token = null;

  async function login() {
    const email = process.env.E2E_ADMIN_EMAIL;
    const password = process.env.E2E_ADMIN_PASSWORD;
    if (!email || !password) throw new HttpError(500, 'set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD in e2e/.env.local');
    const res = await fetch(`${base}/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.token) throw new HttpError(502, `admin login failed (${res.status})`);
    token = data.token;
  }

  async function admin(method, route, body, retried = false) {
    if (!token) await login();
    const res = await fetch(`${base}${route}`, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (res.status === 401 && !retried) {
      token = null;
      return admin(method, route, body, true);
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.error) {
      const hint = res.status === 404 && /jewels|activate/.test(route) ? ' (game-control endpoints not deployed?)' : '';
      throw new HttpError(res.status === 404 ? 502 : res.status, `${method} /admin${route} -> ${res.status} ${data.message ?? ''}${hint}`.trim());
    }
    return data;
  }

  function userId() {
    const device = getDevice();
    if (!device) throw new HttpError(503, 'device identity not resolved yet');
    return device.userId;
  }

  async function state() {
    const d = await admin('GET', `/users/${userId()}`);
    const jewels = {};
    for (const j of d.jewels) jewels[j.jeweltype_id] = j.count;
    // The jewel store holds j3..j17; diamonds (0), coins (1) and referrals (2) don't count.
    let pickable = 0;
    for (let t = 3; t <= 17; t += 1) pickable += jewels[t] ?? 0;
    return { scores: d.scores, jewels, pickable, tasks: d.tasks, futuretasks: d.futuretasks };
  }

  /** "3:5,6:0" | { "3": 5 } | [{ jeweltype_id, count }] -> [{ jeweltype_id, count }] */
  function jewelList(v) {
    if (Array.isArray(v)) return v.map((j) => ({ jeweltype_id: Number(j.jeweltype_id), count: Number(j.count) }));
    if (v && typeof v === 'object') return Object.entries(v).map(([t, c]) => ({ jeweltype_id: Number(t), count: Number(c) }));
    return String(v ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((pair) => {
        const [t, c] = pair.split(':').map(Number);
        if (!Number.isInteger(t) || !Number.isInteger(c)) throw new HttpError(400, `bad jewel "${pair}" (want type:count)`);
        return { jeweltype_id: t, count: c };
      });
  }

  /** "10,bomb125:1" -> queue entries */
  function queueList(v) {
    return String(v ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((item) => {
        const bomb = /^bomb(\d+)(?::(\d+))?$/.exec(item);
        if (bomb) {
          const entry = { task_id: Number(bomb[1]), is_bomb: true };
          if (bomb[2]) entry.bomb_minutes = Number(bomb[2]);
          return entry;
        }
        if (!/^\d+$/.test(item)) throw new HttpError(400, `bad task "${item}" (want <id> or bomb<id>[:minutes])`);
        return { task_id: Number(item), is_bomb: false };
      });
  }

  function holds(s, b) {
    const failed = [];
    if (b.jewel !== undefined) {
      const have = s.jewels[Number(b.jewel)] ?? 0;
      if (b.count !== undefined && have !== Number(b.count)) failed.push(`jewel ${b.jewel} is ${have}, want ${b.count}`);
      if (b.atLeast !== undefined && have < Number(b.atLeast)) failed.push(`jewel ${b.jewel} is ${have}, want >= ${b.atLeast}`);
    }
    if (b.pickableAtLeast !== undefined && s.pickable < Number(b.pickableAtLeast)) {
      failed.push(`store holds ${s.pickable} jewels, want >= ${b.pickableAtLeast}`);
    }
    if (b.level !== undefined && Number(s.scores?.level) !== Number(b.level)) failed.push(`level is ${s.scores?.level}, want ${b.level}`);
    if (b.pointsAtLeast !== undefined && Number(s.scores?.total_points) < Number(b.pointsAtLeast)) {
      failed.push(`total_points is ${s.scores?.total_points}, want >= ${b.pointsAtLeast}`);
    }
    if (b.taskDone !== undefined || b.bombStatus !== undefined) {
      const task = s.tasks.find((t) => t.task_id === Number(b.taskDone ?? b.task));
      if (!task) failed.push(`no task ${b.taskDone ?? b.task}`);
      else {
        if (b.taskDone !== undefined && !task.done) failed.push(`task ${task.task_id} not done`);
        if (b.bombStatus !== undefined && task.bomb_status !== Number(b.bombStatus)) {
          failed.push(`task ${task.task_id} bomb_status ${task.bomb_status}, want ${b.bombStatus}`);
        }
      }
    }
    return failed;
  }

  async function testGifts() {
    const { gifts } = await admin('GET', '/gifts');
    return gifts.filter((g) => g.productname === giftName || g.productname === `${giftName} card`);
  }

  return {
    'POST /game-state': () => state(),

    'POST /game-set-jewels': async (b) => {
      const jewels = jewelList(b.jewels);
      if (!jewels.length) throw new HttpError(400, 'jewels is required');
      await admin('PUT', `/users/${userId()}/jewels`, { jewels });
      log('game', 'set jewels', JSON.stringify(jewels));
      return state();
    },

    'POST /game-queue': async (b) => {
      const entries = queueList(b.tasks);
      await admin('PUT', `/users/${userId()}/futuretasks`, { entries });
      let activated = false;
      if (b.activate && String(b.activate) !== 'false') {
        ({ activated } = await admin('POST', `/users/${userId()}/futuretasks/activate`));
      }
      log('game', 'queue', JSON.stringify(entries), activated ? '(first started)' : '');
      return { ...(await state()), activated };
    },

    'POST /game-activate': async () => {
      const { activated } = await admin('POST', `/users/${userId()}/futuretasks/activate`);
      if (!activated) throw new HttpError(409, 'the upcoming-task queue is empty');
      return { ...(await state()), activated };
    },

    'POST /game-wait': async (b) => {
      const deadline = Date.now() + Number(b.timeoutMs ?? 20000);
      let s;
      let failed;
      do {
        s = await state();
        failed = holds(s, b);
        if (!failed.length) return s;
        await new Promise((r) => setTimeout(r, 1000));
      } while (Date.now() < deadline);
      throw new HttpError(408, failed.join('; '));
    },

    'POST /game-gift-setup': async (b) => {
      const kind = b.giftKind ?? 'currency';
      if (kind !== 'currency' && kind !== 'story_card') throw new HttpError(400, 'giftKind must be currency or story_card');
      const jewels = jewelList(b.jewels ?? '3:1').map((j) => ({ jeweltype_id: j.jeweltype_id, count: j.count }));
      const qty = b.qty === 'unlimited' ? null : Number(b.qty ?? 1);
      const name = kind === 'currency' ? giftName : `${giftName} card`;
      const suffix = cfg.devicePhone.slice(-2);
      const reward =
        kind === 'currency'
          ? { currency: 'diamond', amount: 5 }
          : { cardId: `e2e-card-${suffix}`, name, setId: `e2e-${suffix}`, setName: 'E2E', setSize: 8, rarity: 'common' };
      const input = {
        kind,
        productname: name,
        reward,
        about: 'Automated test gift. Not a real prize.',
        min_level: 0,
        priority: 0,
        total_qty: qty,
        current_qty: qty,
        enabled: true,
        jewels,
      };
      const { gifts } = await admin('GET', '/gifts');
      const existing = gifts.find((g) => g.productname === name && g.kind === kind);
      const { gift } = existing
        ? await admin('PUT', `/gifts/${existing.id}`, { ...input, expected_current_qty: existing.current_qty })
        : await admin('POST', '/gifts', input);
      log('game', 'test gift', gift.id, kind, 'enabled, qty', qty ?? 'unlimited', JSON.stringify(jewels));
      return { gift, id: gift.id, name };
    },

    'POST /game-gift-off': async () => {
      const ids = [];
      for (const g of await testGifts()) {
        if (g.enabled) await admin('PUT', `/gifts/${g.id}/enabled`, { enabled: false });
        ids.push(g.id);
      }
      log('game', 'test gift off', ids.join(','));
      return { ids };
    },
  };
}

// Profile pictures for the avatar suite (I01–I04): makes a distinct PNG per
// bot, uploads it the way the app does (profilePicService.uploadMyProfilePic:
// /getProfilePicUploadUrl, then a PUT to the signed URL), clears the device's
// avatar disk cache, and collects load timings the flows report.
//
// No image library: the PNG encoder below is ~40 lines over node:zlib, so the
// bot server keeps its zero-native-deps setup. Pictures are deterministic per
// (seed, index), so a run's pictures can be regenerated exactly.

import { appendFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { deflateSync } from 'node:zlib';

// ---- PNG ------------------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const typeAndData = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(typeAndData));
  return Buffer.concat([len, typeAndData, crc]);
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hsl(h, s, l) {
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
  return [Math.round(f(0) * 255), Math.round(f(8) * 255), Math.round(f(4) * 255)];
}

/**
 * A size×size RGB PNG: a diagonal two-colour gradient with a contrasting disc,
 * hues picked from `seed`, so every bot's picture is easy to tell apart in a
 * screenshot. `noise` (0–64) adds per-pixel grain, which defeats compression:
 * even noise 1 makes a big PNG large: it's how the suite gets file sizes from
 * a few KB up to ~1 MB.
 */
export function makeAvatarPng({ seed, size = 512, noise = 0 }) {
  const rand = mulberry32(seed);
  const hue = rand() * 360;
  const from = hsl(hue, 0.7, 0.45);
  const to = hsl((hue + 60) % 360, 0.7, 0.6);
  const disc = hsl((hue + 180) % 360, 0.8, 0.55);
  const cx = size * (0.35 + rand() * 0.3);
  const cy = size * (0.35 + rand() * 0.3);
  const r2 = (size * (0.2 + rand() * 0.1)) ** 2;
  const stride = size * 3 + 1;
  const raw = Buffer.alloc(stride * size);
  for (let y = 0; y < size; y += 1) {
    raw[y * stride] = 0; // filter: none
    for (let x = 0; x < size; x += 1) {
      const inDisc = (x - cx) ** 2 + (y - cy) ** 2 <= r2;
      const t = (x + y) / (2 * size);
      const o = y * stride + 1 + x * 3;
      for (let ch = 0; ch < 3; ch += 1) {
        const base = inDisc ? disc[ch] : from[ch] + (to[ch] - from[ch]) * t;
        const grain = noise ? (rand() - 0.5) * 2 * noise : 0;
        raw[o + ch] = Math.max(0, Math.min(255, Math.round(base + grain)));
      }
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type: RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Picture shapes cycled through the bots: ~3 KB (256 px, clean), ~300 KB
 * (512 px, light grain), ~900 KB (768 px, grainy). The app itself uploads
 * downscaled JPEGs, so ~1 MB is a generous worst case. */
export const AVATAR_SHAPES = [
  { size: 256, noise: 0 },
  { size: 512, noise: 1 },
  { size: 768, noise: 2 },
];

// ---- Routes -----------------------------------------------------------------

/**
 * @param {{ getBot, gamePost, cfg, HttpError, log }} deps
 *   gamePost(path, body, accessToken) and the bot's refreshToken sign each
 *   upload in, the same way the app does.
 */
export function avatarRoutes({ getBot, gamePost, cfg, HttpError, log }) {
  const metrics = [];
  const metricsLog = process.env.E2E_AVATAR_LOG;

  async function uploadFor(name, index, seed) {
    const bot = getBot(name);
    const shape = AVATAR_SHAPES[index % AVATAR_SHAPES.length];
    const png = makeAvatarPng({ seed: seed + index, ...shape });
    const started = Date.now();
    const { accessToken } = await gamePost('/getAccessToken', { refreshToken: bot.refreshToken });
    const { uploadUrl } = await gamePost('/getProfilePicUploadUrl', { contentType: 'image/png' }, accessToken);
    const res = await fetch(uploadUrl, { method: 'PUT', headers: { 'Content-Type': 'image/png' }, body: png });
    if (!res.ok) throw new HttpError(502, `${name}: S3 PUT -> HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const ms = Date.now() - started;
    log('avatar', `${name} (${bot.userId}) uploaded ${shape.size}px ${png.length} bytes in ${ms}ms`);
    return { bot: name, userId: bot.userId, size: shape.size, bytes: png.length, ms };
  }

  return {
    /** { bots: "a,b,c", seed? } -> { uploaded: [{ bot, userId, size, bytes, ms }], totalBytes }.
     * Four uploads at a time. A re-upload replaces the picture (fixed key per user). */
    'POST /avatar-set': async (b) => {
      const names = String(b.bots ?? '').split(',').map((s) => s.trim()).filter(Boolean);
      if (names.length === 0) throw new HttpError(400, 'avatar-set needs BOTS');
      const seed = Number(b.seed ?? 7331);
      const uploaded = new Array(names.length);
      let next = 0;
      const worker = async () => {
        for (let i = next++; i < names.length; i = next++) uploaded[i] = await uploadFor(names[i], i, seed);
      };
      await Promise.all(Array.from({ length: Math.min(4, names.length) }, worker));
      const totalBytes = uploaded.reduce((sum, u) => sum + u.bytes, 0);
      return { uploaded, totalBytes };
    },

    /** Deletes the app's avatar disk cache (profilePicService: <documents>/profilePicCache).
     * Android: run-as on a debug build. iOS: the simulator's app data container. */
    'POST /avatar-cache-clear': () =>
      new Promise((resolve, reject) => {
        const serial = process.env.E2E_ANDROID_SERIAL;
        const sim = process.env.E2E_IOS_SIM;
        const done = (what) => (err, _out, stderr) => {
          if (err) reject(new HttpError(500, `${what} failed: ${stderr || err.message}`));
          else {
            log('avatar', `cleared the avatar cache (${what})`);
            resolve({ cleared: true });
          }
        };
        if (serial) {
          execFile('adb', ['-s', serial, 'shell', 'run-as', cfg.appId, 'rm', '-rf', 'files/profilePicCache'], done('adb run-as'));
        } else if (sim) {
          execFile('xcrun', ['simctl', 'get_app_container', sim, cfg.appId, 'data'], (err, out, stderr) => {
            if (err) return reject(new HttpError(500, `get_app_container failed: ${stderr || err.message}`));
            execFile('rm', ['-rf', `${out.trim()}/Documents/profilePicCache`], done('simctl'));
          });
        } else {
          reject(new HttpError(400, 'set E2E_ANDROID_SERIAL or E2E_IOS_SIM'));
        }
      }),

    /** { phase, row, ms, since?, budget? } — one avatar's load time as the flow saw
     * it. Fails (HTTP 412) when ms is over `budget`, which fails the flow. */
    'POST /avatar-metric': (b) => {
      const entry = {
        at: Date.now(),
        phase: String(b.phase ?? 'unknown'),
        row: String(b.row ?? ''),
        ms: Number(b.ms),
        sinceStartMs: b.since === undefined ? null : Number(b.since),
        budgetMs: b.budget === undefined ? null : Number(b.budget),
      };
      metrics.push(entry);
      if (metricsLog) appendFileSync(metricsLog, `${JSON.stringify(entry)}\n`);
      log('avatar', `${entry.phase} ${entry.row}: ${entry.ms}ms${entry.sinceStartMs === null ? '' : ` (${entry.sinceStartMs}ms since start)`}`);
      if (entry.budgetMs !== null && entry.ms > entry.budgetMs) {
        throw new HttpError(412, `${entry.row} took ${entry.ms}ms to show its picture (${entry.phase} budget ${entry.budgetMs}ms)`);
      }
      return entry;
    },

    /** { phase } -> { count, p50, p90, max, slowest, lastSinceStartMs } for that phase. */
    'POST /avatar-summary': (b) => {
      const phase = String(b.phase ?? '');
      const own = metrics.filter((m) => m.phase === phase);
      const sorted = own.map((m) => m.ms).sort((x, y) => x - y);
      const pick = (q) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] : null);
      const slowest = own.reduce((s, m) => (!s || m.ms > s.ms ? m : s), null);
      const lastSinceStartMs = own.reduce((mx, m) => (m.sinceStartMs !== null ? Math.max(mx, m.sinceStartMs) : mx), 0);
      const summary = { phase, count: own.length, p50: pick(0.5), p90: pick(0.9), max: sorted.at(-1) ?? null, slowest: slowest?.row ?? null, lastSinceStartMs };
      log('avatar', `summary ${phase}: ${JSON.stringify(summary)}`);
      if (metricsLog) appendFileSync(metricsLog, `${JSON.stringify({ summary })}\n`);
      return summary;
    },
  };
}

/**
 * Bot-server routes for random message content (see content.mjs). Merged into
 * server.mjs's route table the same way gameAdmin.mjs is.
 *
 * Seed: `E2E_CONTENT_SEED` (a number, or any string, which is hashed), else a
 * random one. It's logged at startup and returned by every route, so a failed
 * case can be replayed with the same content: `E2E_CONTENT_SEED=<seed>
 * E2E_ONLY=<case> npm run e2e:emu`.
 *
 * Every generated message is logged to bot.log (`[content] …`), kept in memory
 * for `GET /content-log?since=<ms>` (the runners save it per case), and
 * appended as JSON lines to `E2E_CONTENT_LOG` when that's set.
 *
 * Stickers/GIFs: the bots send the same stanza the app does (msgtype 1/2,
 * body "Sticker"/"GIF", <media link thumbnail/> with a Klipy CDN URL; the app
 * renders MEDIA_CLOUD straight from that URL). The URLs come from
 * `E2E_STICKER_URLS` / `E2E_GIF_URLS` (comma lists) or, failing that, from
 * Klipy's trending feed with the app's own key (`EXPO_PUBLIC_KLIPY_API_KEY`
 * from the environment or the repo's .env.local / .env). Without either,
 * messages are text only (logged once).
 *
 * Routes (all POST unless noted; `runId` and `label` build the marker, see
 * content.mjs):
 *   content            { runId, label, index?, count?, sizes?, typed?, media? } -> { seed, msg, msgs }
 *   send-random        { bot, to?, runId, label, index?, sizes?, media?, forwarded? } -> { id, msg }
 *   burst-random       { bot, to?, runId, label, count, sizes?, media?, tailCount?, tailSizes? } -> { ids, msgs }
 *   group-send-random  { bot, room, runId, label, index?, sizes?, media? } -> { id, msg }
 *   group-burst-random { bot, room, runId, label, count, sizes?, media?, tailCount?, tailSizes? } -> { ids, msgs }
 *   wait-marker        { bot, marker, sender?, room? } -> the inbox entry (message, or group message if room)
 *   inbox-order        { bot, runId, label, room?, forwarded? } -> { order: "1,2,3", indexes }
 *   GET content-log    ?since=<ms> -> { seed, entries }
 *
 * Group messages take MEDIA too. The group server drops the `msgtype`
 * attribute, but the app reads the kind from its <meta/> child (or <media
 * number/>), which the room keeps: see src/chatserver/xmlHelpers.ts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, generate, generateMany, hasMarker, markerIndex, newSeed, parseSeed } from './content.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export function contentRoutes({ getBot, resolveTo, roomOf, getDevice, HttpError, log }) {
  const fromEnv = parseSeed(process.env.E2E_CONTENT_SEED);
  const seed = fromEnv ?? newSeed();
  log('content', `seed ${seed}${fromEnv === null ? ' (random)' : ' (E2E_CONTENT_SEED)'}; replay with E2E_CONTENT_SEED=${seed}`);

  const entries = [];
  const logFile = process.env.E2E_CONTENT_LOG || null;
  let media = null; // { sticker: Item[], gif: Item[] } once loaded
  let mediaLoading = null;

  function record(msg, extra) {
    const entry = {
      at: Date.now(),
      seed,
      marker: msg.marker,
      bucket: msg.bucket,
      kind: msg.kind,
      emoji: msg.emoji,
      length: msg.length,
      lines: msg.lines,
      collapses: msg.collapses,
      ...(msg.media ? { link: msg.media.link } : {}),
      ...extra,
    };
    entries.push(entry);
    if (entries.length > 5000) entries.shift();
    log('content', describe(msg), extra.via ? `(${extra.via}${extra.bot ? ` ${extra.bot}` : ''})` : '');
    if (logFile) {
      try {
        fs.appendFileSync(logFile, `${JSON.stringify({ ...entry, text: msg.text })}\n`);
      } catch (err) {
        log('content', `can't write ${logFile}: ${err.message}`);
      }
    }
  }

  function genOpts(b) {
    if (!b.label) throw new HttpError(400, 'label is required');
    if (!b.runId) throw new HttpError(400, 'runId is required (bot.js passes output.runId after a reset)');
    return {
      seed,
      label: String(b.label),
      runId: String(b.runId),
      sizes: b.sizes || undefined,
      typed: truthy(b.typed),
    };
  }

  async function mediaFor(b) {
    if (!truthy(b.media)) return null;
    if (!media) {
      mediaLoading = mediaLoading ?? loadMedia(log);
      media = await mediaLoading;
    }
    return media.sticker.length || media.gif.length ? media : null;
  }

  function startIndex(b) {
    return b.index === undefined || b.index === null || b.index === '' ? undefined : Number(b.index);
  }

  return {
    'POST /content': async (b) => {
      const opts = { ...genOpts(b), media: await mediaFor(b) };
      const count = Number(b.count ?? 0);
      const msgs = count > 0
        ? generateMany({ ...opts, count, start: startIndex(b) ?? 1, tailCount: b.tailCount, tailSizes: b.tailSizes })
        : [generate({ ...opts, index: startIndex(b) })];
      for (const m of msgs) record(m, { via: 'content' });
      return { seed, msg: msgs[0], msgs };
    },

    'POST /send-random': async (b) => {
      const bot = getBot(b.bot);
      const msg = generate({ ...genOpts(b), index: startIndex(b), media: await mediaFor(b) });
      const id = await bot.sendMessage(resolveTo(b.to), {
        text: msg.text,
        media: msg.media ?? null,
        forwarded: truthy(b.forwarded),
        ...(b.id ? { id: String(b.id) } : {}),
      });
      record(msg, { via: 'send', bot: bot.name, id });
      return { seed, id, msg };
    },

    'POST /burst-random': async (b) => {
      const bot = getBot(b.bot);
      const msgs = generateMany({
        ...genOpts(b),
        media: await mediaFor(b),
        count: Math.min(Number(b.count ?? 10), 100),
        start: startIndex(b) ?? 1,
        tailCount: b.tailCount,
        tailSizes: b.tailSizes,
      });
      const ids = [];
      for (const msg of msgs) {
        const id = await bot.sendMessage(resolveTo(b.to), { text: msg.text, media: msg.media ?? null });
        ids.push(id);
        record(msg, { via: 'burst', bot: bot.name, id });
      }
      return { seed, ids, id: ids[ids.length - 1], msgs };
    },

    'POST /group-send-random': async (b) => {
      const bot = getBot(b.bot);
      const msg = generate({ ...genOpts(b), index: startIndex(b), media: await mediaFor(b) });
      const id = await bot.sendGroupMessage(roomOf(b.room), { text: msg.text, media: msg.media ?? null });
      record(msg, { via: 'group-send', bot: bot.name, id });
      return { seed, id, msg };
    },

    'POST /group-burst-random': async (b) => {
      const bot = getBot(b.bot);
      const msgs = generateMany({
        ...genOpts(b),
        media: await mediaFor(b),
        count: Math.min(Number(b.count ?? 5), 100),
        start: startIndex(b) ?? 1,
        tailCount: b.tailCount,
        tailSizes: b.tailSizes,
      });
      const ids = [];
      for (const msg of msgs) {
        const id = await bot.sendGroupMessage(roomOf(b.room), { text: msg.text, media: msg.media ?? null });
        ids.push(id);
        record(msg, { via: 'group-burst', bot: bot.name, id });
      }
      return { seed, ids, id: ids[ids.length - 1], msgs };
    },

    /** Like wait-message / wait-group-message, matched on the marker. */
    'POST /wait-marker': async (b) => {
      if (!b.marker) throw new HttpError(400, 'marker is required');
      const sender = resolveTo(b.sender ?? 'device');
      const room = b.room ? roomOf(b.room) : null;
      return getBot(b.bot).waitFor(
        (e) =>
          (room
            ? e.kind === 'groupmessage' && e.room === room && e.sender === sender
            : e.kind === 'message' && e.from === sender) && hasMarker(e.body, String(b.marker)),
        { since: Number(b.since ?? 0), timeoutMs: Number(b.timeoutMs ?? 20000) },
      );
    },

    /** Indexes of `<label> <runId>-<n>` messages in the bot's inbox, in arrival order. */
    'POST /inbox-order': (b) => {
      const { label, runId } = genOpts(b);
      const room = b.room ? roomOf(b.room) : null;
      const wantForwarded = b.forwarded === undefined ? null : truthy(b.forwarded);
      const indexes = getBot(b.bot)
        .inbox.filter((e) => (room ? e.kind === 'groupmessage' && e.room === room : e.kind === 'message'))
        .filter((e) => wantForwarded === null || e.forwarded === wantForwarded)
        .map((e) => markerIndex(e.body, label, runId))
        .filter((n) => n !== null);
      return { order: indexes.join(','), indexes };
    },

    'GET /content-log': (_b, query) => {
      const since = Number(query?.get?.('since') ?? 0);
      return { seed, device: getDevice()?.jid ?? null, entries: entries.filter((e) => e.at >= since) };
    },
  };
}

function truthy(v) {
  return v === true || v === 'true' || v === '1' || v === 1;
}

// ---------------------------------------------------------------------------
// Sticker / GIF URLs
// ---------------------------------------------------------------------------

function listFromEnv(name) {
  return String(process.env[name] ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((url) => ({ fullUri: url, previewUri: url }));
}

/** EXPO_PUBLIC_KLIPY_API_KEY from the environment, else the repo's .env.local / .env. */
function klipyKey() {
  if (process.env.EXPO_PUBLIC_KLIPY_API_KEY) return process.env.EXPO_PUBLIC_KLIPY_API_KEY;
  for (const f of ['.env.local', '.env']) {
    try {
      const m = /^EXPO_PUBLIC_KLIPY_API_KEY=(.*)$/m.exec(fs.readFileSync(path.join(REPO_ROOT, f), 'utf8'));
      if (m && m[1].trim()) return m[1].trim().replace(/^["']|["']$/g, '');
    } catch {
      // no such file
    }
  }
  return null;
}

/** Same mapping as src/media/klipyApi.ts: full = hd.gif ?? hd.webp, preview = sm.webp ?? sm.gif. */
async function klipyTrending(key, kind) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch(`https://api.klipy.com/api/v1/${key}/${kind}/trending?per_page=30`, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    return (data?.data?.data ?? [])
      .map((item) => {
        const full = item.file?.hd?.gif ?? item.file?.hd?.webp;
        const preview = item.file?.sm?.webp ?? item.file?.sm?.gif ?? full;
        return full ? { fullUri: full.url, previewUri: (preview ?? full).url } : null;
      })
      .filter(Boolean);
  } finally {
    clearTimeout(timer);
  }
}

async function loadMedia(log) {
  const out = { sticker: listFromEnv('E2E_STICKER_URLS'), gif: listFromEnv('E2E_GIF_URLS') };
  if (!out.sticker.length || !out.gif.length) {
    const key = klipyKey();
    if (key) {
      for (const [kind, feed] of [['sticker', 'stickers'], ['gif', 'gifs']]) {
        if (out[kind].length) continue;
        try {
          out[kind] = await klipyTrending(key, feed);
        } catch (err) {
          log('content', `Klipy ${feed} feed failed (${err.message}); no ${kind}s this run`);
        }
      }
    }
  }
  log(
    'content',
    out.sticker.length || out.gif.length
      ? `media: ${out.sticker.length} sticker and ${out.gif.length} GIF URLs`
      : 'media: no sticker/GIF URLs (set E2E_STICKER_URLS/E2E_GIF_URLS or EXPO_PUBLIC_KLIPY_API_KEY); text only',
  );
  return out;
}

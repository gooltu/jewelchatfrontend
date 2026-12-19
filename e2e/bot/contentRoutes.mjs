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
 * Routes (all POST unless noted; `runId` and `label` build the marker, see
 * content.mjs):
 *   content            { runId, label, index?, count?, sizes?, typed? } -> { seed, msg, msgs }
 *   send-random        { bot, to?, runId, label, index?, sizes?, forwarded? } -> { id, msg }
 *   burst-random       { bot, to?, runId, label, count, sizes?, tailCount?, tailSizes? } -> { ids, msgs }
 *   group-send-random  { bot, room, runId, label, index?, sizes? } -> { id, msg }
 *   group-burst-random { bot, room, runId, label, count, sizes?, tailCount?, tailSizes? } -> { ids, msgs }
 *   wait-marker        { bot, marker, sender?, room? } -> the inbox entry (message, or group message if room)
 *   inbox-order        { bot, runId, label, room?, forwarded? } -> { order: "1,2,3", indexes }
 *   GET content-log    ?since=<ms> -> { seed, entries }
 */
import fs from 'node:fs';
import { describe, generate, generateMany, hasMarker, markerIndex, newSeed, parseSeed } from './content.mjs';

export function contentRoutes({ getBot, resolveTo, roomOf, getDevice, HttpError, log }) {
  const fromEnv = parseSeed(process.env.E2E_CONTENT_SEED);
  const seed = fromEnv ?? newSeed();
  log('content', `seed ${seed}${fromEnv === null ? ' (random)' : ' (E2E_CONTENT_SEED)'}; replay with E2E_CONTENT_SEED=${seed}`);

  const entries = [];
  const logFile = process.env.E2E_CONTENT_LOG || null;

  function record(msg, extra) {
    const entry = {
      at: Date.now(),
      seed,
      marker: msg.marker,
      bucket: msg.bucket,
      kind: msg.kind,
      length: msg.length,
      lines: msg.lines,
      collapses: msg.collapses,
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

  function startIndex(b) {
    return b.index === undefined || b.index === null || b.index === '' ? undefined : Number(b.index);
  }

  return {
    'POST /content': async (b) => {
      const opts = genOpts(b);
      const count = Number(b.count ?? 0);
      const msgs = count > 0
        ? generateMany({ ...opts, count, start: startIndex(b) ?? 1, tailCount: b.tailCount, tailSizes: b.tailSizes })
        : [generate({ ...opts, index: startIndex(b) })];
      for (const m of msgs) record(m, { via: 'content' });
      return { seed, msg: msgs[0], msgs };
    },

    'POST /send-random': async (b) => {
      const bot = getBot(b.bot);
      const msg = generate({ ...genOpts(b), index: startIndex(b) });
      const id = await bot.sendMessage(resolveTo(b.to), {
        text: msg.text,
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
        count: Math.min(Number(b.count ?? 10), 100),
        start: startIndex(b) ?? 1,
        tailCount: b.tailCount,
        tailSizes: b.tailSizes,
      });
      const ids = [];
      for (const msg of msgs) {
        const id = await bot.sendMessage(resolveTo(b.to), { text: msg.text });
        ids.push(id);
        record(msg, { via: 'burst', bot: bot.name, id });
      }
      return { seed, ids, id: ids[ids.length - 1], msgs };
    },

    'POST /group-send-random': async (b) => {
      const bot = getBot(b.bot);
      const msg = generate({ ...genOpts(b), index: startIndex(b) });
      const id = await bot.sendGroupMessage(roomOf(b.room), { text: msg.text });
      record(msg, { via: 'group-send', bot: bot.name, id });
      return { seed, id, msg };
    },

    'POST /group-burst-random': async (b) => {
      const bot = getBot(b.bot);
      const msgs = generateMany({
        ...genOpts(b),
        count: Math.min(Number(b.count ?? 5), 100),
        start: startIndex(b) ?? 1,
        tailCount: b.tailCount,
        tailSizes: b.tailSizes,
      });
      const ids = [];
      for (const msg of msgs) {
        const id = await bot.sendGroupMessage(roomOf(b.room), { text: msg.text });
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

#!/usr/bin/env node
/**
 * E2E "bot peer" server — Layer 1 of the multi-device test strategy.
 *
 * Logs one or more test accounts into the real game server + chat server
 * (phone -> OTP -> refresh token -> XMPP, exactly like the app does), then
 * exposes a tiny localhost HTTP API so Maestro flows (via `runScript`, see
 * ../maestro/scripts/bot.js) can make "the other person" send messages, type,
 * react, go on/offline, and can assert on what the app sent them.
 *
 * Uses @xmpp/client, NOT the app's own react-native-strophe code, on purpose:
 * an independent XMPP implementation catches wire-format bugs that sharing the
 * app's stanza builders would hide.
 *
 * Usage:  node e2e/bot/server.mjs            (config from env, see below)
 *
 *   E2E_DEVICE_PHONE   10-digit number the device under test logs in with
 *   E2E_BOT_PHONES     comma list of `name:10digits`, e.g. alice:9000000001
 *   E2E_OTP            defaults to 888888 (server-side hardcoded test OTP)
 *   E2E_GAMESERVER     defaults to https://game.jewelchat.net
 *   E2E_CHATSERVER     defaults to wss://chat.jewelchat.net/ws-xmpp
 *   E2E_BOT_PORT       defaults to 7777
 *   E2E_COUNTRY_CODE   defaults to 91 (matches authService's COUNTRY_CODE)
 */
import http from 'node:http';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
// SASL-PLAIN-only build of @xmpp/client — see plainClient.cjs for why.
import plainClientPkg from './plainClient.cjs';
import { gameRoutes } from './gameAdmin.mjs';
import { setDeviceClipboard } from './deviceClipboard.mjs';
import { contentRoutes } from './contentRoutes.mjs';
import { avatarRoutes, makeAvatarPng } from './avatars.mjs';

const { plainClient: xmppClient, xml } = plainClientPkg;

const cfg = {
  devicePhone: requiredEnv('E2E_DEVICE_PHONE'),
  bots: parseBots(requiredEnv('E2E_BOT_PHONES')),
  otp: process.env.E2E_OTP ?? '888888',
  gameserver: (process.env.E2E_GAMESERVER ?? 'https://game.jewelchat.net').replace(/\/$/, ''),
  chatserver: process.env.E2E_CHATSERVER ?? 'wss://chat.jewelchat.net/ws-xmpp',
  port: Number(process.env.E2E_BOT_PORT ?? 7777),
  countryCode: process.env.E2E_COUNTRY_CODE ?? '91',
  appId: process.env.E2E_APP_ID ?? 'net.jewelchat.app',
};

// Namespaces — must match src/chatserver/receiptStanzas.ts / stropheEvents.ts.
/** A reaction stanza's target and set, plus what the app adds: `creator` (the
 * target's author, src/chatserver/reactions.ts) and the <store/> hint. */
function readReaction(stanza, reactions) {
  return {
    refId: reactions.attrs.id,
    creator: reactions.attrs.creator ?? null,
    emojis: reactions.getChildren('reaction').map((r) => r.text()),
    store: !!stanza.getChild('store', NS.hints),
  };
}

/** <reactions/> (+ the app's `creator` attribute and <store/> hint when asked).
 * Without them it is a plain XEP-0444 client, as older cases expect. */
function reactionChildren(msgId, emojis, { creator, store } = {}) {
  const attrs = { xmlns: NS.reactions, id: msgId };
  if (creator) attrs.creator = creator;
  const children = [xml('reactions', attrs, ...emojis.map((e) => xml('reaction', {}, e)))];
  if (store === true || store === 'true') children.push(xml('store', { xmlns: NS.hints }));
  return children;
}

/** `emojis` as a flow passes it ("👍", "👍,❤️", or "," for none) matches the set exactly. */
function emojisMatch(want, got) {
  if (want === undefined || want === null) return true;
  const list = Array.isArray(want) ? want : String(want).split(',').filter(Boolean);
  return list.length === got.length && list.every((e) => got.includes(e));
}

const NS = {
  receipts: 'urn:xmpp:receipts',
  markers: 'urn:xmpp:chat-markers:0',
  chatStates: 'http://jabber.org/protocol/chatstates',
  reactions: 'urn:xmpp:reactions:0',
  hints: 'urn:xmpp:hints',
  roster: 'jabber:iq:roster',
  // MUC Light — must match src/chatserver/muclight.ts.
  muclight: 'urn:xmpp:muclight:0',
  mlCreate: 'urn:xmpp:muclight:0#create',
  mlAffiliations: 'urn:xmpp:muclight:0#affiliations',
  mlConfiguration: 'urn:xmpp:muclight:0#configuration',
  discoItems: 'http://jabber.org/protocol/disco#items',
  // The app's <meta type forwarded/> child: the message kind and forwarded
  // flag, repeated because the group server drops the top-level msgtype /
  // forwarded attributes. Must match src/chatserver/xmlHelpers.ts.
  meta: 'urn:jewelchat:msg:0',
};

/** Kind and forwarded flag the way the app reads them (xmlHelpers.readMessageKind):
 * <meta/> child, else the attributes, else <media number/>. */
function readKind(stanza) {
  const meta = stanza.getChild('meta', NS.meta);
  const media = stanza.getChild('media');
  return {
    msgtype: meta?.attrs.type ?? stanza.attrs.msgtype ?? media?.attrs.number ?? null,
    forwarded: meta?.attrs.forwarded === '1' || stanza.attrs.forwarded === '1',
  };
}

/** The children every message carries, like syncService: body, <meta/>, then
 * <media/>, and for a photo/video its <caption/> and <album id index/>
 * (receiptStanzas.withMediaExtrasElements). */
function messageChildren(text, msgtype, forwarded, media, { caption = null, album = null } = {}) {
  const children = [xml('body', {}, text), xml('meta', { xmlns: NS.meta, type: msgtype, ...(forwarded ? { forwarded: '1' } : {}) })];
  if (media) {
    const attrs = { number: String(media.msgtype), link: media.link };
    if (media.thumbnail) attrs.thumbnail = media.thumbnail;
    if (media.duration != null) attrs.duration = String(media.duration);
    children.push(xml('media', attrs));
    if (caption) children.push(xml('caption', { xmlns: NS.meta }, caption));
    if (album) children.push(xml('album', { xmlns: NS.meta, id: album.id, index: String(album.index) }));
  }
  return children;
}

/** A photo/video's caption and album, the way xmlHelpers.readMediaExtras reads them. */
function readMediaExtras(stanza) {
  const caption = stanza.getChildText('caption', NS.meta);
  const album = stanza.getChild('album', NS.meta);
  return {
    caption: caption || null,
    album: album ? { id: album.attrs.id, index: Number(album.attrs.index) } : null,
  };
}

/** MSG_TYPE.IMAGE (src/types/chat.ts). */
const MSG_TYPE_IMAGE = 4;

/** @type {Map<string, Bot>} */
const bots = new Map();
/** Rooms created with a `key`, so a later flow can find a room an earlier one made. */
const roomsByKey = new Map();
/** The device's own identity, resolved once at startup. */
let device = /** @type {{ userId: number, jid: string, phone: string } | null} */ (null);

// ---------------------------------------------------------------------------
// Game-server auth (same contract as src/gameserver/phoneAuthApi.ts)
// ---------------------------------------------------------------------------

async function gamePost(path, body, accessToken) {
  const res = await fetch(`${cfg.gameserver}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-cache',
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`${path} -> HTTP ${res.status}, non-JSON body: ${text.slice(0, 200)}`);
  }
  if (!res.ok || data.error) {
    throw new Error(`${path} -> HTTP ${res.status}: ${data.message ?? text.slice(0, 200)}`);
  }
  return data;
}

/** registerPhoneNumber only — enough to learn a number's userId + domain. */
async function lookupIdentity(phone10) {
  const reg = await gamePost('/registerPhoneNumber', { phone: `${cfg.countryCode}${phone10}` });
  return { userId: reg.userId, domain: reg.domain, active: reg.active };
}

/** Full sign-in: register -> verify (fixed OTP) -> access token. New accounts
 * skip /initialDetails, exactly like ReferralCodeScreen's "Skip" (which never
 * calls it — the server rejects an empty referrer). Bots don't set a name. */
async function signIn(phone10) {
  const { userId, domain } = await lookupIdentity(phone10);
  const { refreshToken } = await gamePost('/verifyCode', { userId, verificationCode: cfg.otp });
  const { accessToken } = await gamePost('/getAccessToken', { refreshToken });
  return { userId, domain, refreshToken, accessToken, jid: `${userId}@${domain}` };
}

// ---------------------------------------------------------------------------
// Bot
// ---------------------------------------------------------------------------

class Bot {
  constructor(name, phone) {
    this.name = name;
    this.phone = phone;
    this.jid = '';
    this.userId = 0;
    this.xmpp = null;
    this.online = false;
    /** Auto-send <received/>/<displayed/> for messages the device sends us. */
    this.autoReceipts = { received: true, displayed: true };
    /** Everything chat-relevant the bot has received, newest last. */
    this.inbox = /** @type {InboxEntry[]} */ ([]);
    this.waiters = new Set();
    /** Group rooms (bare JIDs) this bot is currently a member/owner of. */
    this.rooms = new Set();
  }

  async start() {
    const session = await signIn(this.phone);
    // refreshToken: the avatar suite signs uploads in with it (avatars.mjs).
    Object.assign(this, { jid: session.jid, userId: session.userId, refreshToken: session.refreshToken });
    const [, domain] = session.jid.split('@');
    this.xmpp = xmppClient({
      service: cfg.chatserver,
      domain,
      username: String(session.userId),
      // Same as the app: chatService.connect(jid, refreshToken) — the chat
      // server accepts the refresh token as the SASL password.
      password: session.refreshToken,
      resource: `e2e-${this.name}-${randomUUID().slice(0, 6)}`,
    });
    this.xmpp.on('error', (err) => log(this.name, 'xmpp error', err.message));
    for (const ev of ['offline', 'disconnect']) {
      this.xmpp.on(ev, () => {
        this.online = false;
      });
    }
    this.xmpp.on('stanza', (stanza) => this.onStanza(stanza));
    await this.xmpp.start();
    this.online = true;
    // Initial bare <presence/> — required for this server's mod_presence to
    // start routing roster presence at all (see CLAUDE.md "Roster & presence").
    await this.xmpp.send(xml('presence'));
    log(this.name, `online as ${this.jid} (phone ${this.phone})`);
    this.startKeepalive(domain);
  }

  /** The server drops a session that's been idle for a while, and a dropped
   * bot only noticed on its next HTTP call: anything the device sent it in the
   * meantime was lost (D21/G15 forwards to an idle bot 3). An XMPP ping every
   * 20 s keeps the session busy, and a failed ping reconnects straight away. */
  startKeepalive(domain) {
    clearInterval(this.keepalive);
    const client = this.xmpp;
    this.keepalive = setInterval(async () => {
      if (client !== this.xmpp) return clearInterval(this.keepalive);
      try {
        await client.iqCaller.request(xml('iq', { type: 'get', to: domain }, xml('ping', { xmlns: 'urn:xmpp:ping' })), 10000);
      } catch (err) {
        if (client !== this.xmpp) return;
        log(this.name, 'keepalive ping failed:', err.message);
        await this.ensureOnline(true).catch((e) => log(this.name, 'reconnect failed:', e.message));
      }
    }, 20000);
    this.keepalive.unref?.();
  }

  /** The server drops idle sessions and the PLAIN client has no auto-reconnect,
   * so every HTTP call re-establishes the session first if it's gone. */
  async ensureOnline(force = false) {
    if (!force && this.xmpp && this.xmpp.status === 'online') return;
    log(this.name, `session is ${this.xmpp ? this.xmpp.status : 'absent'}, reconnecting`);
    if (this.xmpp) {
      this.xmpp.removeAllListeners();
      await this.xmpp.stop().catch(() => {});
    }
    await this.start();
  }

  onStanza(stanza) {
    if (stanza.is('presence')) return this.onPresence(stanza);
    if (!stanza.is('message')) return;
    if (stanza.attrs.type === 'groupchat') return this.onGroupStanza(stanza);
    const from = bare(stanza.attrs.from);
    const id = stanza.attrs.id ?? null;
    const now = Date.now();

    const received = stanza.getChild('received', NS.receipts);
    const displayed = stanza.getChild('displayed', NS.markers);
    const reactions = stanza.getChild('reactions', NS.reactions);
    const chatState = ['composing', 'paused', 'active', 'inactive', 'gone'].find((s) =>
      stanza.getChild(s, NS.chatStates),
    );
    const body = stanza.getChildText('body');

    if (received || displayed) {
      const el = received ?? displayed;
      return this.push({ kind: received ? 'received' : 'displayed', from, refId: el.attrs.id, at: now });
    }
    if (reactions) {
      return this.push({ kind: 'reaction', from, ...readReaction(stanza, reactions), at: now });
    }
    if (body) {
      const reply = stanza.getChild('reply');
      const media = stanza.getChild('media');
      this.push({
        kind: 'message',
        from,
        id,
        type: stanza.attrs.type,
        ...readKind(stanza),
        body,
        reply: reply ? { id: reply.attrs.id, creator: reply.attrs.creator } : null,
        media: media ? { ...media.attrs } : null,
        ...readMediaExtras(stanza),
        at: now,
      });
      // The app sends receipts unconditionally (no <request/>), and expects
      // the same back — see stropheEvents.ts. `id` is the sender's local _ID.
      if (id && stanza.attrs.type === 'chat') {
        if (this.autoReceipts.received) void this.sendReceipt(stanza.attrs.from, id, 'received');
        if (this.autoReceipts.displayed) void this.sendReceipt(stanza.attrs.from, id, 'displayed');
      }
      return;
    }
    if (chatState) this.push({ kind: 'chatstate', from, state: chatState, at: now });
  }

  onPresence(stanza) {
    const from = bare(stanza.attrs.from);
    const type = stanza.attrs.type ?? 'available';
    if (from === this.jid) return;
    if (type === 'subscribe') {
      // Tests want a working relationship, so always accept + reciprocate.
      void this.xmpp.send(xml('presence', { to: from, type: 'subscribed' }));
      void this.xmpp.send(xml('presence', { to: from, type: 'subscribe' }));
    }
    this.push({ kind: 'presence', from, type, at: Date.now() });
  }

  push(entry) {
    this.inbox.push(entry);
    if (this.inbox.length > 500) this.inbox.shift();
    log(this.name, '<-', JSON.stringify(entry));
    for (const w of this.waiters) w();
  }

  /** Resolves with the first inbox entry (at/after `since`) matching `pred`. */
  waitFor(pred, { since = 0, timeoutMs = 20000 } = {}) {
    return new Promise((resolve, reject) => {
      const check = () => {
        const hit = this.inbox.find((e) => e.at >= since && pred(e));
        if (hit) {
          cleanup();
          resolve(hit);
        }
      };
      const timer = setTimeout(() => {
        cleanup();
        reject(new HttpError(408, `${this.name}: timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      const cleanup = () => {
        clearTimeout(timer);
        this.waiters.delete(check);
      };
      this.waiters.add(check);
      check();
    });
  }

  /** `media` ({ msgtype, link, thumbnail?, duration? }) sends a media message
   * the way the app's syncService does: `msgtype` on the stanza and a bare
   * <media number link thumbnail duration/> element. `link` must be an S3 key
   * that already exists (e.g. one the device uploaded). */
  async sendMessage(to, { text, id = `e2e-${randomUUID()}`, replyTo = null, forwarded = false, media = null, caption = null, album = null }) {
    const msgtype = media ? String(media.msgtype) : '0'; /* MSG_TYPE.TEXT (src/types/chat.ts) */
    const children = messageChildren(text, msgtype, forwarded, media, { caption, album });
    if (replyTo) children.push(xml('reply', { id: replyTo.id, creator: replyTo.creator }));
    children.push(xml('active', { xmlns: NS.chatStates }));
    await this.xmpp.send(
      xml('message', { to, type: 'chat', id, msgtype, ...(forwarded ? { forwarded: '1' } : {}) }, ...children),
    );
    return id;
  }

  sendReceipt(to, id, kind) {
    const el = kind === 'received' ? xml('received', { xmlns: NS.receipts, id }) : xml('displayed', { xmlns: NS.markers, id });
    return this.xmpp.send(xml('message', { to }, el));
  }

  sendChatState(to, state) {
    return this.xmpp.send(xml('message', { to, type: 'chat' }, xml(state, { xmlns: NS.chatStates })));
  }

  /** `creator`/`store` (optional) send it the way the app does (reactionChildren). */
  sendReactions(to, msgId, emojis, extra = {}) {
    return this.xmpp.send(
      xml('message', { to, type: 'chat', id: `e2e-react-${randomUUID()}` }, ...reactionChildren(msgId, emojis, extra)),
    );
  }

  /** MUC Light room traffic: `from` is `room@muclight.<domain>/<member bare JID>`
   * for messages, and the bare room JID for affiliation/config notifications. */
  onGroupStanza(stanza) {
    const fromAttr = stanza.attrs.from ?? '';
    const room = bare(fromAttr);
    const slash = fromAttr.indexOf('/');
    const sender = slash >= 0 ? fromAttr.slice(slash + 1) : '';
    const now = Date.now();

    const aff = stanza.getChild('x', NS.mlAffiliations);
    if (aff) {
      const users = aff.getChildren('user').map((u) => ({ jid: u.text().trim(), affiliation: u.attrs.affiliation }));
      const me = users.find((u) => u.jid === this.jid);
      if (me && me.affiliation === 'none') this.rooms.delete(room);
      else if (me) this.rooms.add(room);
      return this.push({ kind: 'affiliations', room, users, at: now });
    }
    const conf = stanza.getChild('x', NS.mlConfiguration);
    if (conf) return this.push({ kind: 'groupconfig', room, roomname: conf.getChildText('roomname'), at: now });

    const reactions = stanza.getChild('reactions', NS.reactions);
    if (reactions) {
      return this.push({ kind: 'groupreaction', room, sender, ...readReaction(stanza, reactions), at: now });
    }
    const body = stanza.getChildText('body');
    if (!body) return;
    const reply = stanza.getChild('reply');
    this.push({
      kind: 'groupmessage',
      room,
      sender,
      id: stanza.attrs.id ?? null,
      // The room drops msgtype/forwarded attributes; an app message repeats them in <meta/>.
      ...readKind(stanza),
      body,
      reply: reply ? { id: reply.attrs.id, creator: reply.attrs.creator } : null,
      ...readMediaExtras(stanza),
      at: now,
    });
  }

  mucDomain() {
    return `muclight.${this.jid.split('@')[1]}`;
  }

  /** Creates a room with `memberJids` as members (this bot is owner). The
   * create IQ's result is empty, so — like the app (muclight.createGroupRoom)
   * — the room JID comes from the #affiliations notification that follows. */
  async createGroup(name, memberJids) {
    const since = Date.now();
    const known = new Set(this.rooms);
    await this.xmpp.iqCaller.request(
      xml(
        'iq',
        { type: 'set', to: this.mucDomain(), id: `e2e-create-${randomUUID()}` },
        xml(
          'query',
          { xmlns: NS.mlCreate },
          xml('configuration', {}, xml('roomname', {}, name)),
          xml('occupants', {}, ...memberJids.map((jid) => xml('user', { affiliation: 'member' }, jid))),
        ),
      ),
      15000,
    );
    const note = await this.waitFor((e) => e.kind === 'affiliations' && !known.has(e.room), { since, timeoutMs: 15000 });
    this.rooms.add(note.room);
    return note.room;
  }

  async setAffiliation(room, jid, affiliation) {
    await this.xmpp.iqCaller.request(
      xml(
        'iq',
        { type: 'set', to: room, id: `e2e-aff-${randomUUID()}` },
        xml('query', { xmlns: NS.mlAffiliations }, xml('user', { affiliation }, jid)),
      ),
      15000,
    );
  }

  async renameGroup(room, name) {
    await this.xmpp.iqCaller.request(
      xml(
        'iq',
        { type: 'set', to: room, id: `e2e-conf-${randomUUID()}` },
        xml('query', { xmlns: NS.mlConfiguration }, xml('roomname', {}, name)),
      ),
      15000,
    );
  }

  /** Same shape the app sends (syncService.attemptSend), with type=groupchat.
   * `media` as in sendMessage (a sticker/GIF URL works; the room keeps children). */
  async sendGroupMessage(room, { text, id = `e2e-${randomUUID()}`, replyTo = null, media = null, caption = null, album = null }) {
    const msgtype = media ? String(media.msgtype) : '0';
    const children = messageChildren(text, msgtype, false, media, { caption, album });
    if (replyTo) children.push(xml('reply', { id: replyTo.id, creator: replyTo.creator }));
    await this.xmpp.send(xml('message', { to: room, type: 'groupchat', id, msgtype }, ...children));
    return id;
  }

  sendGroupReactions(room, msgId, emojis, extra = {}) {
    return this.xmpp.send(
      xml(
        'message',
        { to: room, type: 'groupchat', id: `e2e-react-${randomUUID()}` },
        ...reactionChildren(msgId, emojis, extra),
      ),
    );
  }

  async setAvailable(available) {
    await this.xmpp.send(available ? xml('presence') : xml('presence', { type: 'unavailable' }));
  }

  async subscribeTo(jid) {
    await this.xmpp.send(
      xml('iq', { type: 'set', id: `e2e-roster-${randomUUID()}` }, xml('query', { xmlns: NS.roster }, xml('item', { jid }))),
    );
    await this.xmpp.send(xml('presence', { to: jid, type: 'subscribe' }));
  }

  async stop() {
    if (this.xmpp) await this.xmpp.stop().catch(() => {});
  }

  describe() {
    return { name: this.name, phone: this.phone, userId: this.userId, jid: this.jid, online: this.online };
  }
}

// ---------------------------------------------------------------------------
// HTTP API (localhost only). Every route is POST with a JSON body except
// GET /health and GET /bots. All responses are JSON.
// ---------------------------------------------------------------------------

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function getBot(name) {
  const bot = bots.get(name ?? '');
  if (!bot) throw new HttpError(404, `unknown bot "${name}" (have: ${[...bots.keys()].join(', ')})`);
  return bot;
}

/** `to` defaults to the device; also accepts another bot's name or a raw JID. */
function resolveTo(to) {
  if (!to || to === 'device') return device.jid;
  if (bots.has(to)) return bots.get(to).jid;
  return to;
}

const routes = {
  'GET /health': () => ({ ok: true, device, bots: [...bots.values()].map((b) => b.describe()) }),
  'GET /bots': () => ({ device, bots: [...bots.values()].map((b) => b.describe()), rooms: roomsInfo() }),

  /** Clear inboxes between flows; optionally reset auto-receipt behaviour. */
  'POST /reset': () => {
    for (const b of bots.values()) {
      b.inbox = [];
      b.autoReceipts = { received: true, displayed: true };
    }
    return { ok: true, at: Date.now() };
  },

  /** { bot, to?, text, replyToId?, replyToCreator?, media? } -> { id } (media: see sendMessage) */
  'POST /send': async (b) => {
    const bot = getBot(b.bot);
    const replyTo = b.replyToId ? { id: String(b.replyToId), creator: b.replyToCreator ?? device.jid } : null;
    const id = await bot.sendMessage(resolveTo(b.to), {
      text: b.text ?? '',
      replyTo,
      forwarded: !!b.forwarded && b.forwarded !== 'false',
      media: b.media ?? null,
      ...(b.id ? { id: String(b.id) } : {}),
    });
    return { id };
  },

  /** { bot, to?, count, text? } -> { ids } — `count` messages back to back,
   * texts "<text> 1".."<text> N", for ordering / dedup checks. */
  'POST /burst': async (b) => {
    const bot = getBot(b.bot);
    const n = Math.min(Number(b.count ?? 10), 100);
    const ids = [];
    for (let i = 1; i <= n; i += 1) ids.push(await bot.sendMessage(resolveTo(b.to), { text: `${b.text ?? 'burst'} ${i}` }));
    return { ids, id: ids[ids.length - 1] };
  },

  // ---- Groups (MUC Light) -------------------------------------------------
  // `room` is a bare room JID (from group-create). Member names accept
  // "device", a bot name, or a raw JID (see resolveTo).

  /** { bot, name, members: "device,bob" | string[] } -> { room } */
  'POST /group-create': async (b) => {
    const members = listOf(b.members).map(resolveTo);
    const room = await getBot(b.bot).createGroup(String(b.name ?? 'E2E group'), members);
    if (b.key) roomsByKey.set(String(b.key), room);
    return { room, id: room, node: room.split('@')[0] };
  },

  /** { bot, count, name, members } -> { rooms } — e.g. 12 rooms for the paging test. */
  'POST /group-create-many': async (b) => {
    const bot = getBot(b.bot);
    const members = listOf(b.members).map(resolveTo);
    const rooms = [];
    for (let i = 1; i <= Math.min(Number(b.count ?? 1), 30); i += 1) {
      const room = await bot.createGroup(`${b.name ?? 'E2E group'} ${i}`, members);
      rooms.push(room);
      // The chat list hides a group until it has a message, so post one.
      if (b.text) await bot.sendGroupMessage(room, { text: `${b.text} ${i}` });
    }
    return { rooms };
  },

  /** { bot, room, member, affiliation?: member|owner|none } */
  'POST /group-add': async (b) => {
    await getBot(b.bot).setAffiliation(roomOf(b.room), resolveTo(b.member), b.affiliation ?? 'member');
    return { ok: true };
  },
  'POST /group-remove': async (b) => {
    await getBot(b.bot).setAffiliation(roomOf(b.room), resolveTo(b.member), 'none');
    return { ok: true };
  },
  /** { bot, room } — the bot leaves (sets its own affiliation to none). */
  'POST /group-leave': async (b) => {
    const bot = getBot(b.bot);
    await bot.setAffiliation(roomOf(b.room), bot.jid, 'none');
    bot.rooms.delete(roomOf(b.room));
    return { ok: true };
  },
  /** { bot, room, name } */
  'POST /group-rename': async (b) => {
    await getBot(b.bot).renameGroup(roomOf(b.room), String(b.name));
    return { ok: true };
  },
  /** { bot, room, text, id?, replyToId?, replyToCreator? } -> { id }.
   * replyToCreator defaults to the device's occupant JID (room/<device JID>). */
  'POST /group-send': async (b) => {
    const room = roomOf(b.room);
    const replyTo = b.replyToId
      ? { id: String(b.replyToId), creator: b.replyToCreator ? resolveTo(b.replyToCreator) : `${room}/${device.jid}` }
      : null;
    const id = await getBot(b.bot).sendGroupMessage(room, {
      text: b.text ?? '',
      replyTo,
      ...(b.id ? { id: String(b.id) } : {}),
    });
    return { id };
  },
  /** { bot, room, count, text? } -> { ids } */
  'POST /group-burst': async (b) => {
    const bot = getBot(b.bot);
    const ids = [];
    for (let i = 1; i <= Math.min(Number(b.count ?? 5), 100); i += 1) {
      ids.push(await bot.sendGroupMessage(roomOf(b.room), { text: `${b.text ?? 'burst'} ${i}` }));
    }
    return { ids, id: ids[ids.length - 1] };
  },
  /** { bots: "a,b,c", to?, text } -> { ids } — one 1:1 message from each bot,
   * in order, "<text> <n>" (n from 1). Order across bots isn't guaranteed
   * (separate sockets); flows find rows by id, not position. */
  'POST /send-each': async (b) => {
    const ids = [];
    for (const [i, name] of listOf(b.bots).entries()) {
      const bot = getBot(name);
      await bot.ensureOnline();
      ids.push(await bot.sendMessage(resolveTo(b.to), { text: `${b.text ?? 'each'} ${i + 1}` }));
    }
    return { ids, id: ids[ids.length - 1] };
  },
  /** { bots: "a,b,c", room, text } -> { ids } — one message from each bot, in
   * order, each "<text> <n>" (n from 1). Every bot must be in the room.
   * Each bot sends on its own connection, so without a pause they reach the
   * server in whatever order the sockets win (seen: 9 6 10 8 1 ...). Waiting
   * for the room to echo each message back fixes the server-side order. */
  'POST /group-send-each': async (b) => {
    const room = roomOf(b.room);
    const ids = [];
    for (const [i, name] of listOf(b.bots).entries()) {
      const bot = getBot(name);
      await bot.ensureOnline();
      const since = Date.now();
      const id = await bot.sendGroupMessage(room, { text: `${b.text ?? 'each'} ${i + 1}` });
      await bot.waitFor((e) => e.kind === 'groupmessage' && e.room === room && e.id === id, { since, timeoutMs: 10000 });
      ids.push(id);
    }
    return { ids, id: ids[ids.length - 1] };
  },
  /** { bot, room, msgId, emojis } */
  'POST /group-react': async (b) => {
    const emojis = Array.isArray(b.emojis) ? b.emojis : String(b.emojis ?? '').split(',').filter(Boolean);
    await getBot(b.bot).sendGroupReactions(roomOf(b.room), String(b.msgId), emojis, { creator: b.creator, store: b.store });
    return { ok: true };
  },
  /** { bot, room?, msgId?, emojis?, sender?: "device"|bot|jid } -> a reaction in the room
   * (default: the device's), as wait-reaction. */
  'POST /wait-group-reaction': async (b) => {
    const sender = resolveTo(b.sender ?? 'device');
    return getBot(b.bot).waitFor(
      (e) =>
        e.kind === 'groupreaction' &&
        (!b.room || e.room === roomOf(b.room)) &&
        e.sender === sender &&
        (!b.msgId || e.refId === String(b.msgId)) &&
        emojisMatch(b.emojis, e.emojis),
      opts(b),
    );
  },
  /** { bot, room?, contains?, sender?: "device"|bot|jid } -> the group message
   * entry (incl. `id`, the sender's SENDER_MSG_ID). Defaults to the device's. */
  'POST /wait-group-message': async (b) => {
    const sender = resolveTo(b.sender ?? 'device');
    const needle = b.contains ? String(b.contains).toLowerCase() : null;
    return getBot(b.bot).waitFor(
      (e) =>
        e.kind === 'groupmessage' &&
        (!b.room || e.room === roomOf(b.room)) &&
        e.sender === sender &&
        (!needle || e.body.toLowerCase().includes(needle)),
      opts(b),
    );
  },
  /** { bots: "a,b,c", room?, contains?, sender? } — like wait-group-message,
   * but every listed bot must get it. 408 names the bots still waiting. */
  'POST /wait-group-message-all': async (b) => {
    const sender = resolveTo(b.sender ?? 'device');
    const needle = b.contains ? String(b.contains).toLowerCase() : null;
    const names = listOf(b.bots);
    const results = await Promise.allSettled(
      names.map(async (name) => {
        const bot = getBot(name);
        await bot.ensureOnline();
        return bot.waitFor(
          (e) =>
            e.kind === 'groupmessage' &&
            (!b.room || e.room === roomOf(b.room)) &&
            e.sender === sender &&
            (!needle || e.body.toLowerCase().includes(needle)),
          opts(b),
        );
      }),
    );
    const missing = names.filter((_, i) => results[i].status === 'rejected');
    if (missing.length) throw new HttpError(408, `still waiting: ${missing.join(', ')}`);
    return { count: names.length, id: results[0].value.id };
  },
  /** { bot, room?, member, affiliation } — wait until the room reports it.
   * Without `room`, any room matches (for a room the device created, whose
   * JID the test learns from this answer's `room`). */
  'POST /wait-affiliation': async (b) => {
    const jid = resolveTo(b.member);
    const want = b.affiliation ?? 'member';
    const room = b.room ? roomOf(b.room) : null;
    return getBot(b.bot).waitFor(
      (e) => e.kind === 'affiliations' && (!room || e.room === room) && e.users.some((u) => u.jid === jid && u.affiliation === want),
      opts(b),
    );
  },
  /** { bot, room, name } — wait for a rename notification. */
  'POST /wait-groupconfig': async (b) =>
    getBot(b.bot).waitFor((e) => e.kind === 'groupconfig' && e.room === roomOf(b.room) && (!b.name || e.roomname === b.name), opts(b)),

  /** { bot, to?, state: composing|paused|active } */
  'POST /typing': async (b) => {
    await getBot(b.bot).sendChatState(resolveTo(b.to), b.state ?? 'composing');
    return { ok: true };
  },

  /** { bot, to?, msgId, emojis: string | string[], creator?, store? } — full replace-set, per XEP-0444. */
  'POST /react': async (b) => {
    const emojis = Array.isArray(b.emojis) ? b.emojis : String(b.emojis ?? '').split(',').filter(Boolean);
    await getBot(b.bot).sendReactions(resolveTo(b.to), String(b.msgId), emojis, { creator: b.creator, store: b.store });
    return { ok: true };
  },

  /** { bot, available: boolean } */
  'POST /presence': async (b) => {
    await getBot(b.bot).setAvailable(b.available !== false && b.available !== 'false');
    return { ok: true };
  },

  /** { bot, to? } — roster-add + presence subscribe (device auto-accepts only if bot is in its phonebook). */
  'POST /subscribe': async (b) => {
    await getBot(b.bot).subscribeTo(resolveTo(b.to));
    return { ok: true };
  },

  /** { bot, received?: bool, displayed?: bool } — turn auto-receipts on/off. */
  'POST /auto-receipts': (b) => {
    const bot = getBot(b.bot);
    if (b.received !== undefined) bot.autoReceipts.received = b.received === true || b.received === 'true';
    if (b.displayed !== undefined) bot.autoReceipts.displayed = b.displayed === true || b.displayed === 'true';
    return { autoReceipts: bot.autoReceipts };
  },

  /** { bot, msgId, kind: received|displayed, to? } — send a receipt by hand. */
  'POST /ack': async (b) => {
    await getBot(b.bot).sendReceipt(resolveTo(b.to), String(b.msgId), b.kind ?? 'displayed');
    return { ok: true };
  },

  /** { bot, contains?, sender?, since?, timeoutMs? } -> the device's message entry (incl. its `id`).
   * `sender` (default "device") may be another app's raw JID in cross-app runs.
   * `contains` ignores case: a phone keyboard may auto-capitalise what Maestro types. */
  'POST /wait-message': async (b) => {
    const sender = resolveTo(b.sender ?? 'device');
    return getBot(b.bot).waitFor(
      (e) => e.kind === 'message' && e.from === sender && (!b.contains || e.body.toLowerCase().includes(String(b.contains).toLowerCase())),
      opts(b),
    );
  },

  /** { bot, msgId, kind: received|displayed } — wait for the DEVICE to ack a message the bot sent. */
  'POST /wait-ack': async (b) =>
    getBot(b.bot).waitFor((e) => e.kind === (b.kind ?? 'displayed') && e.refId === String(b.msgId), opts(b)),

  /** { bot, state: composing|paused } */
  'POST /wait-chatstate': async (b) =>
    getBot(b.bot).waitFor((e) => e.kind === 'chatstate' && e.from === device.jid && e.state === (b.state ?? 'composing'), opts(b)),

  /** { bot, msgId?, emojis? } -> the reaction entry ({ refId, creator, emojis, store }).
   * `emojis` matches the set exactly ("," for a cleared set). */
  'POST /wait-reaction': async (b) =>
    getBot(b.bot).waitFor(
      (e) => e.kind === 'reaction' && (!b.msgId || e.refId === String(b.msgId)) && emojisMatch(b.emojis, e.emojis),
      opts(b),
    ),

  /** { bot } — cut the bot's socket (simulates the server dropping an idle
   * session); the next call reconnects via ensureOnline. Self-test only. */
  'POST /drop': async (b) => {
    const bot = getBot(b.bot);
    bot.xmpp.socket?.end?.();
    await new Promise((r) => setTimeout(r, 500));
    return { status: bot.xmpp.status };
  },

  /** { bot, to? | room?, count = 1, caption?, seed? } -> { ids, keys, albumId }.
   * Uploads `count` generated photos the way the app does (POST /getUploadUrl,
   * then a PUT to S3) and sends them as photo messages: two or more share one
   * album (<album id index/>), and the caption rides on the first, as
   * chatService.sendMediaItems sends them. */
  'POST /send-photos': async (b) => {
    const bot = getBot(b.bot);
    const count = Math.max(1, Math.min(Number(b.count ?? 1), 10));
    const caption = b.caption ? String(b.caption) : null;
    const seed = Number(b.seed ?? Date.now() % 100000);
    const { accessToken } = await gamePost('/getAccessToken', { refreshToken: bot.refreshToken });
    const keys = [];
    for (let i = 0; i < count; i += 1) {
      const png = makeAvatarPng({ seed: seed + i, size: 480 });
      const { uploadUrl, key } = await gamePost('/getUploadUrl', { filename: `e2e-${seed}-${i}.png`, contentType: 'image/png' }, accessToken);
      const res = await fetch(uploadUrl, { method: 'PUT', headers: { 'Content-Type': 'image/png' }, body: png });
      if (!res.ok) throw new HttpError(502, `${bot.name}: S3 PUT -> HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
      keys.push(key);
    }
    const albumId = count > 1 ? `e2e-album-${randomUUID()}` : null;
    const ids = [];
    for (let i = 0; i < count; i += 1) {
      const options = {
        text: (i === 0 && caption) || 'Photo',
        media: { msgtype: MSG_TYPE_IMAGE, link: keys[i] },
        caption: i === 0 ? caption : null,
        album: albumId ? { id: albumId, index: i } : null,
      };
      ids.push(b.room ? await bot.sendGroupMessage(roomOf(b.room), options) : await bot.sendMessage(resolveTo(b.to), options));
    }
    log(bot.name, `sent ${count} photo(s)${albumId ? ` as album ${albumId}` : ''}${caption ? ` with caption "${caption}"` : ''}`);
    return { ids, id: ids[0], keys, albumId };
  },

  /** { bot, count, sender?, room?, since?, timeoutMs? } -> { ids, albumId, caption, forwarded }:
   * waits for `count` photo messages from the sender (default the device) that
   * share one album id, with indexes 0..count-1. */
  'POST /wait-album': async (b) => {
    const bot = getBot(b.bot);
    const sender = resolveTo(b.sender ?? 'device');
    const count = Number(b.count ?? 2);
    const room = b.room ? roomOf(b.room) : null;
    const since = Number(b.since ?? 0);
    const matches = (e) =>
      e.at >= since &&
      e.album &&
      (room ? e.kind === 'groupmessage' && e.room === room && bare(e.sender) === sender : e.kind === 'message' && e.from === sender);
    const complete = () => {
      const byAlbum = new Map();
      for (const e of bot.inbox.filter(matches)) {
        const list = byAlbum.get(e.album.id) ?? [];
        list.push(e);
        byAlbum.set(e.album.id, list);
      }
      for (const [albumId, list] of byAlbum) {
        const indexes = new Set(list.map((e) => e.album.index));
        if (list.length >= count && [...Array(count).keys()].every((i) => indexes.has(i))) {
          const sorted = [...list].sort((x, y) => x.album.index - y.album.index);
          return { albumId, ids: sorted.map((e) => e.id), caption: sorted[0].caption, forwarded: sorted.every((e) => e.forwarded) };
        }
      }
      return null;
    };
    // Wake on each new inbox entry; waitFor's own predicate only signals.
    await bot.waitFor(() => complete() !== null, opts(b));
    return complete();
  },

  /** { phone } (10 digits) -> { userId, jid } of any test account, e.g. a
   * physical phone a bot should message directly (`send` with `to: <jid>`). */
  'POST /lookup': async (b) => {
    const { userId, domain } = await lookupIdentity(String(b.phone));
    return { userId, jid: `${userId}@${domain}` };
  },

  /** { device, text } -> { ok, via | reason }: puts text on an emulator's or
   * simulator's clipboard for subflows/paste-text.yaml (deviceClipboard.mjs). */
  'POST /device-clipboard': (b) => setDeviceClipboard(String(b.device ?? ''), String(b.text ?? '')),

  /** { bot } -> full inbox, for debugging a failing flow. */
  'POST /inbox': (b) => ({ inbox: getBot(b.bot).inbox }),
};

/** A room JID, or "@key" for a room created with that key. */
function roomOf(r) {
  const v = String(r ?? '');
  if (!v.startsWith('@')) return v;
  const room = roomsByKey.get(v.slice(1));
  if (!room) throw new HttpError(404, `no room with key "${v.slice(1)}" (have: ${[...roomsByKey.keys()].join(', ')})`);
  return room;
}

function roomsInfo() {
  const out = {};
  for (const [key, jid] of roomsByKey) out[key] = { jid, node: jid.split('@')[0] };
  return out;
}

/** "a,b" or ["a","b"] -> ["a","b"] */
function listOf(v) {
  if (Array.isArray(v)) return v.map(String);
  return String(v ?? '').split(',').map((x) => x.trim()).filter(Boolean);
}

function opts(b) {
  return { since: Number(b.since ?? 0), timeoutMs: Number(b.timeoutMs ?? 20000) };
}

function startHttp() {
  // Game control (admin API) for the game suite: see gameAdmin.mjs.
  Object.assign(routes, gameRoutes({ cfg, getDevice: () => device, HttpError, log }));
  // Random message content (sizes): see content.mjs.
  Object.assign(routes, contentRoutes({ getBot, resolveTo, roomOf, getDevice: () => device, HttpError, log }));
  // Profile pictures + load timings for the avatar suite: see avatars.mjs.
  Object.assign(routes, avatarRoutes({ getBot, gamePost, cfg, HttpError, log }));
  // iOS 27 records "Continue" on the contacts prompt as limited access, with
  // no contacts shared, so the seeded phonebook stays invisible to the app.
  // Grant full access on the simulator under test (no-op on Android).
  routes['POST /grant-contacts'] = () => {
    const sim = process.env.E2E_IOS_SIM;
    if (!sim) return { granted: false };
    return new Promise((resolve, reject) => {
      execFile('xcrun', ['simctl', 'privacy', sim, 'grant', 'contacts', 'net.jewelchat.app'], (err, _out, stderr) => {
        if (err) reject(new HttpError(500, `simctl privacy grant failed: ${stderr || err.message}`));
        else {
          log('ios', 'granted full contacts access');
          resolve({ granted: true });
        }
      });
    });
  };
  const server = http.createServer(async (req, res) => {
    const key = `${req.method} ${req.url.split('?')[0]}`;
    const handler = routes[key];
    const reply = (status, payload) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(payload));
    };
    if (!handler) return reply(404, { error: `no route ${key}` });
    try {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      const body = raw ? JSON.parse(raw) : {};
      if (key !== 'POST /drop' && body.bot && bots.has(body.bot)) await bots.get(body.bot).ensureOnline();
      reply(200, (await handler(body, new URL(req.url, 'http://127.0.0.1').searchParams)) ?? { ok: true });
    } catch (err) {
      log('http', key, 'failed:', err.message);
      reply(err.status ?? 500, { error: err.message });
    }
  });
  server.listen(cfg.port, '127.0.0.1', () => log('http', `listening on http://127.0.0.1:${cfg.port}`));
  return server;
}

// ---------------------------------------------------------------------------

function requiredEnv(name) {
  const v = process.env[name];
  if (!v) {
    console.error(`Missing ${name}. See e2e/README.md.`);
    process.exit(2);
  }
  return v;
}

function parseBots(spec) {
  return spec.split(',').map((pair) => {
    const [name, phone] = pair.split(':').map((s) => s.trim());
    if (!name || !/^\d{10}$/.test(phone ?? '')) throw new Error(`bad E2E_BOT_PHONES entry "${pair}" (want name:10digits)`);
    return { name, phone };
  });
}

function bare(jid) {
  return (jid ?? '').split('/')[0];
}

function log(who, ...args) {
  console.log(`[${new Date().toISOString().slice(11, 23)}] [${who}]`, ...args);
}

async function main() {
  const ident = await lookupIdentity(cfg.devicePhone);
  device = { userId: ident.userId, jid: `${ident.userId}@${ident.domain}`, phone: cfg.devicePhone };
  log('setup', `device under test: ${device.jid} (phone ${device.phone})`);

  // Sign in a few at a time: with G17's crowd there are ~25 bots, and one by
  // one that adds a minute to every run. Map order still follows cfg.bots.
  for (const { name, phone } of cfg.bots) bots.set(name, new Bot(name, phone));
  const queue = [...bots.values()];
  const worker = async () => {
    for (let bot = queue.shift(); bot; bot = queue.shift()) await bot.start();
  };
  await Promise.all(Array.from({ length: Math.min(5, queue.length) }, worker));
  const server = startHttp();

  const shutdown = async () => {
    server.close();
    await Promise.all([...bots.values()].map((b) => b.stop()));
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('[bot] fatal:', err);
  process.exit(1);
});

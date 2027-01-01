// Maestro `runScript` bridge to the bot server (e2e/bot/server.mjs).
//
// Runs on the HOST inside Maestro's JS engine (not on the device), so
// 127.0.0.1 reaches the bot server even from an emulator. Call it as:
//
//   - runScript:
//       file: ../scripts/bot.js
//       env:
//         ACTION: send          # any bot-server route, or one of the extras below
//         BOT: alice
//         TEXT: "hello"
//
// Results land on `output.bot` (the last response), plus a few shortcuts:
//   output.bot.id        – id of the message sent / waited for
//   output.runId         – unique per `reset`, for making message text unique
//   output.bots.<name>   – { userId, jid, phone } for each bot (after `reset`)
//   output.device        – { userId, jid, phone } of the device under test
//   output.rooms.<key>   – { jid, node } of rooms created with KEY (group-create)
//
// Group actions take ROOM as a room JID or "@<key>". MEMBERS / MEMBER / SENDER
// take "device", a bot name, or a raw JID.
//
// Extra script-only actions:
//   reset                – clears bot inboxes, refreshes output.bots/device/runId
//   expect-no-message    – fails if the bot DOES receive a device message within TIMEOUT_MS
//   probe-ack            – wait-ack that sets output.probeOk instead of throwing
//   game-*               – game control through the admin API (e2e/bot/gameAdmin.mjs);
//                          state lands on output.game, game-wait polls like wait-*
//
// Avatars (e2e/bot/avatars.mjs): `avatar-set` (BOTS, SEED) uploads a picture
// per bot, `avatar-cache-clear` empties the app's avatar disk cache,
// `avatar-metric` (PHASE, ROW, MS, SINCE, BUDGET_MS; fails over budget) and
// `avatar-summary` (PHASE -> output.bot { count, p50, p90, max }) record load
// times. `send-each` (BOTS, TEXT) sends one 1:1 message from each bot.
//
// Random content (e2e/bot/content.mjs, routes in e2e/bot/contentRoutes.mjs):
// `content`, `send-random`, `burst-random`, `group-send-random`,
// `group-burst-random` take LABEL (+ INDEX / COUNT, SIZES, TYPED,
// TAIL_COUNT, TAIL_SIZES); the run id is added from output.runId. The
// generated message lands on output.content (a list: output.contents), each
// { marker, pattern, anywhere, text, bucket, kind }. Match bubbles on
// `pattern`, never on the whole text. `wait-marker` (MARKER) and `inbox-order`
// (LABEL -> output.bot.order "1,2,3") check what the bots received.
//
// Photos: `send-photos` (COUNT, CAPTION, TO or ROOM) uploads generated photos
// and sends them, an album when COUNT > 1; their ids land on output.photos.
// `wait-album` (COUNT, SENDER, ROOM) waits for a whole album from the device.
// EXPECT_CAPTION / EXPECT_MEDIA / EXPECT_ALBUM check a waited-for message.
//
// `wait-*` actions poll in short slices until TIMEOUT_MS (default 20s), so a
// slow reconnect never trips Maestro's own HTTP client timeout.

var BASE = typeof BOT_URL !== 'undefined' ? BOT_URL : 'http://127.0.0.1:7777';

function opt(name) {
  // Maestro exposes `env:` entries as globals; anything not passed is undefined.
  try {
    var v = eval(name);
    return v === undefined || v === null || v === '' ? undefined : v;
  } catch (e) {
    return undefined;
  }
}

function call(method, route, body) {
  var url = BASE + '/' + route;
  var res =
    method === 'GET'
      ? http.get(url)
      : http.post(url, { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
  var parsed = {};
  try {
    parsed = json(res.body);
  } catch (e) {
    parsed = { raw: res.body };
  }
  return { status: res.status, body: parsed };
}

function must(result, what) {
  if (result.status !== 200) {
    throw new Error('bot ' + what + ' failed (HTTP ' + result.status + '): ' + JSON.stringify(result.body));
  }
  return result.body;
}

function pollWait(route, body) {
  var total = Number(opt('TIMEOUT_MS') || 20000);
  var deadline = Date.now() + total;
  var last;
  while (Date.now() < deadline) {
    var slice = Math.min(8000, Math.max(1000, deadline - Date.now()));
    body.timeoutMs = slice;
    last = call('POST', route, body);
    if (last.status === 200) return last.body;
    if (last.status !== 408) must(last, route);
  }
  throw new Error('bot ' + route + ' timed out after ' + total + 'ms: ' + JSON.stringify(body));
}

var action = opt('ACTION');
if (!action) throw new Error('bot.js: ACTION env is required');

var body = {
  bot: opt('BOT'),
  to: opt('TO'),
  text: opt('TEXT'),
  state: opt('STATE'),
  msgId: opt('MSG_ID'),
  emojis: opt('EMOJIS'),
  kind: opt('KIND'),
  contains: opt('CONTAINS'),
  available: opt('AVAILABLE'),
  received: opt('RECEIVED'),
  displayed: opt('DISPLAYED'),
  replyToId: opt('REPLY_TO_ID'),
  replyToCreator: opt('REPLY_TO_CREATOR'),
  since: opt('SINCE'),
  id: opt('ID'),
  count: opt('COUNT'),
  forwarded: opt('FORWARDED'),
  // Photos (send-photos / wait-album): the caption on the first item.
  caption: opt('CAPTION'),
  // Reactions: the target's author and the archive hint, as the app sends them.
  creator: opt('CREATOR'),
  store: opt('STORE'),
  // Groups
  room: opt('ROOM'),
  name: opt('NAME'),
  members: opt('MEMBERS'),
  member: opt('MEMBER'),
  affiliation: opt('AFFILIATION'),
  sender: opt('SENDER'),
  key: opt('KEY'),
  bots: opt('BOTS'),
  // Game control (gameAdmin.mjs)
  jewels: opt('JEWELS'),
  tasks: opt('TASKS'),
  activate: opt('ACTIVATE'),
  jewel: opt('JEWEL'),
  atLeast: opt('AT_LEAST'),
  level: opt('LEVEL'),
  pointsAtLeast: opt('POINTS_AT_LEAST'),
  pickableAtLeast: opt('PICKABLE_AT_LEAST'),
  taskDone: opt('TASK_DONE'),
  task: opt('TASK'),
  bombStatus: opt('BOMB_STATUS'),
  qty: opt('QTY'),
  // Random content (contentRoutes.mjs)
  label: opt('LABEL'),
  index: opt('INDEX'),
  sizes: opt('SIZES'),
  typed: opt('TYPED'),
  marker: opt('MARKER'),
  tailCount: opt('TAIL_COUNT'),
  tailSizes: opt('TAIL_SIZES'),
  runId: opt('RUN_ID') || (typeof output !== 'undefined' && output.runId) || undefined,
  // Avatar suite (avatars.mjs)
  seed: opt('SEED'),
  phase: opt('PHASE'),
  row: opt('ROW'),
  ms: opt('MS'),
  budget: opt('BUDGET_MS'),
};

var result;
if (action === 'reset') {
  must(call('POST', 'reset'), 'reset');
  var info = must(call('GET', 'bots'), 'bots');
  output.device = info.device;
  output.bots = {};
  for (var i = 0; i < info.bots.length; i++) output.bots[info.bots[i].name] = info.bots[i];
  output.rooms = info.rooms || {};
  // Stable for the whole flow: a second reset (e.g. after creating a room)
  // must not change ids already used in names and texts.
  output.runId = output.runId || String(Date.now());
  result = info;
} else if (action === 'expect-no-message') {
  body.timeoutMs = Number(opt('TIMEOUT_MS') || 4000);
  var r = call('POST', 'wait-message', body);
  if (r.status === 200) throw new Error('expected NO message to reach the bot, but got: ' + JSON.stringify(r.body));
  if (r.status !== 408) must(r, 'wait-message');
  result = { ok: true };
} else if (action === 'probe-ack') {
  // Like wait-ack (KIND defaults to `received`), but never throws: sets
  // output.probeOk so a flow can retry inside a `repeat`.
  body.kind = body.kind || 'received';
  body.timeoutMs = Number(opt('TIMEOUT_MS') || 8000);
  var p = call('POST', 'wait-ack', body);
  if (p.status !== 200 && p.status !== 408) must(p, 'wait-ack');
  output.probeOk = p.status === 200;
  result = p.body;
} else if (action === 'expect-no-group-message') {
  body.timeoutMs = Number(opt('TIMEOUT_MS') || 4000);
  var g = call('POST', 'wait-group-message', body);
  if (g.status === 200) throw new Error('expected NO group message to reach the bot, but got: ' + JSON.stringify(g.body));
  if (g.status !== 408) must(g, 'wait-group-message');
  result = { ok: true };
} else if (action === 'game-wait') {
  result = pollWait('game-wait', body);
} else if (action.indexOf('wait-') === 0) {
  result = pollWait(action, body);
} else {
  result = must(call('POST', action, body), action);
}

// Optional assertions on a waited-for device message.
var expectReplyTo = opt('EXPECT_REPLY_TO');
if (expectReplyTo !== undefined) {
  if (!result.reply || String(result.reply.id) !== String(expectReplyTo)) {
    throw new Error('expected a reply to ' + expectReplyTo + ', got: ' + JSON.stringify(result.reply));
  }
}
// Optional assertions on a waited-for reaction: who wrote the reacted-to
// message (the `creator` the app sends), and that it asked to be archived.
var expectCreator = opt('EXPECT_CREATOR');
if (expectCreator !== undefined && String(result.creator) !== String(expectCreator)) {
  throw new Error('expected reaction creator ' + expectCreator + ', got: ' + JSON.stringify(result));
}
if (opt('EXPECT_STORE') !== undefined && String(!!result.store) !== String(opt('EXPECT_STORE'))) {
  throw new Error('expected store hint=' + opt('EXPECT_STORE') + ', got: ' + JSON.stringify(result));
}
// Optional assertions on a waited-for photo/video: its caption ("" for none),
// that it is media at all, and whether it is part of an album.
var expectCaption = opt('EXPECT_CAPTION');
if (expectCaption !== undefined && String(result.caption || '') !== String(expectCaption)) {
  throw new Error('expected caption "' + expectCaption + '", got: ' + JSON.stringify(result));
}
if (opt('EXPECT_MEDIA') !== undefined && String(!!result.media) !== String(opt('EXPECT_MEDIA'))) {
  throw new Error('expected media=' + opt('EXPECT_MEDIA') + ', got: ' + JSON.stringify(result));
}
if (opt('EXPECT_ALBUM') !== undefined && String(!!result.album) !== String(opt('EXPECT_ALBUM'))) {
  throw new Error('expected album=' + opt('EXPECT_ALBUM') + ', got: ' + JSON.stringify(result));
}
var expectForwarded = opt('EXPECT_FORWARDED');
if (expectForwarded !== undefined && String(!!result.forwarded) !== String(expectForwarded)) {
  throw new Error('expected forwarded=' + expectForwarded + ', got ' + JSON.stringify(result));
}

output.bot = result;
// Random content: the message(s) a content route generated or sent.
if (result && result.msgs) output.contents = result.msgs;
if (result && result.msg) output.content = result.msg;
else if (result && result.msgs) output.content = result.msgs[result.msgs.length - 1];
// Photos the bot sent, first to last (send-photos), or an album it received (wait-album).
if ((action === 'send-photos' || action === 'wait-album') && result && result.ids) output.photos = result.ids;
// Game actions answer with the device's game state (scores, jewels by type, tasks).
if (action.indexOf('game-') === 0 && result && result.scores) output.game = result;
if (action === 'game-gift-setup') {
  output.giftId = String(result.id);
  output.giftName = result.name;
}

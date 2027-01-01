# E2E tests

Two tiers, so the slow physical-phone runs are rare:

| Tier | Command | Devices | When |
|---|---|---|---|
| **Emulator** | `npm run e2e:emu` | Every suite on the Android emulator with its bot peers, then the emulator and the iOS simulator together (cross-app) | Every run |
| **Weekly** | `npm run e2e:weekly` | Pixel + Samsung, with the emulator and simulator as their peers | Once a week or less |

Bot peers are Node processes (`bot/server.mjs`, `@xmpp/client` — deliberately
not the app's own strophe code) that sign test accounts into the real game and
chat servers and play the other side over XMPP: 1:1 chats, receipts, typing,
reactions, presence and **groups** (MUC Light: create, add/remove, rename,
leave, send, react). Maestro flows drive the app and control the bots through
a localhost HTTP API (`maestro/scripts/bot.js`).

```
 Maestro ──drives UI──▶ emulator / simulator (app) ◀──XMPP──▶ chat server ◀──XMPP──▶ bots
    └──────── runScript ─ HTTP 127.0.0.1:7777 (emu) / :7778 (ios) ───────────────────┘
```

Every test case has an id, a title and a short description in
`report/catalog.json`. That file is also the run order and the dependency list
(`needs`: a case is skipped when the case it builds on didn't pass), and marks
known issues (`knownIssue`: a failure is reported as "expected fail"; a pass is
flagged so the catalog gets updated).

## Live report

Each runner writes `e2e/.out/report/index.html` after every case. Open it in a
browser while tests run; it reloads itself every 3 s until the run ends
(`E2E_OPEN_REPORT=1` opens it for you). It shows, per case: description,
edge-case / known-issue badges, a status per platform (running, passed,
failed, expected fail, skipped), duration, links to the Maestro log and the
last screenshot, and the last 10 runs as coloured dots. `npm run e2e:report`
re-renders and opens it.

## One-time setup

1. Install Maestro (`brew tap mobile-dev-inc/tap && brew install maestro`) and a JDK 17+.
2. `cp e2e/.env.example e2e/.env.local` and fill in the **admin login**
   (`E2E_ADMIN_EMAIL` / `E2E_ADMIN_PASSWORD`, a JewelChat Admin account). The
   account pool is already filled in (below).
3. Boot one Android emulator **on the host GPU**:
   `emulator -avd <name> -no-boot-anim -gpu host`, and one iOS simulator.
   With `hw.gpu.mode=auto` the emulator can come up on SwiftShader (software
   rendering; `adb shell dumpsys SurfaceFlinger | grep GLES` names it). The app
   then draws an animated GIF at about 4 fps (250 ms a frame, qemu at 400%
   CPU), and every Maestro command on a screen with a GIF waits 10–30 s for the
   view hierarchy: X14 timed out on it. On the host GPU the same screen draws
   at 60 fps and a hierarchy read takes about 3 s. The runners warn when the
   emulator is on SwiftShader.
4. Install the dev build on both: `npm run android`; for iOS there's no
   `GoogleService-Info.plist` yet, so `JC_NO_FIREBASE=1 npx expo prebuild -p ios --clean`
   then `JC_NO_FIREBASE=1 npx expo run:ios --device "<simulator>" --no-bundler`
   (both with `LANG=en_US.UTF-8`; CocoaPods crashes otherwise).
5. One Metro on :8081 (`npx expo start`) serves both. After switching code with
   `git checkout` or `cp`, restart it with `--clear`: its watcher has missed
   such changes before and kept serving the old bundle.

### Account pool

All numbers are reserved test numbers (`90000000NN`); the server accepts OTP
`888888` for every number, so never put a real number here.
`reset-accounts.mjs` refuses anything outside that pattern.

| Role | Numbers |
|---|---|
| Devices: emu / ios / pixel / samsung | 01 / 02 / 03 / 04 |
| Emulator bots alice, bob, cara (in the emulator's phonebook) | 05–07 |
| Simulator bots dan, eve, finn (in the simulator's phonebook) | 11–13 |
| Strangers (never in a phonebook): emu / ios | 08–10 / 14–16 |
| Crowd bots for G17 (first five in the phonebook as "E2E Crowd01"–"05", the rest never); the first 14 also carry the avatar suite's profile pictures: emu / ios | 17–35 / 36–54 |
| Sign-up accounts (go through Name + Referral every run): emu / ios | 98, 96 / 99, 97 |
| Unknown referrer (must stay unregistered) | 89 |

### Account reset

Before a run, `npm run e2e:emu` resets every pool account through the same
admin API the JewelChat Admin app's **Reset account** screen uses
(`POST /admin/users/:id/reset` on ServerProjextX). A reset puts the account
back to a new sign-up's state (name back to the placeholder, referral and
progress cleared) and clears its chat-server archive, roster, group
memberships and push subscriptions. The id, phone and JID stay the same.
Numbers that were never registered are skipped (already fresh).

```bash
npm run e2e:reset -- --dry-run      # list phone -> user id, reset nothing
npm run e2e:reset                   # reset the whole pool
npm run e2e:reset -- 9000000098     # just these numbers
```

`E2E_NO_RESET=1` skips it when you're iterating on one flow.

### Game control (admin API)

The game suite (M01–M11) sets up each case through the admin API, the same
endpoints as the **Test account controls** card on a user's page in JewelChat
Admin:

| What | Endpoint (ServerProjextX) |
|---|---|
| Read level, points, jewels, tasks, queue | `GET /admin/users/:id` |
| Set jewel counts | `PUT /admin/users/:id/jewels` |
| Replace the upcoming-task queue (bombs with a 1–60 min fuse) | `PUT /admin/users/:id/futuretasks` |
| Start the next queued task now | `POST /admin/users/:id/futuretasks/activate` |
| Create / enable / disable the test gift | `POST/PUT /admin/gifts…` |

Setting jewels and starting a task only work on `90000000NN` accounts (the
server answers 403 otherwise). The bot server holds the admin login and only
ever acts on its own device's account (`bot/gameAdmin.mjs`); flows call it
through `bot.js` (`ACTION: game-set-jewels`, `game-queue`, `game-activate`,
`game-wait`, `game-gift-setup`, `game-gift-off`). After an admin change a case
backgrounds and foregrounds the app (`maestro/game/refresh.yaml`), which re-reads
the game state and the task list.

The gift case creates **"E2E test gift NN"** (NN = the device number), stock 1,
needing one j3. It's public while enabled: the case disables it at the end,
and `run-platform.sh` disables it again when the run exits.

## Running

```bash
npm run e2e:emu                                    # every suite on the emulator, cross-app on both
E2E_FULL=ios npm run e2e:emu                       # every suite on the simulator, cross-app on both
E2E_FULL=all npm run e2e:emu                       # every suite on both, then cross-app
E2E_PLATFORMS=emu npm run e2e:emu                  # Android emulator only
E2E_SUITES=group,cross-app npm run e2e:emu         # some suites (auth, direct, unknown, group, game, cross-app)
E2E_ONLY=D10,G01 E2E_PLATFORMS=emu npm run e2e:emu # some cases, plus what they need (B01 sign-in always runs first)
npm run e2e -- 05-reply                            # one 1:1 case on the emulator, no reset
npm run e2e:weekly                                 # physical phones
npm run e2e:test-tools                             # unit tests for the report generator
```

What `e2e:emu` does: resets the accounts, starts the report, runs
`scripts/run-platform.sh emu` and `… ios` **in parallel** (each with its own
bot server and its own bots and strangers), then `scripts/run-cross-app.sh`
(the two apps together, plus bots). Only the `E2E_FULL` platform (`emu` by
default, `ios`, or `all`) runs every case. The other one only signs in (B01,
which also seeds its phonebook) so the cross-app cases can run, and its other
cases show as skipped in the report. With one platform in `E2E_PLATFORMS`,
that platform runs every case. Each case is one Maestro flow; logs and
screenshots (and on a failure the screen and view hierarchy) go to
`e2e/.out/emu-suite/<platform>/<case>/`.

With both devices already signed in, `E2E_CROSS_FROM=X08 e2e/scripts/run-cross-app.sh`
runs only X08–X10 (they set up their own group; X01–X07 build on each other).

### One Maestro session per script

The runners don't start `maestro test` per flow. Each script keeps one
long-lived Maestro session (`scripts/maestro-session.mjs`, a small HTTP
wrapper around `maestro mcp`, Maestro's MCP server) and runs every flow in it
(`maestro_run` in `scripts/lib-multi.sh`). A fresh `maestro test` spent
13–30 s on the emulator and 9–21 s on the simulator starting the JVM and
reconnecting to the device before the first command, on every case and every
cross-app step. In the session, only the first flow per device pays that
(about 8–12 s), and later flows start in under a second.

- Per flow: `<case>.log` (flow, env, PASSED/FAILED and Maestro's error),
  screenshots the flow takes, and on a failure `failure.jpg` (the screen) and
  `failure-hierarchy.txt` (the view hierarchy) in the case's directory.
- The session's own log: `e2e/.out/…/<platform>/.maestro-session/session.<pid>.log`.
- The session exits with the script. A flow that gets no answer in
  `E2E_STEP_TIMEOUT_S` (900 s) fails and the session restarts Maestro.
- `E2E_MAESTRO=cli` goes back to one `maestro test --no-reinstall-driver` per
  flow, which writes Maestro's full per-command log and hierarchy dumps to the
  case directory. Use it to debug one failing flow.

Platform notes:
- iOS simulator: airplane mode and the system Contacts form don't exist, so
  `android-only` cases (B07, D18, U04 and G12's offline half) are not run there.
  `clearState` keeps the iOS Keychain, so the runner resets the simulator's
  keychain (`simctl keychain reset`) before the sign-up and sign-in cases.
- Physical phones never get test contacts (their default contacts account is
  the owner's own address book), so in the weekly tier they only answer chats
  the emulator or simulator start, and answer the unknown-sender prompt.

## Test cases

The full list with descriptions is `report/catalog.json` (and the report page).
Flows: `maestro/cases/<id>-*.yaml` and the original `maestro/flows/0N-*.yaml`
(B01–B09); multi-device steps are in `maestro/group/`.

| Suite | Cases | Covers |
|---|---|---|
| Sign-up & login (A) | A01–A10 | Name required (empty/spaces), 50-char cap, back to edit the name, partial / own / unknown / valid referrer, skip then sign in again, wrong OTP, short phone number |
| 1:1 chat (B, D) | B01–B09, D10–D36 | Receive, send, typing, reply, reaction, offline queue, presence, reconnect; burst of 20 in order, duplicate id, long/multi-line/emoji/RTL text, whitespace-only, reaction replace/clear, reply to unknown parent, forwarded label, typing clears on message, 3 queued offline in order, read marker timing, star/delete/pin/archive/delete chat, forward to two, background catch-up, killed app, long text Show more, multi-select forward in written order / delete (own + received, preview falls back) / star–unstar–cancel, device reacts / replaces / removes from the picker and pills, reaction on a shared message id, reaction while in the background (archive), reaction made offline; photos (emulator only, D32–D36): album bubble → album screen → swipeable viewer, react and reply from the viewer, forward button beside a photo and an album (stays an album), Send again / Forward from the viewer, edit (rotate, flip) and send with a caption |
| Unknown senders (U) | U01–U06 | Prompt, Continue (survives restart), Block (no receipt, survives restart) / Unblock, Add to contacts, phonebook sender, group from a stranger |
| Groups (G) | G01–G20 | Bot-created group, device-created group, sender labels (name vs number), added mid-conversation, removed by owner, rename (emoji/long), member leaves, device leaves, replies (bot/self), reactions, id-collision regression, offline/background catch-up, 12-room paging regression, interleaved burst, forward in/out, empty invite (known issue), 20-member group (added as the 20th, ten senders, reaches all 19, leave + join), multi-select forward out of a group in order + delete (G18), device reacts in a group (author in room form, echo not double-counted) (G19), a member's album with caption and a reaction from the viewer (G20, emulator only) |
| Game (M) | M01–M11 | Starter tasks and level bar, jewel store vs server, collect a jewel from chat, redeem a task (+ admin-queued replacement), level up, bomb locked → defused, bomb explodes, factory start / store full / stop, jewel box full in chat, win a gift (locked, won, disabled), Profile game section. Not covered: Wallet, Leaderboard and Gifts Won (no screens yet), factory transfer (factories run for hours) |
| Cross-app (X) | X01–X16 | Emulator ↔ simulator: first contact + presence, text both ways, reply, mixed group with bots, offline and background catch-up, forward to the other app and to a bot. X08–X10: the emulator owns a group and adds a member, makes one an owner, and removes one; the simulator's Group Info shows each change, and the removed member's messages no longer arrive. X11–X14: stickers and GIFs both ways. X15: each app sets a profile photo; the emulator blocks the simulator and both chat lists drop to initials, then unblocks from Settings and both photos return. X16: the emulator reacts to the simulator's message, the simulator joins it from the pill (both show 2), the emulator removes its own (both show 1) |
| Profile pictures (I) | I01–I04 | 14 chats with a picture plus one without (the control) on an empty cache (each within 15 s), after fast scrolling, after a relaunch from cache (within 4 s), and offline (Android). Load times per row and a p50/p90/max summary per phase go to `bot.log` and `e2e/.out/<platform>/avatar-metrics.jsonl`. Pictures are generated PNGs (`bot/avatars.mjs`, about 3 KB to 900 KB) uploaded the way the app uploads one. Account reset doesn't remove profile pictures, so BOT1 must never get one |
| Weekly (P) | P01–P05 | Real push notification opens the chat, Samsung network drop, real keyboard, four-device group smoke, Pixel ↔ simulator 1:1 with offline |

## Writing a flow

- Find elements by `testID` (see CLAUDE.md "E2E testIDs"), never by visible text alone.
- Add the case to `report/catalog.json` (id, suite, platforms, title, a one-
  or two-sentence description, `edge`, `needs`, `knownIssue`) — the runner only
  runs what's listed there, in that order.
- Bot names are parameters, never literals: `${BOT1}`..`${BOT3}` (their
  phonebook names `${BOT1_NAME}`.., numbers `${BOT1_PHONE}`..) and strangers
  `${S1}`..`${S3}`. The emulator and the simulator use different bots.
- `runScript: { file: ../scripts/bot.js, env: { ACTION: reset } }` first. This
  clears bot inboxes and sets `output.bots.<name>.userId`, `output.device`,
  `output.rooms.<key>` and `output.runId`. Use `output.runId` in message text so
  each run's messages are unique.
  Where the text itself doesn't matter, prefer random content (see "Random
  message content") and match bubbles on `output.content.pattern`.
- `ACTION` can be any bot route: `send`, `typing`, `react`, `presence`,
  `subscribe`, `ack`, `auto-receipts`, `wait-message`, `wait-ack`,
  `wait-chatstate`, `wait-reaction`, `wait-group-reaction`, `inbox`, `burst` (N messages back to
  back), `drop` (cuts the bot's own socket, for testing the bot itself), and
  the group routes `group-create` (with `KEY` to name the room for later
  flows), `group-create-many`, `group-add`, `group-remove`, `group-leave`,
  `group-rename`, `group-send`, `group-burst`, `group-react`,
  `wait-group-message`, `wait-affiliation`, `wait-groupconfig`. It can also be
  one of the script-only actions `reset`, `expect-no-message`,
  `expect-no-group-message` and `probe-ack` (a `wait-ack` that sets
  `output.probeOk` instead of failing). The avatar suite adds `avatar-set`,
  `avatar-cache-clear`, `avatar-metric`, `avatar-summary` and `send-each`
  (see `bot.js`). The bot reconnects itself before any
  call if the server dropped its idle session. Parameters are upper-case env
  names: `BOT`, `TO`, `TEXT`, `ID` (explicit message id), `COUNT`, `FORWARDED`,
  `MSG_ID`, `STATE`, `EMOJIS` (`,` alone clears; on `wait-*reaction` it must match the set exactly),
  `CREATOR` and `STORE` (`react`/`group-react`: send it the way the app does, naming the message's
  author and asking the server to archive it), `KIND`, `CONTAINS`,
  `AVAILABLE`, `REPLY_TO_ID`, `REPLY_TO_CREATOR`, `TIMEOUT_MS`,
  `EXPECT_REPLY_TO`, `EXPECT_FORWARDED`, `EXPECT_CREATOR`, `EXPECT_STORE` (on a waited-for reaction), and for groups `ROOM` (a room JID or
  `@<key>`), `NAME`, `MEMBERS`, `MEMBER`, `AFFILIATION`, `SENDER`, `KEY`.
  `MEMBERS`/`MEMBER`/`SENDER`/`TO` take `device`, a bot name or a raw JID.
  The result is stored in `output.bot`.
- A group's chat-list row is `chat-list.row.<room node>` (`output.rooms.<key>.node`).
- Compare a field's text by its id (Maestro matches the whole text): a
  screen-wide text check also sees the keyboard's suggestion strip.
- **Fast checks.** Maestro (2.12) waits for an element that isn't there for up
  to 7 s counted from the last tap, typing or launch (its optional-lookup
  timeout, not configurable). A `notVisible` check of an element that *is*
  there always waits the full 7 s. Measured per check:

  | Check | Element absent | Element present |
  |---|---|---|
  | `when`/`while`: `visible` | up to 7 s (until 7 s after the last action) | instant |
  | `when`/`while`: `notVisible` | ~1 s | 7 s |
  | `extendedWaitUntil` | its `timeout` | instant |
  | `when: true: ${…}` / `platform:` | instant | instant |

  So for "handle X if it's showing" where X is usually absent (LogBox, an
  alert, a prompt), check `notVisible` first and keep a flag:
  `evalScript: ${output.xUp = true}`, then `when: notVisible: X` sets it
  false, then `when: true: ${output.xUp}` runs the handling
  (`subflows/dismiss-logbox.yaml`). To wait for something to go away, use
  `notVisible` (it answers as soon as it's gone; `subflows/tap-send.yaml`).
  To learn which screen is up, read its header title with `copyTextFrom`
  (`subflows/to-chat-list.yaml`). These took a 1:1 `send` step from ~50 s to
  ~11 s on iOS. `waitForAnimationToEnd` never ends early while a GIF or
  sticker animates, so it always costs its full timeout on such screens.
- **Paste, don't type, message text.** `subflows/paste-text.yaml` (`TEXT`,
  `INPUT` = the field's id) asks the bot server (`POST /device-clipboard`,
  `e2e/bot/deviceClipboard.mjs`) to put the text on the device's own
  clipboard, then long-presses the empty field and taps Paste. The emulator's
  clipboard is set through its gRPC control server (port and token from its
  `avd/running/pid_*.ini`); the simulator's with `xcrun simctl pbcopy` in a
  UTF-8 locale. Maestro's own `setClipboard` + `pasteText` doesn't help: it
  just types the text. Pasting skips the keyboard: no autocorrect, no lost
  characters, and emoji and accents work on Android, where `inputText`
  can't type them. On a physical phone or without a bot server it falls back
  to typing. `maestro_run` passes every flow `DEVICE_ID` and the script's
  `BOT_URL` for this. Used for chat messages, replies and the group name.
  Fields whose test is the typing itself (sign-up validation cases, OTP,
  login) still use `inputText`.
- Keep the app process alive. Flows foreground it with
  `launchApp: { stopApp: false }` and move between screens with
  `subflows/to-chat-list.yaml`, which taps the header's back button rather
  than Android `back`, because an extra `back` exits the app. Going to the
  background is fine, but a force-stop loses missed messages (see "App findings").
- Each `runScript` replaces `output.bot`, so copy any id you still need with
  `evalScript: ${output.myId = output.bot.id}` before the next call.
- Message ids: a bot's message id is the `id` it sent (`e2e-<uuid>`). A device
  message's id is the device's local `_ID`, which is what goes on the wire and
  what the bot reports back from `wait-message`. Both appear in the bubble's
  testID, `chat-detail.message.<id>`.

## Random message content

Most cases used to send one short line ("Hello <runId>"). Cases whose point
isn't a particular text now send random messages of every size, so
bubbles of all shapes get exercised. One generator does it:
`bot/content.mjs` (unit tests: `bot/content.test.mjs`, run by
`npm run e2e:test-tools`). The bot server uses it for what the bots send, and
flows get device-typed text from it through the `content` route
(`bot/contentRoutes.mjs`).

**Markers.** Every message starts with a marker, `<label> <runId>-<index>`
(`<label> <runId>` for a one-off), then a space or a newline. Assertions match
the marker, never the whole text: each generated message comes with `pattern`
(`(?s)<marker>(\D.*)?`, the bubble's whole text) and `anywhere` (the same with
`.*` in front, for a chat-list preview). The marker comes first because a long
message is collapsed behind "Show more" (over 750 characters or 12 lines), and
only its start is on screen. `(\D.*)?` keeps `Pick 1-1` from matching
`Pick 1-10`. Markers are letters, digits, spaces and `-`, and escaped anyway.

**Buckets** (weights in `content.mjs`):

| Bucket | What | Who |
|---|---|---|
| `word` | marker + one word | bots, device |
| `line` | marker + a short sentence | bots, device |
| `lines` | 2–4 sentences, 120–300 characters, wraps | bots, device |
| `multiline` | 2–8 lines with newlines (some blank) | bots |
| `long` | 900–1600 characters in paragraphs; collapses behind "Show more" (device: one 780–900 character paragraph) | bots, device (rarely: slow to type) |

Random content is plain text only: no emoji, stickers or GIFs, only the
length varies. `SIZES` narrows the buckets: a list (`word,line`) or a profile,
`all`, `fit` (`word,line,lines`: three fit on one screen, for cases that
select, compare or tap several bubbles) or `compact` (`word,line`).

**Device-typed text is on one line.** A newline isn't a reliable way to get a
line break into the composer on either platform, so multi-line text comes from
the bots. The text also avoids what the iOS keyboard rewrites (apostrophes,
quotes, double spaces, lowercase sentence starts).

**Seed and replay.** `npm run e2e:emu` picks one seed for the whole run,
prints it (`▸ message content seed: …`) and passes it to every bot server. A
message depends only on (seed, label, index, options), not on the run id or on
what ran before it, so
`E2E_CONTENT_SEED=<seed> E2E_ONLY=<case> npm run e2e:emu` gets the failed
case's messages back exactly. A standalone bot server picks its own seed and
logs it.

**Logs.** Each generated message is logged in `bot.log` (`[content] Burst
1734-4 long 1183ch/7l collapses (burst alice)`), appended with its text to
`e2e/.out/emu-suite/<platform>/content.jsonl`, and saved per case to
`<case>/content.json`. When a case fails, the runner prints a one-line summary
(`content seed 123: 20 messages: 6 line, 4 lines, 3 long (2 collapsed), 7
word`) and adds it to the report note.

**In a flow** (`maestro/scripts/bot.js` adds the run id itself):

```yaml
- runScript:   # bot sends one; output.content = { marker, pattern, anywhere, text, bucket, kind }
    file: ../scripts/bot.js
    env: { ACTION: send-random, BOT: "${BOT1}", LABEL: "Keep", SIZES: fit }
- extendedWaitUntil:
    visible: { id: "chat-detail\\.message\\..*\\.text", text: "${output.content.pattern}" }
- runScript:   # 20 back to back; output.contents[i]; the last 3 short enough to compare on screen
    file: ../scripts/bot.js
    env: { ACTION: burst-random, BOT: "${BOT1}", COUNT: "20", LABEL: "Burst", TAIL_COUNT: "3", TAIL_SIZES: fit }
- runFlow:     # the device types one (ASCII, one line); waits until the bot has it
    file: ../subflows/send-random-from-device.yaml
    env: { BOT: "${BOT1}", LABEL: "Mine", SIZES: fit }
- runScript:   # bot checks: by marker, and the order of a label's messages
    file: ../scripts/bot.js
    env: { ACTION: inbox-order, BOT: "${BOT2}", LABEL: "Pick", FORWARDED: "true" }
- assertTrue: ${output.bot.order === '1,2,3'}
```

Routes: `content` (generate only, `COUNT` for several, `TYPED` for the
device), `send-random`, `burst-random`, `group-send-random`,
`group-burst-random`, `wait-marker` (`MARKER`, with `ROOM` for a group),
`inbox-order` and `GET /content-log?since=<ms>`. Pass `output.content.pattern`
as `TEXT` to the `group/` step flows (`select-start`, `forward`, `star`, …):
they already treat `TEXT` as a regex.

Cases on random content: D10 (burst, all sizes), D18 (offline
queue, typed), D21 (forward to two, typed), D22 (background catch-up),
D25–D27 (multi-select, `fit`), G12 (group catch-up), G14 (interleaved burst),
G15 (forward in/out of a group) and cross-app X02, X03's quote, X05, X06
(typed, `fit`: `group/send.yaml` checks the sender's bubble by its whole text).
Cases that test a specific text keep it: D12 (long/multi-line/emoji/RTL), D24
(Show more), D13 (whitespace only), the A series (sign-up input), and the rest
whose text doesn't matter but weren't switched yet (B01–B09, D11, D14–D17,
D19, D20, D23, G01–G11, G13, G16, G17, U, M, X01, X04, X07).

## App findings from these tests

Fixed:

- **After any reconnect, the app ignored every incoming stanza** (messages,
  receipts, typing, presence) until the process restarted. Strophe's
  `_doDisconnect` clears `connection.handlers`, `stropheClient.connect()` reuses
  the same `Connection`, and handler registration was guarded once per object.
  The fix is `chatService.registerStanzaHandlersForSession`, which re-registers
  on every `connected` and deletes the previous refs first so nothing is
  registered twice. `09-reconnect` covers it, and it was confirmed to fail on
  the old code.

- **SCRAM login took longer than the server allows on a slow device.**
  Strophe computed SCRAM-SHA-1 (PBKDF2 with 10,000 iterations) in pure JS on
  the JS thread. On a throttled emulator that took 8–27s, and the server
  closed the stream after the late `<response>` every time, so the app
  couldn't connect at all. The app now offers only SASL `PLAIN` when the
  transport is encrypted (`wss:`/`https:`), which is one round trip with no
  hashing (`stropheClient.resolveSaslMechanisms`). A plain `ws://` dev server
  still gets Strophe's defaults (SCRAM first), so the token is never sent in
  clear text.

- **A message that arrived during a quick reconnect could be lost.** The
  server has no offline queue, so a message that lands in the ~100 ms
  between the old session closing and the new one sending presence only
  exists in the MAM archive. The app's catch-up query ran right after login,
  before the archive had the message, and found nothing. Once PLAIN made
  login fast, `02-receive-message` hit this. The app now runs a second, small
  catch-up 3 s after reconnecting that covers only the last 10 s before the
  reconnect, so it stays cheap however long the app was away
  (`chatService.scheduleSettledHistoryRecheck`). Repeats are deduped by
  `SENDER_MSG_ID`.

- **A message delivered to the closing session was skipped by the catch-up.**
  If the server hands a message to the old session in its last few
  milliseconds, the app never processes it, and its archive time is slightly
  earlier than the recorded background time, so a catch-up starting exactly
  there misses it (`09-reconnect` hit this). The catch-up now starts 5 s
  before the background time (`HISTORY_START_OVERLAP_MS`).
- **Messages missed while the app was killed could be skipped.** The catch-up
  started from the last *background* time only. A kill or crash before the
  first background after signing in left no start point, so nothing was
  fetched; backgrounding during a catch-up recorded "now" and skipped the
  rest of it; and the time survived logout. The start point is now "caught up
  as of" (`services/catchUpCheckpoint.ts`): recorded only while live with no
  catch-up pending or failed, every 30 s, after each catch-up and on
  background; cleared on logout. D23 (kill after the open, so a background
  time existed) already passed; the kill-before-first-background case isn't
  in the suite yet.
- **Reaction pills were always drawn at the left edge,** even under your own
  right-aligned messages. They now line up with their bubble.

- **A message sent while offline was delivered twice.** The reconnect flush
  sent it, then a retry timer set while offline fired ~10 s later with a
  stale copy and sent it again (the receiver deduped it, but it was a wasted
  send plus a second receipt). `syncService.attemptSend` now re-reads the row
  and skips it if it's already sent, cancels the leftover timer on success,
  and ignores an overlapping attempt for the same message. Covered by
  `src/services/syncService.test.ts`.

Not fixed:

- **The reply quote shows the XMPP resource as the sender name.** For an
  incoming 1:1 message, `SENDER_NAME` is the sender's resource (here
  `e2e-alice-…`; on a real phone a random string), and the device's
  reply-to-it quote displays that string.

## Known gaps

- Read receipts can't be checked visually yet. The design system's
  `DeliveryStatus` puts its testID on a react-native-svg icon, which never
  reaches the native view tree, so `<bubble>.status` doesn't exist on the
  device. Every state would also share that one ID. It needs a wrapping `View`
  with the testID and an `accessibilityLabel` for each state.
- The device never sends typing indicators (`ChatInputBar` has no keystroke
  callback), so there's no device→bot typing flow.
- The app can't send reactions, so reactions are only tested in the
  bot → device direction (1:1 and group).
- **Message kind in groups.** MongooseIM's group module (`mod_muc_light`,
  6.6.0 `mod_muc_light_codec_modern`) keeps only a group message's `id` and
  child elements, and rebuilds every copy it delivers or archives with just
  `id`, `type`, `from` and `to`. Custom attributes such as `msgtype` and
  `forwarded` are dropped, so every group sticker, GIF, photo, video and voice
  note used to arrive as text, and nothing forwarded into a group was marked.
  The app now repeats both in a `<meta xmlns="urn:jewelchat:msg:0" type
  forwarded/>` child and reads `<meta/>`, then the attributes, then `<media
  number/>` (`xmlHelpers.readMessageKind`), live and in catch-up. The bots do
  the same, and G15 now checks the forwarded flag on a message forwarded into
  a group. Not run on a device yet.
- Media (photo/video/voice) isn't covered: the bots can't upload to S3.
  Stickers and GIFs aren't covered either: random content is text only.
- Multi-select Copy is only checked for being offered (D25): Maestro can't
  read the device clipboard.
- Dev builds show React Native's LogBox (the warning toast and the full-screen
  error log), which can cover the UI. `subflows/dismiss-logbox.yaml` clears it,
  but a release build would avoid it entirely.
- Tests hit the real servers (`game.jewelchat.net` / `chat.jewelchat.net`)
  unless `E2E_GAMESERVER`/`E2E_CHATSERVER` are set.

## Multi-device suites (no bots)

These older suites still work, but everything they cover except physical-phone
behaviour now runs on the emulator tier; use `npm run e2e:weekly` for the
phones. Two suites run the real app on four devices at once: an Android emulator
(`emu`), an iOS simulator (`ios`), a Pixel (`pixel`) and a Samsung
(`samsung`). Each runs small step flows from `maestro/group/` on one device at
a time, in a fixed order, so the cross-device order is explicit. Messages
carry a per-run id. On the other devices, bubbles and chat-list rows are found
by that text, because their testIDs hold ids those devices can't know in
advance (the server's room id, the sender's `SENDER_MSG_ID` and userId). Text
checks ignore case, because a phone keyboard may auto-capitalise what Maestro
types.

| Suite | Command | Covers |
|---|---|---|
| Direct (1:1) | `npm run e2e:direct` | first contact + quoted reply (emu↔Samsung, iOS↔Pixel); offline both ways (Samsung in airplane mode: its queued send and an incoming message); background catch-up (Pixel on the home screen); forward to one person and to two at once; star, delete-for-me (the peer keeps it), pin, archive/unarchive |
| Unknown sender | `npm run e2e:unknown` | stranger bots (numbers nobody's phonebook has) message the devices: the prompt shows the formatted number; Continue on the Samsung (its reply reaches the stranger); Block on the Pixel (later messages neither show nor get a delivery receipt), then Unblock (the composer returns and new messages show); Add to contacts on the emulator only (fills the Contacts app's create form; the chat then shows the name and the stranger gets a presence subscribe). Logs in first, since decisions are stored per device |
| Group | `npm run e2e:group` | create; everyone sends and sees sender labels; add a member later (Samsung); replies (incl. quoting yourself); Pixel offline + Samsung backgrounded, both catch up; rename; leave (owner sees the count drop, others keep chatting) |

Setup:

1. `E2E_GROUP_PHONES=emu:…,ios:…,pixel:…,samsung:…` in `e2e/.env.local`.
   Devices are auto-detected: the `emulator-*` serial, the adb device whose
   model matches `Pixel` / `SM_`, and the booted simulator. Override with
   `E2E_GROUP_DEVICES=emu:<serial>,ios:<udid>,pixel:<serial>,samsung:<serial>`.
2. Android: install a debug build on each device (`cd android && ./gradlew
   assembleDebug`, then `adb -s <serial> install -r app/build/outputs/apk/debug/app-debug.apk`).
3. iOS: there is no `GoogleService-Info.plist` yet, so build without Firebase:
   `JC_NO_FIREBASE=1 npx expo prebuild -p ios --clean`, then
   `JC_NO_FIREBASE=1 npx expo run:ios --device "<simulator>" --no-bundler`. Run
   both with `LANG=en_US.UTF-8`, because CocoaPods crashes on a non-UTF-8 locale.
4. One Metro on :8081 (`npx expo start`) serves all four. The scripts run
   `adb reverse` for each Android device and wake its screen before every step.

Only the emulator and the simulator get phonebook entries (`seed-contacts.sh`,
which also renames a stale entry for the same number, and a `simctl` vCard).
The physical phones don't: their default contacts account is the owner's own,
so test contacts would sync into their real address book. They only ever
answer first, and their sender labels come from the game server. On iOS,
`clearState` keeps the Keychain, so `login` accepts a restored session.

Logs and Maestro output per step: `e2e/.out/{direct,group}/<nn>-<device>-<step>.log`
and the matching directory. Steps run in one Maestro session per script (see
"One Maestro session per script"). `SKIP_LOGIN=1` reuses logged-in devices.

### App findings from the multi-device suites

Fixed:

- **Creating a group failed** with "Couldn't create group", even though the
  server had created the room. The room-created stanza is also stored by
  `stropheEvents` (`upsertGroupMember`), and expo-sqlite's
  `withTransactionAsync` isn't exclusive, so that write could land between
  `replaceGroupMembers`' DELETE and its INSERT, which then failed the
  `(GROUP_JID, MEMBER_JID)` unique constraint. The INSERT is now an upsert.
- **Group messages from other members were silently dropped** when their id
  matched one of this device's own message ids in the same room. The group
  echo check matched on the id alone, and message ids are per-device SQLite
  `_ID`s, so collisions are common. It now also requires the occupant to be us.
- **Group sender labels showed a raw JID** (`<room>@muclight…/5@…`).
  `identityService` read the room id as the user id. It now uses the member
  JID in the resource.
- **Reply quotes were lost in groups** on the device that wrote the quoted
  message, and on everyone else's device when someone quoted themselves.
  Senders and receivers store group messages under different creator forms
  (bare JID vs. occupant JID). The receiver now normalises the creator to its
  own form.
- **Room discovery read only the first page** of `disco#items` (the server
  pages at 10). A member who missed a live invite never found the group, and
  the reconcile step *deleted* every local group past the first page on each
  reconnect. `fetchGroupRooms` now follows RSM paging.
- **Messages sent during a foreground network drop were never fetched**
  (catch-up only ran from the last *background* time). A reconnect after an
  unexpected drop now runs the MAM catch-up from the drop.
- **After a background/foreground cycle, rooms joined while away got no
  history**: the catch-up ran before room discovery. Discovery now runs first.
- **A drop followed by a background lost messages.** Going to the
  background while still offline cleared the pending drop, so the foreground
  catch-up started at the background time and skipped the gap. The drop is now
  kept until a reconnect has caught up from it.
- **History catch-up threw "Cannot read property 'send' of null"** when the
  delayed re-check fired after a disconnect (the Connection outlives its
  socket). The MAM query and the subscribe handler now require a live
  connection.
- **expo-sqlite's released-handle error wasn't recovered** when it came in
  its other wordings ("…doesn't contain valid id", "…cannot be cast to type
  class expo.modules.sqlite.NativeDatabase"). The app then failed every query
  for the rest of the session. `database/index.ts` now recognises all three
  and reopens.

Not fixed:

- **A newly invited group is hidden until someone writes in it.** The chat
  list only shows conversations with a last message
  (`LAST_MSG_CREATED_TIME IS NOT NULL`), so there's no "you were added" entry.
  The suite has the owner post first.
- **Opening Group Info runs a phonebook sync**, so it shows the contacts
  disclosure (`useSelectableContacts` is used for member names).
- **expo-sqlite's native handle still gets released mid-session** on Android
  devices (cause unknown; nothing in the app closes it). The connection now
  recovers, but the failing call still surfaces as an unhandled rejection
  (a LogBox in dev builds), which the step flows dismiss.
- More issues and product requests from device testing (Samsung keyboard gap,
  iOS session surviving reinstall, slow reconnect after the network returns,
  unknown-sender chats): `docs/device-testing-notes.md`.
- **iOS 27 needs the UIScene lifecycle.** Expo 57's template doesn't adopt
  it, so `plugins/withIosSceneLifecycle.js` adds it.

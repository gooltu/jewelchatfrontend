# Profile pictures over XMPP (XEP-0084 via PEP, `presence` access)

Status: plan, not started. Written 2026-12-22.

> **Update 2026-12-31:** since this was written, the app itself shows a photo only for
> yourself, Team Jewel Chat and contacts whose roster item is `to`/`both`
> (`CLAUDE.md` › Profile pictures, `mayShowPhoto`). So the "Today" column below
> describes what the *server* allows, not what the current app shows. The leak this plan
> closes is unchanged: `/getProfilePicDownloadUrl` still serves any signed-in user.

## Goal

Today any signed-in user can fetch anyone's photo: `/getProfilePicDownloadUrl`
takes any `userId` (sequential, so enumerable) and returns a presigned S3 URL
with no relationship check (ServerProjextX `controllers/uploads.js:147`).

After this change, photos are stored in each user's PEP nodes on MongooseIM
with `pubsub#access_model = presence`. MongooseIM refuses an item fetch unless
the owner's roster has the requester with `subscription` `from` or `both`
(or it is the owner). The game server is out of the photo path entirely.

## What the server already does (verified in the dev container, MongooseIM 6.6.0-90)

Read from `/usr/lib/mongooseim/lib/mongooseim-6.6.0-90-*/src/pubsub/` in the
running `mongooseim` container:

- **PEP is on in dev, not in prod.** `conf/mongooseim.toml` has `mod_pubsub`
  (`plugins = ["flat", "pep"]`, rdbms, `last_item_cache = "rdbms"`) + `mod_caps`
  (cets), added for the OMEMO spike. `infra/app/userdata/mongooseim.sh.tpl`
  has none of it. **Both app build profiles point at `wss://chat.jewelchat.net`**
  (`app.config.ts:15,17`), so prod MongooseIM must get PEP before any client ships.
- **The access check is exactly what we want.** `node_flat:authorize_get_item`
  with `access_model = presence` returns `not-authorized` +
  `<presence-subscription-required/>` unless `mod_pubsub:get_roster_info`
  finds the requester in the owner's roster with `both` or `from`, or the
  requester is the owner. PEP's default access model is already `presence`
  (`node_pep:options/0`).
- **Payload cap: 60 000 bytes.** `?MAX_PAYLOAD_SIZE` (`include/pubsub.hrl`), checked
  as `byte_size(term_to_binary(Payload))` on publish. `publish-options` can't raise
  it (`set_xoption` clamps to the macro). The module-level `default_node_config`
  can (`validate = non_negative`, no cap), and it wins over the plugin defaults
  (`node_options/2` keymerges configured options first).
- **DB column is `TEXT`** (64 KB) for both `pubsub_items.payload` and
  `pubsub_last_item.payload` (`db/mysql-schema.sql:441,452`).
- **WebSocket listener has no stanza-size limit and no shaper** (`max_stanza_size`
  defaults to `infinity`; the 64 KB limit and the 16 KB/s shaper are on the TCP
  5222 listener only, which the app doesn't use).
- **Automatic delivery is opt-in per client.** Last-item delivery on presence and
  publish notifications only go to resources whose XEP-0115 caps include
  `<node>+notify`. With `ignore_pep_from_offline = true` (default), you only get
  last items from contacts who are online. Since the app disconnects on every
  background, most contacts are offline: **we must fetch explicitly**, not rely on pushes.
- **No subscription pre-approval** (RFC 6121 §3.4) in `mod_roster`.
- **Account deletion** already cleans up: `mod_pubsub` hooks `remove_user`.

## Who will see whose photo (product change, needs sign-off)

A sees B's photo only if B's roster has A as `from`/`both`. In this app that
happens when B accepted A's subscribe, which B's device does automatically only
if A's number is in B's phonebook (`chatService` incoming-subscribe handler).

| Viewer | Today | After |
|---|---|---|
| Mutual phonebook contacts | yes | yes |
| A has B saved, B doesn't have A | yes | **no, either way** (B rejects A's subscribe; no pre-approval exists to fix that) |
| Stranger who messaged you (unknown-sender prompt) | yes | **no**, initials |
| Group member who isn't a mutual contact (GroupInfo, member sheet) | yes | **no**, initials |
| Contact you deleted from the phonebook | yes | no (roster remove cancels both ways) |
| Someone you blocked | yes | yes, **unless** block also cancels their subscription (proposed below) |
| Yourself | yes | yes |
| Team Jewel Chat welcome contact | n/a (no real user) | unchanged |

That is WhatsApp's "My contacts" rule, minus the one-sided case.

## Decisions needed before building

1. **The full-size photo.** It cannot go through PEP as-is (up to 1600 px,
   hundreds of KB; cap is 60 KB, column is 64 KB). Options:
   - **A (recommended):** a second, app-specific PEP data node for a large copy
     (downscaled to 1024 px, ~100–250 KB). Server: `ALTER TABLE pubsub_items /
     pubsub_last_item MODIFY payload MEDIUMTEXT`, and
     `[modules.mod_pubsub.default_node_config] max_payload_size = 400000`
     (applies to all new PEP nodes, OMEMO's included: harmless). Fully enforced by MongooseIM.
   - **B:** no full-size photo. The viewer and your own editor show the 320 px thumb.
     Zero server schema change, but fullscreen looks soft.
   - **C:** full photo stays in S3 under an unguessable key that only appears in the
     (presence-gated) PEP metadata; the game server mints a URL for any key.
     Weaker: anyone who once saw the key keeps access to that photo until it changes,
     and it isn't "no game-server check".
2. **Old app versions.** Hard cut (server stops serving other users' photos at
   once; old apps show initials) or a dual-write window (new app also uploads to
   S3 so old apps still see it, which keeps the leak open for that window). Recommend
   hard cut paired with a minimum-version bump, since the leak is the point.
3. **Block also hides your photo?** Recommend yes: on Block send `unsubscribed`
   to them (cancels their subscription to us) and re-subscribe on Unblock.

## Wire format

Standard XEP-0084, published on our own bare JID:

```xml
<!-- 1. data first (thumb, standard node). item id = SHA-1 hex of the bytes -->
<iq type="set"><pubsub xmlns="http://jabber.org/protocol/pubsub">
  <publish node="urn:xmpp:avatar:data">
    <item id="{sha1}"><data xmlns="urn:xmpp:avatar:data">{base64 jpeg}</data></item>
  </publish>
  <publish-options><x xmlns="jabber:x:data" type="submit">
    <field var="FORM_TYPE" type="hidden"><value>http://jabber.org/protocol/pubsub#publish-options</value></field>
    <field var="pubsub#access_model"><value>presence</value></field>
  </x></publish-options>
</pubsub></iq>

<!-- 2. (option A) large copy, app node "urn:jewelchat:avatar:large", same shape -->

<!-- 3. metadata last -->
<publish node="urn:xmpp:avatar:metadata">
  <item id="{thumb sha1}"><metadata xmlns="urn:xmpp:avatar:metadata">
    <info id="{thumb sha1}" bytes="…" width="320" height="…" type="image/jpeg"/>
    <large xmlns="urn:jewelchat:avatar:0" id="{large sha1}" bytes="…" width="…" height="…"/>
  </metadata></item>
</publish>   <!-- same access_model=presence publish-options -->
```

- Removal: publish an empty `<metadata/>`, then retract the data items (so the bytes
  don't stay on the server).
- JPEG in the standard data node deviates from XEP-0084's PNG "SHOULD"; only our app reads it.
- The thumb must fit 60 000 bytes **after base64** (~44 KB binary). Today's
  `prepareAvatarThumbnail` targets 15–35 KB with no hard cap: add a step-down
  (quality, then 256 px) until it fits.
- A publish against an existing node whose config differs from `publish-options`
  fails `precondition-not-met`; on that error, configure the node
  (`pubsub#owner` `<configure>`) and retry once.

## App changes

### New `src/chatserver/avatar.ts` (protocol only, like `push.ts`/`roster.ts`)

Builders + `sendIQ` wrappers: `publishAvatarData`, `publishAvatarMetadata`,
`publishEmptyMetadata`, `retractAvatarData`, `fetchAvatarMetadata(bareJid)`
(`<items node="urn:xmpp:avatar:metadata" max_items="1"/>`), `fetchAvatarData(bareJid, node, id)`
(`<items node=…><item id=…/></items>`). Results are typed:
`{kind: 'photo', thumb: Info, large?: Info} | {kind: 'none'} | {kind: 'forbidden'}`
(`not-authorized` / `presence-subscription-required`, also `forbidden`)
and `item-not-found` (node never created) maps to `none`. Unit tests on stanza
shapes and result parsing, same style as `push.test.ts`.

### `services/profilePicService.ts` (the cache stays; the transport changes)

- `checkWithServer` → metadata IQ instead of `/getProfilePicDownloadUrl`.
  `version` becomes the SHA-1 item id. Same id + file on disk → touch `checkedAt`.
  New id → fetch that data item, base64-decode, **verify SHA-1**, write into
  `profilePicCache/` (`File.write` with base64 encoding: confirm against the SDK 57
  `expo-file-system` docs). `variant: 'full'` reads the `large` item (option A) or
  reuses the thumb (option B).
- `forbidden` is cached like "no picture" (initials, 24 h), plus re-checked when a
  `subscribed` presence for that JID arrives, so a photo appears as soon as
  the relationship forms.
- **Needs a live connection.** Not connected → treat as a failed check (keep cache),
  and run due checks after `chatService.whenChatSynced()` so avatar bytes never
  compete with MAM catch-up on the socket. Cap to ~4 checks in flight (a fresh
  install's chat list would otherwise fire one per row).
- Index format changes (ETag → SHA-1): rename the index to `index-v2.json`; the
  existing "no index → delete old files" path cleans up.
- `uploadMyProfilePic`: prepare as today (+ large copy for option A), read base64,
  SHA-1 (add `expo-crypto`; not a dependency yet), publish data → large → metadata,
  adopt files into the cache with the SHA-1s. Requires connection: the editor
  shows "Connect to the internet to change your photo".
- `removeMyProfilePic`: empty metadata, retract items, record "no picture".
- Layering: `profilePicService` calls `chatserver/avatar.ts` directly (a service,
  so allowed); connection-state/`whenChatSynced` come through `chatService`.

### Roster/presence hooks (`chatService`)

- On an incoming `subscribed` from X: `refreshProfilePic(X)`.
- On `unsubscribed`/roster remove for X: drop X's cached photo (they revoked us; the
  server would refuse anyway, so don't keep showing it for up to 24 h).
- Block → `unsubscribed` to them; Unblock → resubscribe (decision 3).

### Migration of existing S3 photos

On first connect after upgrade (persisted flag, e.g. in `rosterSlice`'s sibling or a
new `profilePicSlice`): if our own metadata is empty and `/getProfilePicDownloadUrl`
(self only) returns a photo, download it, build thumb (+ large), publish. Then
nothing else on the device calls the game server for photos.

### Phase 2 (optional): live updates instead of 24 h polling

Advertise XEP-0115 caps in `broadcastPresence()` with
`urn:xmpp:avatar:metadata+notify`, answer the server's `disco#info` for our
`node#ver`, and handle `<message type="headline"><event xmlns="…pubsub#event">`
for the metadata node (route it in `stropheEvents.handleMessageStanza` before the
1:1 path, which would otherwise try to treat it as a chat). Metadata is tiny,
so pushes cost nothing; data is still fetched on demand. Not required for
correctness; skip in phase 1.

## Server changes

**ChatServerConf**
1. Prod: port the dev `mod_pubsub` + `mod_caps` + `[internal_databases.cets]` block
   into `mongooseim.sh.tpl`. Check that RDS has the `pubsub_*` and `discovery_nodes`
   tables, and that CETS coexists with the Mnesia `join_cluster` flow (the open
   question already noted in ChatServerConf `CLAUDE.md` › OMEMO).
2. Option A only: `MEDIUMTEXT` migration for `pubsub_items.payload` and
   `pubsub_last_item.payload` (dev schema file + RDS), and `default_node_config.max_payload_size`.
3. Optionally `ignore_pep_from_offline = false` (only matters for phase 2).

**ServerProjextX**
- `/getProfilePicDownloadUrl`: serve only `req.user.id` (needed by the migration),
  ignore/refuse other `userId`s. That is the actual fix for the leak.
- After the minimum app version passes the migration: delete `/getProfilePicUploadUrl`,
  `/deleteProfilePic`, and the `uploads/<id>/profile*` objects.

## Verification

1. **Spike first (dev container, before any app code):** with two test accounts
   over raw WebSocket (remember the legacy `<session/>` IQ, ChatServerConf
   `CLAUDE.md`): publish a 44 KB thumb item with `access_model=presence`;
   fetch as a `both` contact (ok), as a non-contact (`presence-subscription-required`),
   as the owner (ok). Publish 60 001 bytes (`payload-too-big`). For option A, confirm
   `default_node_config` raises the cap and MEDIUMTEXT stores a 300 KB item.
2. Jest: `chatserver/avatar.ts` stanzas/parsing; `profilePicService` with the IQ
   layer mocked (unchanged id, new id, none, forbidden, offline, SHA mismatch).
3. E2E: the bot (`e2e/bot/server.mjs`, `@xmpp/client`) publishes a PEP avatar;
   the app shows it for a subscribed bot and initials for an unsubscribed one
   (`chat-list.row.<id>.avatar.image` vs `.initials`); own upload/remove round-trip.

## Docs to update when built

`CLAUDE.md` › Profile pictures (rewrite), the ownership-table row, the startup-order
note that calls avatar URLs game-server calls, and ChatServerConf `CLAUDE.md`
(PEP in prod, payload limits).

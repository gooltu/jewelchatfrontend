@AGENTS.md

# CLAUDE.md — jewelchatfrontend

Expo (SDK 57) / TypeScript chat messenger. SQLite is the source of truth for all chat data;
Redux holds only ephemeral/UI state; a service layer (`src/services/`) mediates every screen's
access to the database, the chat server, and the game server — screens never import
`database/*Repository`, `chatserver/*`, or `gameserver/*` directly.

## Ownership table

| Owns | Lives in |
|---|---|
| Persisted messages, status flags, read receipts | `ChatMessage` table (`src/database/schema.ts`) |
| Conversation list / contact metadata | `Contact` table |
| Group rosters | `GroupMembers` table |
| Per-user emoji reactions (1-1 + group) | `MessageReaction` table, via `reactionRepository.ts`; sent via `chatService.setMessageReaction` (wire format `chatserver/reactions.ts`), unsent ones queued in `store/slices/reactionsSlice.ts` (persisted). See "Reactions" |
| Active thread id, typing-per-JID, XMPP connection status, unsent drafts | `store/slices/chatSlice.ts` (entity-adapter collections for typing/drafts) |
| Session UI state (never tokens) | `store/slices/authSlice.ts` |
| Selected theme mode only | `store/slices/themeSlice.ts` (actual tokens/colors: `@nocturnalflow/design-system`) |
| Send/receive orchestration (SQLite + chatserver + Redux) | `services/chatService.ts` |
| Offline send queue + retry-on-reconnect | `services/syncService.ts` |
| "Chat sync done" signal (resync / post-connect work in flight) | `services/chatSyncTracker.ts`, exposed as `chatService.whenChatSynced` |
| Lazy game/profile data loading (stale flags, focused-screen refresh) | `services/gameSyncService.ts` |
| Login/logout, secure-store tokens | `services/authService.ts` |
| Auth tokens | `expo-secure-store` (never AsyncStorage, never Redux) |
| Local pool of server-issued, unattached jewels + batch verification code + fetch cooldown | `store/slices/jewelPoolSlice.ts`, drawn from only via `services/jewelPoolService.ts` |
| Firebase App Check attestation setup + token fetching (enabled client-side; server enforcement is a flag, see below) | `services/appCheckService.ts` |
| Photo/video/voice-note upload, download+disk-cache, cap-checking | `media/mediaUploadService.ts` + `media/s3Upload.ts`, orchestrated only via `services/chatService.ts` |
| Download-on-open for received photos/videos + "Media visibility" save to the phone's JewelChat album | `services/mediaVisibilityService.ts` (OS calls: `media/gallerySave.ts`); setting persisted in `store/slices/mediaVisibilitySlice.ts` |
| Photos/videos shared into JewelChat from other apps (Android share sheet) | `hooks/useIncomingShareRouting.ts` (mounted in `TabNavigator`) → `ShareToChatScreen`, sent via `services/incomingShareService.ts` |
| Own profile-pic upload + any user's resolved/cached avatar source | `services/profilePicService.ts`, consumed via `hooks/useAvatarSource.ts` |
| 1:1 peer online/offline state (ephemeral) | `store/slices/chatSlice.ts`'s `presence` entity-adapter collection |
| XMPP roster + presence-subscription protocol (add/subscribe/accept/reject) | `chatserver/roster.ts`, orchestrated only via `services/chatService.ts` |
| One-time roster/presence backfill "already ran" flag + queued roster adds/removes from the phonebook sync + our roster's subscription states (persisted) | `store/slices/rosterSlice.ts` |
| Game tab gift catalog (`/gifts/catalog`: AI credits, story cards, currency packs) + selected tab/chip (not persisted); winning a gift | `store/slices/giftCatalogSlice.ts`, fetched/redeemed only via `services/gameService.ts` (`refreshGiftCatalog`, `redeemGift`); pure filtering/readiness/wording in `utils/giftCatalog.ts`. See "Game tab gifts" |
| Reply/forward/star/delete-for-me, archive/pin/delete-conversation | `services/chatService.ts` (`forwardMessage`, `toggleMessageStar`, `deleteMessageForMe`, `setConversationArchived`, `setConversationPinned`, `deleteConversation`) |
| Remote push registration (XEP-0357 enable/disable with the FCM token), notification channel, per-thread dismiss | `services/pushService.ts` (stanzas: `chatserver/push.ts`), called only from `chatService` (on every `connected` once signed in, from `completeAuth` via `registerPushIfConnected`, on logout, and in `setActiveConversation`) |
| Notification presentation and tap-to-open routing | `notifications/pushNotifications.ts` (`useNotificationDeepLinking`, mounted in `App.tsx`) |
| Phonebook → `Contact` sync (every number per contact; diffed, one transaction; deleted contacts dropped; automatic on phonebook change + throttled foreground) | `services/contactSyncService.ts` (`syncPhonebook` interactive, `syncPhonebookSilently`, `startPhonebookAutoSync` via `hooks/usePhonebookAutoSync.ts` in `TabNavigator`) |
| Accepted in-app disclosures (contacts prominent disclosure), persisted | `store/slices/consentSlice.ts`, written by `contactSyncService.ensureContactsDisclosureAccepted` |
| Unknown-sender prompt answers (continue / block / add to contacts), blocking any 1:1 contact | `services/unknownSenderService.ts` (+ `Contact.IS_UNKNOWN_ACCEPTED`/`IS_BLOCKED`); UI `components/shared/UnknownSenderPrompt.tsx`, `ConversationActionSheet`, `BlockedContactsScreen` |
| Google Play purchases of diamond/coin packs (no longer sold; recovering unfinished ones only) | `services/purchaseService.ts` (`expo-iap`; product ids in `services/purchaseCatalog.ts`); prices + in-flight purchase in `store/slices/purchasesSlice.ts` (not persisted) |
| Settings › Transaction history (diamond/coin purchases, any device, refunds marked; server ledger, never cached) | `services/purchaseHistoryService.ts` → `gameserver/purchaseHistoryApi.ts` (`GET /iap/purchases`, paged by `before` id), paged in `hooks/usePurchaseHistory.ts`, shown by `TransactionHistoryScreen` |
| Jewel AI: catalog, wallet, the one answer in flight, device-only AI threads, private ask, catch-up, ＠Jewel AI in 1:1 and group chats; documents (see "Jewel AI documents") | `services/aiService.ts`, documents' files `services/aiDocumentService.ts` (API `gameserver/aiApi.ts`, stream `gameserver/aiStream.ts`; threads `database/aiThreadRepository.ts`); Redux `store/slices/aiSlice.ts` (not persisted); hooks `hooks/useJewelAi.ts`. See "Jewel AI" |
| Privacy policy / terms / account-deletion URLs | `app.config.ts` `extra` → `config/env.ts` → `utils/legalLinks.ts` (pages served by ServerProjextX) |

## Leaving a group

A group we're no longer in (left, removed, or the owner deleted it) **stays in the chat list**,
read-only, instead of its `Contact` row being deleted. `chatserver/groupLeave.recordGroupExit` sets
`Contact.IS_GROUP_LEFT` and writes a system line, also used as the row's preview. It runs from
three places: the live affiliations notification (our affiliation became `none`),
`chatService.leaveGroup`/`destroyGroup` after their IQ succeeds, and `syncGroupRooms` for rooms gone
while offline. `markGroupLeft` only acts once, so only one line is written. The notification can't
tell leave, kick and delete apart, so `leaveGroup`/`destroyGroup` call `expectOwnGroupExit` before
the IQ to pick the wording ("You left the group" / "You deleted this group"). Without that, the line
is "You're no longer a member of this group".

`ChatDetailScreen` shows `LeftGroupBanner` (`left-group-banner`) instead of the composer.
`GroupInfoScreen` hides Leave/Delete and admin controls, and skips the roster refresh. The forward
and share pickers leave the group out. A re-invite clears the flag in the same row. Live, it
also writes "You were added to the group". Found by `syncGroupRooms` on reconnect, it writes no line.
A room with no local row (a new invite, or re-added after deleting the left chat) gets "Group
created" only when we're its owner, otherwise "You were added to the group": the notification looks
the same for both, and this app always creates a group with the creator as its only owner. Deleting a left group's conversation removes the row too.

## Startup order: chat first, game data lazy

Cold launch, foreground and sign-up do chat work first and almost no game-server work:
- **Cold launch** (`restoreSession`) and **foreground** (`useAppState`) run `chatService.resyncAfterForeground`
  (connect, flush, media resume, `disco#items`, MAM). The `connected` handler skips its own time/room sync while a
  resync runs (`chatSyncTracker.isResyncRunning`), so each runs once.
- The only game call they make is one `/getGameState` for the chat-list header and jewel-capacity check, after
  `chatService.whenChatSynced()` (or its 20s timeout): `authService.scheduleChatHeaderRefresh` on launch/sign-in,
  `gameSyncService.handleForeground` on foreground.
- Everything else loads on screen open via `gameSyncService` (stale at process start, after each foreground, and
  for a different account): Game tab and Factory (`gameScreenFocused`: flush picks, `/getGameState`,
  `/getGameServerTime`, `/getTasks` + overdue bombs, `/getFactories`, `/getUserFactory`), the jewel store
  (`refreshForJewelStore`), and the Profile tab (`profileScreenFocused`: `/getUserProfile`, achievements, and `/getGameState` for its
  diamond and coin counts, which would show 0 right after sign-up otherwise). A game or
  profile screen already open when the app returns to the foreground refreshes once the chat sync is done.
- **Sign-up:** `verifyOtp` starts XMPP and seeds the welcome chat (`/getJewels`) while the user is on the
  name/referral screens (`startChatWarmup`); `completeAuth` reuses it (`connectIfIdle`), then registers push.
- Time sync is split: `syncChatTimeDelta` on each connect, `syncGameTimeDelta` only with the game data.
- Queued jewel picks are still sent on backgrounding, not on foreground.

Avatar URLs, `/getJewels`, `/downloadContact` and `/getUploadUrl` are game-server calls that serve chat UI; they
are not deferred.

## Media attachments (photo / video / voice note)

Gallery-only picking (no camera) for photo/video; in-app recording for voice notes. All three ride
the same pipeline: `mediaUploadService.ts` caps-checks and prepares the local file (downscale for
images via `expo-image-manipulator`; for video, thumbnail extraction plus a re-encode to 720p H.264 at 2 Mbps with
metadata stripped (`react-native-compressor`, a native Nitro module, so it needs a dev or release build; the original is
sent if compression fails or doesn't shrink it, and `ChatDetailScreen` shows `chat-detail.toast.compressing-video` meanwhile); nothing to prepare for voice
beyond the recording itself, which is mono 32 kbps AAC, `ChatDetailScreen`'s `VOICE_RECORDING_OPTIONS`,
to keep S3 storage and download costs down), `s3Upload.ts` does the generic "fetch a fresh presigned PUT URL,
stream the file to it" step shared by all three kinds and by `profilePicService.ts`, and
`chatService.sendImageMessage`/`sendVideoMessage`/`sendVoiceMessage` insert an offline-first SQLite
row (local `file://` URI as a placeholder in `MEDIA_CLOUD`, `MEDIA_UPLOADED = 0`) **before**
`chatService.uploadAndSendMedia` runs the actual upload — `enqueueOutgoingMessage` (the normal
stanza-send path) is only called once the real S3 key is known, since the stanza must carry the
key, not bytes. `chatService.resumePendingMediaUploads` retries anything still stuck at
`MEDIA_UPLOADED = 0` on reconnect/foreground.

Receiving device resolves a message's `MEDIA_CLOUD`/`MEDIA_CLOUD_THUMBNAIL` S3 key to a usable,
locally-disk-cached file via `hooks/useResolvedMediaUri.ts` — never hands the raw presigned
download URL straight to an `<Image>`, since that URL is freshly re-signed (and different) every
time it's fetched. **Received photos and full videos are never downloaded automatically**: photo bubbles and
reply quotes read the cache only (`hooks/useCachedMediaUri.ts`, showing a `.media-download` badge
until downloaded), and the file is fetched when the user opens it in `MediaViewerScreen`
(`hooks/useViewedMediaUri.ts` → `mediaVisibilityService.openMediaForViewing`). Video poster frames
and voice notes still resolve automatically. With "Media visibility" on (Settings, off by default,
asks for photo-library access when turned on), that first download is also copied into a
`JewelChat` album via `expo-media-library`. Own sends are pre-seeded into the cache at upload, so
they're never re-downloaded or saved. Full-screen viewing: `MediaViewerScreen.tsx` (photo pinch-zoom / video
playback); voice-note playback is inline in the bubble via `hooks/useVoicePlayback.ts`, which
enforces single-active-playback across every voice bubble on screen (starting one pauses whichever
other one was playing), backed by `expo-audio`.

**Chat media expires on the server only.** New uploads go under `uploads/media/<userId>/`, which an
S3 lifecycle rule empties after 7 days (ChatServerConf `infra/s3/uploads-lifecycle.json`). The app
never knows or checks the retention, so it can change without an app release: a 403/404 on the
S3 GET is `MediaExpiredError` (`media/mediaExpiry.ts`), remembered for the run. A copy already on
the device still opens. `MediaViewerScreen` then shows "This photo/video has expired" (`media-viewer.expired`; any
other failure shows `media-viewer.error` with a `media-viewer.retry` button). An expired voice
note or video poster stops its spinner, and tapping play on that voice note shows an Alert. No copy
names a number of days.

`MSG_TYPE.IMAGE`/`VIDEO`/`VOICE` (`types/chat.ts`) all reuse the migration-004 metadata columns
(`MEDIA_WIDTH`/`HEIGHT`/`DURATION_MS`/`SIZE_BYTES`/`MIME`) — VOICE only ever populates
`DURATION_MS`/`SIZE_BYTES`/`MIME` (no thumbnail/width/height). On the wire, the bare `<media/>` element
carries `duration` (whole ms) for VIDEO and VOICE only, so the receiver's bubble can show the length;
width/height/size/mime never leave the sending device.

## Receiving shares from other apps

`expo-sharing`'s share-into support (experimental in SDK 57) lists JewelChat in the Android share
sheet for `image/*` and `video/*`, single and multiple (`app.config.ts`). Android only: iOS would
need the plugin's share-extension target and an App Group on the Apple developer account.

- `useIncomingShareRouting` (in `TabNavigator`, so only while signed in) watches
  `useIncomingShare`. A share that arrives before sign-in waits until then. It is a no-op on iOS:
  without the share extension's App Group, expo-sharing's native calls throw
  `FailedToResolveAppGroupIdException` at startup.
- `incomingShareService.stageIncomingShare` copies each photo/video into `cache/incomingShares`
  **before** `clearSharedPayloads()`, which deletes expo-sharing's own copies. Max 10 items;
  text, links and other files are refused with an Alert.
- `ShareToChatScreen` picks chats (`ConversationPickerList`, shared with `ForwardMessageScreen`).
  `sendSharedMedia` probes dimensions/duration (`media/sharedMedia.toPickedMedia`), then runs the
  gallery picker's path: `checkMediaCaps`, `prepare*ForUpload`, `chatService.send*Message`. A
  video gets a fresh copy per target, because `prepareVideoForUpload` moves its source.
- Android hands back `file:/…` (one slash) URIs; `normalizeSharedUri` fixes them.
- The share opens the app with `net.jewelchat.app://expo-sharing` (no `scheme` set, so the
  package name). `NavigationContainer` has no `linking`, so that URL is ignored; don't add a
  `linking` config without routing it.

## Profile pictures

`services/profilePicService.ts` owns your own upload/removal and resolving *any* user's avatar
(`getProfilePicSource`). The user id comes from the JID locally (`Strophe.getNodeFromJid`, since JIDs
are `${userId}@${domain}`). Consumers get only a local file source or `undefined` (initials), never
a remote URL.

**Two sizes.** An upload sends the full photo (up to 1600 px, `prepareImageForUpload`) to
`uploads/<id>/profile`, then a small copy (short edge 320 px, ~15–35 KB, `prepareAvatarThumbnail`)
to `uploads/<id>/profile_thumb`, in that order. Lists, headers and pickers use `thumb` (the default
`useAvatarSource` variant); only the full-screen viewer and your own photo editor use `full`. The
server answers `thumb` with the full photo when the small copy is missing or older (uploaded by an
older app), so old uploads still show.

**Cached by version, not by time.** `/getProfilePicDownloadUrl` HEADs the object and returns its
ETag as `version`, or `{error: true, noPicture: true}` when the user has none (never uploaded:
missing; removed: an empty object). The app keeps each file on disk (`profilePicCache/`, named per
download) with an index (`index.json`: userId + variant → version, file, checkedAt):
- Any answer, "no picture" included, is trusted for 24 h (`CHECK_INTERVAL_MS`). After that it is
  still shown and re-checked in the background; an unchanged version costs no download.
- A failed check keeps showing the cached photo and retries after 5 min.
- Opening a 1:1 chat or `ProfileDetailScreen` checks that person at once (`useRefreshProfilePicOnOpen`,
  skipped if checked in the last minute), so a photo you're looking at updates quickly.
- Your own upload moves both prepared files into the cache with the ETags from the S3 PUT responses,
  so this device never downloads its own photo back. Removal (`POST /deleteProfilePic`, which empties
  both keys, since the server has no `s3:DeleteObject`) records "no picture" at once.
- Changes reach every mounted view through `subscribeProfilePicChanges`, which `useAvatarSource`
  subscribes to. One check per user + variant runs at a time, however many rows show them.
- A first run with no index deletes the files of the old hourly-bucket scheme.

**Only people who share their presence with you.** A photo is fetched and shown only for yourself,
Team Jewel Chat, and someone whose roster item is `to` or `both` (`rosterSlice.subscriptions`,
`sharesPresenceWithUs`). They accept a subscription only from a number in their own phonebook, so
that also means they have you as a contact. Anyone else (a stranger who messaged you, a group member,
a phonebook contact who hasn't accepted yet) shows initials and costs no request (`mayShowPhoto`).
`chatService.syncRosterSubscriptions` fetches the roster on every `connected`, and roster pushes
(`stropheEvents`, accepted only from our own account; react-native-strophe's bundled roster plugin
answers them, and `stropheClient` initialises its `items` so a `remove` push doesn't throw) keep it current; the state is
persisted so cached photos show offline, and cleared on sign-out. `useAvatarSource` re-resolves when
that person's subscription changes. This is enforced in the app only: `/getProfilePicDownloadUrl`
still serves any signed-in user.

**Photos expire 60 days after their last upload.** They live under `uploads/profiles/<userId>/`
(a lifecycle rule deletes them at 60 days; older uploads under `uploads/<userId>/` are still read
as a fallback), and the server answers "no picture" for anything older (it already HEADs the
object for its version, so the age check is free). The app shows initials,
with no error. A 403/404 on the file download counts as "no picture" too.

Other devices see a new or removed photo within a day, or as soon as they open that person's chat.
Why: the hourly re-download of full-size photos made data transfer out the bulk of the S3 bill.

`hooks/useAvatarSource.ts` serves `ChatListScreen` rows, `ChatDetailScreen`'s 1:1 header,
`ProfileDetailScreen`, `EditProfilePictureScreen` and `UnknownSenderPrompt`; `components/shared/ContactAvatar.tsx`
wraps it as a drop-in avatar (`GroupInfoScreen`, `GroupMemberSheet`, `SelectContactScreen`,
`SelectGroupMembersScreen`, `ConversationPickerList`). Tapping a chat-list row's avatar, once its
photo is on disk, opens it in `MediaViewerScreen` (`kind: 'avatar'`: the small copy until the full
photo is downloaded; never saved to the gallery; long-press there still opens the conversation
actions). "Remove Photo" on `EditProfilePictureScreen` shows only when you have one.
`Contact.SMALL_IMAGE`/`IMAGE_PATH` are unrelated, unused legacy columns; nothing here uses SQLite.

## Phonebook sync

`contactSyncService.reconcilePhonebook` reads the phonebook and stores **every** number of each contact
(one `Contact` row per number, since `CONTACT_NUMBER` is unique), diffs it against
`getPhonebookEntries`, and writes only the differences in one transaction (`applyPhonebookChanges`).
A number gone from the phone deletes a phonebook-only row; a row with a JID or messages is kept with
`IS_PHONEBOOK_CONTACT = 0` and no phonebook name, and a chat gets `IS_UNKNOWN_ACCEPTED = 1` so it
doesn't start showing the unknown-sender prompt. Nothing is removed on iOS limited access or an empty read.

Triggers: the pickers on open and their Refresh action (`select-contact.header.action.refresh`)
use `syncPhonebook` (may show the disclosure/permission prompt). While signed in,
`startPhonebookAutoSync` syncs silently (only once the disclosure is accepted and access granted) on
`expo-contacts` change events (debounced 10 s, app in front only) and at start / on foreground at most
every 6 h unless a change was seen; each waits for `whenChatSynced()`. The throttle is in memory, so
every cold launch syncs once. Incoming roster subscriptions are auto-accepted only for rows with
`IS_PHONEBOOK_CONTACT = 1`.

The roster follows the phonebook. `applyPhonebookChanges` returns the JewelChat users (rows with a
JID) that left the phonebook and the ones that came back (not blocked). `chatService.queueRosterChanges`
sends a roster remove (`subscription="remove"`, which cancels presence both ways, so a deleted
contact stops seeing our online status) or a re-add + subscribe. Changes are queued in
`rosterSlice.pendingChanges` (persisted, latest per JID wins) and flushed now or on the next
`connected`.

## Roster & presence

Tapping a phonebook contact who turns out to be a JewelChat user (`contactSyncService.
resolveContactOnTap`, lazy/per-contact lookup — deliberately never bulk, see that file's own doc
comment) now also roster-adds them and sends a presence-subscribe request
(`chatService.addToRosterAndSubscribe`, wrapping `chatserver/roster.ts`'s stanza builders). Stanza
shapes (`jabber:iq:roster` add, RFC 6121 `subscribe`/`subscribed`/`unsubscribed` presence types) are
confirmed against this exact server via the reference `ChatServerConf/xmpp/strophe.roster.js`
implementation — `roster.ts`'s header comment cites it directly. Deliberately narrow: no roster
versioning (XEP-237). The local `Contact` table is still the source of truth for "who do we know";
the roster is fetched on each connect only for its subscription states, which decide whose profile
picture is shown (see "Profile pictures"). The only removal is the phonebook sync's (see "Phonebook sync").

Incoming subscribe requests are only auto-accepted if the sender's phone number (resolved from
their JID's userid via `downloadContactById`) is in our own phonebook (`contactRepository.
getContactByNumber`) — otherwise explicitly rejected (`unsubscribed`, not silence). Accepting also
reciprocates (`addToRosterAndSubscribe` back), so the relationship reaches `subscription='both'` as
soon as *either* side's discovery fires first, rather than depending on both people's independent
lazy-tap discovery happening to occur. `chatService.backfillRosterSubscriptions` runs once ever
(flag in `store/slices/rosterSlice.ts`) to cover contacts whose JewelChat identity was already
resolved before this feature shipped.

**Load-bearing server fact, confirmed via direct ejabberd container investigation** (see
`ChatServerConf/CLAUDE.md`'s "Presence requires an initial `<presence/>` first" section):
`mod_presence` only initializes its per-session subscription state once a session sends its *own*
initial bare `<presence/>` — without it, roster-triggered presence delivery silently does nothing
even with correct `subscription='both'` DB state. `chatService.connect()`'s existing
`broadcastPresence()` call on every (re)connect already satisfies this; nothing extra was needed
there.

Presence is ephemeral Redux state only (`chatSlice`'s `presence` entity adapter, mirroring the
pre-existing `typing` one exactly) — never persisted, never written to SQLite. `ChatDetailScreen`'s
header subtitle shows it for 1:1 threads only (group presence isn't a single-person concept),
with the typing indicator taking priority when both are true:
`isPeerTyping ? 'typing…' : presence?.isOnline ? 'Online' : lastSeen-formatted string`.

## Unknown senders & blocking

A 1:1 chat from someone not in the phonebook (no `CONTACT_NAME`/`PHONEBOOK_CONTACT_NAME`; never a
group or the Team Jewel Chat welcome contact) is resolved by `chatService.resolveUnknownSender`
as soon as their message is stored (`resolveSenderIfBare`, live and MAM), so a phonebook contact's
first message lists under their name, not "Unknown User". `ChatListScreen` and `ChatDetailScreen`
also call it when a chat opens, since push deep links skip the list. It looks the
JID's userId up via `/downloadContact`. A stranger's number goes onto the JID row with
`contactRepository.setContactNumberIfUnset`, which is UNIQUE-safe. The upsert records
`JEWELCHAT_ID`, which marks the row resolved. A lookup that failed (offline, server error) is
retried on every `connected` for chats still without an id or name
(`getUnresolvedChatJids` → `resolveUnresolvedSenders`, one at a time). The re-upsert keeps the row's
existing `IS_BLOCKED` and names. Until the user answers, `ChatDetailScreen` shows
`UnknownSenderPrompt` in place of the composer: avatar, formatted number ("+91 90000 00004"), and
Add to contacts / Block / Continue. Titles fall back name → phonebook name → number → "Unknown
User" (`utils/contactDisplay.ts`).

- **Continue** sets `IS_UNKNOWN_ACCEPTED` (migration 007).
- **Add to contacts** opens the OS create-contact form with the number pre-filled
  (`expo-contacts` `Contact.presentCreateForm`, so no `WRITE_CONTACTS`). It then re-runs
  `syncPhonebook` and roster-subscribes once the row has a phonebook name.
- **Block** works on any 1:1 chat, phonebook contact or not: the prompt, or Block in
  `ConversationActionSheet` (chat list long-press and the chat's ⋮ menu; never groups or Team Jewel
  Chat; confirms first). The server has no `mod_blocking`/`mod_privacy`, so it still delivers
  stanzas and the peer is never told. `stropheEvents.handleMessageStanza` drops all of a blocked
  JID's 1:1 stanzas (messages, reactions, receipts, chat states) before storing or receipting.
  `chatService.persistArchivedMessage` skips its MAM-backfilled messages. A blocked chat shows
  `BlockedBanner` (Unblock) instead of the composer. Messages stored before the block stay.
- Blocking also queues a roster remove, which cancels the presence subscription both ways: neither
  side sees the other's online status or profile photo. Queueing it drops our local subscription at
  once (`rosterChangeQueued`), so the photo goes even offline. A blocked JID's subscribe request is
  rejected, and the phonebook sync and sender lookup never re-add one. Unblocking re-adds and
  re-subscribes a phonebook contact only.
- **Settings › Blocked contacts** (`BlockedContactsScreen`, `useBlockedContacts`,
  `contactRepository.getBlockedContacts`) lists every blocked 1:1 contact with Unblock.

## Reactions

XEP-0444 (`urn:xmpp:reactions:0`), one emoji per person per message (picking another replaces it,
picking yours again removes it); a received *set* is stored as-is. `chatserver/reactions.ts` builds
and reads the stanza; its header has the full format.

- **A target is id + author.** `SENDER_MSG_ID` is the author's SQLite `_ID`, so our message 12 and
  the peer's message 12 share a room. `<reactions creator>` carries the target's `CREATOR_JID` as the
  sender stored it, normalised on receipt by `localReplyParentCreator` (same as `<reply/>`), and
  `MessageReaction.TARGET_CREATOR_JID` (migration 010, which rebuilt the table) keys every query. A
  reaction with no `creator` (another client) is placed only if the id is unambiguous in the room.
- **Reactors are bare JIDs**: the peer, a group member (the MUC-Light resource), or us. The room's
  echo of our own group reaction, and our own reactions in MAM, are ignored: they were stored when sent.
- **Sending:** `setMessageReaction` writes SQLite, notifies the room, queues the set in
  `reactionsSlice` (persisted, latest per message wins) and sends now or on the next `connected`
  (`flushPendingReactions`). Each stanza has its own `reaction-…` id, never a message id, so the
  self-echo and room-reflection lookups never mistake it for a message.
- **Offline peers:** the server has no offline queue, so every reaction carries `<store
  xmlns="urn:xmpp:hints"/>` to get MAM to archive it without a body. Catch-up parses them
  (`messageArchive` `onReaction`) and applies them in archive order after that gap's messages. No
  push is sent for a reaction.
- **UI:** with exactly one message selected, `QuickReactionBar` (`components/shared/`, six emojis)
  shows under the selection bar; tapping a `ReactionPill` toggles yours. Both are off while blocked,
  in a left group, or before answering the unknown-sender prompt. Deleting a message or conversation
  for me deletes its reactions.

## Message actions & conversation management

**Single-emoji messages** draw large with no bubble, like a sticker (WhatsApp-style): a text
message whose whole text (trimmed) is one emoji, sent or received, 1:1 or group, renders through
`components/shared/EmojiStickerBubble.tsx` instead of `MessageBubble`, with the time and ticks in a
small pill underneath. Detection is `utils/singleEmoji.isSingleEmoji` (one emoji sequence: ZWJ,
skin tones, flags, keycaps; a bare digit, `#`, ©, or two emojis don't count). It is a whole-string
Unicode-property regex, plus an `Intl.Segmenter` one-grapheme check where the engine has one (Hermes
doesn't). It's app-side because `MessageBubble` has no emoji content kind, and its `sticker` kind
takes an image. The row keeps the jewel, reactions, Forwarded label, selection, long-press and
swipe-to-reply, plus the bubble's testIDs (`.text`, `.sender`, `.meta`, `.timestamp`, `.status`). A
reply keeps the normal bubble, which carries the quote. Chat-list previews are unchanged.

Reply wires through `ChatMessage.IS_REPLY`/`REPLY_PARENT` (pre-existing columns) plus the
design-system's already-built `ChatInputBar` reply bar / `MessageBubble` swipe-to-reply / in-bubble
quote — this app only had to supply the data, not the UI. **Correctness point worth knowing**:
`REPLY_PARENT` is a per-device SQLite `_ID`, never meaningful across devices — the wire stanza
carries the quoted message's `SENDER_MSG_ID`+`CREATOR_JID` instead (`receiptStanzas.ts`'s reply
element), and each receiving device resolves that back to *its own* local `_ID` via the same
dedup-lookup `getMessageBySenderMsgId` already uses, before storing it in its own `REPLY_PARENT`. Live receive and MAM catch-up share that step (`chatserver/replyParent.ts`).
Tapping the in-bubble quote jumps to the original: `useMessages.loadThrough` pages older rows in
until it's loaded, then `ChatDetailScreen` scrolls it to the middle and tints it for 1.5 s. If the
original is gone (deleted for me), a `chat-detail.toast.reply-missing` toast says so.

Forward (`chatService.forwardMessage`, multi-target) copies a message's content into a new outgoing
row per target room with `IS_FORWARD = 1`, `IS_REPLY = 0` (forwarding drops any reply context).
Star (`IS_STARRED`, migration 005) and delete (`deleteMessageForMe` — hard `DELETE`, local-only, no
wire/retraction protocol) are both per-message, both scoped to "this device's copy only" by design;
there is no edit and no delete-for-everyone (neither was built — explicit scope decisions, not
gaps). `StarredMessagesScreen`/`ForwardMessageScreen` are the two new reachable screens
(`ForwardMessage` takes `{ messages: ChatMessage[] }`, one or many);
`ConversationActionSheet` (`components/shared/`) is the chat-list long-press menu, an app-local
`Modal`-based component, since the design system has no generic action-sheet
primitive (per [[feedback_design_system_edits]], this app doesn't add one there itself).

**Selection** (`ChatDetailScreen`): there is no per-message menu. Long-press on a message enters
selection mode with it selected (radio on the left); Reply shows in the bar only while exactly one
message is selected, Star/Copy/Forward/Delete for one or many. Taps (and long-presses) then toggle rows, and deselecting the last one, the X, or
back leaves it. Selection is screen-local state (local `_ID`s), never Redux/SQLite. While selecting,
`MessageSelectionBar` (`components/shared/`) replaces the navigator header (`headerShown: false`),
and a transparent `Pressable` over each row takes every touch, so swipe-to-reply, media opening and
in-bubble buttons are off. Bulk actions: `chatService.forwardMessages` (sorts into chat order with
`utils/messageSelection.sortInChatOrder`, then inserts + enqueues one by one per target, so
`syncService`'s serial queue delivers them in written order; `forwardMessage` is its one-message
case), `deleteMessagesForMe` (one `DELETE … IN`, preview recomputed and room notified once),
`setMessagesStarred` (Unstar when every selected message is starred). After a forward, `ForwardMessageScreen` pops back to the source chat with `forwardedCount`/`forwardedAt` route params, and that chat shows a "Forwarded to N chats" success toast (`chat-detail.toast.forwarded`). Copy is offered only when
every selected message is text, joined one per line in chat order. `MessageBubble` has no
selected state, so the tint + check live on the app-side row.

The chat list (`contactRepository.getAllContacts`) shows every row with a message **and every
group**, even one with no messages yet: `chatService.syncGroupRooms` inserts all joined rooms on
each `connected`, and a fresh login backfills no history, so a quiet group would otherwise stay
hidden. Message-less groups sort last. Contact pickers (`getAllContactsForPicker`) mirror the phonebook (`IS_PHONEBOOK_CONTACT = 1`): never groups, and never a stranger who messaged us, who is listed in the chat list only.

Archive/pin (`Contact.IS_ARCHIVED`/`IS_PINNED`/`PINNED_TIME`, migration 005) and delete-conversation
(`deleteConversation` — clears local `ChatMessage` rows + the `Contact` row's preview fields; does
**not** touch group membership, deliberately distinct from `GroupInfoScreen`'s existing "Leave
group," which is server-side, so a deleted group stays listed as an empty row; a group already
left is the exception, its row is removed too) are surfaced via `ConversationActionSheet` on a long-press in
`ChatListScreen`, which now also renders a "Pinned" section divider and an "Archived (N)" row
linking to `ArchivedChatsScreen`. No swipe-to-reveal gestures — long-press only, in both cases.

## Jewels

`ChatMessage.JEWEL_TYPE`/`JEWEL_CODE` (migration `006_jewel_code.ts`) are populated from a local
pool of server-issued jewels, **not** randomly generated client-side. `GET /getJewels` returns
`{ error, jewels: jeweltype_id[], code }` — `code` is one value shared by the whole batch, sent
back for every jewel collected from it.

- `jewelPoolService.takeJewel()` is the only way to attach a jewel to a message — purely
  synchronous (a Redux read + optional dispatch), so message insert/render never waits on a
  network round trip. Returns `null` if the pool is empty, and the message is persisted with no
  jewel at all; a background refill (fire-and-forget) runs for *future* messages only. Called from
  `chatService.persistArchivedMessage` and `stropheEvents.handleMessageStanza` (incoming messages
  only — own messages never get one), and from `chatService.seedWelcomeContact`.
- Pool refill (`GET /getJewels`) is purely reactive (only triggered when the pool is found empty)
  and rate-limited to once per `MIN_FETCH_INTERVAL_MS` (15 min) — enforced via `jewelPool.lastFetchedAt`,
  which is **persisted** (see `store/index.ts`'s whitelist) so the gap holds across an app restart,
  not just within a session.
- `jewelPoolService.ensureJewelPoolReady()` is the one *awaited* exception: `seedWelcomeContact`
  (the first-run "Team Jewel Chat" welcome messages) calls it before inserting, so those messages
  carry real jewels on the very first run instead of racing a background fetch. Everywhere else,
  fire-and-forget only.
- Collecting a jewel queues `{ type, code }` into `game.pickedJewels` (`chatService.pickJewel` →
  `gameSlice.jewelPicked`), flushed via `authService.flushPickedJewels` to
  `POST /bulkPickJewelVerified` (renamed from `/bulkPickJewel` — the backend now verifies `code`
  before crediting a pick).
- **The `code` must carry `aud: 'jewel-code'`** (server change of 2026-12-24); the server refuses
  the whole `/bulkPickJewelVerified` request over one bad code. `utils/jewelCode.isJewelCode` reads
  the claim unverified: `jewelPoolService` drops a persisted pool with an older code (and resets
  `lastFetchedAt`, so it refetches at once). Picks are sent as queued, old codes included: a batch
  holding one is refused and dropped (below), so a jewel from before that change is lost when picked,
  along with any picks flushed in the same batch.
- A flush clears the picks it sent whenever the server answers: credited, or refused (`error:true`
  or an HTTP error), in which case they're lost. Only no answer (offline, timeout, 401, 502–504;
  `bulkPickJewel` throws) keeps them queued. Picks made during the request always stay.

## Game tab gifts

"Win gifts" on the Game tab lists ServerProjextX `GET /gifts/catalog` (CLAUDE.md "Game tab gifts" there). The physical weekly gifts (`/getGiftTasks`) are gone from this app; the server keeps serving them to old versions.
- **Data:** `gameserver/giftCatalogApi.ts` parses each row into a `Gift` (`types/gifts.ts`), a union on `kind`: `ai_credit`, `story_card`, `currency`. Unknown kinds and malformed rows are dropped. An AI gift's unit is always derived from its modality.
- **Tabs:** AI credits (Text/Image/Video/Audio chips; open models first, then closed, by priority: `aiGiftsFor`) and Digital gifts (story cards, then diamond packs, then coin packs: `digitalGifts`). Tab and chip live in `giftCatalogSlice`. `gameService.showAiGifts()` selects the AI tab before Jewel AI's "Win more answers"/"Earn more" links open the Game tab.
- **Cards** (`components/shared/gifts/`: `GiftTabs`, `FilterChips`, `GiftCard`, `GiftArt`; built from design-system tokens, which has no tab bar, chip or card yet) never show a level, price or lock. A closed model differs from an open one only by its "Closed" tag. A story card without `artUrl` shows its Devanagari name on a panel tinted by rarity, in the system font.
- **Details** (`GiftDetailScreen`, route `GiftDetail { giftId }`): "You win", Reach level (fixed `minLevel`), Collect jewels (`JewelRequirementRow`), Available (stock left), About (a story card's set isn't shown here), and one button from `giftReadiness`: Win, Coming soon (AI gift not switched on), Already won, Out of stock, weekly limit, Reach level N, Collect all jewels. "Want more?" packs aren't shown yet.
- **Win:** `gameService.redeemGift` makes one 24-char `requestId` per tap and reuses it for the single retry after a network failure, so the server never spends twice. On success it refreshes `/getGameState`, the catalog and (AI gifts) the AI wallet, then `TaskCelebrationOverlay` shows.
- **Wording for AI amounts:** count what you get: text = answers, image = images, video = videos, audio = minutes of speech or songs for music ("100 answers", "1 song", "1 answer", "30 minutes of speech to text", "Win 100 answers"). Never "credits", "replies", "clips" or "min" as a unit; "AI credits" names the tab and wallet only. Every such string comes from `utils/giftCatalog.formatAiAmount`.

## Google Play purchases

**Diamonds and coins are no longer sold**: they're won as Digital gifts on the Game tab, and the Profile tab's "Buy Jewels" buttons are gone. Profile focus still runs `purchaseService.recoverUnfinishedPurchases`, so a purchase made just before the update is still credited, and Settings › Transaction history still lists past purchases and refunds. `buy`/`prepareStore` are kept, unused, for the planned one-time AI packs. The rest of this section describes how a purchase is credited.

The Profile tab's six "Buy Jewels" buttons sold consumable Play products (`diamond_1`, `diamonds_5/10`, `coins_50/100/500`; `diamonds_1` was deleted in Play Console and can never be reused), Android only. The ids must match Play Console and ServerProjextX `utils/iapCatalog.js`, which decides what each credits. Play Console setup, test plan and policy notes: `docs/play-store-release.md` §9.

- **The server credits and consumes; the app never does.** `purchaseService` sends each Play purchase token to `POST /iap/google/verify` (`gameserver/verifyPlayPurchaseApi.ts`), then refreshes `/getGameState`. It never calls `finishTransaction`: until the server has credited a purchase it stays unconsumed in Play, so nothing is lost if the app dies or the server is unreachable.
- **Recovery:** `recoverUnfinishedPurchases` (on every Profile focus; `prepareStore` also runs it), which re-sends whatever `getAvailablePurchases` still holds for this user. That covers a kill mid-purchase, a network failure, and a pending (cash) payment that completed later. Play's `already-owned` error on a buy triggers the same recovery.
- **Account binding:** every purchase carries `obfuscatedAccountId = auth.userId`. The server rejects a token whose id doesn't match, and its RTDN webhook uses the id to credit a purchase the app never reported. Recovery skips purchases another signed-in user made on the same device.
- One purchase at a time (`purchases.buyingProductId` disables every button). iOS, no Play, or no products returned → `status: 'unavailable'` and the buttons show "Unavailable".
- `expo-iap` is native and pinned to the Play store (`app.config.ts`, `android.store: 'play'`): it needs a dev or release build, and testing a real purchase needs a license tester installing from a Play track. Jest mocks it (`purchaseService.test.ts`).

## Jewel AI

An AI contact backed by ServerProjextX `/ai/*` (JWT + App Check: `client.ts`'s `APP_CHECK_PROTECTED_PREFIXES`). Screens call only `services/aiService.ts`.

- **Wording:** users never see tokens or money. The unit is "answers" ("155 answers", "uses 1 Llama answer"). "AI credits" names the category only, never next to a number. A cost is shown only before spending.
- **Availability:** `JewelAiChatRow` (top of Chats) loads `GET /ai/models` once per launch, straight away (not after `whenChatSynced()`, which can take up to 20 s). `ai.availability` and `ai.models` are persisted (nested `aiPersistConfig` in `store/index.ts`), so the row shows at once on launch from the last answer. `ai_disabled`/404 sets `ai.availability = 'disabled'`, which hides every Jewel AI entry (row, Ask AI, ＠Jewel AI, catch-up, Settings › AI credits).
- **Streaming:** `gameserver/aiStream.ts` POSTs `/ai/chat` with `expo/fetch` (RN's fetch can't stream) and parses SSE (`utils/sseParser.ts`): `meta`, `delta`…, then `done` or `error`. On a 401 it refreshes the token once and retries (`setTokenRefresher` in `client.ts`). Closing the connection (`cancelActiveAnswer`) cancels the answer on the server. Every ask has a fresh 24-char `requestId`.
- **One answer at a time**, app-wide (the server allows one per user): `ai.active` holds it with its target (thread / sheet / chat). A second ask gets `in_flight`. Streamed text reaches Redux at most every 60 ms.
- **Threads live on the device only** (`AiThread`/`AiMessage`, migration 011), scoped by `OWNER_USER_ID` because sign-out keeps SQLite. A new chat creates its thread on the first question. Each ask sends the last 30 good turns; failed or stopped answers are left out. A failed answer stores the failure kind in `ERROR_CODE`. `no_balance` shows `OutOfAnswersCard`, which offers Auto (Fast) for a used-up pick, a Smart model you have for an empty Auto (only ever by tap), or the Game tab. Answers still `streaming` at launch become `cancelled`/`interrupted`.
- **Private ask** (selection bar `.ask-ai`, one text message) and **catch-up** (groups opened from the chat list with ≥ `CATCH_UP_MIN_UNREAD` = 30 unread; the count rides on `ChatDetail`'s `unreadCount` param) show the answer only to the asker. Nothing is stored or sent; "Put in reply" is a copy to the clipboard, because `ChatInputBar` is uncontrolled.
- **＠Jewel AI in a 1:1 or group chat** (`askInChat`; the toggle above the composer or typed "@Jewel AI"). A 1:1 chat works like a group, with the other person's name where a group says "the group" ("Nothing was sent to Ravi", "You and Ravi see the answer"). A 1:1 ask uses the `direct_ask` purpose (its prompt says two people read the answer), a group ask `group_ask`. A server from before `direct_ask` refuses its hold with a 400 (`bad_purpose`/`bad_input`); the ask then holds and answers as `group_ask` (`holdForChat`).
  - `POST /ai/holds` holds 1 answer first. A 402 sends **nothing** and shows the `chat` variant of the card (Send without AI, which sends the text minus the mention).
  - While the answer streams, `ChatAskBanner` shows "Not sent yet" and "1 Llama answer held", with Cancel.
  - When it's done, the app sends the question, then the answer with `<jewelai xmlns="urn:jewelchat:ai" model=…/>` (`chatserver/jewelAi.ts`, `ChatMessage.AI_MODEL`), through the normal send queue.
  - Cancel, a failure or backgrounding (`useAppState` → `handleAppBackground`) sends nothing. If the server never started (no `meta`), `DELETE /ai/holds/:id` gives the answer back.
  - Receivers (live and MAM) store `AI_MODEL`, attach **no jewel**, and draw a "Jewel AI · asked by …" bubble on the incoming side with a model caption (in a 1:1 chat too: that bubble takes `MessageBubble`'s `group` context, the only one with a sender header). Older apps just see a text from the asker.
- **Not offered** in blocked chats, unknown-sender prompts, left groups, or Team Jewel Chat.
- **Errors → words:** `describeAiFailure` (503 busy/resting, 409 in_flight, 429 rate_limited, offline).

## Jewel AI documents

A thread answer (or a private ask) can become a **document**: a page the server wrote to S3 (ServerProjextX "Jewel AI documents"). The chat shows the short reply and a `DocumentCard` (design system, `MessageBubble` kind `aiDocument`).
- **Stream:** `aiStream.ts` parses `document`, `document_start`, `document_progress`, `document_done`, `document_failed` and `document_skipped`. `utils/aiDocument.ts` (pure) folds them into an `AiDocument`; `ai.active.document` holds it live (writing, "section 2 of 3").
- **Stored as JSON:** `AiMessage.DOCUMENT` (migration 013); the reply stays in `TEXT`. A stop while writing keeps it as `partial` when the server had started it, else `failed`. A later ask sends the reply plus "(You wrote a document: "…".)" as history. The thread preview is "📄 <title>".
- **Private ask:** the sheet keeps nothing, so a document answer is saved in a new Jewel AI chat (`saveSheetDocument`), and the sheet says so.
- **Files:** `services/aiDocumentService.ts` fetches `page.html` and `source.md` through `POST /ai/documents/url` (5-minute signed GET) into `<documents>/aiDocs/<docId>/`. The asker's phone fetches both when the document is done; others on first open. S3 403/404 is `AiDocumentExpiredError` (card: "No longer available"); a copy on the phone still opens. Deleting an AI chat deletes its copies.
- **Viewer:** `AiDocumentScreen` (route `AiDocument { document: json }`) shows the page in `react-native-webview`, with `theme-dark`/`theme-light` on `<html>`. The page's `postMessage` `copy` copies; `link` opens only web and mail links. The WebView never navigates. Header: Send to chat, Download PDF (`expo-print` system print dialog, "Save as PDF", the page's `print` look), Copy (title + Markdown as plain text).
- **Send to chat:** a `ForwardMessage` `texts` item with `aiDocument`. `chatService.sendTextMessage` stores it in `ChatMessage.AI_DOCUMENT` (migration 013), with `AI_MODEL` and a body of "📄 <title>" for previews and older apps. The stanza carries `<aidoc xmlns="urn:jewelchat:ai" prefix kind title size status sections charts/>` next to `<jewelai/>` (`chatserver/jewelAi.ts`); live and MAM receivers read it only on a `<jewelai/>` message and only with a document prefix. `ChatDetailScreen` draws it as the sender's own card (Open only). What it cost is shown only to the asker.
- **Wording:** cost in answers ("Uses 2 answers"); a failed document says "Answers given back"; no copy names how long documents are kept.

## Firebase App Check

App Check gates `POST /registerPhoneNumber`, `/verifyCode` and `/getAccessToken` on the server, but only once ServerProjextX sets `APP_CHECK_ENABLED=true`. It is **enabled in the app**:
- Both `@react-native-firebase/*` plugins are active in `app.config.ts`.
- `configureAppCheck()` runs from `App.tsx`.
- `react-native.config.js` (which used to exclude app-check from autolinking) is deleted.

Firebase project: `jewel-chat-1984`. `google-services.json` is at the repo root and gitignored; `app.config.ts` only references it when the file exists.

There is no iOS app or `GoogleService-Info.plist` yet. `app.config.ts` adds the iOS `googleServicesFile` and the App Attest entitlement only when that file exists, so a normal iOS prebuild is expected to fail until it's added.

For an iOS simulator build without it, set `JC_NO_FIREBASE=1` (development only) on both `expo prebuild` and `expo run:ios`. It drops the two Firebase plugins, and `react-native.config.js` keeps both packages out of autolinking. App Check then never attaches a header, and push won't work. The E2E group suite uses this (`e2e/README.md`).

iOS 27 won't launch an app that hasn't adopted the UIScene lifecycle, and Expo 57's template hasn't. `plugins/withIosSceneLifecycle.js` adds a scene manifest and a `SceneDelegate` that owns the window.

Providers:
- **Debug builds:** the debug provider. Register its logged token in Firebase console › App Check › Manage debug tokens.
- **Release builds:** Play Integrity. Sideloaded release builds fail app recognition, so verify through a Play testing track before turning on server enforcement. `docs/play-store-release.md` §4 has the rollout order.

**Load-bearing, still true:** with app-check autolinked, its native Android module calls `FirebaseAppCheck.getInstance()` in its own constructor at module-registration time, before any JS runs. If `google-services.json` is missing from a build, that crashes at startup, and no JS try/catch can stop it. That's why the file exclusion existed. If you ever need a build without Firebase config, put the `react-native.config.js` exclusion back; dropping the JS call isn't enough.

Also load-bearing: **`expo run:android` / `expo run:ios` do NOT re-sync `android/` / `ios/` from `app.config.ts` if those directories already exist.** They only prebuild automatically when the folders are missing. Both are gitignored (CNG). After *any* `app.config.ts` or config-plugin change, run `npx expo prebuild --clean` before `expo run:*`.

`gameserver/client.ts` attaches a fresh `X-Firebase-AppCheck` header (via `appCheckService.getAppCheckToken()`, registered through `setAppCheckTokenProvider`) only on the three protected paths. It converts a 403 from any of them into a thrown `AttestationError`, separate from the 2xx `{error:true, message}` validation errors those endpoints return, so callers can tell "this device failed attestation" apart from a normal validation failure.

## Push notifications

Push runs entirely over XMPP:
1. On every `connected` once signed in (sign-up connects earlier, see "Startup order"; `completeAuth` then registers), `pushService.ensurePushRegistered` asks for `POST_NOTIFICATIONS`, gets the **native FCM token** (`getDevicePushTokenAsync`, not an Expo push token) and sends an XEP-0357 `<enable>` to `pubsub.jewelchat.net`. The node is a stable per-install id in secure-store.
2. MongooseIM (`mod_event_pusher.push` + `mod_push_service_mongoosepush`) stores the subscription. When a message arrives for the user with no live session, it POSTs to ServerProjextX `/mongooseim/pushnotification/<PUSH_PATH_SECRET>/v3/notification/<fcm-token>`.
3. ServerProjextX sends an FCM notification+data message through firebase-admin on channel `messages`, with data `{chatRoomJid, title, isGroup}` (see `utils/buildFcmMessage.js`).
4. Tapping it routes to `ChatDetail` (`useNotificationDeepLinking`).

**Load-bearing:** `useAppState` now **disconnects XMPP on every real `background`**. While a session (or a stream-management resumable one) is alive, MongooseIM keeps routing messages to it, so no push is ever sent. Foreground reconnects and backfills through MAM as before. The transient-background exception (image picker) still skips the disconnect.

Other rules:
- Logout sends `<disable>` (`chatService.teardownForLogout`) before disconnecting, capped at 3s.
- A notification for the currently open thread is suppressed (`setNotificationHandler`).
- Opening a thread dismisses its tray notifications.
- Android only. iOS would need APNs through FCM and a `GoogleService-Info.plist`.
- Remote push doesn't work in Expo Go (SDK 53+). Use `expo run:android` or a release build.
- The real MongooseIM v3 payload shape (`alert.title` = bare sender JID, or the room JID for MUC Light) is mapped defensively in `buildFcmMessage`. Confirm it against a live payload when first testing on a device.

## Sign-up after OTP

`OtpScreen` sends a user to `ProfileNameScreen` (name, mandatory, saved via `/updateProfileName`)
and then `ReferralCodeScreen` (optional, `/initialDetails`) when the account is new (`active:
false`) **or** its server name is still the placeholder `defaultJCUname`
(`authService.isUnsetName`): every new row and every admin reset gets that placeholder, so a reset
account goes through sign-up again. `/initialDetails` only writes the name when a valid referrer
comes with it, and overwrites it when it does, so the referral step re-sends the saved name.

## Play Store compliance

Release checklist, Data safety answers, reviewer login and the deletion-request runbook: `docs/play-store-release.md`.
- **Legal pages:** `https://game.jewelchat.net/privacy`, `/terms`, `/account/delete`, served by ServerProjextX `controllers/legal.js` + `public/`. They are linked from Settings ("Privacy & account") and the phone-entry screen (`LegalConsentText`).
- **Account deletion is request-based** on purpose. The Settings row opens the web form, and an admin processes the request (ServerProjextX `scripts/process-deletion.js`), because OTP is currently fixed at 888888. There is no in-app self-serve delete API.
- **Contacts:** `contactSyncService.syncPhonebook` shows a prominent disclosure Alert (accepted once, persisted in `consentSlice`) before `Contacts.requestPermissionsAsync`. `WRITE_CONTACTS` is stripped through `android.blockedPermissions`.
- **Release signing:** `plugins/withReleaseSigning.js` reads `JEWELCHAT_UPLOAD_*` from `~/.gradle/gradle.properties`, falling back to the debug key when unset. Build with `npm run build:android:release`. Bump `ANDROID_VERSION_CODE` in `app.config.ts` for every upload.

## XMPP notes

`react-native-strophe` (`file:../react-native-strophe`, sibling repo) is a pure-JS fork of
strophe.js patched for RN (no `ios/`/`android/` dirs, no native module) — it runs fine under
plain Expo Go, **no custom dev client needed for XMPP itself**. It polyfills
`DOMParser`/`atob`/`btoa` on import and exposes the classic strophe.js API: `new
Strophe.Connection(service)` (auto-selects WS vs BOSH from the URL scheme), `.connect(jid, pass,
statusCallback)`, `.addHandler(...)`, `.send()`/`.sendIQ()`. Confirmed by reading
`../react-native-strophe/src/core.js` directly — see the header comment in
`src/chatserver/stropheClient.ts` for the full confirmed API surface. Connection lifecycle +
reconnect backoff: `stropheClient.ts`. Stanza → SQLite mapping (dedup, reactions, chat-states):
`stropheEvents.ts`. Type shim (the package ships no `.d.ts`): `src/types/react-native-strophe.d.ts`.

**Load-bearing: stanza handlers are re-registered on every `connected`.** Strophe's
`_doDisconnect` empties `connection.handlers` on every disconnect, and `stropheClient.connect()`
reuses the same `Connection` object across reconnects — so
`chatService.registerStanzaHandlersForSession` must run on each transition to `connected`
(deleting the previous `addHandler` refs first, so it never double-registers). Don't
reintroduce a once-per-Connection guard: that shipped once and made every reconnected session
silently drop all incoming messages/receipts/typing/presence (caught by `e2e/` flow
`09-reconnect`).

**Catch-up starts from "caught up as of", not the background time.** `services/catchUpCheckpoint.ts` records it only while live with no catch-up pending or failed (after each catch-up, every 30 s, and on background), and logout clears it, so a kill, crash, or background mid-catch-up never skips messages.

**Message order is enforced in three places; keep all three.** Outgoing sends go through one
serial chain in `syncService` (`queueAttempt`), so a reconnect flush can't reorder them. Incoming
message stanzas are handled one at a time per conversation (`stropheEvents` `messageQueues`). And
`SEQUENCE` is computed inside the INSERT itself (`messageRepository` `NEXT_SEQUENCE_SQL`), so two
writers can't share a value. (Photos/videos add a fourth: `chatService.queueMediaUpload` uploads one
message at a time per chat, since the stanza only enqueues after its upload; in parallel, a photo
shared after a video overtook it.) Without them, offline messages went out as 3, 1, 2 and fast bursts
displayed out of order (e2e D18, D10).

`stropheEvents` ignores `type="error"` stanzas and anything from a `muclight.` room that isn't
`groupchat`: those used to be stored as a 1:1 copy of a group message. `resolveUnknownSender`
shares one run per JID, because ChatList and ChatDetail both call it when a chat opens and the
loser of that race wiped the phonebook name the winner had just merged in.

**Group messages lose custom attributes; put new wire data in child elements.** MongooseIM's
`mod_muc_light` keeps only a groupchat message's `id` and children, and rebuilds each delivered
and archived copy with `id`/`type`/`from`/`to`. So `msgtype`/`forwarded` never reach group
members. `syncService` repeats them in a `<meta xmlns="urn:jewelchat:msg:0" type forwarded/>`
child, and `xmlHelpers.readMessageKind` (live + MAM) reads `<meta/>`, then the attributes, then
`<media number/>`.

**SASL is PLAIN-only over `wss:`/`https:`** (`stropheClient.resolveSaslMechanisms`). Strophe's
default SCRAM-SHA-1 runs 10,000 PBKDF2 rounds in pure JS; on a slow device that took 8–27s and the
server closed the stream mid-auth. TLS already protects the credential (the refresh token). An
unencrypted `ws://` URL falls back to Strophe's defaults so the token is never sent in clear text.

Remote push needs a dev or release build (Expo Go dropped remote push in SDK 53+). That's a push limitation, not an XMPP one. See "Push notifications" above.

## Design system

All UI primitives/theme come from `@nocturnalflow/design-system` — never build a new `Button`,
`Input`, `Avatar`, etc. locally. `src/components/design-system/index.ts` is a thin re-export
barrel; import from `@components/design-system` in app code, not the package directly, so screens
don't couple to the package name. Full component/prop/token reference:
`../NocturnalFlowRN/packages/design-system/CLAUDE.md`.

## E2E testIDs (Maestro / Detox / RNTL)

Design-system components only emit ids when given a root `testID`; they then derive child ids
themselves (`.input`, `.send`, `.status`, …, see the design-system CLAUDE.md's testID table).
App-side convention is `<screen>.<element>[.<record>]`, dot-separated kebab-case:

- Headers are automatic: `HeaderAdapter` sets `<route-kebab>.header` (e.g.
  `chat-detail.header.subtitle`, `chat-list.header.action.more`). Tab bar: `tabbar.tab.<TabName>`.
- Chat detail: `chat-detail.composer` (ChatInputBar), `chat-detail.messages`, `chat-detail.typing`,
  `chat-detail.message.<SENDER_MSG_ID>` (+ `.row`, `.jewel`, `.forwarded`, `.reactions`,
  `.reaction.<i>`, `.failed`, `.media-spinner`, and in selection mode `.selected`/`.unselected`
  + `.select-toggle`; a pill is `.reaction.<i>` and is tappable), the reaction picker
  `chat-detail.reaction-picker` (`.option.<0-5>`, in `QUICK_REACTIONS` order), the chat-list action sheet
  `conversation-actions.*` (toggle rows are named by what they'll do: `.star`/`.unstar`,
  `.pin`/`.unpin`, `.archive`/`.unarchive`), the selection bar `chat-detail.selection`
  (`.count`, `.cancel`, `.reply` (one message only), `.forward`, `.star`/`.unstar`, `.copy`, `.delete`), the forward confirmation toast `chat-detail.toast.forwarded` (`.dismiss`), the missing-original toast `chat-detail.toast.reply-missing`, the unknown-sender prompt `unknown-sender` (`.phone`,
  `.add`, `.block`, `.continue`), `blocked-banner.unblock`, and `left-group-banner` (`.text`).
- Lists: `chat-list.row.<jid-node>` (+ `.avatar.image` once its profile picture is on disk, which a tap opens in the viewer, `.avatar.initials` otherwise: a transparent box over the avatar, which has no id of its own), `archived-chats.row.…`, `forward-message.row.…`,
  `select-contact.row.<phone-digits>`, `select-members.row.<phone-digits>`, `starred.message.…`.
- Group info: `group-info.member.<userId>` (tap opens the member sheet), sheet
  `group-info.member-sheet` (`.name`, `.phone`, `.remove`, `.make-owner`/`.remove-owner`, `.backdrop`).
- Multi-pick screens (`ForwardMessageScreen`, `SelectGroupMembersScreen`): each row's round radio
  is `<row>.selected` / `<row>.unselected`; the labelled header button keeps the header-action id
  (`forward-message.header.action.forward` "Forward", `select-group-members.header.action.next`
  "Add" in add mode / "Next" when creating a group).
- Contacts screen (`SelectContactScreen`): `select-contact.new-contact` (opens the full OS contact editor, blank, via `expo-intent-launcher` on Android, then re-syncs the phonebook), `select-contact.create-group`, `select-contact.search`.
- Share into JewelChat: `share-to-chat.preview`, `share-to-chat.row.<jid-node>` (+ `.selected`/`.unselected`),
  `share-to-chat.header.action.send`.
- Profile picture: `profile.avatar` (Profile tab, opens the editor), `edit-profile-picture.change`, `edit-profile-picture.remove`.
- Media viewer: `media-viewer.close`, `media-viewer.title` (avatar only), `media-viewer.downloading`,
  `media-viewer.expired`, `media-viewer.error` (+ `media-viewer.retry`).
- Blocking: `conversation-actions.block`/`.unblock`; `settings.blocked-contacts` (+ `.count`);
  `blocked-contacts.row.<jid-node>` (+ `.unblock`), `blocked-contacts.empty`.
- Transaction history: `settings.transaction-history`; `transaction-history.list`, `transaction-history.row.<server purchase id>` (+ `.title`, `.order`, `.credited`/`.refunded`, `.test`), `transaction-history.empty`, `transaction-history.error` (+ `.action`), `transaction-history.retry`.
- Jewel AI: `chat-list.row.jewel-ai`; `ai-threads.search`, `ai-threads.list`, `ai-threads.row.<thread _ID>` (+ `.item`, the ChatListItem), `ai-threads.divider.<pinned|today|yesterday|earlier>`, `ai-threads.new-chat`, `ai-threads.empty`/`.no-results`; `ai-thread-actions` (`.rename`, `.pin`/`.unpin`, `.delete`, `.backdrop`), `ai-rename` (`.input`, `.save`); `ai-chat.messages`, `ai-chat.empty`, `ai-chat.disclaimer`, `ai-chat.composer` (the design system's ChatInputBar: `.input`, `.send`, …), `ai-chat.cost`, `ai-chat.stop`, `ai-chat.message.<_ID>` (+ `.model`, `.typing`, `.failed`, `.retry`, `.out-of-answers`; `.row`, `.selected`/`.unselected`, `.select-toggle` while selecting), `ai-chat.selection` (MessageSelectionBar, as `chat-detail.selection`: long-press a question or finished answer selects it, taps add more; `.count`, `.cancel`, `.copy`, `.forward` to ForwardMessageScreen with `{ texts }`, `.share` to the system share sheet; answers keep their model so they draw rich in the chat they're forwarded to), `ai-chat.toast.done` (Forwarded to N chats); `ai-model-picker` (`.auto`, `.model.<key>`, `.win.<key>`, `.wallet`, `.backdrop`); `ai-out-of-answers` (`.answer-with`, `.win-more`, `.send-without-ai`, `.dismiss`); `ai-wallet.fast`/`.smart`/`.expiring`/`.none`, `ai-wallet.model.<key>` (+ `.left`), `ai-wallet.history.<id>`, `ai-wallet.history-empty`, `ai-wallet.retry`; `settings.ai-wallet`; in a chat: `chat-detail.selection.ask-ai`, `ai-private-ask` (`.translate`, `.explain`, `.reply`, `.question`, `.ask`, `.copy`, `.result.text`, `.result.choice.<i>`, `.error`, `.out-of-answers`), `chat-detail.catch-up` (`.run`, `.summary`, `.dismiss`), `chat-detail.ai-mention.on`/`.off`, `chat-detail.ai-ask` (`.held`, `.cancel`), `chat-detail.ai-no-answers` (all three in 1:1 and group chats), `chat-detail.toast.ai`, `chat-detail.message.<id>.ai-model`. AI thread ids are the local `_ID`: threads never leave the device, so there is no cross-device id.
- Settings: `settings.name` and `settings.status` (each + `.count`, `.save-state`: autosaved via `hooks/useAutoSave.ts`, no Save button), `settings.privacy-policy`, `settings.terms`, `settings.delete-account`. Phone entry legal line: `phone-entry.legal`.
- Auth: `phone-entry.phone`/`.next`, `otp.digit.<0-n>`/`.verify`/`.resend`, `profile-name.*`, `referral.*`,
  `onboarding.get-started`.
- Game: `game.task.<task_id>`, `game.bomb.<task_id>` (+ `.timer`);
  gifts: `game.gifts.tab.<ai|digital>` (+ `.selected`), `game.gifts.kind.<text|image|video|audio>` (+ `.selected`),
  `game.gifts.loading`/`.empty`/`.error`, `game.gift.<gift id>` (+ `.tag` Open source/Closed, `.amount`/`.unit` on AI cards, `.set`, `.rarity`, `.owned` on story cards; no level or price ids);
  `task-detail.redeem`/`.locked`/`.timer`, `task-detail.jewel.<jeweltype>` (+ `.ok`/`.missing`);
  `gift-detail.redeem`/`.locked`/`.level-locked`/`.unavailable`/`.coming-soon`/`.already-won`/`.limit`/`.error`/`.not-found`,
  `gift-detail.level` (+ `.ok`/`.missing`), `gift-detail.jewel.<jeweltype>` (+ `.ok`/`.missing`), `gift-detail.amount`,
  `gift-detail.tag`, `gift-detail.rarity`, `gift-detail.quantity`;
  `factory.<factory_id>` (+ `.start`/`.locked`/`.stop`/`.stop-locked`/`.transfer`), `factory.store-full`;
  `jewel-store`, `jewel-store.total` (`.total.full` when full), `jewel-store.count.<jeweltype>`;
  overlays `task-celebration`, `task-explosion`. `task_id` is the catalog task id, the same on
  every device and in the admin API.

Record segments must be ids that are identical on every device (`SENDER_MSG_ID`, the JID's
userId, the phone number) — never the per-device SQLite `_ID` — so a multi-device test or bot peer
can address the row it created. Build them via `components/shared/testIDs.ts`, not by hand.

## Schema

`src/database/schema.ts` is the authoritative column reference for `Contact`, `ChatMessage`,
`GroupMembers`, `MessageReaction`. **Never rename/add/drop a column without a new versioned
migration** in `src/database/migrations/`. UI-facing `MessageStatus`
(`pending|sent|delivered|read|failed`) is derived from `ChatMessage`'s four independent flags
(`IS_SUBMITTED`/`IS_DELIVERED`/`IS_READ`/`IS_ERROR`) by `messageRepository.deriveMessageStatus` —
it is never stored as its own column. `schema.ts`'s `CREATE_CHAT_MESSAGE_TABLE` is only the
original v1 DDL text — several real columns (e.g. `MEDIA_WIDTH`, `IS_STARRED`, `JEWEL_CODE`) exist
solely via later migrations and are never backfilled into that base DDL string; the true current
schema is base DDL + every migration applied in order, not `schema.ts` alone. Latest migration:
`012_ai_preview_repair.ts` (data only: rewrites chat-list previews whose last message is a Jewel AI
answer as plain text; new ones are written that way by `updateLastMessagePreview`);
`011_jewel_ai.ts` (`AiThread`, `AiMessage`, `ChatMessage.AI_MODEL`, see "Jewel AI");
`010_reaction_target.ts` (rebuilds `MessageReaction` with `TARGET_CREATOR_JID`, see "Reactions");
`009_group_left.ts` added `Contact.IS_GROUP_LEFT` (see "Leaving a group"). `008_received_media_repair.ts`
was a data-only fix (clears the false `IS_ERROR` that the upload-resume pass put on received media).

## Conventions

- **Transactions are queued.** expo-sqlite's `withTransactionAsync` is a bare BEGIN … COMMIT on the
  one shared connection; two at once failed with "cannot start a transaction within a
  transaction" and the ROLLBACK broke the other (a burst of new senders stayed "Unknown User").
  `database/index.ts` (`serializeTransactions`) runs them one at a time. Never start a
  transaction inside another one: it would wait for itself.

- Path aliases (tsconfig + jest, Metro resolves tsconfig paths natively on SDK 57): `@assets`,
  `@database`, `@navigation`, `@gameserver`, `@chatserver`, `@services`, `@hooks`,
  `@notifications`, `@store`, `@components`, `@app-types` (not `@types` — that prefix is reserved by
  TypeScript's own `@types/*` package resolution and collides with it), `@config`.
- redux-persist whitelist (`src/store/index.ts`) currently covers `theme`, `game`, `factory`,
  `achievements`, `invitees`, `children`, `roster`, `jewelPool`, `consent`, `mediaVisibility`, `reactions` (not `ai`: catalog and wallet are refetched, and an answer in flight can't survive a restart) — each entry has an inline comment
  there explaining why it is (or, for slices like `chat`/`auth`, is not) persisted. Don't assume
  the list is just `['theme']`; check `store/index.ts` directly, it changes as features land.
- `react-native-worklets` plugin is handled automatically by `babel-preset-expo` on Expo SDK 57 (design-system depends on
  Reanimated 4 / worklets).

## Commands

- `npm start` / `npm run ios` / `npm run android` / `npm run web`
- `npm run build:android:release`: production prebuild plus a signed `bundleRelease` AAB (see `docs/play-store-release.md`)
- `npm run lint` — `expo lint` (flat `eslint.config.js`, ESLint 9 — not `.eslintrc.js`)
- `npm run format` — prettier --write
- `npm test` — jest (`jest-expo` preset). `jest.config.js` maps `immer` to its CJS build
  (`^immer$`) — `jest-expo`'s `react-native` export condition otherwise resolves it to an
  unparsable ESM build, which breaks *any* test importing a `@reduxjs/toolkit` slice. Don't remove
  that mapping.
- `npm run typecheck` — `tsc --noEmit`
- `npm run e2e:emu` — the every-run E2E tier: resets the test accounts through the JewelChat admin
  API, then runs auth, 1:1, unknown-sender, group and game cases on the Android emulator against
  XMPP bot peers (`e2e/bot/server.mjs`, `@xmpp/client` — deliberately not the app's own strophe
  code; it speaks MUC Light too), then emulator↔simulator cases. The iOS simulator only signs in
  for those; `E2E_FULL=ios` swaps the roles, `E2E_FULL=all` runs every case on both. Game
  cases set jewels and start tasks through the admin API (`e2e/bot/gameAdmin.mjs`). Live
  report: `e2e/.out/report/index.html`. Case list, order, dependencies and descriptions:
  `e2e/report/catalog.json`. `npm run e2e [-- <case id or flow>]` is the quick 1:1-only variant.
- `npm run e2e:weekly` — physical phones (Pixel, Samsung) for push, real network and keyboard, and
  a four-device smoke; run weekly or less. Setup, account pool, reset and report: `e2e/README.md`.

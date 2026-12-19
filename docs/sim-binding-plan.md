# SIM binding for JewelChat sign-up (UPI-style)

## Context
Today anyone can register any number: the server accepts OTP `888888` for everyone
(`ServerProjextX/controllers/registration.js` L70/73/116/119), and there is no proof the number belongs
to the phone. We want what Google Pay / Paytm do: the phone sends an SMS **from its own SIM** carrying a
server-issued token to our inbound number; the carrier-supplied sender number must equal the number the
user typed, otherwise registration is refused. India's DoT SIM-binding direction for messaging apps
(deadline 31 Dec 2026, scope for non-named apps unclear — get legal advice) also wants the app to stay
tied to that SIM, so we add a launch/foreground SIM check.

Decisions (from you): bind at registration **and** re-check on launch; **refuse** when the device can't
send the SMS (no OTP fallback); provider **2factor.in** (inbound support unconfirmed — see step 0).

## Flow
1. PhoneEntry (unchanged UI, `+91` + 10 digits) → `POST /sim/startBinding {phone, installId}` →
   `{bindingId, smsTo, smsBody: "JEWELCHAT <token>", expiresAt}`.
2. New `SimBindingScreen`: explains "one SMS from this phone, normal SMS charges; on dual-SIM pick the SIM
   for +91 XXXXX". If `SMS.isAvailableAsync()` is false → refuse ("JewelChat needs a phone with a SIM").
   Button → `SMS.sendSMSAsync([smsTo], smsBody)` (opens the SMS app pre-filled; no SMS permission needed;
   works on iOS too). Then poll `POST /sim/bindingStatus` every 2 s for up to 2 min.
3. Provider posts the inbound SMS to `POST /sms/inbound/:secret`. Server normalizes the sender to
   `91XXXXXXXXXX`, finds the pending binding by token: sender == claimed phone → `verified`, else `mismatch`.
4. `bindingStatus` → `verified`: server does what `registerPhoneNumber`+`verifyCode` do now (upsert
   `jcusers`, `active=true`, `initializeGame`, mint refresh token) and returns
   `{userId, active, name, domain, refreshToken}`. App then follows the existing OtpScreen tail:
   `getAccessToken` → `storeSession` → ProfileName/Referral if new or `isUnsetName`, else `completeAuth`.
   `mismatch` → "That SMS came from a different number than +91 XXXXX. Send it from that number's SIM."
   `expired` → start over.
5. One active device per account: a new verified binding rotates `jcusers.scode`, which invalidates the old
   device's refresh token and XMPP password (`controllers/mongooseim.js` `check_password`) — the old device
   hits the existing 401 → `onUnauthorized` path.

## Launch / foreground SIM check (Android)
- New local Expo module `modules/sim-state` (Kotlin, **no permissions**): `getSimState()` (present/absent),
  `getSimCarrierId()` (API 28+), `getSimOperator()` (MCC+MNC). Expo has no API for this; confirm against
  SDK 57 `expo-cellular` docs first and use it instead if it exposes these.
- At binding, store a SIM fingerprint (`carrierId|operator`) in secure-store.
- `simBindingService.checkBinding()` runs in `App.tsx`'s startup effect after `restoreSession()` and via
  `useAppState({ onForeground })` (`src/hooks/useAppState.ts`). No SIM → blocking `SimRequiredScreen`
  ("Insert the SIM for +91 XXXXX"); fingerprint changed → clear session and send to re-binding.
  Known false positive: switching the default SIM on dual-SIM phones → user just re-binds.
- iOS has no usable SIM API (CTCarrier is deprecated/placeholder): iOS binds at registration only.
  Documented gap.
- Reinstall: `installId` (random UUID) lives in secure-store **plus** a first-run marker in the app's own
  storage; if the marker is missing (fresh install, incl. iOS keychain survivors) generate a new installId
  and require binding.

## Server changes — `/Users/mayukh/Repos/ServerProjextX`
- **Migration** (knex): table `sim_bindings` (`id`, `phone` bigint, `install_id`, `token` unique,
  `status` pending|verified|mismatch|expired|consumed, `sender_msisdn`, `expires_at` (+10 min),
  `verified_at`, timestamps). Add `jcusers.bound_install_id`.
- **`controllers/simBinding.js`**: `startBinding` (reuse the phone validation from
  `registration.js` L33+: `91` + 12 chars + `libphonenumber`; crypto-random 10-char base32 token; rate-limit
  per phone and per IP), `bindingStatus` (checks `install_id`; on first `verified` read does the
  register/verify work and marks the row `consumed` so the refresh token is issued once),
  `inboundSms` (always 200; ignores unknown tokens; never trusts the body for the number).
- Extract the "create/activate user + initializeGame + mint refresh token" part of `registerPhoneNumber`/
  `verifyCode` into a shared helper both paths use. Generate `scode` with `crypto.randomBytes` instead of
  `speakeasy.totp({secret:'secret'})`, and stop logging the refresh token.
- **Provider adapter** `utils/inboundSms/` (`twoFactor.js` first): maps the provider payload to
  `{from, body, receivedAt}`. Swappable if 2factor.in can't do inbound.
- **Routes** (`routes/index.js`): `/sim/startBinding`, `/sim/bindingStatus` behind `requireAppCheck`;
  `/sms/inbound/:secret` using the existing secret-path pattern (`secretMatches()` /
  `timingSafeEqual`, 404 on mismatch, `config.inboundSmsSecret` from `INBOUND_SMS_SECRET`, no prod fallback,
  like `PUSH_PATH_SECRET`). `config.inboundSmsNumber` = the VMN returned as `smsTo`.
- **Retire OTP in production**: gate `/verifyCode` and `/resendVcode` behind `OTP_LOGIN_ENABLED`
  (true only in development, for e2e bots).
- **Test-only** route in `test_enabler_routes` (development only): `POST /test/sms/inbound {from, body}`
  that feeds `inboundSms` directly.

## App changes — this repo
- `npx expo install expo-sms` (check SDK 57 docs per AGENTS.md).
- `src/gameserver/phoneAuthApi.ts`: `startSimBinding`, `getSimBindingStatus`.
  `src/gameserver/client.ts`: add both paths to `APP_CHECK_PROTECTED_PATHS`.
- New `src/services/simBindingService.ts` (owns installId, fingerprint, `startBinding`, `pollUntilDone`,
  `checkBinding`); `authService` gets `completeSimBinding()` that reuses `storeSession` and the existing
  post-verify branching. Screens call only services (project rule).
- New screens `src/components/screens/auth/SimBindingScreen.tsx` and `SimRequiredScreen.tsx`; replace
  `Otp` with `SimBinding` in `src/navigation/AuthNavigator.tsx` / `types.ts`; `AppNavigator.tsx` shows
  `SimRequiredScreen` when `authSlice.simState !== 'ok'` (new UI-only field: `ok|simMissing|rebindRequired`).
  Delete `OtpScreen` once e2e moves over.
- testIDs: `sim-binding.send`, `.token` (hidden, holds smsBody for e2e), `.waiting`, `.error`,
  `.unavailable`; `sim-required.screen`.
- `env.simBindingTestMode` (dev/e2e builds only): skips `isAvailableAsync`/the composer and just polls, so
  emulators/simulators can bind via the test route.
- Docs: CLAUDE.md ownership table + a "SIM binding" section; `docs/play-store-release.md` (no new
  permissions; mention SMS sent by user); `e2e/README.md`.

## Step 0 (before coding the adapter)
Confirm with 2factor.in that they offer an Indian inbound long code/VMN with an HTTP webhook, its payload
shape, and whether they block spoofed/international sender IDs. If not, the adapter targets another
provider (e.g. Exotel two-way SMS); nothing else changes.

## Verification
- Server: unit tests for `startBinding` (validation, rate limit), `inboundSms` (match, mismatch,
  unknown/expired token, sender normalization `+91…`/`0…`/`91…`), `bindingStatus` (single consumption,
  wrong installId, scode rotation).
- App: `npm run typecheck`, `npm run lint`, jest for `simBindingService` (polling outcomes, fingerprint
  change → rebind, missing SIM).
- E2E: update `maestro/subflows/login.yaml`: Next → read `sim-binding.token` → `runScript` POSTs to
  `/test/sms/inbound` with `from=91${DEVICE_PHONE}`; new cases for mismatch and expiry. Bots keep the OTP API
  (dev `OTP_LOGIN_ENABLED`). Run `npm run e2e:emu`.
- Physical Android (staging, real SIM, real 2factor number): happy path; typed number ≠ SIM → refused;
  dual-SIM picking the wrong SIM → mismatch; remove SIM → `SimRequiredScreen`; swap SIM → re-bind;
  reinstall/second phone → new binding logs the first device out. iPhone: happy path via composer.

#!/usr/bin/env bash
# Cross-app cases X01–X15: the real app on the Android emulator AND the iOS
# simulator talking to each other, with bot peers filling out the group.
# Step flows from e2e/maestro/group/ run on one device at a time.
#
#   e2e/scripts/run-cross-app.sh      # normally run by run-emu-suite.sh after the per-platform suites
#   E2E_CROSS_FROM=X08 e2e/scripts/run-cross-app.sh   # only X08–X14
#   E2E_CROSS_FROM=X11 e2e/scripts/run-cross-app.sh   # only X11–X15 (stickers/GIFs, then X15)
#   E2E_CROSS_FROM=X15 e2e/scripts/run-cross-app.sh   # only X15–X16 (block/unblock and profile photos, then reactions)
#   E2E_CROSS_FROM=X16 e2e/scripts/run-cross-app.sh   # only X16 (reactions both ways)
#
# Expects both devices already signed in (run-platform.sh's B01 does that) and
# each other in their phonebooks (run-platform.sh seeds the other device too).
set -euo pipefail
cd "$(dirname "$0")/../.."
OUT="${E2E_OUT:-e2e/.out}/cross"; mkdir -p "$OUT"
REPORT_PLATFORM=cross
source e2e/scripts/lib-multi.sh
[[ -n "${E2E_RUN_ID:-}" ]] || export E2E_RUN_ID="$(node e2e/report/report.mjs start --title 'cross-app only' --suites cross-app)"

require_devices emu ios
# E2E_CROSS_FROM=X08 skips X01–X07 (X08–X10 set up their own group and
# X11–X14 open their own 1:1 chat, so each block stands alone; X01–X07 build
# on each other and run as a block).
FROM="${E2E_CROSS_FROM:-X01}"
ALL_CASES="X01 X02 X03 X04 X05 X06 X07 X08 X09 X10 X11 X12 X13 X14 X15 X16"
plan_cases $(for c in $ALL_CASES; do [[ ! "$c" < "$FROM" ]] && echo "$c"; done)
from_here() { [[ ! "$1" < "$FROM" ]]; }

# Bots: two of the emulator's (in the emulator's phonebook only) and one of the
# simulator's (in the simulator's phonebook only), so each app sees one
# member by name and the other by number.
pair_at() { IFS=',' read -ra _P <<< "$1"; echo "${_P[$2]}"; }
B1=$(pair_at "$E2E_EMU_BOTS" 0); B2=$(pair_at "$E2E_EMU_BOTS" 1); B3=$(pair_at "$E2E_IOS_BOTS" 0)
# X08–X10 also add the emulator's third bot (in its phonebook) to a group.
B4=$(pair_at "$E2E_EMU_BOTS" 2)
PORT="${E2E_CROSS_BOT_PORT:-7779}"
E2E_DEVICE_PHONE="$PHONE_EMU" E2E_BOT_PORT="$PORT" E2E_BOT_PHONES="$B1,$B2,$B3,$B4" \
  node e2e/bot/server.mjs >"$OUT/bot.log" 2>&1 &
BOT_PID=$!
trap 'kill $BOT_PID 2>/dev/null || true; airplane emu disable 2>/dev/null || true' EXIT
for _ in $(seq 1 90); do curl -sf "http://127.0.0.1:$PORT/health" >/dev/null && break; sleep 1; done
curl -sf "http://127.0.0.1:$PORT/health" >/dev/null || { echo "bot server not healthy"; tail -20 "$OUT/bot.log"; exit 1; }
bot() { # bot <route> <json> -> prints response; fails the current case on error
  local res; res=$(curl -sf -X POST "http://127.0.0.1:$PORT/$1" -H 'content-type: application/json' -d "$2") \
    || { echo "✗ bot $1 failed" >&2; case_fail "bot-$1" "$OUT/bot.log" ""; exit 1; }
  echo "$res"
}
now_ms() { perl -MTime::HiRes=time -e 'printf "%d\n", time*1000'; }
json() { node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s)[process.argv[1]]))' "$1"; }
# rnd <label>: random device-typed text (e2e/bot/content.mjs) -> $TXT, and the
# regex that finds its bubble by marker -> $PAT. Logged in the bot log. Never
# long: group/send.yaml checks the sender's bubble by its whole text, and a
# long one is collapsed there.
rnd() {
  local r; r=$(bot content "{\"runId\":\"$RUN\",\"label\":\"$1\",\"typed\":true,\"sizes\":\"fit\"}") || exit 1
  TXT=$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).msg.text)' "$r")
  PAT=$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).msg.pattern)' "$r")
}

N1=${B1%%:*}; N2=${B2%%:*}; N3=${B3%%:*}; N4=${B4%%:*}
IOS_JID=$(bot lookup "{\"phone\":\"$PHONE_IOS\"}" | json jid)
EMU_JID=$(bot lookup "{\"phone\":\"$PHONE_EMU\"}" | json jid)
RUN="$(date +%H%M%S)"
GROUP="X-$RUN"

if from_here X07; then
case_begin X01
step emu resolve-contact PHONE="$CC$PHONE_IOS"
step emu open-contact-chat PHONE="$CC$PHONE_IOS"
step emu send TEXT="$RUN hi ios"
step ios open-group GROUP="E2E Emu"
step ios expect-text TEXT="$RUN hi ios"
step ios expect-online
case_end

case_begin X02
rnd "Hi emu"; X02_PAT="$PAT"
step ios send TEXT="$TXT"
step emu expect-text TEXT="$PAT"
case_end

case_begin X03
step emu reply QUOTE="$X02_PAT" TEXT="$RUN emu reply"
step ios expect-reply TEXT="$RUN emu reply" QUOTE="$X02_PAT"
case_end

case_begin X04
ROOM=$(bot group-create "{\"bot\":\"$N1\",\"name\":\"$GROUP\",\"members\":\"device,$IOS_JID,$N2,$N3\"}" | json room)
bot group-send "{\"bot\":\"$N1\",\"room\":\"$ROOM\",\"text\":\"$RUN group hello\"}" >/dev/null
step emu open-group GROUP="$GROUP"
step emu expect-message TEXT="$RUN group hello" SENDER="E2E $(tr '[:lower:]' '[:upper:]' <<< "${N1:0:1}")${N1:1}"
step ios open-group GROUP="$GROUP"
step ios expect-message TEXT="$RUN group hello" SENDER="${B1##*:}"
step emu send TEXT="$RUN from emu"
step ios expect-message TEXT="$RUN from emu" SENDER="E2E Emu"
step ios send TEXT="$RUN from ios"
step emu expect-message TEXT="$RUN from ios" SENDER="E2E Ios"
bot wait-group-message "{\"bot\":\"$N2\",\"room\":\"$ROOM\",\"sender\":\"$IOS_JID\",\"contains\":\"$RUN from ios\",\"timeoutMs\":30000}" >/dev/null
bot group-send "{\"bot\":\"$N3\",\"room\":\"$ROOM\",\"text\":\"$RUN from bot three\"}" >/dev/null
step ios expect-message TEXT="$RUN from bot three" SENDER="E2E $(tr '[:lower:]' '[:upper:]' <<< "${N3:0:1}")${N3:1}"
step emu expect-message TEXT="$RUN from bot three" SENDER="${B3##*:}"
case_end

case_begin X05
airplane emu enable
sleep 3
rnd "While emu offline"
step ios send TEXT="$TXT"
airplane emu disable
# The app's reconnect backoff reaches 30 s (stropheClient MAX_RECONNECT_DELAY_MS)
# and expect-text waits 30 s, so give the reconnect a head start (G12 waits 60 s).
sleep 30
step emu expect-text TEXT="$PAT"
case_end

case_begin X06
step ios background
sleep 2
rnd "While ios away"
step emu send TEXT="$TXT"
step ios expect-text TEXT="$PAT"
case_end

case_begin X07
step ios forward TEXT="$RUN group hello" TARGET="E2E Emu"
step emu open-group GROUP="E2E Ios"
step emu expect-forwarded TEXT="$RUN group hello"
# The forward list only offers existing chats: in a full run the simulator's
# own direct cases leave one with this bot, but don't rely on them.
bot send "{\"bot\":\"$N3\",\"to\":\"$IOS_JID\",\"text\":\"$RUN hi from $N3\"}" >/dev/null
step ios open-group GROUP="$GROUP"
step ios forward TEXT="$RUN group hello" TARGET="E2E $(tr '[:lower:]' '[:upper:]' <<< "${N3:0:1}")${N3:1}"
bot wait-message "{\"bot\":\"$N3\",\"sender\":\"$IOS_JID\",\"contains\":\"$RUN group hello\",\"timeoutMs\":30000}" | grep -q '"forwarded":true' \
  || { echo "✗ bot $N3 didn't get a forwarded copy"; case_fail X07-bot "$OUT/bot.log" ""; exit 1; }
case_end
fi

if from_here X10; then
# ---- X08–X10: the emulator owns a group; the simulator's Group Info follows
# each change the owner makes. Members: emulator (owner), simulator, B1; then
# B2 is added, B4 is added and made owner, B2 is removed. Rows are addressed
# by JID node (the user id), the same on every device.
node_of() { bot lookup "{\"phone\":\"$1\"}" | json jid | cut -d@ -f1; }
EMU_NODE=${EMU_JID%%@*}; B2_NODE=$(node_of "${B2##*:}"); B4_NODE=$(node_of "${B4##*:}")
OWNED="XO-$RUN"

case_begin X08
for b in "$B1" "$B2" "$B4"; do step emu resolve-contact PHONE="$CC${b##*:}"; done
step emu create-group GROUP="$OWNED" M1="$CC$PHONE_IOS" M2="$CC${B1##*:}"
# The chat list hides a group until it has a message.
step emu send TEXT="$RUN owner hello"
step ios open-group GROUP="$OWNED"
step ios expect-member COUNT=3 MEMBER="$EMU_NODE" STATE=owner
# B2 is also in X03's group: only an affiliation from after this add names the new room.
ADDED_AT=$(now_ms)
step emu add-member PHONE="$CC${B2##*:}"
OWNED_ROOM=$(bot wait-affiliation "{\"bot\":\"$N2\",\"member\":\"$N2\",\"affiliation\":\"member\",\"since\":$ADDED_AT,\"timeoutMs\":30000}" | json room)
step ios expect-member COUNT=4 MEMBER="$B2_NODE" STATE=member
case_end

case_begin X09
step emu add-member PHONE="$CC${B4##*:}"
bot wait-affiliation "{\"bot\":\"$N4\",\"room\":\"$OWNED_ROOM\",\"member\":\"$N4\",\"affiliation\":\"member\",\"timeoutMs\":30000}" >/dev/null
step ios expect-member COUNT=5 MEMBER="$B4_NODE" STATE=member
step emu promote-member COUNT=5 MEMBER="$B4_NODE"
bot wait-affiliation "{\"bot\":\"$N4\",\"room\":\"$OWNED_ROOM\",\"member\":\"$N4\",\"affiliation\":\"owner\",\"timeoutMs\":30000}" >/dev/null
step ios expect-member COUNT=5 MEMBER="$B4_NODE" STATE=owner
case_end

case_begin X10
step emu remove-member BEFORE=5 COUNT=4 MEMBER="$B2_NODE"
bot wait-affiliation "{\"bot\":\"$N2\",\"room\":\"$OWNED_ROOM\",\"member\":\"$N2\",\"affiliation\":\"none\",\"timeoutMs\":30000}" >/dev/null
step ios expect-member COUNT=4 MEMBER="$B2_NODE" STATE=absent
# A removed member can't post to the room any more.
bot group-send "{\"bot\":\"$N2\",\"room\":\"$OWNED_ROOM\",\"text\":\"$RUN after removal\"}" >/dev/null
step ios expect-no-text TEXT="$RUN after removal"
step emu expect-no-text TEXT="$RUN after removal"
case_end
fi

# ---- X11–X14: stickers and GIFs in the 1:1 chat between the two apps, sent
# from the composer's emoji panel (Klipy's trending items) and forwarded back.
# Bubbles have no id the test can know, so each send starts with a run-unique
# text marker and checks look for the media below it. Each forward picks the
# only bubble of its kind below a marker: the simulator forwards the sticker
# before sending one of its own, the emulator forwards the GIF the simulator
# sent last (its own GIFs and the forwarded sticker are above that marker).
if from_here X14; then
case_begin X11
step emu resolve-contact PHONE="$CC$PHONE_IOS"
step emu open-contact-chat PHONE="$CC$PHONE_IOS"
step emu send TEXT="$RUN emu media"
step emu send-media KIND=sticker PART=sticker LABEL=Sticker FENCE="$RUN emu media"
step emu send-media KIND=gif PART=media LABEL=GIF FENCE="$RUN emu media"
step ios open-group GROUP="E2E Emu"
step ios expect-media PART=sticker LABEL=Sticker FENCE="$RUN emu media" FORWARDED=0
step ios expect-media PART=media LABEL=GIF FENCE="$RUN emu media" FORWARDED=0
case_end

case_begin X12
step ios send TEXT="$RUN ios fwd"
step ios forward-media PART=sticker LABEL=Sticker FENCE="$RUN emu media" TARGET="E2E Emu"
step ios expect-media PART=sticker LABEL=Sticker FENCE="$RUN ios fwd" FORWARDED=1
step emu expect-media PART=sticker LABEL=Sticker FENCE="$RUN ios fwd" FORWARDED=1
case_end

case_begin X13
step ios send TEXT="$RUN ios media"
step ios send-media KIND=sticker PART=sticker LABEL=Sticker FENCE="$RUN ios media"
step ios send-media KIND=gif PART=media LABEL=GIF FENCE="$RUN ios media"
step emu expect-media PART=sticker LABEL=Sticker FENCE="$RUN ios media" FORWARDED=0
step emu expect-media PART=media LABEL=GIF FENCE="$RUN ios media" FORWARDED=0
case_end

case_begin X14
step emu send TEXT="$RUN emu fwd"
step emu forward-media PART=media LABEL=GIF FENCE="$RUN ios media" TARGET="E2E Ios"
step emu expect-media PART=media LABEL=GIF FENCE="$RUN emu fwd" FORWARDED=1
step ios expect-media PART=media LABEL=GIF FENCE="$RUN emu fwd" FORWARDED=1
case_end
fi

# ---- X15: blocking cancels the presence subscription both ways, so each app
# stops showing the other's profile photo; unblocking re-subscribes, the
# simulator's app accepts (the emulator is in its phonebook), and both photos
# come back. Each app sets its own photo through its gallery picker first.
add_gallery_photo() { # add_gallery_photo <device> <seed>: a generated PNG, newest in the gallery
  local png="$OUT/x15-$1.png"
  node -e 'import("./e2e/bot/avatars.mjs").then((m) => require("fs").writeFileSync(process.argv[1], m.makeAvatarPng({ seed: Number(process.argv[2]), size: 512 })))' "$png" "$2"
  if [[ "$1" == ios ]]; then
    xcrun simctl addmedia "$DEV_IOS" "$png"
  else
    local dst="/sdcard/Pictures/jc-x15-$RUN.png"
    adb -s "$(dev_of "$1")" push "$png" "$dst" >/dev/null
    adb -s "$(dev_of "$1")" shell am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d "file://$dst" >/dev/null
  fi
}
IOS_NODE=${IOS_JID%%@*}; EMU_NODE=${EMU_JID%%@*}

if from_here X15; then
case_begin X15
add_gallery_photo emu 15001
add_gallery_photo ios 15002
step emu set-profile-photo
step ios set-profile-photo
# A chat both ways, so each chat list has a row for the other. X01 already
# made the roster subscription mutual; resolving on both sides (which also
# imports each phonebook) covers a run from X15.
step emu resolve-contact PHONE="$CC$PHONE_IOS"
step ios resolve-contact PHONE="$CC$PHONE_EMU"
step emu open-contact-chat PHONE="$CC$PHONE_IOS"
step emu send TEXT="$RUN photos"
step ios open-group GROUP="E2E Emu"
step ios expect-text TEXT="$RUN photos"
step emu expect-row-avatar NODE="$IOS_NODE" STATE=image
step ios expect-row-avatar NODE="$EMU_NODE" STATE=image
# Block on the emulator: both apps drop to initials.
step emu open-contact-chat PHONE="$CC$PHONE_IOS"
step emu block-contact
step emu expect-row-avatar NODE="$IOS_NODE" STATE=initials
step ios expect-row-avatar NODE="$EMU_NODE" STATE=initials
# Unblock from Settings: both photos come back.
step emu unblock-in-settings NODE="$IOS_NODE"
step emu expect-row-avatar NODE="$IOS_NODE" STATE=image
step ios expect-row-avatar NODE="$EMU_NODE" STATE=image
case_end
fi

# ---- X16: reactions between the two apps. Each names the message's author
# (the other app's own SQLite id would otherwise be ambiguous), so a pill
# shows on both, and joining or removing one updates the count on both.
if from_here X16; then
case_begin X16
step emu resolve-contact PHONE="$CC$PHONE_IOS"
step emu open-contact-chat PHONE="$CC$PHONE_IOS"
step emu send TEXT="$RUN react"
step ios open-group GROUP="E2E Emu"
step ios expect-text TEXT="$RUN react"
rnd "React ios"
step ios send TEXT="$TXT"
step emu expect-text TEXT="$PAT"
step emu react TEXT="$PAT" OPTION=1
step ios expect-reaction EMOJI="❤️" COUNT=1
step ios tap-reaction EMOJI="❤️"
step ios expect-reaction EMOJI="❤️" COUNT=2
step emu expect-reaction EMOJI="❤️" COUNT=2
step emu tap-reaction EMOJI="❤️"
step emu expect-reaction EMOJI="❤️" COUNT=1
step ios expect-reaction EMOJI="❤️" COUNT=1
case_end
fi
echo "✓ cross-app cases passed ($STEP steps)"

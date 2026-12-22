#!/usr/bin/env bash
# Runs the bot-driven suites on ONE virtual device: the Android emulator (emu)
# or the iOS simulator (ios). Cases come from e2e/report/catalog.json, in
# order, filtered to this platform; each one is a single Maestro flow and is
# reported to the live HTML report as it runs.
#
#   e2e/scripts/run-platform.sh emu                        # auth,direct,unknown,group,game,avatars
#   E2E_SUITES=group e2e/scripts/run-platform.sh ios
#   E2E_ONLY=D10,G01 e2e/scripts/run-platform.sh emu       # just these (+ B01 login)
#
# Normally started by run-emu-suite.sh (which resets the test accounts and
# opens the report first). Standalone it reports into the current report run,
# or starts one.
set -uo pipefail
cd "$(dirname "$0")/../.."
source e2e/scripts/lib-multi.sh

PLATFORM="${1:?usage: run-platform.sh emu|ios}"
[[ "$PLATFORM" == emu || "$PLATFORM" == ios ]] || { echo "platform must be emu or ios"; exit 2; }
SUITES="${E2E_SUITES:-auth,direct,unknown,group,game,avatars}"
OUT="${E2E_OUT:-e2e/.out}/$PLATFORM"; mkdir -p "$OUT"
DEV=$(dev_of "$PLATFORM"); PHONE=$(phone_of "$PLATFORM")
[[ -n "$DEV" ]] || { echo "no $PLATFORM device found (boot it, or set E2E_GROUP_DEVICES)"; exit 1; }

upper() { printf '%s' "$1" | tr '[:lower:]' '[:upper:]'; }
P=$(upper "$PLATFORM")
BOTS_VAR="E2E_${P}_BOTS"; STRANGERS_VAR="E2E_${P}_STRANGERS"
BOTS="${!BOTS_VAR:?set $BOTS_VAR in e2e/.env.local}"
STRANGERS="${!STRANGERS_VAR:?set $STRANGERS_VAR in e2e/.env.local}"
SIGNUP=$(lookup "$PLATFORM" "${E2E_SIGNUP_PHONES:-}"); SIGNUP2=$(lookup "$PLATFORM" "${E2E_SIGNUP2_PHONES:-}")
PORT=$([[ "$PLATFORM" == emu ]] && echo "${E2E_EMU_BOT_PORT:-7777}" || echo "${E2E_IOS_BOT_PORT:-7778}")
OTHER=$([[ "$PLATFORM" == emu ]] && echo ios || echo emu)

IFS=',' read -ra BOT_PAIRS <<< "$BOTS"
IFS=',' read -ra STRANGER_NUMS <<< "$STRANGERS"
[[ ${#BOT_PAIRS[@]} -ge 3 && ${#STRANGER_NUMS[@]} -ge 3 ]] || { echo "$BOTS_VAR needs 3 bots and $STRANGERS_VAR 3 numbers"; exit 1; }
name_of() { printf '%s' "${1%%:*}"; }
# Optional: G17's crowd (19 bots outside the phonebook), signed in on the same
# bot server. Without it G17 is skipped.
CROWD_VAR="E2E_${P}_CROWD_BOTS"; CROWD="${!CROWD_VAR:-}"
CROWD_NAMES=()
if [[ -n "$CROWD" ]]; then
  IFS=',' read -ra CROWD_PAIRS <<< "$CROWD"
  for pair in "${CROWD_PAIRS[@]}"; do CROWD_NAMES+=("$(name_of "$pair")"); done
fi
# The first CROWD_CONTACTS crowd bots go in the phonebook (G17 checks their
# names in Group Info); the rest must stay out of it (shown by number).
CROWD_CONTACTS=5
CROWD_SEED=""; CROWD_OUT_NUMS=()
if [[ ${#CROWD_NAMES[@]} -ge 19 ]]; then
  CROWD_SEED=",$(IFS=,; printf '%s' "${CROWD_PAIRS[*]:0:$CROWD_CONTACTS}")"
  for pair in "${CROWD_PAIRS[@]:$CROWD_CONTACTS}"; do CROWD_OUT_NUMS+=("${pair##*:}"); done
fi
join() { local IFS=,; printf '%s' "$*"; }
display_of() { local n; n=$(name_of "$1"); printf 'E2E %s%s' "$(upper "${n:0:1}")" "${n:1}"; }

REPORT=(node e2e/report/report.mjs)
[[ -n "${E2E_RUN_ID:-}" ]] || export E2E_RUN_ID="$("${REPORT[@]}" start --title "$PLATFORM only" --suites "$SUITES")"
record() { "${REPORT[@]}" case "$@" --platform "$PLATFORM" >/dev/null 2>&1 </dev/null || true; }

# ---- bot server: three phonebook bots + three strangers ---------------------
STRANGER_SPEC="s1:${STRANGER_NUMS[0]},s2:${STRANGER_NUMS[1]},s3:${STRANGER_NUMS[2]}"
echo "▸ [$PLATFORM] bot server on :$PORT ($BOTS + strangers${CROWD:+ + ${#CROWD_NAMES[@]} crowd bots})"
# E2E_IOS_SIM lets the grant-contacts route give the app full contacts access
# on the simulator (subflows/allow-contacts.yaml).
# Every random message the bots send or the flows type (e2e/bot/content.mjs) is
# logged to content.jsonl, and per case to <case>/content.json.
: >"$OUT/content.jsonl"
# The avatar suite's load times go to avatar-metrics.jsonl.
: >"$OUT/avatar-metrics.jsonl"
E2E_DEVICE_PHONE="$PHONE" E2E_BOT_PORT="$PORT" E2E_BOT_PHONES="$BOTS,$STRANGER_SPEC${CROWD:+,$CROWD}" \
  E2E_IOS_SIM="$([[ "$PLATFORM" == ios ]] && echo "$DEV")" E2E_CONTENT_LOG="$OUT/content.jsonl" \
  E2E_ANDROID_SERIAL="$([[ "$PLATFORM" == emu ]] && echo "$DEV")" E2E_AVATAR_LOG="$OUT/avatar-metrics.jsonl" \
  node e2e/bot/server.mjs >"$OUT/bot.log" 2>&1 &
BOT_PID=$!
# The game suite's test gift is public while enabled: switch it off however the
# run ends (game cases turn it off themselves, unless one fails mid-way).
gift_off() { [[ ",$SUITES," == *",game,"* ]] && curl -sf -X POST "http://127.0.0.1:$PORT/game-gift-off" >/dev/null 2>&1 </dev/null || true; }
trap 'gift_off; kill $BOT_PID 2>/dev/null || true; [[ "$PLATFORM" == emu ]] && adb -s "$DEV" shell cmd connectivity airplane-mode disable >/dev/null 2>&1 || true' EXIT
for _ in $(seq 1 90); do
  curl -sf "http://127.0.0.1:$PORT/health" >/dev/null && break
  kill -0 $BOT_PID 2>/dev/null || { echo "bot server died:"; tail -20 "$OUT/bot.log"; exit 1; }
  sleep 1
done
curl -sf "http://127.0.0.1:$PORT/health" >/dev/null || { echo "bot server not healthy"; tail -20 "$OUT/bot.log"; exit 1; }

# ---- phonebook: the three bots + the other virtual device (never strangers) --
echo "▸ [$PLATFORM] seeding phonebook"
SEED="$BOTS,$OTHER:$(phone_of "$OTHER")$CROWD_SEED"
if [[ "$PLATFORM" == emu ]]; then
  adb -s "$DEV" reverse tcp:8081 tcp:8081 >/dev/null
  # Strangers must never be in the phonebook: drop any contact holding one of
  # their numbers (U04 adds one every run; older suites left others behind).
  for n in "${STRANGER_NUMS[@]}" ${CROWD_OUT_NUMS[@]+"${CROWD_OUT_NUMS[@]}"}; do
    ids=$(adb -s "$DEV" shell "content query --uri content://com.android.contacts/data --projection raw_contact_id \
      --where \"mimetype='vnd.android.cursor.item/phone_v2' AND data1 LIKE '%${n}'\"" </dev/null \
      | tr -d '\r' | sed -nE 's/.*raw_contact_id=([0-9]+).*/\1/p' | sort -u)
    for id in $ids; do
      adb -s "$DEV" shell "content delete --uri content://com.android.contacts/raw_contacts --where '_id=${id}'" </dev/null >/dev/null
      echo "  removed stranger contact $n (raw_contact $id)" >>"$OUT/seed.log"
    done
  done
  ANDROID_SERIAL="$DEV" E2E_BOT_PHONES="$SEED" e2e/scripts/seed-contacts.sh >"$OUT/seed.log" 2>&1 || { cat "$OUT/seed.log"; exit 1; }
else
  VCF="$OUT/contacts.vcf"; : >"$VCF"
  # addmedia always adds a new contact, so only send numbers the simulator's
  # address book doesn't have yet (re-adding every run piled up duplicates).
  AB="$(xcrun simctl getenv "$DEV" HOME 2>/dev/null)/Library/AddressBook/AddressBook.sqlitedb"
  HAVE=$( [[ -f "$AB" ]] && sqlite3 "$AB" "select value from ABMultiValue where value like '+%';" 2>/dev/null || true)
  IFS=',' read -ra SEED_PAIRS <<< "$SEED"
  for pair in "${SEED_PAIRS[@]}"; do
    grep -qxF "+$CC${pair##*:}" <<< "$HAVE" && continue
    printf 'BEGIN:VCARD\nVERSION:3.0\nFN:%s\nTEL;TYPE=CELL:+%s%s\nEND:VCARD\n' "$(display_of "$pair")" "$CC" "${pair##*:}" >>"$VCF"
  done
  [[ -s "$VCF" ]] && xcrun simctl addmedia "$DEV" "$VCF"
fi

ENVS=(
  -e DEVICE_PHONE="$PHONE" -e BOT_URL="http://127.0.0.1:$PORT" -e CC="$CC" -e PLATFORM="$PLATFORM"
  -e SIGNUP_PHONE="$SIGNUP" -e SIGNUP2_PHONE="$SIGNUP2" -e UNKNOWN_REF="${E2E_UNKNOWN_REFERRER:-9000000089}"
  -e S1=s1 -e S2=s2 -e S3=s3
)
for i in 0 1 2; do
  n=$((i + 1)); pair="${BOT_PAIRS[$i]}"
  ENVS+=(-e "BOT$n=$(name_of "$pair")" -e "BOT${n}_NAME=$(display_of "$pair")" -e "BOT${n}_PHONE=${pair##*:}")
done
# G17: crowd01 owns the room; the other 18 join at creation; the first ten
# each post once; the last one leaves.
if [[ ${#CROWD_NAMES[@]} -ge 19 ]]; then
  ENVS+=(-e "CROWD_OWNER=${CROWD_NAMES[0]}" -e "CROWD_MEMBERS=$(join "${CROWD_NAMES[@]:1:18}")"
    -e "CROWD_ALL=$(join "${CROWD_NAMES[@]:0:19}")" -e "CROWD_SENDERS=$(join "${CROWD_NAMES[@]:0:10}")"
    -e "CROWD_LEAVER=${CROWD_NAMES[18]}" -e "CROWD_LAST_SENDER=${CROWD_NAMES[9]}")
  for i in $(seq 1 $CROWD_CONTACTS); do
    pair="${CROWD_PAIRS[$((i - 1))]}"
    ENVS+=(-e "CROWD_C$i=$(name_of "$pair")" -e "CROWD_C${i}_NAME=$(display_of "$pair")")
  done
fi

# Avatar suite (I01-I04): the first AVATAR_COUNT crowd bots get a profile
# picture; BOT1 never does (the no-picture control). The app only shows the
# photo of someone who shares their presence with it (roster subscription
# to/both). The CROWD_CONTACTS phonebook bots get there (the app subscribes,
# the bot accepts), so they must show theirs (AVATAR_BOTS); the rest are
# strangers with no subscription and must keep initials (AVATAR_STRANGERS).
AVATAR_COUNT=14
if [[ -n "$CROWD_SEED" ]]; then
  ENVS+=(-e "AVATAR_BOTS=$(join "${CROWD_NAMES[@]:0:$CROWD_CONTACTS}")"
    -e "AVATAR_STRANGERS=$(join "${CROWD_NAMES[@]:$CROWD_CONTACTS:$((AVATAR_COUNT - CROWD_CONTACTS))}")")
fi

# iOS keeps the Keychain across clearState, so a previous account would be
# restored on launch. Reset it before the flows that must start signed out.
wipe_session() { [[ "$PLATFORM" == ios ]] && xcrun simctl keychain "$DEV" reset >/dev/null 2>&1 </dev/null || true; }

# ---- cases ---------------------------------------------------------------
# id \t flow (catalog paths are relative to e2e/) \t needs \t knownIssue(0/1)
CASES=$(node -e '
  const [plat, suites, only] = process.argv.slice(1);
  const want = new Set(suites.split(","));
  const all = require("./e2e/report/catalog.json").cases;
  // E2E_ONLY also runs what each picked case needs, transitively (G15 needs
  // G06 needs G01 ...): without the case that set up its state it can only fail.
  const pick = only ? new Set(only.split(",").concat("B01")) : null;
  if (pick) {
    const needsOf = new Map(all.map((c) => [c.id, c.needs]));
    for (const id of [...pick]) for (let n = needsOf.get(id); n && !pick.has(n); n = needsOf.get(n)) pick.add(n);
  }
  for (const c of all) {
    if (!c.flow || !want.has(c.suite) || !c.platforms.includes(plat)) continue;
    if (pick && !pick.has(c.id)) continue;
    console.log([c.id, "e2e/" + c.flow, c.needs || "", c.knownIssue ? 1 : 0].join("\t"));
  }' "$PLATFORM" "$SUITES" "${E2E_ONLY:-}")

# bash 3.2 (macOS) has no associative arrays: results live in a small file.
RESULTS="$OUT/.results"; : >"$RESULTS"
result_of() { awk -v id="$1" '$1==id {s=$2} END {print s}' "$RESULTS"; }
PASS=0; FAIL=0; XFAIL=0; SKIP=0
while IFS=$'\t' read -r ID FLOW NEEDS KNOWN; do
  [[ -n "$ID" ]] || continue
  NEED_STATUS=$([[ -n "$NEEDS" ]] && result_of "$NEEDS")
  if [[ -n "$NEED_STATUS" && "$NEED_STATUS" != passed ]]; then
    echo "$ID skipped" >>"$RESULTS"; SKIP=$((SKIP + 1))
    record "$ID" --status skipped --note "needs $NEEDS, which didn't pass"
    echo "  - [$PLATFORM] $ID skipped (needs $NEEDS)"; continue
  fi
  if [[ "$ID" == I0* && ${#CROWD_NAMES[@]} -lt $AVATAR_COUNT ]]; then
    echo "$ID skipped" >>"$RESULTS"; SKIP=$((SKIP + 1))
    record "$ID" --status skipped --note "needs $AVATAR_COUNT bots in $CROWD_VAR"
    echo "  - [$PLATFORM] $ID skipped (set $CROWD_VAR)"; continue
  fi
  if [[ "$ID" == G17 && ${#CROWD_NAMES[@]} -lt 19 ]]; then
    echo "$ID skipped" >>"$RESULTS"; SKIP=$((SKIP + 1))
    record "$ID" --status skipped --note "needs 19 bots in $CROWD_VAR"
    echo "  - [$PLATFORM] $ID skipped (set $CROWD_VAR)"; continue
  fi
  # Anything after login needs B01's session; the sign-up cases need a signed-out start.
  [[ "$ID" == A10 || "$ID" == B01 ]] && wipe_session
  LOG="$OUT/$ID.log"; DIR="$OUT/$ID"
  rm -rf "$DIR"; record "$ID" --status running
  START=$(date +%s)
  # (Every command in this loop reads from /dev/null: `adb shell` would
  # otherwise swallow the rest of the case list on stdin.)
  [[ "$PLATFORM" == emu ]] && adb -s "$DEV" shell input keyevent KEYCODE_WAKEUP >/dev/null 2>&1 </dev/null
  if maestro --device "$DEV" test "${ENVS[@]}" --test-output-dir "$DIR" "$FLOW" >"$LOG" 2>&1 </dev/null; then
    STATUS=passed; NOTE=""
    [[ "$KNOWN" == 1 ]] && NOTE="known issue looks fixed — update the catalog"
  else
    if [[ "$KNOWN" == 1 ]]; then STATUS=xfail; NOTE="known issue"; else STATUS=failed; NOTE=$(grep -m1 -E "FAILED|Assertion|Error|does not exist" "$LOG" | cut -c1-160); fi
  fi
  DUR=$(( ($(date +%s) - START) * 1000 ))
  # The random messages this case used, and on a failure what kinds they were.
  mkdir -p "$DIR"
  curl -sf "http://127.0.0.1:$PORT/content-log?since=$((START * 1000))" >"$DIR/content.json" 2>/dev/null </dev/null || rm -f "$DIR/content.json"
  if [[ "$STATUS" == failed && -s "$DIR/content.json" ]]; then
    CONTENT=$(node e2e/bot/contentSummary.mjs "$DIR/content.json" 2>/dev/null </dev/null)
    [[ -n "$CONTENT" ]] && { NOTE="${NOTE:+$NOTE; }$CONTENT"; echo "    $CONTENT"; }
  fi
  SHOT=$(find "$DIR" -name '*.png' 2>/dev/null </dev/null | sort | tail -1)
  record "$ID" --status "$STATUS" --duration "$DUR" --log "$LOG" ${SHOT:+--shot "$SHOT"} ${NOTE:+--note "$NOTE"}
  echo "$ID $STATUS" >>"$RESULTS"
  case $STATUS in passed) PASS=$((PASS + 1)); m="✓";; xfail) XFAIL=$((XFAIL + 1)); m="~";; *) FAIL=$((FAIL + 1)); m="✗";; esac
  echo "  $m [$PLATFORM] $ID $STATUS ($((DUR / 1000))s)"
  # Leave the network on whatever happened inside the flow.
  [[ "$PLATFORM" == emu ]] && adb -s "$DEV" shell cmd connectivity airplane-mode disable >/dev/null 2>&1 </dev/null
done <<< "$CASES"

echo "▸ [$PLATFORM] $PASS passed, $FAIL failed, $XFAIL expected fail, $SKIP skipped"
[[ $FAIL -eq 0 ]]

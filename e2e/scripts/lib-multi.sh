# Shared by the multi-device suites (run-group-e2e.sh, run-direct-e2e.sh).
# Source it after `cd` to the repo root. Devices are named emu, ios, pixel
# and samsung; each has a test phone (E2E_GROUP_PHONES) and a device id
# (E2E_GROUP_DEVICES, or auto-detected).

# Values already in the environment win over e2e/.env.local, so one run can
# override e.g. E2E_DEVICE_PHONE without editing the file.
if [[ -f e2e/.env.local ]]; then
  _E2E_ENV_BEFORE="$(export -p)"
  set -a; source e2e/.env.local; set +a
  eval "$_E2E_ENV_BEFORE"
fi
: "${E2E_GROUP_PHONES:?set E2E_GROUP_PHONES in e2e/.env.local}"
CC="${E2E_COUNTRY_CODE:-91}"
export MAESTRO_CLI_NO_ANALYTICS=1 MAESTRO_CLI_ANALYSIS_NOTIFICATION_DISABLED=true
FLOWS="e2e/maestro/group"

command -v maestro >/dev/null || { echo "maestro not found — see e2e/README.md"; exit 1; }

lookup() { # lookup <name> <name:value,...>
  [[ -n "$2" ]] || return 0
  local pair; IFS=',' read -ra PAIRS <<< "$2"
  for pair in "${PAIRS[@]}"; do [[ "${pair%%:*}" == "$1" ]] && { echo "${pair#*:}"; return; }; done
}

# Physical Android phones, told apart by model (the rest of the adb list is
# emulators). Override with E2E_GROUP_DEVICES when the model names differ.
adb_serial_for_model() { # adb_serial_for_model <model regex>
  adb devices -l | awk -v re="$1" 'NR>1 && $2=="device" && $1 !~ /^emulator-/ && $0 ~ re {print $1; exit}'
}

PHONE_EMU=$(lookup emu "$E2E_GROUP_PHONES"); PHONE_IOS=$(lookup ios "$E2E_GROUP_PHONES")
PHONE_PIXEL=$(lookup pixel "$E2E_GROUP_PHONES"); PHONE_SAMSUNG=$(lookup samsung "$E2E_GROUP_PHONES")

DEV_EMU=$(lookup emu "${E2E_GROUP_DEVICES:-}"); DEV_IOS=$(lookup ios "${E2E_GROUP_DEVICES:-}")
DEV_PIXEL=$(lookup pixel "${E2E_GROUP_DEVICES:-}"); DEV_SAMSUNG=$(lookup samsung "${E2E_GROUP_DEVICES:-}")
: "${DEV_EMU:=$(adb devices | awk '/^emulator-[0-9]+\tdevice/{print $1; exit}')}"
: "${DEV_PIXEL:=$(adb_serial_for_model 'model:Pixel')}"
: "${DEV_SAMSUNG:=$(adb_serial_for_model 'model:SM_')}"
: "${DEV_IOS:=$(xcrun simctl list devices booted | sed -nE 's/.*\(([0-9A-F-]{36})\) \(Booted\).*/\1/p' | head -1)}"

require_devices() { # require_devices emu ios pixel samsung
  local who dev phone
  for who in "$@"; do
    dev=$(dev_of "$who"); phone=$(phone_of "$who")
    [[ -n "$dev" ]] || { echo "no device for $who (attach it, or set E2E_GROUP_DEVICES)"; exit 1; }
    [[ -n "$phone" ]] || { echo "E2E_GROUP_PHONES has no number for $who"; exit 1; }
    echo "▸ $who: $dev (+$CC$phone)"
  done
  # Metro must be reachable from the Android devices (the simulator uses localhost).
  curl -sf http://127.0.0.1:8081/status >/dev/null || { echo "Metro isn't running on :8081 (npx expo start)"; exit 1; }
  for who in "$@"; do
    [[ "$who" == ios ]] || adb -s "$(dev_of "$who")" reverse tcp:8081 tcp:8081 >/dev/null
  done
  [[ " $* " == *" emu "* ]] && warn_software_gpu "$(dev_of emu)"
  [[ " $* " == *" ios "* ]] && ios_plain_keyboard "$(dev_of ios)"
  return 0
}

# The simulator's keyboard with autocorrect, predictions and smart punctuation
# off. With them on, the first tap after typing went to the keyboard (it
# committed a correction) instead of the send button, and could drop a
# trailing "." from the message (X02). SpringBoard restarts, which also
# relaunches the app, only when a setting actually changed (first run).
ios_plain_keyboard() { # ios_plain_keyboard <simulator udid>
  local udid="$1" k changed=""
  for k in KeyboardAutocorrection KeyboardPrediction KeyboardAutocapitalization KeyboardCheckSpelling \
           KeyboardShowPredictionBar KeyboardInlinePrediction SmartQuotesEnabled SmartDashesEnabled KeyboardPeriodShortcut; do
    if [[ "$(xcrun simctl spawn "$udid" defaults read com.apple.Preferences "$k" 2>/dev/null </dev/null)" != 0 ]]; then
      xcrun simctl spawn "$udid" defaults write com.apple.Preferences "$k" -bool NO </dev/null; changed=1
    fi
  done
  if [[ -n "$changed" ]]; then
    echo "▸ $udid: keyboard autocorrect/predictions turned off (restarting SpringBoard)"
    xcrun simctl spawn "$udid" launchctl stop com.apple.SpringBoard </dev/null 2>/dev/null || true
    sleep 8
  fi
}

# An emulator started without a host GPU renders with SwiftShader (software).
# The app then draws an animated GIF at ~4 fps, and every Maestro command on a
# screen with one waits 10–30 s for the view hierarchy (X14 timed out on it).
warn_software_gpu() { # warn_software_gpu <emulator serial>
  if adb -s "$1" shell dumpsys SurfaceFlinger 2>/dev/null </dev/null | grep -q 'GLES:.*SwiftShader'; then
    echo "⚠ $1 renders with SwiftShader (software GPU): GIF screens will be very slow and may time out."
    echo "  Restart it with the host GPU: emulator -avd <name> -no-boot-anim -gpu host (see e2e/README.md)."
  fi
}

dev_of() { case "$1" in emu) echo "$DEV_EMU";; ios) echo "$DEV_IOS";; pixel) echo "$DEV_PIXEL";; samsung) echo "$DEV_SAMSUNG";; esac; }
phone_of() { case "$1" in emu) echo "$PHONE_EMU";; ios) echo "$PHONE_IOS";; pixel) echo "$PHONE_PIXEL";; samsung) echo "$PHONE_SAMSUNG";; esac; }

# ---- running a flow ---------------------------------------------------------
# maestro_run <device id> <output dir> <log file> <flow.yaml> [-e K=V ...]
# Runs one flow in a Maestro session that stays open for the whole script
# (e2e/scripts/maestro-session.mjs around `maestro mcp`): a fresh
# `maestro test` per flow spent 13–30 s (emulator) / 9–21 s (simulator)
# reconnecting before every flow. Started on first use, one per script (its
# `$$`), and it exits with the script. Screenshots go to <output dir>; on a
# failure also failure.jpg and failure-hierarchy.txt.
# E2E_MAESTRO=cli runs `maestro test` per flow instead (Maestro's full
# per-command log in <output dir>, for debugging one flow).
MAESTRO_SESSION_PORT_FILE=""
maestro_session_start() {
  local dir="${OUT:-${E2E_OUT:-e2e/.out}}/.maestro-session"
  mkdir -p "$dir"
  MAESTRO_SESSION_PORT_FILE="$dir/port.$$"
  rm -f "$MAESTRO_SESSION_PORT_FILE"
  node e2e/scripts/maestro-session.mjs serve --port-file "$MAESTRO_SESSION_PORT_FILE" \
    --workdir "$dir/work.$$" --parent $$ >"$dir/session.$$.log" 2>&1 </dev/null &
  local _
  for _ in $(seq 1 50); do [[ -s "$MAESTRO_SESSION_PORT_FILE" ]] && return 0; sleep 0.2; done
  echo "maestro-session didn't start — see $dir/session.$$.log"; exit 1
}
maestro_run() {
  local dev="$1" out="$2" log="$3" flow="$4"; shift 4
  # Every flow learns its device and the script's bot server, so
  # subflows/paste-text.yaml can have the bot put text on this device's
  # clipboard (a flow's own -e BOT_URL, passed after these, wins).
  set -- -e DEVICE_ID="$dev" ${PORT:+-e BOT_URL="http://127.0.0.1:$PORT"} "$@"
  if [[ "${E2E_MAESTRO:-session}" == cli ]]; then
    maestro --device "$dev" test --no-reinstall-driver "$@" --test-output-dir "$out" "$flow" >"$log" 2>&1 </dev/null
    return
  fi
  [[ -n "$MAESTRO_SESSION_PORT_FILE" && -s "$MAESTRO_SESSION_PORT_FILE" ]] || maestro_session_start
  node e2e/scripts/maestro-session.mjs run --port-file "$MAESTRO_SESSION_PORT_FILE" \
    --device "$dev" --out "$out" "$@" "$flow" >"$log" 2>&1 </dev/null
}

STEP=0
step() { # step <device> <flow> [KEY=VALUE ...]
  local who="$1" flow="$2"; shift 2
  local dev; dev=$(dev_of "$who")
  local args=(); for kv in "$@"; do args+=(-e "$kv"); done
  # A phone whose screen timed out between steps can't be driven: wake it.
  [[ "$who" == ios ]] || adb -s "$dev" shell input keyevent KEYCODE_WAKEUP >/dev/null 2>&1 || true
  STEP=$((STEP + 1))
  local label; label=$(printf '%02d-%s-%s' "$STEP" "$who" "$flow")
  echo "▸ [$who] $flow $*"
  local t0=$SECONDS
  if maestro_run "$dev" "$OUT/$label" "$OUT/$label.log" "$FLOWS/$flow.yaml" ${args[@]+"${args[@]}"}; then
    echo "  ($((SECONDS - t0))s)"
  else
    echo "✗ step $label failed — see $OUT/$label.log and $OUT/$label/"; tail -20 "$OUT/$label.log"
    case_fail "$label" "$OUT/$label.log" "$OUT/$label"
    exit 1
  fi
}

# ---- report cases (e2e/report/report.mjs) ---------------------------------
# A script lists its cases up front with plan_cases, wraps each scenario in
# case_begin/case_end, and a failing step marks the current case failed and
# every case not reached yet as skipped (later scenarios build on earlier ones).
REPORT_PLATFORM="${REPORT_PLATFORM:-cross}"
PLANNED=(); CASE_ID=""; CASE_START=0; DONE_CASES=" "
_record() { node e2e/report/report.mjs case "$@" --platform "$REPORT_PLATFORM" >/dev/null 2>&1 || true; }
plan_cases() { PLANNED=("$@"); }
case_begin() { CASE_ID="$1"; CASE_START=$(date +%s); echo "━━ $CASE_ID"; _record "$CASE_ID" --status running; }
case_end() {
  _record "$CASE_ID" --status passed --duration $(( ($(date +%s) - CASE_START) * 1000 ))
  DONE_CASES="$DONE_CASES$CASE_ID "; echo "  ✓ $CASE_ID"; CASE_ID=""
}
# The screen a failed flow ended on (maestro-session's failure.jpg), else the
# flow's last screenshot.
last_shot() { # last_shot <maestro output dir>
  [[ -n "$1" && -f "$1/failure.jpg" ]] && { echo "$1/failure.jpg"; return; }
  [[ -n "$1" ]] && find "$1" -name '*.png' 2>/dev/null </dev/null | sort | tail -1
}
case_fail() { # case_fail <step label> <log> <maestro output dir>
  [[ -n "$CASE_ID" ]] || return 0
  local shot; shot=$(last_shot "$3")
  _record "$CASE_ID" --status failed --duration $(( ($(date +%s) - CASE_START) * 1000 )) \
    --log "$2" ${shot:+--shot "$shot"} --note "step $1 failed"
  DONE_CASES="$DONE_CASES$CASE_ID "
  local id; for id in ${PLANNED[@]+"${PLANNED[@]}"}; do
    [[ "$DONE_CASES" == *" $id "* ]] || _record "$id" --status skipped --note "an earlier case ($CASE_ID) failed"
  done
}

airplane() { # airplane <device name> enable|disable  (Android only)
  adb -s "$(dev_of "$1")" shell cmd connectivity airplane-mode "$2"
}

background() { # background <device name>  (Android only): Home key, app goes to background
  adb -s "$(dev_of "$1")" shell input keyevent KEYCODE_HOME
}

# Display name the emulator's phonebook has for a number (seed-contacts.sh
# keeps an existing name, e.g. "E2E Alice" from the bot suite).
emu_contact_name() {
  adb -s "$DEV_EMU" shell "content query --uri content://com.android.contacts/phone_lookup/+${CC}$1 --projection display_name" \
    | tr -d '\r' | sed -nE 's/.*display_name=([^,]*).*$/\1/p' | head -1
}

# Phonebook entries: the emulator and the simulator get the other devices.
# Never the physical phones: their default contacts account is the owner's
# own (Google/Samsung) account, so test contacts would sync into their real
# address book. They only receive first, so they don't need contacts; sender
# labels there come from the game server (identityService).
seed_phonebooks() {
  local others=() who
  for who in ios pixel samsung; do others+=("$who:$(phone_of "$who")"); done
  ANDROID_SERIAL="$DEV_EMU" E2E_BOT_PHONES="$(IFS=,; echo "${others[*]}")" e2e/scripts/seed-contacts.sh
  local vcf="$OUT/ios-contacts.vcf"; : >"$vcf"
  for who in emu pixel samsung; do
    local name; name="E2E $(printf '%s' "${who:0:1}" | tr '[:lower:]' '[:upper:]')${who:1}"
    printf 'BEGIN:VCARD\nVERSION:3.0\nFN:%s\nTEL;TYPE=CELL:+%s%s\nEND:VCARD\n' "$name" "$CC" "$(phone_of "$who")" >>"$vcf"
  done
  xcrun simctl addmedia "$DEV_IOS" "$vcf"
}

# Keeps physical phones' screens on during a run without changing any setting:
# every 15 s, a no-op key event (KEYCODE_UNKNOWN) counts as user activity and
# resets the screen timeout, so a phone that waits through other devices'
# steps doesn't lock. Call once; stopped by stop_keep_awake (or on exit).
KEEP_AWAKE_PID=""
start_keep_awake() { # start_keep_awake <device name>...
  local serials=() who
  for who in "$@"; do serials+=("$(dev_of "$who")"); done
  ( while true; do
      for s in "${serials[@]}"; do adb -s "$s" shell input keyevent KEYCODE_UNKNOWN >/dev/null 2>&1 || true; done
      sleep 15
    done ) &
  KEEP_AWAKE_PID=$!
}
stop_keep_awake() { [[ -n "$KEEP_AWAKE_PID" ]] && kill "$KEEP_AWAKE_PID" 2>/dev/null || true; }

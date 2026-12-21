#!/usr/bin/env bash
# Every-run E2E tier: the Android emulator and the iOS simulator, each with
# its own bot peers, then the two apps together. No physical phones.
#
#   npm run e2e:emu                                   # every suite on Android, cross-app on both
#   E2E_FULL=ios npm run e2e:emu                      # every suite on iOS, cross-app on both
#   E2E_FULL=all npm run e2e:emu                      # every suite on both, then cross-app
#   E2E_PLATFORMS=emu npm run e2e:emu                 # Android emulator only
#   E2E_SUITES=group,cross-app npm run e2e:emu        # some suites
#   E2E_ONLY=A01,D10,G01 E2E_PLATFORMS=emu npm run e2e:emu
#   E2E_NO_RESET=1 npm run e2e:emu                    # skip the account reset (iterating locally)
#
# 1. Resets every test account through the JewelChat admin API (fresh sign-up
#    state, no leftover chats, rosters or groups).
# 2. Opens the live report: e2e/.out/report/index.html (refreshes itself).
# 3. Runs run-platform.sh for emu and ios in parallel (auth, 1:1, unknown
#    senders, groups — all against bots — and the game, controlled through
#    the admin API). Only the E2E_FULL platform (emu by default; ios, or all
#    for both) runs every case. The other one only signs in (B01, which also
#    seeds its phonebook) for the cross-app cases, and its other cases are
#    reported as skipped. A run with one platform in E2E_PLATFORMS runs every
#    case there.
# 4. Runs run-cross-app.sh (emulator <-> simulator) when both platforms ran.
set -uo pipefail
cd "$(dirname "$0")/../.."
source e2e/scripts/lib-multi.sh

SUITES="${E2E_SUITES:-auth,direct,unknown,group,game,avatars,cross-app}"
PLATFORMS="${E2E_PLATFORMS:-emu,ios}"
export E2E_OUT="${E2E_OUT:-e2e/.out/emu-suite}"; mkdir -p "$E2E_OUT"

curl -sf http://127.0.0.1:8081/status >/dev/null || { echo "Metro isn't running on :8081 (npx expo start)"; exit 1; }
for p in ${PLATFORMS//,/ }; do
  [[ -n "$(dev_of "$p")" ]] || { echo "no $p device: boot the emulator/simulator (or set E2E_GROUP_DEVICES)"; exit 1; }
done

if [[ -z "${E2E_NO_RESET:-}" ]]; then
  echo "▸ resetting test accounts (JewelChat admin)"
  node e2e/scripts/reset-accounts.mjs || { echo "✗ account reset failed — fix it, or rerun with E2E_NO_RESET=1"; exit 1; }
fi

export E2E_RUN_ID
E2E_RUN_ID="$(node e2e/report/report.mjs start --title "Emulator tier ($PLATFORMS)" --suites "$SUITES")"
REPORT_HTML="$PWD/e2e/.out/report/index.html"
# One message-content seed for every bot server in this run (e2e/bot/content.mjs):
# rerun with the same E2E_CONTENT_SEED to get the same random messages back.
export E2E_CONTENT_SEED="${E2E_CONTENT_SEED:-$(node -e 'console.log(1 + Math.floor(Math.random() * 4294967294))')}"
echo "▸ message content seed: $E2E_CONTENT_SEED (replay with E2E_CONTENT_SEED=$E2E_CONTENT_SEED)"
echo "▸ live report: file://$REPORT_HTML"
[[ -n "${E2E_OPEN_REPORT:-}" ]] && open "$REPORT_HTML"

PLATFORM_SUITES=$(echo "$SUITES" | tr ',' '\n' | grep -v '^cross-app$' | paste -sd, -)
# Only the E2E_FULL platform runs every case; the other just signs in for cross-app.
FULL="${E2E_FULL:-emu}"
[[ "$FULL" == emu || "$FULL" == ios || "$FULL" == all ]] || { echo "E2E_FULL must be emu, ios or all"; exit 2; }
[[ ",$PLATFORMS," == *",emu,"* && ",$PLATFORMS," == *",ios,"* ]] || FULL=all
WANT_CROSS=$([[ ",$SUITES," == *",cross-app,"* ]] && echo 1)
is_full() { [[ "$FULL" == all || "$FULL" == "$1" ]]; }
for p in ${PLATFORMS//,/ }; do
  is_full "$p" || [[ -z "$PLATFORM_SUITES" ]] && continue
  # Every case of these suites on $p except the sign-in the cross-app cases need.
  node -e '
    const [plat, suites, keep] = process.argv.slice(1);
    const want = new Set(suites.split(","));
    for (const c of require("./e2e/report/catalog.json").cases)
      if (c.flow && want.has(c.suite) && c.platforms.includes(plat) && c.id !== keep) console.log(c.id);
  ' "$p" "$PLATFORM_SUITES" "$([[ -n "$WANT_CROSS" ]] && echo B01)" | while read -r id; do
    node e2e/report/report.mjs case "$id" --platform "$p" --status skipped --note "$p runs only cross-app (E2E_FULL=$p or all to run it)" >/dev/null
  done
done

PIDS=(); FAILED=0
for p in ${PLATFORMS//,/ }; do
  if is_full "$p"; then
    [[ -n "$PLATFORM_SUITES" ]] || continue
    run_suites="$PLATFORM_SUITES" only="${E2E_ONLY:-}"
  else
    # Sign in and seed the phonebook for run-cross-app.sh, nothing else.
    [[ -n "$WANT_CROSS" ]] || continue
    run_suites=direct only=B01
  fi
  ( E2E_SUITES="$run_suites" E2E_ONLY="$only" e2e/scripts/run-platform.sh "$p" 2>&1 | while IFS= read -r line; do echo "[$p] $line"; done ) &
  PIDS+=($!)
done
for pid in ${PIDS[@]+"${PIDS[@]}"}; do wait "$pid" || FAILED=1; done

if [[ ",$SUITES," == *",cross-app,"* ]]; then
  signed_in() { grep -q '^B01 passed$' "$E2E_OUT/$1/.results" 2>/dev/null; }
  if [[ ",$PLATFORMS," == *",emu,"* && ",$PLATFORMS," == *",ios,"* ]] && ! { signed_in emu && signed_in ios; }; then
    echo "▸ cross-app skipped (B01 sign-in didn't pass on both platforms)"
    for id in X01 X02 X03 X04 X05 X06 X07 X08 X09 X10; do
      node e2e/report/report.mjs case "$id" --platform cross --status skipped --note "needs B01 on both platforms" >/dev/null
    done
  elif [[ ",$PLATFORMS," == *",emu,"* && ",$PLATFORMS," == *",ios,"* ]]; then
    echo "▸ cross-app (emulator <-> simulator)"
    e2e/scripts/run-cross-app.sh || FAILED=1
  else
    echo "▸ cross-app skipped (needs both emu and ios)"
    for id in X01 X02 X03 X04 X05 X06 X07 X08 X09 X10; do
      node e2e/report/report.mjs case "$id" --platform cross --status skipped --note "needs both platforms" >/dev/null
    done
  fi
fi

node e2e/report/report.mjs end >/dev/null
SUMMARY=$(node e2e/report/report.mjs status); STATUS_RC=$?
echo "▸ $SUMMARY"
echo "▸ report: file://$REPORT_HTML"
[[ $FAILED -eq 0 && $STATUS_RC -eq 0 ]]

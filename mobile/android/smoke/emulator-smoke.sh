#!/usr/bin/env bash
# Smoke test of the Android test app on an emulator (the "android-emulator" job of
# .github/workflows/mobile.yml). It is the only time the app is seen running before a real phone:
# install, launch, the site on screen and what runs inside it, a politique-ci.com link, the connection
# lost and back (the site must return by itself), a text shared from another app, the share
# sheet's choice between the feed and chats, back on the first screen, back closing a sheet
# without a reload, dark mode (and the no connection screen at night), bigger text, turned sideways, killed in the background for
# lack of memory, the page's own process ended, how Android saw the app's processes end, and what
# the app declares to Android.
#
# usage: emulator-smoke.sh <app-debug.apk> <output folder> [<its test apk>]
# The test apk (src/androidTest) runs the video effects of calls on the phone's graphics chip, and
# draws the widgets and the share sheet at the sizes phones give them (LayoutsTest).
# Everything it sees goes to the output folder (screenshots, device log, dumps), kept as the
# run's artifact. It fails on a crash, an ANR, an app that does not start, or a page that is not
# the site.
set -u
APK="$1"
OUT="$2"
# Kept by name: "set --" further down reuses the positional ones.
TEST_APK="${3:-}"
PKG=com.politiqueci.app
mkdir -p "$OUT"
# aapt2 from the runner's Android SDK, when there is one.
BT=$(ls -d "${ANDROID_HOME:-/nonexistent}"/build-tools/* 2>/dev/null | sort -V | tail -1)
[ -n "$BT" ] && PATH="$PATH:$BT"
FAILS=0
note() { echo "$*" | tee -a "$OUT/summary.txt"; }
fail() { note "FAIL: $*"; FAILS=$((FAILS + 1)); }
shot() { adb exec-out screencap -p > "$OUT/$1.png" 2>/dev/null || true; }
pid() { adb shell pidof "$PKG" 2>/dev/null | tr -d '\r'; }
# Whether one of the app's screens is the one in front (Android 10+ topResumedActivity, older mResumedActivity).
# Whether the on-screen keyboard is up (input method service; older and newer Android spell it differently).
ime_shown() { adb shell dumpsys input_method 2>/dev/null | tr -d '\r' | grep -qE "mInputShown=true|isInputViewShown=true|mIsInputViewShown=true|inputShown=true"; }
# What has Android's focus (the window a key goes to), written next to a failure that involves back.
focus() { adb shell dumpsys window 2>/dev/null | tr -d '\r' | grep -m1 -E "mCurrentFocus" | sed 's/^ *//'; }
front() { adb shell dumpsys activity activities 2>/dev/null | tr -d '\r' | grep -m1 -E "topResumedActivity|mResumedActivity" | grep -q "$PKG/"; }
# Another app's "isn't responding" dialog (the emulator's launcher on a slow runner, pixel runs of
# 2026-12-19/20) takes the focus and swallows every key, whatever the app does. Close that app so
# Android removes its dialog; never this app (its own ANRs must stay visible and fail the run).
clear_foreign_anr() {
  local f other
  f=$(focus)
  case "$f" in
    *"Application Not Responding: $PKG"*) return ;;
    *"Application Not Responding: "*)
      other=$(echo "$f" | sed -E 's/.*Application Not Responding: ([A-Za-z0-9._]+).*/\1/')
      note "  (closed $other: its 'not responding' dialog had the focus)"
      adb shell am force-stop "$other" >/dev/null 2>&1 || true
      sleep 2 ;;
  esac
}
# The back key, as a finger's back gesture sends it, once no other app's dialog stands in front.
back() { clear_foreign_anr; adb shell input keyevent KEYCODE_BACK; }

# What the page in the web view shows: the debug build allows Chrome's remote debugging, which
# lists the page's address and title.
page() {
  local p
  p=$(pid)
  [ -z "$p" ] && { echo "{}"; return; }
  adb forward --remove-all >/dev/null 2>&1
  adb forward tcp:9222 "localabstract:webview_devtools_remote_$p" >/dev/null 2>&1 || { echo "{}"; return; }
  local raw
  raw=$(curl -s --max-time 5 http://127.0.0.1:9222/json) || { echo "{}"; return; }
  # Only the screens ("page" targets): the site's service worker (sw.js) is a target of its own,
  # and a check that reads the first "url" or greps for the site's address must not stop on it.
  if command -v node >/dev/null; then
    printf '%s' "$raw" | node -e 'let s="";process.stdin.on("data",(d)=>s+=d).on("end",()=>{let a;try{a=JSON.parse(s)}catch{process.stdout.write(s);return}process.stdout.write(JSON.stringify(Array.isArray(a)?a.filter((t)=>t.type==="page"):a,null,2))})'
  else
    printf '%s' "$raw"
  fi
}

# Whether the phone's own default connection reaches the internet (Android "validated" it). The
# emulator answers no ping (no ICMP through its virtual router), so Android's own check is asked.
net_ok() { adb shell dumpsys connectivity 2>/dev/null | tr -d '\r' | grep -qE "NetworkAgentInfo.*Capabilities: [A-Z_&]*VALIDATED"; }

# Waits until the page's address contains $1 (up to $2 seconds). Prints the last answer.
wait_page() {
  local want="$1" limit="$2" i json=""
  for i in $(seq 1 "$limit"); do
    json=$(page)
    if echo "$json" | grep -qE "\"url\": *\"[^\"]*$want"; then echo "$json"; return 0; fi
    sleep 1
  done
  echo "$json"
  return 1
}

adb logcat -c
adb logcat -b crash -c 2>/dev/null || true
# The screen stays on: a page whose screen went dark is "hidden" and stops trying to reconnect,
# which is what a phone does too, but not what is being tested here.
adb shell svc power stayon true >/dev/null 2>&1 || true
adb shell input keyevent KEYCODE_WAKEUP >/dev/null 2>&1 || true
adb shell settings put global window_animation_scale 0
adb shell settings put global transition_animation_scale 0
adb shell settings put global animator_duration_scale 0
# A slow CI runner can make Android's OWN launcher stop responding; its "isn't responding" dialog
# then takes the focus and swallows every back press (pixel run of 2026-12-20). Test labs hide those
# dialogs the same way. The app's own ANRs are still caught below (logcat "ANR in" and exit-info).
adb shell settings put global hide_error_dialogs 1 >/dev/null 2>&1 || true

note "== Device"
note "$(adb shell getprop ro.build.version.release | tr -d '\r') (API $(adb shell getprop ro.build.version.sdk | tr -d '\r')), $(adb shell wm size | tr -d '\r'), $(adb shell wm density | tr -d '\r' | head -1)"
# The web view the phone came with: on a phone that never updates it (no Play Store updates, no
# data to spare), the site runs in this engine and no newer one.
adb shell dumpsys webviewupdate > "$OUT/webview.txt" 2>&1 || true
note "web view: $(grep -m1 -E 'Current WebView package' "$OUT/webview.txt" | sed 's/.*Current WebView package *//' | tr -d '\r')"

adb shell dumpsys connectivity > "$OUT/connectivity-start.txt" 2>&1 || true
note "connection validated at start: $(net_ok && echo yes || echo no) ($(grep -c NetworkAgentInfo "$OUT/connectivity-start.txt") network line(s))"

note "== Install"
adb install -r -g "$APK" > "$OUT/install.txt" 2>&1 || fail "install: $(tail -1 "$OUT/install.txt")"
# What the APK asks of the phone (compare with the Play Console answers in the project files).
if command -v aapt2 >/dev/null; then aapt2 dump permissions "$APK" > "$OUT/permissions.txt" 2>&1; fi
adb shell dumpsys package "$PKG" > "$OUT/package.txt"
note "versionName $(grep -m1 versionName "$OUT/package.txt" | sed 's/.*versionName=//') targetSdk $(grep -m1 -o 'targetSdk=[0-9]*' "$OUT/package.txt")"

note "== Cold start"
START=$(adb shell am start -W -n "$PKG/.MainActivity" 2>&1 | tr -d '\r')
echo "$START" > "$OUT/start.txt"
note "$(echo "$START" | grep -E 'Status|TotalTime|WaitTime' | tr '\n' ' ')"
if ! echo "$START" | grep -q "Status: ok"; then
  # "am start -W" stops waiting after about 10 s. On a busy runner the first launch (WebView set-up,
  # compiling the app) can pass that while the app does start (pixel run 2026-12-22: timeout at
  # 11.7 s, site on screen right after). Started = the app is the resumed activity within 20 s.
  STARTED=""
  for _ in $(seq 1 20); do
    if front && [ -n "$(pid)" ]; then STARTED=1; break; fi
    sleep 1
  done
  if [ -n "$STARTED" ]; then note "slow start: am start timed out, but the app was on screen soon after"
  else fail "the app did not start"; fi
fi
sleep 3
shot 01-launch
# On a freshly booted emulator the network can come up after the app: then the "no connection"
# page shows first and must bring the site back by itself (mobile/www/offline.html, and the app
# itself when Android says the connection works again: Reconnect.java). The site must be back at
# most 45 s after the phone's connection is validated. A runner whose emulator has no connection for
# minutes is told apart from an app that does not come back: it fails either way, with the reason.
T0=$(date +%s)
NET_UP=""
JSON=""
SITE=""
while :; do
  NOW=$(( $(date +%s) - T0 ))
  JSON=$(page)
  if echo "$JSON" | grep -q '"url": *"[^"]*www.politique-ci.com'; then SITE=$NOW; break; fi
  if [ -z "$NET_UP" ] && [ $((NOW % 5)) -lt 2 ] && net_ok; then
    NET_UP=$NOW
    note "network works after $NET_UP s (page: $(echo "$JSON" | grep -m1 '"url"' | tr -d ' ,'))"
  fi
  if [ -n "$NET_UP" ] && [ $((NOW - NET_UP)) -gt 45 ]; then
    fail "the site did not come back within 45 s of the phone's connection working (still on: $(echo "$JSON" | grep -m1 '"url"' | tr -d ' ,'))"
    break
  fi
  if [ "$NOW" -gt 240 ]; then
    fail "the emulator had no working connection for 240 s (runner problem, not the app; still on: $(echo "$JSON" | grep -m1 '"url"' | tr -d ' ,'))"
    break
  fi
  sleep 1
done
if [ -z "$SITE" ]; then
  # What the web view, the offline page and the phone did, in the job's log (artifacts are not always readable).
  note "screen: $(adb shell dumpsys power | tr -d '\r' | grep -m1 -oE 'mWakefulness=[A-Za-z]+')"
  adb logcat -d | grep -vE "StrictMode|Cronet" | grep -iE "chromium|LoadGuard|PolitiqueReconnect|net::ERR|offline|Capacitor" | tail -25 | tee -a "$OUT/summary.txt"
fi
note "site on screen after ${SITE:-never} s"
echo "$JSON" > "$OUT/page-launch.json"
note "page: $(echo "$JSON" | grep -m1 '"url"' | tr -d ' ,')"
sleep 6
shot 02-site
[ -n "$(pid)" ] || fail "the app stopped after launch"

note "== Inside the page"
# The site's view of the app (user agent, bridge, back gesture), the page's width, and that
# Capacitor's file route hands the page none of the phone's files (page-checks.mjs).
page > "$OUT/page-devtools.json"
if command -v node >/dev/null; then
  node "$(dirname "$0")/page-checks.mjs" "$OUT/page-devtools.json" reload > "$OUT/page-checks.txt" 2>&1
  cat "$OUT/page-checks.txt" | tee -a "$OUT/summary.txt"
  grep -q "^FAIL" "$OUT/page-checks.txt" && fail "inside the page: $(grep -c '^FAIL' "$OUT/page-checks.txt") check(s)"
else
  note "(no node on this machine: page checks skipped)"
fi

note "== Link https://www.politique-ci.com/explorer"
adb shell am start -W -a android.intent.action.VIEW -d "https://www.politique-ci.com/explorer" "$PKG" > "$OUT/link.txt" 2>&1
# A visitor is sent to /rejoindre?next=/explorer: the link reached the app either way.
if ! JSON=$(wait_page "explorer" 30); then
  fail "the link did not open /explorer in the app"
  # Why, in the job's log: what Android answered, which screens take such a link, what the app and
  # the page logged.
  sed 's/^/  am: /' "$OUT/link.txt" | tee -a "$OUT/summary.txt"
  adb shell cmd package query-activities --brief -a android.intent.action.VIEW -c android.intent.category.BROWSABLE -d "https://www.politique-ci.com/explorer" 2>&1 | tr -d '\r' | sed 's/^/  takes it: /' | head -8 | tee -a "$OUT/summary.txt"
  adb logcat -d | tr -d '\r' | grep -iE "ActivityTaskManager.*(START|politique)|Capacitor|appUrlOpen|chromium|PolitiqueBack|LoadGuard" | tail -25 | sed 's/^/  log: /' | tee -a "$OUT/summary.txt"
fi
# The same page handed to the app's own screen by name, as notifications, widgets and app
# shortcuts do (Shared.open): no link resolution by Android, only the app and the page.
adb shell am start -W -a android.intent.action.VIEW -d "https://www.politique-ci.com/explorer?from=app" -n "$PKG/.MainActivity" > "$OUT/link-direct.txt" 2>&1
if JSON=$(wait_page "from" 30); then
  note "link handed to the app's screen by name: ok ($(echo "$JSON" | grep -m1 '"url"' | tr -d ' ,'))"
else
  fail "a page handed to the app's screen by name (as a notification tap does) did not open"
  sed 's/^/  am: /' "$OUT/link-direct.txt" | tee -a "$OUT/summary.txt"
fi
note "page: $(echo "$JSON" | grep -m1 '"url"' | tr -d ' ,')"
sleep 3
shot 03-link-explorer

note "== Connection lost, then back"
# What a member on a 3G link lives every day: the connection drops while they open something, the
# "no connection" screen shows, and the page must come back by itself once the connection returns
# (Reconnect.java and mobile/www/offline.html), without a tap.
adb shell svc wifi disable > /dev/null 2>&1 || true
adb shell svc data disable > /dev/null 2>&1 || true
CUT=""
for i in $(seq 1 20); do if ! net_ok; then CUT=1; break; fi; sleep 1; done
if [ -z "$CUT" ]; then
  note "(the emulator kept its connection with Wi-Fi and data off: step skipped)"
else
  adb shell am start -W -a android.intent.action.VIEW -d "https://www.politique-ci.com/messages" "$PKG" > /dev/null 2>&1
  # Two "no connection" screens exist: the app's own (offline.html, when the site was never reached)
  # and the site's, drawn by its service worker (public/sw.js) once the site is on the phone.
  OFF=""
  for i in $(seq 1 40); do
    JSON=$(page)
    if echo "$JSON" | grep -qE '"url": *"[^"]*offline\.html|"title": *"[^"]*(Pas de connexion|No connection)'; then OFF=1; break; fi
    sleep 1
  done
  note "$([ -n "$OFF" ] && echo "offline screen" || echo "(no offline screen)"): $(echo "$JSON" | grep -m1 -E '"title"' | tr -s ' ') $(echo "$JSON" | grep -m1 '"url"' | tr -d ' ,')"
  sleep 2
  shot 03b-offline
  adb shell svc wifi enable > /dev/null 2>&1 || true
  adb shell svc data enable > /dev/null 2>&1 || true
  T1=$(date +%s)
  for i in $(seq 1 60); do net_ok && break; sleep 1; done
  note "connection back after $(( $(date +%s) - T1 )) s"
  T2=$(date +%s)
  BACK=""
  for i in $(seq 1 45); do
    JSON=$(page)
    if echo "$JSON" | grep -q '"url": *"[^"]*www.politique-ci.com' && ! echo "$JSON" | grep -qE '"title": *"[^"]*(Pas de connexion|No connection)'; then BACK=1; break; fi
    sleep 1
  done
  if [ -n "$BACK" ]; then
    note "site back $(( $(date +%s) - T2 )) s after the connection: $(echo "$JSON" | grep -m1 '"url"' | tr -d ' ,')"
  else
    fail "the site did not come back within 45 s of the connection returning (still on: $(echo "$JSON" | grep -m1 -E '"title"' | tr -s ' ') $(echo "$JSON" | grep -m1 '"url"' | tr -d ' ,'))"
    adb logcat -d | grep -iE "PolitiqueReconnect|LoadGuard|net::ERR" | tail -10 | tee -a "$OUT/summary.txt"
  fi
  shot 03c-back-online
fi
adb shell svc wifi enable > /dev/null 2>&1 || true
adb shell svc data enable > /dev/null 2>&1 || true

note "== Shortcuts from the app icon"
# The four entries of a long press on the icon (Shortcuts.java) open the page with the same intent
# a tap on them sends (Shared.open: VIEW on MainActivity). Each must reach its page, signed out
# included (a visitor lands on /rejoindre?next=<that page>, which still carries its name).
for entry in "messages:/messages" "search:/explorer" "commune:/ma-commune" "post:/accueil?publier=1"; do
  id=${entry%%:*}; path=${entry#*:}
  adb shell am start -W -a android.intent.action.VIEW -d "'https://www.politique-ci.com$path'" -n "$PKG/.MainActivity" > "$OUT/shortcut-$id.txt" 2>&1
  want=$(echo "$path" | sed 's#^/##; s#[?].*##')
  [ "$id" = "post" ] && want="publier"
  if JSON=$(wait_page "$want" 20); then
    note "$id: ok ($(echo "$JSON" | grep -m1 '"url"' | tr -d ' ,'))"
  else
    fail "the app icon's \"$id\" shortcut did not open $path"
    sed 's/^/  am: /' "$OUT/shortcut-$id.txt" | tee -a "$OUT/summary.txt"
  fi
done
sleep 2
shot 04-publier

note "== Back"
# The emulator is signed out, so the "post" shortcut above lands on /rejoindre, a visitor's first
# screen (an exit in app/components/shell/edge-back.tsx): one back there must put the app aside, its
# process alive (Android's rule for a root screen, as in WhatsApp or Gmail), never close it.
BEFORE_URL=$(page | grep -m1 '"url"' | tr -d ' ,')
back
sleep 2
shot 05-after-back
[ -n "$(pid)" ] || fail "the app's process ended on one back from $BEFORE_URL (it should only step aside)"
if echo "$BEFORE_URL" | grep -qE 'politique-ci\.com/(rejoindre|accueil)?([?"]|$)'; then
  for i in 1 2 3 4 5; do front || break; sleep 1; done
  front && fail "one back on the first screen ($BEFORE_URL) left the app in front (it should step aside; $(focus))"
  note "after one back from the first screen: app aside, process alive"
else
  front || fail "one back from $BEFORE_URL put the app aside (that screen has something behind it)"
  note "after one back from $BEFORE_URL: $(page | grep -m1 '"url"' | tr -d ' ,')"
fi

# A screen opened from a link with nothing behind it in this visit (/confidentialite): back goes to
# the home screen inside the app (edge-back.tsx, behindHere -> /accueil, a visitor's /rejoindre) and
# keeps the app in front; only the next back puts it aside. A page with no text field on purpose:
# on /connexion the field takes the focus, and Android's first back only closes the keyboard.
adb shell am start -W -a android.intent.action.VIEW -d "https://www.politique-ci.com/confidentialite" -n "$PKG/.MainActivity" > "$OUT/back-start.txt" 2>&1
if wait_page "politique-ci.com/confidentialite" 30 > /dev/null; then
  sleep 3
  back
  if JSON=$(wait_page "politique-ci.com/(rejoindre|accueil)" 15); then
    front || fail "one back from /confidentialite put the app aside (it should go to the home screen)"
    note "back from /confidentialite: ok ($(echo "$JSON" | grep -m1 '"url"' | tr -d ' ,'))"
  else
    fail "one back from /confidentialite did not reach the home screen ($(echo "$JSON" | grep -m1 '"url"' | tr -d ' ,'); $(focus))"
  fi
  shot 05b-back-from-confidentialite
  back
  sleep 2
  front && fail "back on the home screen after /confidentialite left the app in front (it should step aside)"
  [ -n "$(pid)" ] || fail "the app's process ended on back from the home screen (it should only step aside)"
else
  fail "the link https://www.politique-ci.com/confidentialite did not open in the app"
fi
for i in 1 2 3 4; do back; sleep 1; done
sleep 2
[ -n "$(pid)" ] || fail "the app process ended after back on the first screen (it should only step aside)"
shot 06-back-to-home-screen

note "== Back with the keyboard open"
# /connexion puts the focus in its field, so the keyboard opens: Android's first back closes the
# keyboard only (the screen stays), the next one goes back to the home screen inside the app.
adb shell am start -W -a android.intent.action.VIEW -d "https://www.politique-ci.com/connexion" -n "$PKG/.MainActivity" > "$OUT/back-kb-start.txt" 2>&1
if wait_page "politique-ci.com/connexion" 30 > /dev/null; then
  sleep 3
  if ime_shown; then
    shot 05c-connexion-keyboard
    back
    sleep 2
    # The screen kept, and the next back going home (below), show this back went to the keyboard. Not
    # read again from the input service: on Android 15 its flags can stay set after the keyboard hid.
    page | grep -q '"url": *"[^"]*politique-ci.com/connexion' || fail "the first back on /connexion left the screen instead of only closing the keyboard"
    note "first back on /connexion: keyboard closed, screen kept"
  else
    adb shell dumpsys input_method > "$OUT/input-method-connexion.txt" 2>&1 || true
    note "keyboard not reported open on /connexion (input service dump kept as input-method-connexion.txt)"
  fi
  back
  # Undetected keyboard: that back only closed it; the screen's own back is the next one.
  if ! JSON=$(wait_page "politique-ci.com/(rejoindre|accueil)" 6) && echo "$JSON" | grep -q '"url": *"[^"]*politique-ci.com/connexion'; then
    note "back on /connexion kept the screen (keyboard closed, not reported): one more back"
    back
  fi
  if JSON=$(wait_page "politique-ci.com/(rejoindre|accueil)" 15); then
    note "next back from /connexion: ok ($(echo "$JSON" | grep -m1 '"url"' | tr -d ' ,'))"
  else
    fail "back from /connexion (keyboard closed) did not reach the home screen ($(echo "$JSON" | grep -m1 '"url"' | tr -d ' ,'); $(focus))"
  fi
else
  fail "the link https://www.politique-ci.com/connexion did not open in the app"
fi

note "== Back closes a sheet, without loading the page again"
# A sheet is a step in the page's history; Android's back takes it out (lib/back.ts). The sheet
# must close, the page stay on its address and keep its load time (performance.timeOrigin): a
# new time means the whole page loaded again, seconds of white screen on a 2 GB phone on 3G.
# Signed out, the sheet is the community rules on the 2nd step of /inscription (sheet-back.mjs).
adb shell am start -W -a android.intent.action.VIEW -d "https://www.politique-ci.com/inscription" -n "$PKG/.MainActivity" > "$OUT/sheet-start.txt" 2>&1
if JSON=$(wait_page "inscription" 30) && command -v node >/dev/null; then
  sleep 3
  page > "$OUT/page-sheet.json"
  BEFORE=$(node "$(dirname "$0")/sheet-back.mjs" "$OUT/page-sheet.json" open 2>&1)
  note "sheet open: $BEFORE"
  shot 06b-sheet-open
  if echo "$BEFORE" | grep -q '"dialogs":[1-9]'; then
    back
    sleep 3
    shot 06c-sheet-closed
    [ -n "$(pid)" ] || fail "the app closed on back from a sheet (the page should close the sheet)"
    page > "$OUT/page-sheet.json"
    AFTER=$(node "$(dirname "$0")/sheet-back.mjs" "$OUT/page-sheet.json" state 2>&1)
    note "after back: $AFTER"
    field() { echo "$1" | sed -n "s/.*\"$2\":\([^,}]*\).*/\1/p"; }
    [ "$(field "$AFTER" dialogs)" = "0" ] || fail "back did not close the sheet ($(focus))"
    [ "$(field "$AFTER" at)" = "$(field "$BEFORE" at)" ] || fail "back from a sheet left the page ($(field "$BEFORE" at) -> $(field "$AFTER" at))"
    [ "$(field "$AFTER" origin)" = "$(field "$BEFORE" origin)" ] || fail "back from a sheet loaded the whole page again"
  else
    fail "no sheet could be opened on /inscription (see the note above and 06b-sheet-open.png)"
  fi
else
  fail "/inscription did not open in the app"
fi
adb shell input keyevent KEYCODE_HOME
sleep 1

note "== Text shared from another app"
# The emulator's own dialogs (a launcher "not responding") would sit on top of the sheet.
adb shell am broadcast -a android.intent.action.CLOSE_SYSTEM_DIALOGS > /dev/null 2>&1 || true
# adb joins the arguments into one remote command line: the text is quoted for that shell too.
adb shell am start -W -a android.intent.action.SEND -t text/plain --es android.intent.extra.TEXT "'Test du partage https://www.politique-ci.com'" -n "$PKG/.ShareActivity" > "$OUT/share.txt" 2>&1
sleep 3
shot 07-share-sheet
note "$(grep -E 'Status|Activity|Error|Warning' "$OUT/share.txt" | tr '\n' ' ')"
FOCUS=$(adb shell dumpsys window | grep -E "mCurrentFocus|mFocusedApp" | tr -d '\r' | head -2)
note "focus: $FOCUS"
echo "$FOCUS" | grep -q ShareActivity || fail "the share sheet is not on screen"
back
sleep 1

note "== Broken share from another app (signed in)"
# A careless or hostile app can put anything under EXTRA_STREAM: here text instead of photo
# addresses, as a list and alone. Until December 2026 this closed the app (ClassCastException).
# The sheet only reads what was shared for a member who is signed in, so a fake token is stored
# for this step ("p:" = stored in clear, which the debug build reads; it is refused by the site)
# and removed right after. Nothing is sent: the sheet is closed with Back.
adb shell am force-stop "$PKG"
printf '<?xml version="1.0" encoding="utf-8" standalone="yes" ?>\n<map>\n    <string name="device-token">p:pq1.00000000-0000-4000-8000-000000000000.1.smoke</string>\n</map>\n' > "$OUT/fake-prefs.xml"
adb push "$OUT/fake-prefs.xml" /data/local/tmp/politique-smoke.xml > /dev/null 2>&1
adb shell chmod 644 /data/local/tmp/politique-smoke.xml
if adb shell run-as "$PKG" sh -c "'mkdir -p shared_prefs && cp /data/local/tmp/politique-smoke.xml shared_prefs/politique.shared.xml'" 2>&1 | grep -q .; then
  note "could not store the fake token (run-as refused): step skipped"
else
  BROKEN=$FAILS
  # Cold start after the force-stop: a launcher "not responding" dialog would sit on top.
  adb shell am broadcast -a android.intent.action.CLOSE_SYSTEM_DIALOGS > /dev/null 2>&1 || true
  adb shell am start -W -a android.intent.action.SEND_MULTIPLE -t "'image/*'" --esal android.intent.extra.STREAM "not-a-photo,https://example.com/x.jpg" -n "$PKG/.ShareActivity" > "$OUT/share-broken-1.txt" 2>&1
  sleep 4
  shot 07b-share-broken-list
  note "list: $(grep -E 'Status|Activity:|Error|Warning|Exception occurred' "$OUT/share-broken-1.txt" | head -3 | cut -c1-160 | tr '\n' ' ')"
  FOCUS=$(adb shell dumpsys window | grep -E "mCurrentFocus|mFocusedApp" | tr -d '\r' | head -2)
  if grep -q "ActivityStarter" "$OUT/share-broken-1.txt"; then
    # Android 15 itself refuses such a list before it reaches any app (ClassCastException in the
    # system's ActivityStarter); older versions may hand it over, which the app now survives.
    note "list: refused by Android itself, never reaches the app"
  else
    echo "$FOCUS" | grep -q ShareActivity || { fail "broken share (list): the sheet is not on screen"; note "focus: $FOCUS"; }
  fi
  back
  sleep 1
  adb shell am broadcast -a android.intent.action.CLOSE_SYSTEM_DIALOGS > /dev/null 2>&1 || true
  adb shell am start -W -a android.intent.action.SEND -t "'image/jpeg'" --es android.intent.extra.STREAM "not-a-photo" --es android.intent.extra.TEXT "'Texte seul'" -n "$PKG/.ShareActivity" > "$OUT/share-broken-2.txt" 2>&1
  sleep 4
  shot 07c-share-broken-one
  note "one: $(grep -E 'Status|Activity|Error|Warning|Exception' "$OUT/share-broken-2.txt" | tr '\n' ' ')"
  FOCUS=$(adb shell dumpsys window | grep -E "mCurrentFocus|mFocusedApp" | tr -d '\r' | head -2)
  echo "$FOCUS" | grep -q ShareActivity || { fail "broken share (one): the sheet is not on screen"; note "focus: $FOCUS"; }
  back
  sleep 1
  [ -n "$(pid)" ] || fail "broken share: the app's process is gone"
  if [ "$FAILS" = "$BROKEN" ]; then note "broken shares: the sheet stayed open both times"; fi

  note "== Share sheet: the feed or chats (signed in)"
  # A member taps POLITIQUE itself in the share sheet: the sheet asks where it goes, the feed first,
  # then their chats (/api/app/conversations, which refuses the fake token: the list holds the feed
  # alone). Nothing chosen = the button stays off; the feed ticked = "Post". Nothing is sent.
  adb shell am broadcast -a android.intent.action.CLOSE_SYSTEM_DIALOGS > /dev/null 2>&1 || true
  adb shell am start -W -a android.intent.action.SEND -t text/plain --es android.intent.extra.TEXT "'Choix du partage'" -n "$PKG/.ShareActivity" > /dev/null 2>&1
  sleep 6
  ui() { adb shell uiautomator dump /sdcard/ui.xml > /dev/null 2>&1; adb shell cat /sdcard/ui.xml 2>/dev/null; }
  node_of() { echo "$1" | tr '<' '\n' | grep -m1 -E "$2"; }
  UI=$(ui)
  echo "$UI" > "$OUT/share-chooser-1.xml"
  shot 07d-share-chooser
  FEED=$(node_of "$UI" 'text="(Post to my feed|Publier sur mon fil)"')
  BUTTON=$(node_of "$UI" 'resource-id="com.politiqueci.app:id/share_post"')
  if [ -z "$FEED" ]; then
    fail "share sheet (signed in): no \"Post to my feed\" row to choose"
  else
    echo "$BUTTON" | grep -q 'enabled="false"' || fail "share sheet: the button is on before anything is chosen"
    # Tap the middle of the feed row's title.
    B=$(echo "$FEED" | grep -oE 'bounds="\[[0-9]+,[0-9]+\]\[[0-9]+,[0-9]+\]"' | grep -oE '[0-9]+' | tr '\n' ' ')
    set -- $B
    adb shell input tap $(( ($1 + $3) / 2 )) $(( ($2 + $4) / 2 ))
    sleep 2
    UI=$(ui)
    echo "$UI" > "$OUT/share-chooser-2.xml"
    shot 07e-share-feed-ticked
    BUTTON=$(node_of "$UI" 'resource-id="com.politiqueci.app:id/share_post"')
    if echo "$BUTTON" | grep -q 'enabled="true"' && echo "$BUTTON" | grep -qE 'text="(Post|Publier)"'; then
      note "chooser: feed row shown, button off until chosen, then \"$(echo "$BUTTON" | grep -oE 'text="[^"]*"')\""
    else
      fail "share sheet: ticking the feed did not turn the button into Post ($(echo "$BUTTON" | grep -oE '(text|enabled)="[^"]*"' | tr '\n' ' '))"
    fi
  fi
  back
  sleep 1
  back
  sleep 1
fi
# Signed out again, as for every other step.
adb shell am force-stop "$PKG"
adb shell run-as "$PKG" rm -f shared_prefs/politique.shared.xml > /dev/null 2>&1 || true
adb shell rm -f /data/local/tmp/politique-smoke.xml > /dev/null 2>&1 || true

note "== Dark mode"
# Signed out, the page follows the phone's setting (no look chosen in the app). It must be dark when
# the app starts in dark mode, and change with the phone when the member flips dark mode from the
# quick settings while the app is open: same process, same page (the activity handles uiMode itself,
# so nothing is reloaded), only the web view telling the page (prefers-color-scheme) (dark-mode.mjs).
# A page that stays white in dark mode is a white flash at night on a phone at full brightness.
look() { page > "$OUT/page-look.json"; node "$(dirname "$0")/dark-mode.mjs" "$OUT/page-look.json" 2>&1 | head -1; }
is_dark() { echo "$1" | grep -qE '^dark .*lum=0\.([0-2][0-9])'; }
is_light() { echo "$1" | grep -qE '^light .*lum=(1\.00|0\.[3-9][0-9])'; }
adb shell cmd uimode night yes > /dev/null 2>&1
adb shell am start -W -n "$PKG/.MainActivity" > /dev/null 2>&1
if wait_page "www.politique-ci.com" 30 > /dev/null; then
  sleep 4
  LOOK=$(look)
  note "started in dark mode: $LOOK"
  is_dark "$LOOK" || fail "the page is not dark when the app starts in dark mode ($LOOK)"
  shot 08-dark
  BEFORE_PID=$(pid)
  BEFORE_ORIGIN=$(echo "$LOOK" | grep -oE 'origin=[0-9.]+')
  adb shell cmd uimode night no > /dev/null 2>&1
  sleep 4
  LOOK=$(look)
  note "dark mode off, app open: $LOOK"
  is_light "$LOOK" || fail "the page stayed dark when dark mode was turned off with the app open ($LOOK)"
  shot 08b-light-live
  adb shell cmd uimode night yes > /dev/null 2>&1
  sleep 4
  LOOK=$(look)
  note "dark mode on again, app open: $LOOK"
  is_dark "$LOOK" || fail "the page stayed light when dark mode was turned on with the app open ($LOOK)"
  shot 08c-dark-live
  [ "$(pid)" = "$BEFORE_PID" ] || fail "the app restarted when dark mode changed"
  [ -z "$BEFORE_ORIGIN" ] || echo "$LOOK" | grep -q "$BEFORE_ORIGIN" || fail "the page loaded again when dark mode changed ($BEFORE_ORIGIN, now $LOOK)"
  # The "no connection" screen at night: a member on 3G loses the network in bed, phone in dark mode.
  # Whichever screen shows (the app's own offline.html, or the site's from its service worker), it
  # must be dark too, not a white page at full brightness; and the site must come back by itself.
  adb shell svc wifi disable > /dev/null 2>&1 || true
  adb shell svc data disable > /dev/null 2>&1 || true
  CUT=""
  for i in $(seq 1 20); do if ! net_ok; then CUT=1; break; fi; sleep 1; done
  if [ -z "$CUT" ]; then
    note "(the emulator kept its connection with Wi-Fi and data off: night offline step skipped)"
  else
    adb shell am start -W -a android.intent.action.VIEW -d "https://www.politique-ci.com/notifications" "$PKG" > /dev/null 2>&1
    OFF=""
    for i in $(seq 1 40); do
      JSON=$(page)
      if echo "$JSON" | grep -qE '"url": *"[^"]*offline\.html|"title": *"[^"]*(Pas de connexion|No connection)'; then OFF=1; break; fi
      sleep 1
    done
    if [ -n "$OFF" ]; then
      sleep 2
      echo "$JSON" > "$OUT/page-look.json"
      LOOK=$(node "$(dirname "$0")/dark-mode.mjs" "$OUT/page-look.json" 'offline\.html|politique-ci\.com' 2>&1 | head -1)
      note "no connection screen at night: $LOOK"
      is_dark "$LOOK" || fail "the no connection screen is not dark in dark mode ($LOOK)"
    else
      note "(no offline screen showed at night: $(echo "$JSON" | grep -m1 '"url"' | tr -d ' ,'))"
    fi
    shot 08d-offline-dark
    adb shell svc wifi enable > /dev/null 2>&1 || true
    adb shell svc data enable > /dev/null 2>&1 || true
    for i in $(seq 1 60); do net_ok && break; sleep 1; done
    BACK=""
    for i in $(seq 1 45); do
      JSON=$(page)
      if echo "$JSON" | grep -q '"url": *"[^"]*www.politique-ci.com' && ! echo "$JSON" | grep -qE '"title": *"[^"]*(Pas de connexion|No connection)'; then BACK=1; break; fi
      sleep 1
    done
    [ -n "$BACK" ] && note "site back after the night offline screen" || fail "the site did not come back after the night offline screen ($(echo "$JSON" | grep -m1 '"url"' | tr -d ' ,'))"
  fi
  adb shell svc wifi enable > /dev/null 2>&1 || true
  adb shell svc data enable > /dev/null 2>&1 || true
else
  fail "the site did not show when the app started in dark mode"
  shot 08-dark
fi
adb shell cmd uimode night no > /dev/null 2>&1

note "== Bigger text (130 %)"
# Set while the app is open, as people do: the app must pass it to the page at once
# (MainActivity.onConfigurationChanged -> textZoom), and the page must still fit the screen.
# font-checks.mjs measures the text's real size and looks for anything past the right edge, on the
# first screen and on the sign-up form, the two pages a newcomer always sees.
adb shell settings put system font_scale 1.3
sleep 4
shot 09-font-130
for path in rejoindre inscription; do
  adb shell am start -W -a android.intent.action.VIEW -d "https://www.politique-ci.com/$path" -n "$PKG/.MainActivity" > /dev/null 2>&1
  if wait_page "$path" 30 > /dev/null && command -v node >/dev/null; then
    sleep 3
    shot "09-font-130-$path"
    page > "$OUT/page-font-$path.json"
    node "$(dirname "$0")/font-checks.mjs" "$OUT/page-font-$path.json" 130 > "$OUT/font-checks-$path.txt" 2>&1
    tee -a "$OUT/summary.txt" < "$OUT/font-checks-$path.txt"
    grep -q "^FAIL" "$OUT/font-checks-$path.txt" && fail "text at 130 % on /$path: $(grep '^FAIL' "$OUT/font-checks-$path.txt" | tr '\n' ' ')"
  else
    fail "/$path did not open in the app with the text at 130 %"
  fi
done
adb shell settings put system font_scale 1.0

note "== Turned sideways"
# The app handles rotation itself (configChanges): same process, same page, no reload (same
# performance.timeOrigin, so a half-typed message survives), and the page must then use the wider
# screen and still fit it, and fit again once the phone is upright (font-checks.mjs at 100 %:
# page width against screen width, nothing past the right edge).
adb shell am start -W -n "$PKG/.MainActivity" > /dev/null 2>&1
sleep 3
BEFORE_PID=$(pid)
BEFORE_URL=$(page | grep -m1 '"url"' | tr -d ' ,')
origin_of() { echo "$1" | sed -n 's/.* origin=\([^ ]*\).*/\1/p'; }
width_of() { grep -m1 '^ok width\|^FAIL width' "$1" | sed -n 's/.*screen \([0-9]*\) px.*/\1/p'; }
fits() {
  page > "$OUT/page-$1.json"
  node "$(dirname "$0")/font-checks.mjs" "$OUT/page-$1.json" 100 > "$OUT/fit-$1.txt" 2>&1
  grep -E '^(ok|FAIL) (width|past the edge)' "$OUT/fit-$1.txt" | sed "s/^/$1: /" | tee -a "$OUT/summary.txt"
  grep -qE '^FAIL (width|past the edge)' "$OUT/fit-$1.txt" && fail "the page does not fit the screen $1: $(grep -E '^FAIL' "$OUT/fit-$1.txt" | tr '\n' ' ')"
  return 0
}
LOOK_BEFORE=""
if command -v node >/dev/null; then LOOK_BEFORE=$(look); fits upright; fi
adb shell settings put system accelerometer_rotation 0
adb shell settings put system user_rotation 1
sleep 4
shot 10-landscape
[ "$(pid)" = "$BEFORE_PID" ] || fail "the app restarted when the phone was turned sideways"
AFTER_URL=$(page | grep -m1 '"url"' | tr -d ' ,')
[ "$AFTER_URL" = "$BEFORE_URL" ] || fail "the page changed when the phone was turned sideways ($BEFORE_URL -> $AFTER_URL)"
if command -v node >/dev/null; then
  LOOK_AFTER=$(look)
  O1=$(origin_of "$LOOK_BEFORE"); O2=$(origin_of "$LOOK_AFTER")
  note "page start time: upright $O1, sideways $O2"
  [ -n "$O1" ] && [ "$O1" = "$O2" ] || fail "the page loaded again when the phone was turned sideways ($O1 -> $O2)"
  fits sideways
  W1=$(width_of "$OUT/fit-upright.txt"); W2=$(width_of "$OUT/fit-sideways.txt")
  [ -n "$W1" ] && [ -n "$W2" ] && [ "$W2" -gt "$W1" ] || fail "the page did not widen when the phone was turned sideways (${W1:-?} -> ${W2:-?} px)"
fi
adb shell settings put system user_rotation 0
sleep 3
if command -v node >/dev/null; then
  fits upright-again
  W3=$(width_of "$OUT/fit-upright-again.txt")
  [ -n "$W1" ] && [ "$W3" = "$W1" ] || fail "the page kept the wrong width once the phone was upright again (${W1:-?} -> ${W3:-?} px)"
fi

note "== Low memory"
# What a 2 GB Tecno or Itel does to an app in the background: memory pressure, then the process killed.
# From 15 February 2027 Google Play watches this (anonymous memory, swap and pictures): a number to compare between builds.
adb shell dumpsys meminfo "$PKG" > "$OUT/meminfo.txt" 2>&1 || true
note "memory with the site open: $(tr -d '\r' < "$OUT/meminfo.txt" | grep -E 'TOTAL PSS:|^ *(Java Heap|Native Heap|Graphics|Code):' | tr -s ' ' | tr '\n' ';')"
adb shell input keyevent KEYCODE_HOME
sleep 1
adb shell am send-trim-memory "$PKG" RUNNING_CRITICAL > /dev/null 2>&1 || true
adb shell am send-trim-memory "$PKG" COMPLETE > /dev/null 2>&1 || true
sleep 2
adb shell am kill "$PKG" > /dev/null 2>&1 || true
sleep 2
[ -z "$(pid)" ] || note "(the process survived am kill)"
START=$(adb shell am start -W -n "$PKG/.MainActivity" 2>&1 | tr -d '\r')
note "restart after kill: $(echo "$START" | grep -E 'Status|TotalTime' | tr '\n' ' ')"
echo "$START" | grep -q "Status: ok" || fail "the app did not come back after Android killed it in the background"
JSON=$(wait_page "www.politique-ci.com" 30) || fail "the site did not come back after Android killed the app"
sleep 3
shot 11-after-kill

note "== The page's process ended"
# Android ends a web view's page process to free memory on a 2 GB phone, and a page can crash: the
# app must stay open and show the site again by itself (LoadGuard.onRenderProcessGone), not close.
BEFORE_PID=$(pid)
page > "$OUT/page-before-crash.json"
BEFORE_ORIGIN=$(node "$(dirname "$0")/crash-page.mjs" "$OUT/page-before-crash.json" origin 2>&1 | head -1)
if node "$(dirname "$0")/crash-page.mjs" "$OUT/page-before-crash.json" > "$OUT/crash-page.txt" 2>&1; then
  sleep 3
  [ -n "$(pid)" ] && [ "$(pid)" = "$BEFORE_PID" ] || fail "the app closed when its page's process ended"
  if JSON=$(wait_page "www.politique-ci.com" 30); then
    sleep 2
    page > "$OUT/page-after-crash.json"
    AFTER_ORIGIN=$(node "$(dirname "$0")/crash-page.mjs" "$OUT/page-after-crash.json" origin 2>&1 | head -1)
    if [ -n "$BEFORE_ORIGIN" ] && [ "$AFTER_ORIGIN" != "$BEFORE_ORIGIN" ]; then
      note "site shown again (page opened anew), app still open"
    else
      note "(the page was not opened anew: the web view may have ignored the order to end its process; before $BEFORE_ORIGIN, after $AFTER_ORIGIN)"
    fi
  else
    fail "the site did not come back within 30 s after the page's process ended"
  fi
  shot 11b-after-page-crash
else
  note "(could not end the page's process: $(head -1 "$OUT/crash-page.txt"))"
fi

note "== How the app's processes ended"
# Android keeps why each of the app's processes ended: a crash in native code (which the Java crash
# check below does not see) or an ANR shows here. The kills this test makes itself show as
# "USER REQUESTED" or "SIGNALED" and are fine.
adb shell dumpsys activity exit-info "$PKG" > "$OUT/exit-info.txt" 2>&1 || true
note "exit reasons: $(grep -oE 'reason=[0-9]+ \([^)]*\)' "$OUT/exit-info.txt" | sort | uniq -c | tr -s ' ' | tr '\n' ';')"
if grep -qE 'reason=[0-9]+ \([^)]*(CRASH|ANR)' "$OUT/exit-info.txt"; then
  fail "Android recorded a crash or ANR of the app (exit-info.txt)"
  grep -E -A3 'reason=[0-9]+ \([^)]*(CRASH|ANR)' "$OUT/exit-info.txt" | head -20
fi

note "== What the site sees"
# The site leaves emulators out of the install count (lib/test-device.ts): this model must match there.
MODEL=$(adb shell getprop ro.product.model | tr -d '\r')
note "model: $MODEL"
echo "$MODEL" | grep -qiE "sdk_gphone|Android SDK built for|generic_x86|google_sdk|Emulator|gphone64_" || fail "the emulator's model ($MODEL) is not one lib/test-device.ts leaves out of the install count"

note "== What the app declares"
adb shell cmd shortcut get-shortcuts --user 0 "$PKG" > "$OUT/shortcuts.txt" 2>&1 || true
# "cmd shortcut get-shortcuts" only exists from Android 12: older phones are read from dumpsys.
if ! grep -q 'id=' "$OUT/shortcuts.txt"; then
  adb shell dumpsys shortcut 2>/dev/null | tr -d '\r' | awk "/Package: $PKG/{on=1;next} /Package: /{on=0} on" > "$OUT/shortcuts.txt" || true
fi
SC=$(grep -oE 'id=[a-z0-9-]+' "$OUT/shortcuts.txt" | sort -u | tr '\n' ' ')
note "shortcuts: $SC"
for id in post messages search commune; do
  echo "$SC" | grep -q "id=$id " || fail "the app icon's \"$id\" shortcut is not declared"
done
adb shell dumpsys notification --noredact > "$OUT/notifications.txt" 2>&1 || true
# Only this app's channels (they are created at the first notification or permission answer).
note "notification channels: $(awk "/AppSettings: $PKG /{on=1;next} /AppSettings: /{on=0} on" "$OUT/notifications.txt" | grep -o "mId='[a-z_]*'" | sort -u | tr '\n' ' ')"
adb shell cmd package query-activities --components -a android.intent.action.SEND -t text/plain > "$OUT/share-targets.txt" 2>&1 || true
grep -q "$PKG/.ShareActivity" "$OUT/share-targets.txt" || fail "POLITIQUE is not offered in the share sheet for text"
adb shell pm get-app-links "$PKG" > "$OUT/app-links.txt" 2>&1 || true
note "app links: $(grep -E 'www.politique-ci.com' "$OUT/app-links.txt" | tr -s ' ' | head -1)"
grep -E "^ +[A-Za-z.]+/[A-Za-z.$]+ filter|exported=true" "$OUT/package.txt" > "$OUT/components.txt" || true

note "== Device log"
adb logcat -d > "$OUT/logcat.txt"
# Only this app's own crashes: the crash buffer holds each one with its "Process:" line. (Tools the
# test itself runs, like "input", start their own runtime and log "AndroidRuntime" lines that are not crashes.)
adb logcat -b crash -d > "$OUT/crash-buffer.txt" 2>/dev/null || true
grep -A 14 "FATAL EXCEPTION" "$OUT/crash-buffer.txt" "$OUT/logcat.txt" | grep -B1 -A13 "Process: $PKG" > "$OUT/crashes.txt" || true
grep -E "ANR in $PKG" "$OUT/logcat.txt" >> "$OUT/crashes.txt" || true
if [ -s "$OUT/crashes.txt" ]; then fail "crash or ANR (crashes.txt)"; head -30 "$OUT/crashes.txt"; fi
# Other apps that stopped responding (the emulator's launcher on a slow runner): a note, not a failure.
OTHER_ANR=$(grep -E "ANR in " "$OUT/logcat.txt" | grep -v "ANR in $PKG" | sed -E 's/.*ANR in ([^ ]+).*/\1/' | sort -u | tr '\n' ' ')
[ -n "$OTHER_ANR" ] && note "other apps not responding during the run (not POLITIQUE): $OTHER_ANR"
note "web view console errors: $(grep -c 'chromium.*Uncaught' "$OUT/logcat.txt")"

if [ -n "$TEST_APK" ]; then
  note "== Widgets and share sheet at small sizes, video effects, calls and lives ended in a hurry"
  # After the checks above: this ends the app's process and starts it again without a screen.
  adb logcat -c || true
  adb install -r -t "$TEST_APK" > "$OUT/install-test.txt" 2>&1 || fail "install of the test: $(tail -1 "$OUT/install-test.txt")"
  timeout 420 adb shell am instrument -w -e class "$PKG.LayoutsTest,$PKG.VideoEffectsTest,$PKG.CallsTest,$PKG.SignalTest,$PKG.VideoTest,$PKG.ShareTest" "$PKG.test/androidx.test.runner.AndroidJUnitRunner" 2>&1 | tr -d '\r' > "$OUT/effects.txt"
  adb logcat -d > "$OUT/effects-logcat.txt" 2>&1 || true
  grep -hE "(Effects|Layouts|Calls|Signal|Video|Share)Test *: " "$OUT/effects-logcat.txt" | sed -E 's/.*(Effects|Layouts|Calls|Signal|Video|Share)Test *: //' | tee -a "$OUT/summary.txt"
  if grep -qE '^OK \([0-9]+ tests\)' "$OUT/effects.txt"; then
    note "$(grep -E '^OK ' "$OUT/effects.txt")"
  else
    fail "the drawn screens, the video effects, the calls or the videos are not right (effects.txt)"
    head -60 "$OUT/effects.txt"
    grep -E "PolitiqueEffects|PolitiqueCamera|AndroidRuntime|DEBUG  |tflite|mediapipe" "$OUT/effects-logcat.txt" | tail -60
  fi
  # "Mark as read" on a notification with the network cut: on its own, since it takes the connection away.
  note "== Mark as read on a notification, without a connection"
  adb logcat -c
  timeout 240 adb shell am instrument -w -e class "$PKG.QueueTest" "$PKG.test/androidx.test.runner.AndroidJUnitRunner" 2>&1 | tr -d '\r' > "$OUT/queue.txt"
  adb logcat -d > "$OUT/queue-logcat.txt" 2>&1 || true
  adb shell svc wifi enable > /dev/null 2>&1 || true
  adb shell svc data enable > /dev/null 2>&1 || true
  grep -hE "QueueTest *: " "$OUT/queue-logcat.txt" | sed -E 's/.*QueueTest *: //' | tee -a "$OUT/summary.txt"
  if grep -qE '^OK \([0-9]+ tests?\)' "$OUT/queue.txt"; then
    note "$(grep -E '^OK ' "$OUT/queue.txt")"
  else
    fail "mark as read was lost without a connection (queue.txt)"
    head -60 "$OUT/queue.txt"
    grep -E "AndroidRuntime|QueueTest" "$OUT/queue-logcat.txt" | cut -c1-400 | head -60
  fi

  # The video player's screen, and a Google or Apple sign-in coming back to an app the phone had closed.
  note "== The video player, and a sign-in that comes back to a closed app"
  adb logcat -c
  timeout 300 adb shell am instrument -w -e class "$PKG.ScreensTest" "$PKG.test/androidx.test.runner.AndroidJUnitRunner" 2>&1 | tr -d '\r' > "$OUT/screens.txt"
  adb logcat -d > "$OUT/screens-logcat.txt" 2>&1 || true
  grep -hE "ScreensTest *: " "$OUT/screens-logcat.txt" | sed -E 's/.*ScreensTest *: //' | tee -a "$OUT/summary.txt"
  if grep -qE '^OK \([0-9]+ tests\)' "$OUT/screens.txt"; then
    note "$(grep -E '^OK ' "$OUT/screens.txt")"
  else
    fail "the video player or the end of a sign-in is not right (screens.txt)"
    head -60 "$OUT/screens.txt"
    grep -E "AndroidRuntime|PolitiqueReconnect|LoadGuard|Capacitor" "$OUT/screens-logcat.txt" | grep -v "Capacitor/Plugin" | cut -c1-400 | head -120
  fi
fi

note "== $FAILS problem(s)"
exit $((FAILS > 0))

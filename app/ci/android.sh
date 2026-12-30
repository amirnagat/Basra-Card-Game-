#!/bin/bash
# Runs inside the Android workflow: walks through the app on the emulator and takes screenshots
OUT="$RUNNER_TEMP/out"; ID=com.amirnagat.basra
adb shell getprop ro.build.version.release > "$OUT/device.txt"
adb shell dumpsys package com.google.android.webview | grep -m1 versionName >> "$OUT/device.txt"
adb logcat -c
(adb logcat > "$OUT/full.log" 2>&1 &)
adb install -r "$GITHUB_WORKSPACE/app/android/app/build/outputs/apk/debug/app-debug.apk"
adb shell am start -W -n $ID/.MainActivity
seen() { for _ in $(seq 90); do grep -q "CHECK $1" "$OUT/full.log" && return 0; sleep 1; done; echo "never saw: $1"; return 1; }
for s in home game invite; do seen "shot: $s" && sleep 2; adb exec-out screencap -p > "$OUT/$s.png"; done
for s in asks stays "closes rules"; do seen "back: $s" && sleep 1; adb shell input keyevent KEYCODE_BACK; done
seen "tap"; sleep 1
# a real touch on the support link, then the back button
read -r X Y H R <<< "$(grep "CHECK tap" "$OUT/full.log" | sed 's/.*CHECK tap: //')"
read -r W SH <<< "$(adb shell wm size | tail -1 | sed 's/.*: //; s/x/ /')"
NAV=$(adb shell dumpsys window | grep -m1 -oE 'type=statusBars[^}]*frame=\[0,0\]\[[0-9]+,[0-9]+\]' | grep -oE '[0-9]+\]$' | tr -d ']'); NAV=${NAV:-128}
TY=$(python3 -c "print(round($NAV + $Y/1000*$H*$R))"); echo "tap $((X*W/1000)) $TY (status bar $NAV)" > "$OUT/tap.txt"
adb shell input tap $((X*W/1000)) "$TY"; sleep 8
adb exec-out screencap -p > "$OUT/support.png"
adb shell input keyevent KEYCODE_BACK; sleep 8; adb exec-out screencap -p > "$OUT/back-home.png"
# the real, minified build
adb uninstall $ID; adb install "$RUNNER_TEMP/r.apk"; adb shell am start -W -n $ID/.MainActivity; sleep 8
adb exec-out screencap -p > "$OUT/release.png"
at() { adb shell input tap $((W*$1/1000)) $((SH*$2/1000)); }
at 500 713; sleep 30; adb exec-out screencap -p > "$OUT/play1.png"
at 500 905; sleep 25; adb exec-out screencap -p > "$OUT/play2.png" # the middle card in the hand, then the computer's turn
adb shell input keyevent KEYCODE_BACK; sleep 8; adb exec-out screencap -p > "$OUT/play-back.png"
adb shell am force-stop $ID; adb shell am start -W -n $ID/.MainActivity; sleep 15; adb exec-out screencap -p > "$OUT/reopened.png" # the game was saved
adb shell input keyevent KEYCODE_BACK; sleep 3; adb shell dumpsys activity activities | grep -m1 topResumedActivity > "$OUT/after-back.txt"
adb exec-out screencap -p > "$OUT/after-back.png"
grep -E "FATAL EXCEPTION|AndroidRuntime" -A12 "$OUT/full.log" | head -60 > "$OUT/crashes.txt"
grep "CHECK" "$OUT/full.log" > "$OUT/check.log"; rm "$OUT/full.log"
cat "$OUT/check.log"; test -s "$OUT/check.log"

set -euo pipefail
pkg=com.insaneclient.launcher.red
adb install previous.apk
before=$(adb shell dumpsys package "$pkg" | tr -d '\r' | sed -n 's/.*firstInstallTime=//p' | head -1)
test -n "$before"
root="/sdcard/Android/data/$pkg/files"
adb shell "mkdir -p '$root/shared_dir/saves/UpgradeTest' && echo existing-world > '$root/shared_dir/saves/UpgradeTest/check.txt'"
adb install -r INSANE-CLIENT-2.2.17-red-android.apk
after=$(adb shell dumpsys package "$pkg" | tr -d '\r' | sed -n 's/.*firstInstallTime=//p' | head -1)
test "$after" = "$before"
test "$(adb shell cat "$root/shared_dir/saves/UpgradeTest/check.txt" | tr -d '\r')" = existing-world
adb shell dumpsys package "$pkg" > installed.txt
grep 'versionCode=35' installed.txt
grep 'versionName=2.2.17' installed.txt
adb shell cmd package resolve-activity --brief -a android.intent.action.VIEW -c android.intent.category.BROWSABLE -d 'discord-1584973896673787956:/authorize/callback' | grep "$pkg"
adb shell monkey -p "$pkg" -c android.intent.category.LAUNCHER 1 > startup.txt
sleep 8
adb shell pidof "$pkg:launcher"
adb logcat -b crash -d > crashes.txt
if grep -F "Process: $pkg:" crashes.txt; then exit 1; fi
echo 'PASS Red 2.2.15 to 2.2.17 upgrade, saved-world marker, OAuth handler and launcher startup'

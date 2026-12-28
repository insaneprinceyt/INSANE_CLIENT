#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
helper="$root/server-skin-helper"
assets="$root/Hyper_Launcher_v3/src/main/assets/server-skin"
bash "$root/gradlew" -p "$helper" :legacy:remapJar :modern:jar --max-workers=2 --console=plain
mkdir -p "$assets"
for pair in legacy:1.21.11 modern:26.1.1; do
    target=${pair%:*}
    version=${pair#*:}
    jar="$helper/$target/build/libs/insane-server-skin-$version-1.0.0.jar"
    unzip -tq "$jar"
    cp "$jar" "$assets/$version.jar"
done

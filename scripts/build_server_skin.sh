#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
helper="$root/server-skin-helper"
assets="$root/Hyper_Launcher_v3/src/main/assets/server-skin"
bash "$root/gradlew" -p "$helper" jar --max-workers=2 --console=plain
jar="$helper/build/libs/insane-server-skin-1.2.0.jar"
python3 "$root/scripts/tests/check_skin_mixin_package.py" "$jar"
mkdir -p "$assets"
install -m 644 "$jar" "$assets/universal.jar"

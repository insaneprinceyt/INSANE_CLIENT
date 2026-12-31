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
    jar="$helper/$target/build/libs/insane-server-skin-$version-1.1.1.jar"
    unzip -tq "$jar"
    python3 "$root/scripts/tests/check_skin_mixin_package.py" "$jar"
    # The injected handler must use the runtime namespace, including in production Fabric.
    annotation=$(javap -v -private -classpath "$jar" io.insaneclient.serverskin.mixin.ServerCommandsMixin)
    if [[ $target == legacy ]]; then
        grep -Eq 'method=\["method_[0-9]+' <<<"$annotation"
    else
        grep -Fq 'method=["handleCommands' <<<"$annotation"
    fi
    cp "$jar" "$assets/$version.jar"
done

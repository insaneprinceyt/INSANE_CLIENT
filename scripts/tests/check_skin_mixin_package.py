"""Check that Fabric can load regular helper classes during world login."""

import json
import sys
from zipfile import ZipFile


def check_helper(path):
    with ZipFile(path) as jar:
        mod = json.loads(jar.read("fabric.mod.json"))
        classes = {name[:-6].replace("/", ".") for name in jar.namelist() if name.endswith(".class")}
        for filename in mod["mixins"]:
            config = json.loads(jar.read(filename))
            prefix = config["package"] + "."
            declared = {
                prefix + name
                for group in ("mixins", "client", "server")
                for name in config.get(group, [])
            }
            missing = declared - classes
            reserved = {name for name in classes if name.startswith(prefix)} - declared
            if missing or reserved:
                raise ValueError(
                    f"{path}: missing mixins {sorted(missing)}, "
                    f"ordinary classes in the reserved mixin package {sorted(reserved)}"
                )


if __name__ == "__main__":
    for helper in sys.argv[1:]:
        check_helper(helper)

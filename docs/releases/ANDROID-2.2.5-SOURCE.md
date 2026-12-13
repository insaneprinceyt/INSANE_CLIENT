# Classic 2.2.4 → 2.2.5 with the red interface

The default full debug build keeps the Classic application ID and provider authorities. Version code 22 includes the new icon and UI. The separate Red preview uses another application ID and cannot upgrade Classic.

On a trusted build machine with the original Classic signing keystore and Android build tools on PATH, run from the repository root

```sh
bash gradlew :Hyper_Launcher_v3:assembleFullDebug -PredPreview=false
python3 scripts/classic_update.py Hyper_Launcher_v3/build/outputs/apk/full/debug/*-android.apk --keystore /private/path/to/original.keystore
```

Keep the keystore outside the repository. Enter the password locally when prompted. Only distribute the verified classic-update.apk. The script checks the certificate against the 2.2.4 release report. A freshly generated debug key cannot replace the original key.

Before release, test on a spare device with Classic 2.2.4 and a backed-up test world. Android should offer Update. Launch the updated app and confirm the red icon, interface, accounts, instances and saved world. Stop if installation fails. Keep the original installation and its data intact.

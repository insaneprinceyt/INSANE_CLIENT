"""Sign the full Classic build locally, then verify Android update compatibility."""
import argparse
import json
from pathlib import Path
import re
import subprocess
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
BASE = json.loads((ROOT / 'docs/releases/BUILD-REPORT-2.2.4.json').read_text())['validation']


def require(ok, message):
    if not ok:
        raise SystemExit(message)


def check_package(apk):
    info = subprocess.check_output(['aapt', 'dump', 'badging', apk], text=True)
    values = dict(re.findall(r"(\w+)='([^']*)'", info.splitlines()[0]))
    require(values.get('name') == BASE['package'], 'Wrong application ID for Classic')
    require(int(values['versionCode']) > BASE['version_code'], 'Version code must exceed 21')
    with zipfile.ZipFile(apk) as archive:
        names = set(archive.namelist())
        for abi in BASE['abis']:
            require(any(n.startswith('lib/' + abi + '/') for n in names), 'Missing ABI ' + abi)
        for name in [*BASE['java_components'], *BASE['java8_runtime'], 'assets/client/insane-client-1.1.2.jar']:
            require(name in names and archive.getinfo(name).file_size > 0, 'Missing ' + name)
        require(archive.testzip() is None, 'APK integrity check failed')
    subprocess.run(['zipalign', '-c', '4', apk], check=True)


def check_certificate(apk):
    info = subprocess.check_output(['apksigner', 'verify', '--print-certs', apk], text=True)
    require(re.findall(r'certificate SHA-256 digest: ([a-f0-9]+)', info) == [BASE['certificate_sha256']],
            'Wrong Classic signing certificate')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('apk', type=Path)
    parser.add_argument('--keystore', type=Path, help='Original Classic keystore, local only')
    args = parser.parse_args()
    check_package(args.apk)
    if args.keystore:
        dest = Path('classic-update.apk')
        require(not dest.exists(), 'Move the existing classic-update.apk first')
        with tempfile.TemporaryDirectory(dir='.') as folder:
            candidate = Path(folder) / 'signed.apk'
            subprocess.run(['apksigner', 'sign', '--ks', args.keystore,
                            '--out', candidate, args.apk], check=True)
            check_certificate(candidate)
            check_package(candidate)
            candidate.rename(dest)
        print('Verified classic-update.apk')
    else:
        check_certificate(args.apk)
        print('Classic update checks passed')


if __name__ == '__main__':
    main()

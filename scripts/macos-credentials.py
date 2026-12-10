#!/usr/bin/env python3
"""Build explicitly once; ordinary app builds only copy the pinned signed XPC bundle."""
import hashlib
import importlib.util
import json
import shutil
import subprocess
import sys
import tarfile
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / 'native/macos-credentials'
ARCHIVE = ROOT / 'vendor/macos-credentials-v1.xpc.tar.gz'
MANIFEST = ROOT / 'build-support/macos-credentials-v1.json'
NAME = 'Keymap Viewer Authentication.xpc'


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def sources():
    return {name: digest(SOURCE / name) for name in ['Protocol.h', 'service.m', 'Info.plist']}


def check():
    value = json.loads(MANIFEST.read_text())
    if digest(ARCHIVE) != value['archiveSha256'] or sources() != value['sources']:
        raise RuntimeError('Pinned credential service or its source changed. Review a helper-version upgrade; never silently re-sign it with each app build.')
    return value


def stage(app):
    value = check()
    parent = app / 'Contents/XPCServices'
    parent.mkdir(parents=True, exist_ok=True)
    service = parent / NAME
    if service.exists():
        shutil.rmtree(service)
    with tarfile.open(ARCHIVE) as tar:
        for member in tar.getmembers():
            path = Path(member.name)
            if path.is_absolute() or '..' in path.parts or member.issym() or member.islnk() or path.parts[0] != NAME:
                raise RuntimeError('Invalid pinned XPC archive')
        tar.extractall(parent)
    verify_copy(service, value)
    return service


def verify_copy(service, value=None):
    value = value or check()
    actual = {str(p.relative_to(service)): digest(p) for p in service.rglob('*') if p.is_file()}
    if actual != value['files']:
        raise RuntimeError('Credential service bytes changed, including its signature. Refusing update continuity loss.')


def build():
    if MANIFEST.exists() or ARCHIVE.exists():
        check()
        print('Existing pinned helper retained; not rebuilt or re-signed.')
        return
    spec = importlib.util.spec_from_file_location('mac_sign', ROOT / 'scripts/macos-self-sign.py')
    signing = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(signing)
    with tempfile.TemporaryDirectory(prefix='keymap-credentials-') as temporary:
        service = Path(temporary) / NAME
        contents = service / 'Contents'
        (contents / 'MacOS').mkdir(parents=True)
        shutil.copy2(SOURCE / 'Info.plist', contents / 'Info.plist')
        subprocess.run(['xcrun', 'clang', '-fobjc-arc', '-arch', 'arm64', '-arch', 'x86_64',
                        '-mmacosx-version-min=13.0', '-Wno-deprecated-declarations',
                        '-framework', 'Foundation', '-framework', 'Security',
                        str(SOURCE / 'service.m'), '-o', str(contents / 'MacOS/Keymap Viewer Authentication')], check=True)
        signing.sign(service)  # Apple's strict verification must pass before pinning.
        with tarfile.open(ARCHIVE, 'w:gz') as tar:
            tar.add(service, arcname=NAME)
        value = {'version': '1.0.0', 'architectures': ['arm64', 'x86_64'],
                 'archiveSha256': digest(ARCHIVE), 'sources': sources(),
                 'files': {str(p.relative_to(service)): digest(p) for p in service.rglob('*') if p.is_file()}}
        MANIFEST.write_text(json.dumps(value, indent=2) + '\n')
        print('Pinned universal credential helper 1.0.0; native signature verified.')


if __name__ == '__main__':
    try:
        if sys.argv[1:] == ['build']:
            build()
        elif len(sys.argv) == 3 and sys.argv[1] == 'stage':
            stage(Path(sys.argv[2]))
        else:
            raise RuntimeError('Use build, or stage APP_PATH')
    except Exception as error:
        print(f'Credential helper: {error}', file=sys.stderr)
        sys.exit(1)

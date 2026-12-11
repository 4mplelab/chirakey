#!/usr/bin/env python3
"""Persistent, file-backed macOS signing. No Keychain or trust-store changes."""
import base64
import hashlib
import importlib.util
import json
import os
import platform
import plistlib
import re
import subprocess
import sys
import tarfile
import tempfile
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
STORE = Path(os.environ.get('KEYMAP_VIEWER_SIGNING_DIR', Path.home() / '.config/4mplelab/keymap-viewer/codesigning'))
PUBLIC = ROOT / 'build-support/macos-signing-certificate.pem'
TOOL_VERSION = '0.29.0'
CHECKSUMS = {
    'arm64': ('aarch64', 'd1a532150adaf90048260d76359261aa716abafc45c53c5dc18845029184334a'),
    'x86_64': ('x86_64', '14ef11bedd51a8d95eafd767939ae96d5900e5a61511bef75bb21db6e7c74140'),
}


def run(args, *, capture=False, env=None):
    result = subprocess.run([str(a) for a in args], cwd=ROOT, env=env,
                            stdout=subprocess.PIPE if capture else None,
                            stderr=subprocess.PIPE if capture else None, text=True)
    if result.returncode:
        raise RuntimeError((result.stderr or f'Command failed: {args[0]}').strip())
    return result.stdout or ''


def private_file(path, content):
    # Create private before writing; do not expose a newly imported identity briefly.
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, 'wb') as stream:
        stream.write(content)


def fingerprint(path):
    value = run(['openssl', 'x509', '-in', path, '-noout', '-fingerprint', '-sha1'], capture=True)
    return value.strip().split('=', 1)[1].replace(':', '').upper()


def identity():
    for name in ['signing-identity.p12', 'password', 'signing-certificate.pem']:
        if not (STORE / name).is_file():
            raise RuntimeError('Signing identity missing. Restore the existing identity outside Git; do not generate a new key for each build.')
        if (STORE / name).stat().st_mode & 0o077:
            raise RuntimeError(f'Signing file permissions must be 600: {name}')
    actual = fingerprint(STORE / 'signing-certificate.pem')
    if actual != fingerprint(PUBLIC):
        raise RuntimeError('Signing certificate does not match the pinned public certificate. Refusing to change app identity.')
    return actual


def install_tool():
    arch, expected = CHECKSUMS[platform.machine()]
    name = f'apple-codesign-{TOOL_VERSION}-{arch}-apple-darwin.tar.gz'
    url = f'https://github.com/indygreg/apple-platform-rs/releases/download/apple-codesign/{TOOL_VERSION}/{name}'
    with urllib.request.urlopen(url, timeout=45) as response:
        data = response.read()
    if hashlib.sha256(data).hexdigest() != expected:
        raise RuntimeError('rcodesign download checksum mismatch')
    with tempfile.TemporaryDirectory(prefix='keymap-signing-') as temporary:
        archive = Path(temporary) / name
        archive.write_bytes(data)
        with tarfile.open(archive) as tar:
            members = [m for m in tar.getmembers() if m.isfile() and Path(m.name).name == 'rcodesign']
            if len(members) != 1:
                raise RuntimeError('Unexpected rcodesign archive')
            binary = tar.extractfile(members[0]).read()
    (STORE / 'rcodesign').write_bytes(binary)
    (STORE / 'rcodesign').chmod(0o700)
    (STORE / 'rcodesign.sha256').write_text(hashlib.sha256(binary).hexdigest() + '\n')
    print(f'Installed rcodesign {TOOL_VERSION}; official release SHA256 verified.')


def setup():
    STORE.mkdir(mode=0o700, parents=True, exist_ok=True)
    STORE.chmod(0o700)
    if os.environ.get('MACOS_SELF_SIGN_P12'):
        if (STORE / 'signing-identity.p12').exists():
            raise RuntimeError('An identity already exists. Refusing to overwrite it.')
        password = os.environ.get('MACOS_SELF_SIGN_PASSWORD')
        if not password:
            raise RuntimeError('MACOS_SELF_SIGN_PASSWORD is required')
        private_file(STORE / 'signing-identity.p12', base64.b64decode(''.join(os.environ['MACOS_SELF_SIGN_P12'].split()), validate=True))
        private_file(STORE / 'password', password.encode())
        certificate = run(['openssl', 'pkcs12', '-in', STORE / 'signing-identity.p12', '-clcerts', '-nokeys', '-passin', 'env:MACOS_SELF_SIGN_PASSWORD'], capture=True)
        private_file(STORE / 'signing-certificate.pem', certificate.encode())
    identity()
    install_tool()
    print('Existing signing identity ready; Keychain and system trust settings were not changed.')


def verify(bundle, expression):
    try:
        run(['codesign', '--verify', '--deep', '--strict', bundle], capture=True)
        run(['codesign', '--verify', '--strict', '-R', '=' + expression, bundle], capture=True)
    except RuntimeError as error:
        if 'CSSMERR_TP_NOT_TRUSTED' not in str(error):
            raise
        # An inaccessible/broken OS trust service can also reject Apple code.
        # Never classify this as our certificate being wrong, or skip validation.
        try:
            run(['codesign', '--verify', '--strict', '-R', '=anchor apple', '/usr/bin/printf'], capture=True)
        except RuntimeError as control_error:
            if 'CSSMERR_TP_NOT_TRUSTED' in str(control_error):
                raise RuntimeError(
                    f'{error}\n'
                    'The same trust error also occurs for Apple-signed /usr/bin/printf. '
                    'App-specific certificate failure has not been established. '
                    'Compare verification in a normal macOS Terminal session and check OS trust access. '
                    'Verification remains required; no release archive will be created. '
                    'Do not recreate signing keys or reset Keychain to work around this error.'
                ) from error
        raise


def sign(bundle):
    sha1 = identity()
    tool = STORE / 'rcodesign'
    recorded = STORE / 'rcodesign.sha256'
    if not tool.is_file() or not recorded.is_file():
        raise RuntimeError('Run npm run setup:mac-signing first.')
    if hashlib.sha256(tool.read_bytes()).hexdigest() != recorded.read_text().strip():
        raise RuntimeError('rcodesign binary has changed; run setup again to restore the verified tool.')
    info = plistlib.loads((bundle / 'Contents/Info.plist').read_bytes())
    identifier = info['CFBundleIdentifier']
    if not re.fullmatch(r'[A-Za-z0-9_.-]+', identifier):
        raise RuntimeError('Invalid bundle identifier')
    with tempfile.TemporaryDirectory(prefix='keymap-signing-') as temporary:
        requirement = Path(temporary) / 'requirement.bin'
        expression = f'identifier "{identifier}" and certificate leaf = H"{sha1}"'
        run(['csreq', '-r', '=' + expression, '-b', requirement])
        extra = []
        helper = bundle / 'Contents/XPCServices/Keymap Viewer Authentication.xpc'
        if helper.is_dir():
            extra = ['--exclude', 'Contents/XPCServices/Keymap Viewer Authentication.xpc']
        run([tool, 'sign', '--p12-file', STORE / 'signing-identity.p12', '--p12-password-file', STORE / 'password',
             '--timestamp-url', 'none', '--code-signature-flags', 'runtime', '--code-requirements-file', requirement, *extra, bundle])
    if helper.is_dir():
        credentials_module().verify_copy(helper)
    verify(bundle, expression)
    print(f'Verified persistent self-signature: {identifier}, certificate {sha1}.')
    return info


def credentials_module():
    spec = importlib.util.spec_from_file_location('mac_credentials', ROOT / 'scripts/macos-credentials.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def create_archives(bundle):
    """Package the same signed app for manual installation and automatic updates."""
    archive = bundle.with_suffix('.app.tar.gz')
    manual = bundle.with_suffix('.app.zip')
    with tempfile.TemporaryDirectory(prefix='.keymap-archives-', dir=bundle.parent) as temporary:
        packed = Path(temporary)
        # Without --no-mac-metadata, macOS tar adds AppleDouble files (._Chirakey.app) for extended
        # attributes such as com.apple.provenance, and the updater fails to unpack them.
        run(['tar', '--no-mac-metadata', '-czf', packed / archive.name, '-C', bundle.parent, bundle.name])
        run(['ditto', '-c', '-k', '--sequesterRsrc', '--keepParent', bundle, packed / manual.name])
        os.replace(packed / archive.name, archive)
        os.replace(packed / manual.name, manual)
    return archive, manual


def build(args):
    identity()  # Fail before compiling if continuity cannot be guaranteed.
    if '--config' in args or '-c' in args or '--no-bundle' in args:
        raise RuntimeError('This release wrapper accepts app bundles only. Use the sign command for a separately configured test bundle.')
    if '--bundles' in args:
        index = args.index('--bundles')
        if args[index + 1] != 'app':
            raise RuntimeError('Persistent macOS signing currently packages .app only.')
    else:
        args += ['--bundles', 'app']
    # Tauri's intermediate ad-hoc bundle is replaced before creating updater artifacts.
    run(['node', ROOT / 'node_modules/@tauri-apps/cli/tauri.js', 'build', *args,
         '--config', json.dumps({'bundle': {'createUpdaterArtifacts': False}})])
    target = args[args.index('--target') + 1] if '--target' in args else None
    directory = ROOT / 'src-tauri/target'
    if target:
        directory /= target
    directory /= 'debug' if '--debug' in args else 'release'
    product = json.loads((ROOT / 'src-tauri/tauri.conf.json').read_text())['productName']
    bundle = directory / 'bundle/macos' / f'{product}.app'
    credentials_module().stage(bundle)
    info = sign(bundle)
    archive, manual = create_archives(bundle)
    archive.with_name(archive.name + '.sig').unlink(missing_ok=True)
    env = dict(os.environ)
    updater_key = env.get('TAURI_SIGNING_PRIVATE_KEY')
    if not updater_key:
        updater_key = str(STORE.parent / 'updater/update.key')
    signer = ['node', ROOT / 'node_modules/@tauri-apps/cli/tauri.js', 'signer', 'sign', '--app-version', info['CFBundleShortVersionString']]
    if '\n' not in updater_key and len(updater_key) < 1024 and Path(updater_key).is_file():
        signer += ['--private-key-path', updater_key]
        env.pop('TAURI_SIGNING_PRIVATE_KEY', None)
    else:
        env['TAURI_SIGNING_PRIVATE_KEY'] = updater_key
    env.setdefault('TAURI_SIGNING_PRIVATE_KEY_PASSWORD', '')
    run([*signer, archive], env=env)
    print(f'Final signed app, manual installer and version-bound updater: {bundle}, {manual}, {archive}')


def main():
    if sys.platform != 'darwin':
        raise RuntimeError('Run this helper on macOS.')
    if len(sys.argv) < 2:
        raise RuntimeError('Use setup, sign APP_PATH, or build [Tauri arguments].')
    command = sys.argv[1]
    if command == 'setup':
        setup()
    elif command == 'sign' and len(sys.argv) == 3:
        sign(Path(sys.argv[2]).resolve())
    elif command == 'build':
        build(sys.argv[2:])
    else:
        raise RuntimeError('Invalid command')


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        print(f'macOS signing: {error}', file=sys.stderr)
        sys.exit(1)

import hashlib
import importlib.util
import os
from pathlib import Path
import stat
import sys
import tarfile
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('mac_packaging', ROOT / 'scripts/macos-self-sign.py')
packaging = importlib.util.module_from_spec(spec)
spec.loader.exec_module(packaging)


def bundle_contents(bundle):
    result = {}
    for item in [bundle, *bundle.rglob('*')]:
        mode = item.lstat().st_mode
        value = os.readlink(item) if stat.S_ISLNK(mode) else hashlib.sha256(item.read_bytes()).hexdigest() if stat.S_ISREG(mode) else None
        result[str(item.relative_to(bundle))] = (stat.S_IFMT(mode), stat.S_IMODE(mode), value)
    return result


@unittest.skipUnless(sys.platform == 'darwin', 'macOS archive tools required')
class MacPackagingTests(unittest.TestCase):
    def test_both_archives_preserve_bundle_bytes_permissions_and_links(self):
        with tempfile.TemporaryDirectory() as temporary:
            base = Path(temporary)
            bundle = base / 'Example App.app'
            binary = bundle / 'Contents/MacOS/viewer'
            seal = bundle / 'Contents/_CodeSignature/CodeResources'
            binary.parent.mkdir(parents=True)
            seal.parent.mkdir(parents=True)
            binary.write_bytes(b'executable bytes')
            binary.chmod(0o755)
            seal.write_bytes(b'signed resource bytes')
            (binary.parent / 'current').symlink_to(binary.name)
            # Repacking must remove entries which no longer exist in the app.
            stale = bundle / 'Contents/old-resource'
            stale.write_bytes(b'stale')
            packaging.create_archives(bundle)
            stale.unlink()
            expected = bundle_contents(bundle)
            archive, manual = packaging.create_archives(bundle)
            for name, args in [('tar', ['tar', '-xzf', archive]), ('zip', ['ditto', '-x', '-k', manual])]:
                with self.subTest(format=name):
                    output = base / name
                    output.mkdir()
                    packaging.run([*args, '-C', output] if name == 'tar' else [*args, output])
                    self.assertEqual(bundle_contents(output / bundle.name), expected)
            self.assertEqual(bundle_contents(bundle), expected)

    def test_update_archive_has_no_appledouble_files(self):
        # The updater can't unpack ._ files, which macOS tar makes for extended attributes.
        with tempfile.TemporaryDirectory() as temporary:
            bundle = Path(temporary) / 'Example.app'
            binary = bundle / 'Contents/MacOS/viewer'
            binary.parent.mkdir(parents=True)
            binary.write_bytes(b'executable bytes')
            packaging.run(['xattr', '-w', 'com.example.note', 'x', bundle])
            packaging.run(['xattr', '-w', 'com.example.note', 'x', binary])
            archive, _ = packaging.create_archives(bundle)
            with tarfile.open(archive) as packed:
                names = packed.getnames()
            self.assertIn('Example.app/Contents/MacOS/viewer', names)
            self.assertEqual([n for n in names if Path(n).name.startswith('._')], [])

    def test_packaging_failure_keeps_previous_archives(self):
        with tempfile.TemporaryDirectory() as temporary:
            bundle = Path(temporary) / 'Example.app'
            bundle.mkdir()
            archive = bundle.with_suffix('.app.tar.gz')
            manual = bundle.with_suffix('.app.zip')
            archive.write_bytes(b'previous updater')
            manual.write_bytes(b'previous zip')
            run = packaging.run
            def fail_zip(args):
                if args[0] == 'ditto':
                    raise RuntimeError('packaging failed')
                return run(args)
            with patch.object(packaging, 'run', side_effect=fail_zip):
                with self.assertRaisesRegex(RuntimeError, 'packaging failed'):
                    packaging.create_archives(bundle)
            self.assertEqual(archive.read_bytes(), b'previous updater')
            self.assertEqual(manual.read_bytes(), b'previous zip')


if __name__ == '__main__':
    unittest.main()

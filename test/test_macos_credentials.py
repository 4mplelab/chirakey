import importlib.util
import io
import json
from pathlib import Path
import tarfile
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location('credentials', ROOT / 'scripts/macos-credentials.py')
helper = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helper)


class FixedCredentialsTests(unittest.TestCase):
    def test_release_pin_matches_source_and_signed_artifact(self):
        value = helper.check()
        self.assertEqual(value['version'], '1.0.0')
        self.assertEqual(set(value['architectures']), {'arm64', 'x86_64'})

    def test_staging_preserves_every_signed_byte_and_rejects_modification(self):
        with tempfile.TemporaryDirectory() as temporary:
            app = Path(temporary) / 'Example.app'
            one = helper.stage(app)
            helper.verify_copy(one)
            executable = one / 'Contents/MacOS/Keymap Viewer Authentication'
            with executable.open('ab') as stream:
                stream.write(b'changed')
            with self.assertRaisesRegex(RuntimeError, 'bytes changed'):
                helper.verify_copy(one)
            two = helper.stage(app)
            helper.verify_copy(two)

    def test_ordinary_build_never_recompiles_or_resigns_pinned_helper(self):
        with patch.object(helper.subprocess, 'run') as run:
            helper.build()
            run.assert_not_called()

    def test_unsafe_archive_paths_and_links_are_rejected(self):
        for name, link in [('../outside', False), (helper.NAME + '/escape', True)]:
            with self.subTest(name=name), tempfile.TemporaryDirectory() as temporary:
                archive = Path(temporary) / 'unsafe.tar.gz'
                with tarfile.open(archive, 'w:gz') as tar:
                    member = tarfile.TarInfo(name)
                    if link:
                        member.type = tarfile.SYMTYPE
                        member.linkname = '/tmp/outside'
                    tar.addfile(member, io.BytesIO())
                with patch.object(helper, 'ARCHIVE', archive), patch.object(helper, 'check', return_value={}):
                    with self.assertRaisesRegex(RuntimeError, 'Invalid pinned'):
                        helper.stage(Path(temporary) / 'App.app')


if __name__ == '__main__':
    unittest.main()

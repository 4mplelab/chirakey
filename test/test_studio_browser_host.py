import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('studio_browser_host', ROOT / 'scripts/studio-browser-host.py')
host = importlib.util.module_from_spec(spec)
spec.loader.exec_module(host)


class BrowserHostTests(unittest.TestCase):
    def test_identity_is_stable_without_utf8_as_the_default_locale(self):
        code = "import runpy; h=runpy.run_path('scripts/studio-browser-host.py'); print(h['extension_id']())"
        env = dict(os.environ, LC_ALL='C', PYTHONUTF8='0', PYTHONCOERCECLOCALE='0')
        result = subprocess.run([sys.executable, '-c', code], cwd=ROOT, env=env,
                                stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=True)
        self.assertEqual(result.stdout.decode('ascii').strip(), 'kdopaijmgkahdnmeldgbpdcggpbegkga')

    def test_registration_paths_for_each_platform(self):
        home = Path('/user')
        self.assertEqual(host.destination('chrome', home, 'darwin'), home / 'Library/Application Support/Google/Chrome/NativeMessagingHosts' / (host.HOST + '.json'))
        self.assertEqual(host.destination('edge', home, 'win32'), home / 'AppData/Local/Keymap Viewer/Browser/edge' / (host.HOST + '.json'))
        with patch.dict(os.environ, {'XDG_CONFIG_HOME': '/custom'}):
            self.assertEqual(host.destination('vivaldi', home, 'linux'), Path('/custom/vivaldi/NativeMessagingHosts') / (host.HOST + '.json'))

    def test_install_and_uninstall_touch_only_the_selected_registration(self):
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory)
            executable = base / 'viewer'
            executable.write_bytes(b'test executable')
            target = base / 'NativeMessagingHosts' / (host.HOST + '.json')
            other = base / 'NativeMessagingHosts/other.json'
            target.parent.mkdir()
            other.write_text('preserve', encoding='utf-8')
            # Use the non-registry branch even when the test itself is run on Windows.
            with patch.object(host.sys, 'platform', 'linux'), patch.object(host, 'destination', return_value=target):
                with patch.object(sys, 'argv', ['host', 'install', '--browser', 'chrome', '--app', str(executable)]):
                    host.main()
                saved = json.loads(target.read_text(encoding='utf-8'))
                self.assertEqual(saved['allowed_origins'], ['chrome-extension://kdopaijmgkahdnmeldgbpdcggpbegkga/'])
                self.assertEqual(saved['path'], str(executable.resolve()))
                with patch.object(sys, 'argv', ['host', 'uninstall', '--browser', 'chrome']):
                    host.main()
            self.assertFalse(target.exists())
            self.assertEqual(other.read_text(encoding='utf-8'), 'preserve')


if __name__ == '__main__':
    unittest.main()

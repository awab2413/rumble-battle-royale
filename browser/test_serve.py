"""Launcher selection tests. These never open Chrome or start a host."""
import argparse
import hashlib
from pathlib import Path
import tempfile
import unittest
import zipfile
from unittest.mock import patch

import serve
from mac import build as mac


class HostSelection(unittest.TestCase):
    def setUp(self):
        self.args = argparse.Namespace(auto=True, hd=False, port=None, build_only=False, runtime=None)
        self.mock(serve.sys, "platform", new="darwin")
        self.machine = self.mock(serve.platform, "machine", return_value="arm64")
        self.running = self.mock(serve, "running", return_value=False)
        self.node = self.mock(serve, "dependencies", return_value="/bin/node")
        self.prepare = self.mock(serve, "prepare")
        self.hd = self.mock(serve, "build_hd")

    def mock(self, obj, key, **kwargs):
        mocked = patch.object(obj, key, **kwargs)
        self.addCleanup(mocked.stop)
        return mocked.start()

    def test_apple_silicon(self):
        self.assertEqual(serve.select_host(self.args), (5188, True, "/bin/node"))
        self.hd.assert_called_once_with("/bin/node")

    def test_reuses_active_game(self):
        for port in [5186, 5188]:
            self.running.side_effect = lambda p, *a, **kw: p == port
            self.assertEqual(serve.select_host(self.args), (port, port == 5188, None))
        self.node.assert_not_called()
        self.prepare.assert_not_called()
        self.hd.assert_not_called()

    def test_other_hardware(self):
        self.machine.return_value = "x86_64"
        self.assertEqual(serve.select_host(self.args), (5186, False, "/bin/node"))
        self.hd.assert_not_called()

    def test_rejected_mac_core(self):
        self.hd.side_effect = ValueError("digest mismatch")
        with patch("builtins.print") as notice:
            self.assertEqual(serve.select_host(self.args), (5186, False, "/bin/node"))
            self.assertIn("digest mismatch", notice.call_args.args[0])
        self.prepare.assert_called_once_with(None)
        self.args.auto, self.args.hd = False, True
        with self.assertRaisesRegex(ValueError, "digest mismatch"):
            serve.select_host(self.args)

    def test_explicit_browser_build(self):
        self.args.auto, self.args.build_only, self.args.port = False, True, 5190
        self.assertEqual(serve.select_host(self.args), (5190, False, "/bin/node"))
        self.running.assert_not_called()
        self.hd.assert_not_called()

    def test_browser_verification_failure_stops_both(self):
        self.prepare.side_effect = ValueError("unverified runtime")
        with self.assertRaisesRegex(ValueError, "unverified runtime"):
            serve.select_host(self.args)
        self.hd.assert_not_called()


class MacRuntime(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.core = Path(temp.name) / mac.CORE
        output = patch.object(mac, "OUTPUT", self.core.parent)
        output.start()
        self.addCleanup(output.stop)
        curl = patch.object(mac.subprocess, "run")
        self.download = curl.start()
        self.addCleanup(curl.stop)

    def archive(self, data, name=mac.CORE):
        def retrieve(command, **kwargs):
            path = command[command.index("--output") + 1]
            with zipfile.ZipFile(path, "w") as bundle:
                bundle.writestr(name, data)
        self.download.side_effect = retrieve

    def test_reuse_either_verified_core_and_return_its_actual_digest(self):
        first, second = b"first tested core", b"second tested core"
        digests = [hashlib.sha256(data).hexdigest() for data in (first, second)]
        with patch.object(mac, "DIGESTS", frozenset(digests)):
            self.archive(second)
            self.assertEqual(mac.runtime(), digests[1])
            self.assertEqual(self.core.read_bytes(), second)
            self.core.write_bytes(first)
            self.assertEqual(mac.runtime(), digests[0])
            self.assertEqual(self.core.read_bytes(), first)
        self.download.assert_called_once()

    def test_unknown_cached_runtime_stays_untouched(self):
        self.core.write_bytes(b"unverified")
        with self.assertRaisesRegex(ValueError, "tested Mac"):
            mac.runtime()
        self.download.assert_not_called()
        self.assertEqual(self.core.read_bytes(), b"unverified")

    def test_unknown_download_never_installs(self):
        self.archive(b"unverified")
        with self.assertRaisesRegex(ValueError, "tested Mac"):
            mac.runtime()
        self.assertEqual(list(self.core.parent.iterdir()), [])

    def test_incomplete_archive_triggers_browser_fallback(self):
        self.archive(b"unexpected", "different-file")
        with self.assertRaisesRegex(ValueError, "archive"):
            mac.runtime()
        self.assertEqual(list(self.core.parent.iterdir()), [])


if __name__ == "__main__":
    unittest.main()

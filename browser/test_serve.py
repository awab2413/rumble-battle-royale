"""Launcher selection tests. These never open Chrome or start a host."""
import argparse
import unittest
from unittest.mock import patch

import serve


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


if __name__ == "__main__":
    unittest.main()

import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from sterlings_idle_agent import launch_agent, session_control


class SessionControlTests(unittest.TestCase):
    def test_write_session_status_includes_allow_user_quit(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            data_dir = Path(tmp)
            session_control.write_session_status(
                signed_in=False,
                allow_user_quit=True,
                data_dir=data_dir,
            )
            payload = json.loads(session_control.session_status_path(data_dir).read_text())
            self.assertFalse(payload["signedIn"])
            self.assertTrue(payload["allowUserQuit"])

    def test_clear_session_status_preserves_allow_user_quit(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            data_dir = Path(tmp)
            session_control.write_session_status(
                signed_in=True,
                user_email="user@example.com",
                allow_user_quit=True,
                data_dir=data_dir,
            )
            session_control.clear_session_status(data_dir)
            payload = json.loads(session_control.session_status_path(data_dir).read_text())
            self.assertFalse(payload["signedIn"])
            self.assertTrue(payload["allowUserQuit"])
            self.assertEqual(payload["userEmail"], "")

    def test_quit_request_round_trip(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            data_dir = Path(tmp)
            self.assertFalse(session_control.consume_quit_request(data_dir))
            session_control.request_quit(data_dir, reason="status-menu")
            self.assertTrue(session_control.consume_quit_request(data_dir))
            self.assertFalse(session_control.consume_quit_request(data_dir))


class LaunchAgentTests(unittest.TestCase):
    def test_bootout_uses_idleagent_label(self) -> None:
        with mock.patch("sterlings_idle_agent.launch_agent.sys.platform", "darwin"), mock.patch(
            "sterlings_idle_agent.launch_agent.os.getuid", return_value=502
        ), mock.patch("sterlings_idle_agent.launch_agent.subprocess.run") as run:
            run.return_value = mock.Mock(returncode=0, stdout="", stderr="")
            self.assertTrue(launch_agent.bootout_launch_agent())
            run.assert_called_once_with(
                ["launchctl", "bootout", "gui/502/com.sterlingsworks.idleagent"],
                capture_output=True,
                text=True,
                timeout=10,
                check=False,
            )


if __name__ == "__main__":
    unittest.main()

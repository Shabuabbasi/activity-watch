import time
import urllib.error

import pytest
from aw_core.models import Event

from aw_server import forwarder


@pytest.fixture
def queue_path(tmp_path):
    return tmp_path / "backend-queue.jsonl"


def _signed_in_identity(employee_id="emp-1"):
    return {
        "accessToken": "test-access-token",
        "employeeId": employee_id,
        "deviceId": "11111111-1111-1111-1111-111111111111",
        "sessionId": "session-1",
    }


class FakeHTTPError(urllib.error.HTTPError):
    def __init__(self, code):
        super().__init__("http://backend.example/api/events/ingest", code, "error", {}, None)


# --- _EventQueue: durability across "restarts" -------------------------------


def test_add_then_persists_to_disk(queue_path):
    queue = forwarder._EventQueue(queue_path)
    queue.add({"bucket_id": "aw-watcher-window_host", "event": {"timestamp": "x"}})
    assert queue_path.exists()
    assert len(queue) == 1


def test_a_fresh_queue_recovers_items_after_a_simulated_restart(queue_path):
    first = forwarder._EventQueue(queue_path)
    first.add({"bucket_id": "aw-watcher-window_host", "event": {"timestamp": "1"}})
    first.add({"bucket_id": "aw-watcher-afk_host", "event": {"timestamp": "2"}})

    # Simulate aw-server restarting: a brand new queue instance over the same file.
    second = forwarder._EventQueue(queue_path)
    assert len(second) == 2
    assert second.peek()["payload"]["event"]["timestamp"] == "1"


def test_pop_removes_the_oldest_item_and_preserves_order(queue_path):
    queue = forwarder._EventQueue(queue_path)
    queue.add({"bucket_id": "a", "event": {"timestamp": "1"}})
    queue.add({"bucket_id": "b", "event": {"timestamp": "2"}})
    assert queue.peek()["payload"]["bucket_id"] == "a"
    queue.pop()
    assert queue.peek()["payload"]["bucket_id"] == "b"
    assert len(queue) == 1


def test_an_empty_queue_removes_its_backing_file(queue_path):
    queue = forwarder._EventQueue(queue_path)
    queue.add({"bucket_id": "a", "event": {}})
    queue.pop()
    assert len(queue) == 0
    assert not queue_path.exists()


def test_clear_removes_all_items_and_backing_file(queue_path):
    queue = forwarder._EventQueue(queue_path)
    queue.add({"bucket_id": "a", "event": {}})
    queue.add({"bucket_id": "b", "event": {}})
    assert queue.clear() == 2
    assert len(queue) == 0
    assert not queue_path.exists()


def test_entry_count_is_bounded_and_drops_the_oldest(queue_path):
    queue = forwarder._EventQueue(queue_path, max_entries=3)
    for i in range(5):
        queue.add({"bucket_id": str(i), "event": {}})
    assert len(queue) == 3
    # The two oldest (0, 1) should have been dropped; 2, 3, 4 remain.
    remaining = []
    while len(queue):
        remaining.append(queue.peek()["payload"]["bucket_id"])
        queue.pop()
    assert remaining == ["2", "3", "4"]


def test_byte_size_is_bounded_and_drops_the_oldest(queue_path):
    queue = forwarder._EventQueue(queue_path, max_bytes=200)
    for i in range(20):
        queue.add({"bucket_id": f"bucket-{i}", "event": {"data": {"title": "x" * 20}}})
    # However many survived, the file on disk must respect the byte cap.
    assert len(queue) >= 1
    assert queue_path.stat().st_size <= 200 or len(queue) == 1


def test_entries_older_than_max_age_are_pruned(queue_path):
    queue = forwarder._EventQueue(queue_path, max_age_seconds=0.05)
    queue.add({"bucket_id": "stale", "event": {}})
    time.sleep(0.1)
    queue.add({"bucket_id": "fresh", "event": {}})
    # Triggers _prune() via peek(); only "fresh" (added after the sleep) can survive
    # if timing is generous, but at minimum "stale" must be gone.
    remaining = []
    while len(queue):
        remaining.append(queue.peek()["payload"]["bucket_id"])
        queue.pop()
    assert "stale" not in remaining


def test_record_attempt_increments_the_head_items_counter(queue_path):
    queue = forwarder._EventQueue(queue_path)
    queue.add({"bucket_id": "a", "event": {}})
    queue.record_attempt()
    queue.record_attempt()
    assert queue.peek()["attempts"] == 2


# --- _Backoff -----------------------------------------------------------------


def test_backoff_starts_ready_and_becomes_unready_after_a_failure():
    backoff = forwarder._Backoff(base=1.0)
    assert backoff.ready() is True
    backoff.failed()
    assert backoff.ready() is False
    assert backoff.remaining() > 0


def test_backoff_succeeded_resets_failure_state():
    backoff = forwarder._Backoff(base=1.0)
    backoff.failed()
    backoff.failed()
    assert backoff.failures == 2
    backoff.succeeded()
    assert backoff.failures == 0
    assert backoff.ready() is True


# --- _post_event_sync: HTTP outcome classification ----------------------------


@pytest.fixture
def signed_in(monkeypatch):
    monkeypatch.setattr(forwarder, "_load_identity", lambda: _signed_in_identity())


def test_a_successful_post_is_classified_ok(monkeypatch, signed_in):
    class FakeResponse:
        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

    monkeypatch.setattr(forwarder, "urlopen", lambda *a, **k: FakeResponse())
    payload = {"bucket_id": "a", "employeeId": "emp-1"}
    outcome = forwarder._post_event_sync("http://backend.example/api/events/ingest", payload)
    assert outcome == "ok"


def test_post_without_signed_in_employee_is_skip_auth(monkeypatch):
    monkeypatch.setattr(forwarder, "_load_identity", lambda: {})
    outcome = forwarder._post_event_sync(
        "http://backend.example/api/events/ingest",
        {"bucket_id": "a", "employeeId": "emp-1"},
    )
    assert outcome == "skip_auth"


def test_post_for_a_different_employee_is_permanent(monkeypatch, signed_in):
    outcome = forwarder._post_event_sync(
        "http://backend.example/api/events/ingest",
        {"bucket_id": "a", "employeeId": "emp-other"},
    )
    assert outcome == "permanent"


@pytest.mark.parametrize("code", [400, 409, 413, 422])
def test_permanent_http_statuses_are_classified_permanent_not_retried(monkeypatch, signed_in, code):
    def raise_error(*a, **k):
        raise FakeHTTPError(code)

    monkeypatch.setattr(forwarder, "urlopen", raise_error)
    payload = {"bucket_id": "a", "employeeId": "emp-1"}
    outcome = forwarder._post_event_sync("http://backend.example/api/events/ingest", payload)
    assert outcome == "permanent"


@pytest.mark.parametrize("code", [500, 502, 503, 429])
def test_server_error_http_statuses_are_classified_retry(monkeypatch, signed_in, code):
    def raise_error(*a, **k):
        raise FakeHTTPError(code)

    monkeypatch.setattr(forwarder, "urlopen", raise_error)
    payload = {"bucket_id": "a", "employeeId": "emp-1"}
    outcome = forwarder._post_event_sync("http://backend.example/api/events/ingest", payload)
    assert outcome == "retry"


def test_a_network_error_is_classified_retry(monkeypatch, signed_in):
    def raise_error(*a, **k):
        raise OSError("connection refused")

    monkeypatch.setattr(forwarder, "urlopen", raise_error)
    payload = {"bucket_id": "a", "employeeId": "emp-1"}
    outcome = forwarder._post_event_sync("http://backend.example/api/events/ingest", payload)
    assert outcome == "retry"


# --- send_heartbeat: end-to-end queuing behavior -------------------------------


@pytest.fixture
def isolated_forwarder_state(monkeypatch, tmp_path):
    """Point the module's singletons at a scratch queue/backoff so tests never
    touch the real user data dir or leak state between tests."""
    monkeypatch.setattr(forwarder, "_queue", forwarder._EventQueue(tmp_path / "queue.jsonl"))
    monkeypatch.setattr(forwarder, "_backoff", forwarder._Backoff(base=0.01, maximum=0.02))
    monkeypatch.setattr(forwarder, "_load_identity", lambda: _signed_in_identity())
    yield
    forwarder._shutdown.set()
    if forwarder._flush_thread is not None:
        forwarder._flush_thread.join(timeout=2)
    forwarder._shutdown.clear()
    monkeypatch.setattr(forwarder, "_flush_thread", None)


def test_send_heartbeat_without_login_does_not_queue_or_send(monkeypatch, isolated_forwarder_state):
    sent = {"called": False}

    def mark_sent(*a, **k):
        sent["called"] = True
        raise AssertionError("urlopen must not be called when logged out")

    monkeypatch.setattr(forwarder, "_load_identity", lambda: {})
    monkeypatch.setattr(forwarder, "urlopen", mark_sent)

    event = Event(timestamp="2026-01-01T00:00:00Z", duration=1, data={"app": "Terminal"})
    forwarder.send_heartbeat("http://backend.example/api/events/ingest", "aw-watcher-window_host", event)

    time.sleep(0.2)
    assert sent["called"] is False
    assert len(forwarder._queue) == 0


def test_a_failed_fast_path_send_is_queued_for_retry_instead_of_dropped(monkeypatch, isolated_forwarder_state):
    def raise_error(*a, **k):
        raise OSError("backend down")

    monkeypatch.setattr(forwarder, "urlopen", raise_error)

    event = Event(timestamp="2026-01-01T00:00:00Z", duration=1, data={"app": "Terminal"})
    forwarder.send_heartbeat("http://backend.example/api/events/ingest", "aw-watcher-window_host", event)

    # The fast path runs on the executor; give it a moment to fail and enqueue.
    deadline = time.time() + 2
    while len(forwarder._queue) == 0 and time.time() < deadline:
        time.sleep(0.05)
    assert len(forwarder._queue) == 1
    assert forwarder._queue.peek()["payload"]["bucket_id"] == "aw-watcher-window_host"
    assert forwarder._queue.peek()["payload"]["employeeId"] == "emp-1"


def test_a_queued_event_is_delivered_once_the_backend_recovers(monkeypatch, isolated_forwarder_state):
    calls = {"count": 0}

    class FakeResponse:
        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

    def flaky_urlopen(*a, **k):
        calls["count"] += 1
        if calls["count"] == 1:
            raise OSError("backend down")
        return FakeResponse()

    monkeypatch.setattr(forwarder, "urlopen", flaky_urlopen)

    event = Event(timestamp="2026-01-01T00:00:00Z", duration=1, data={"app": "Terminal"})
    forwarder.send_heartbeat("http://backend.example/api/events/ingest", "aw-watcher-window_host", event)

    # First attempt fails and queues; the flush loop should then retry (backoff
    # is configured with a tiny base/max in isolated_forwarder_state) and succeed.
    # Wait for the actual completion signal (>=2 calls), not just "queue is
    # empty", since the queue starts empty and briefly stays that way before the
    # async fast-path attempt has even run.
    deadline = time.time() + 3
    while calls["count"] < 2 and time.time() < deadline:
        time.sleep(0.05)
    assert calls["count"] >= 2
    # Give the flush loop a moment to pop after the successful second call.
    deadline = time.time() + 2
    while len(forwarder._queue) != 0 and time.time() < deadline:
        time.sleep(0.05)
    assert len(forwarder._queue) == 0


def test_queued_events_from_a_previous_employee_are_dropped_not_sent(monkeypatch, isolated_forwarder_state):
    sent = {"count": 0}

    class FakeResponse:
        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

    def counting_urlopen(*a, **k):
        sent["count"] += 1
        return FakeResponse()

    monkeypatch.setattr(forwarder, "urlopen", counting_urlopen)
    # Backlog from employee A while the live identity is employee B (emp-1).
    forwarder._queue.add(
        {
            "bucket_id": "aw-watcher-window_host",
            "employeeId": "emp-old",
            "event": {"timestamp": "x"},
        }
    )
    forwarder._ensure_flush_thread("http://backend.example/api/events/ingest")

    deadline = time.time() + 2
    while len(forwarder._queue) != 0 and time.time() < deadline:
        time.sleep(0.05)
    assert len(forwarder._queue) == 0
    assert sent["count"] == 0


def test_logout_discards_the_durable_queue(monkeypatch, isolated_forwarder_state):
    forwarder._queue.add(
        {
            "bucket_id": "aw-watcher-window_host",
            "employeeId": "emp-1",
            "event": {"timestamp": "x"},
        }
    )
    monkeypatch.setattr(forwarder, "_load_identity", lambda: {})
    forwarder._ensure_flush_thread("http://backend.example/api/events/ingest")

    deadline = time.time() + 2
    while len(forwarder._queue) != 0 and time.time() < deadline:
        time.sleep(0.05)
    assert len(forwarder._queue) == 0


def test_a_permanently_rejected_event_is_dropped_not_retried_forever(monkeypatch, isolated_forwarder_state):
    def raise_error(*a, **k):
        raise FakeHTTPError(400)

    monkeypatch.setattr(forwarder, "urlopen", raise_error)

    # Force the queue path directly (bypassing the fast path) to exercise the
    # flush loop's permanent-status handling deterministically.
    forwarder._queue.add({"bucket_id": "bad", "employeeId": "emp-1", "event": {"timestamp": "x"}})
    forwarder._ensure_flush_thread("http://backend.example/api/events/ingest")

    deadline = time.time() + 2
    while len(forwarder._queue) != 0 and time.time() < deadline:
        time.sleep(0.05)
    assert len(forwarder._queue) == 0


def test_a_successful_send_never_touches_the_durable_queue(monkeypatch, isolated_forwarder_state):
    class FakeResponse:
        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

    monkeypatch.setattr(forwarder, "urlopen", lambda *a, **k: FakeResponse())

    event = Event(timestamp="2026-01-01T00:00:00Z", duration=1, data={"app": "Terminal"})
    forwarder.send_heartbeat("http://backend.example/api/events/ingest", "aw-watcher-window_host", event)

    time.sleep(0.2)
    assert len(forwarder._queue) == 0

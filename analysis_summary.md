 # ActivityWatch code analysis summary

## What the project already captures

The codebase already captures activity-related metadata, not raw screen images.

### 1. Window/app activity
- The watcher in [activitywatch/aw-watcher-window/aw_watcher_window/main.py](activitywatch/aw-watcher-window/aw_watcher_window/main.py) polls the currently active window/app.
- It gathers information such as the current window title and related app metadata.
- It wraps that information into an Event object and sends it periodically.

### 2. AFK/active state
- The watcher in [activitywatch/aw-watcher-afk/aw_watcher_afk/afk.py](activitywatch/aw-watcher-afk/aw_watcher_afk/afk.py) tracks whether the user is active or idle.
- It emits AFK status events based on input activity.

## What it does not appear to capture

I did not find code that captures:
- screenshots
- raw screen pixels
- screen recordings
- visual frame content

So the current implementation is focused on activity metadata rather than visual screen capture.

## Workflow to send events

Yes, there is an existing workflow to send events.

### Event flow
1. A watcher creates a bucket using the client layer in [activitywatch/aw-client/aw_client/client.py](activitywatch/aw-client/aw_client/client.py).
2. The watcher builds an Event object.
3. It calls the client’s heartbeat method.
4. The client serializes the event and posts it to the server API.
5. The server in [activitywatch/aw-server/aw_server/api.py](activitywatch/aw-server/aw_server/api.py) receives the heartbeat and stores or merges it.

### Key files involved
- [activitywatch/aw-watcher-window/aw_watcher_window/main.py](activitywatch/aw-watcher-window/aw_watcher_window/main.py)
- [activitywatch/aw-watcher-afk/aw_watcher_afk/afk.py](activitywatch/aw-watcher-afk/aw_watcher_afk/afk.py)
- [activitywatch/aw-client/aw_client/client.py](activitywatch/aw-client/aw_client/client.py)
- [activitywatch/aw-server/aw_server/api.py](activitywatch/aw-server/aw_server/api.py)

## Bottom line

- The project already captures activity and state events.
- It does not appear to capture screen images by default.
- There is a working event-sending workflow already in place through the watcher/client/server pipeline.

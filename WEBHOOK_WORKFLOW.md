# ActivityWatch Webhook Workflow

A simple workflow that captures screen/window data from ActivityWatch and sends it to a Pipedream webhook endpoint every 2 minutes.

## Features

- ✅ Captures window/screen activity data from ActivityWatch
- ✅ Sends data to Pipedream webhook every 2 minutes (configurable)
- ✅ Includes timestamps, app names, window titles
- ✅ User and hostname metadata
- ✅ Easy to extend and customize

## Prerequisites

- ActivityWatch server running locally on `http://127.0.0.1:5600`
- Python dependencies installed (aw-client)
- Pipedream webhook URL

## Setup

### 1. Ensure ActivityWatch is running

```bash
# In one terminal
source .venv/bin/activate
aw-server --testing --host 127.0.0.1 --port 5600
```

### 2. Ensure window watcher is running

```bash
# In another terminal
source .venv/bin/activate
aw-watcher-window --testing --host 127.0.0.1 --port 5600 --poll-time 2
```

(You may need to grant macOS permissions as described in GETTING_STARTED.md)

## Usage

### Run with your Pipedream webhook

```bash
source .venv/bin/activate
WEBHOOK_URL=https://eocky8fd9iom6rn.m.pipedream.net python activity-webhook-workflow.py
```

### Configuration

Use environment variables to customize behavior:

```bash
# Custom poll interval (default: 120 seconds)
POLL_INTERVAL=60 WEBHOOK_URL=<your-url> python activity-webhook-workflow.py

# Custom ActivityWatch server
AW_SERVER_URL=http://localhost:5601 WEBHOOK_URL=<your-url> python activity-webhook-workflow.py

# All together
POLL_INTERVAL=120 \
  AW_SERVER_URL=http://127.0.0.1:5600 \
  WEBHOOK_URL=https://eocky8fd9iom6rn.m.pipedream.net \
  python activity-webhook-workflow.py
```

## Data Format

The workflow sends JSON data to your webhook in this format:

```json
{
  "timestamp": "2026-07-14T18:55:00.123456",
  "user": "hassan",
  "hostname": "Hassan.local",
  "event_count": 5,
  "events": [
    {
      "timestamp": "2026-07-14T18:54:58.123456",
      "duration": 2.0,
      "app": "VS Code",
      "title": "activity-watch - workspace",
      "window": "VS Code"
    },
    {
      "timestamp": "2026-07-14T18:54:56.654321",
      "duration": 1.346135,
      "app": "Chrome",
      "title": "GitHub - activity-watch",
      "window": "Chrome"
    }
  ],
  "metadata": {
    "poll_interval": 120,
    "aw_server": "http://127.0.0.1:5600"
  }
}
```

## How It Works

1. **Connects** to the local ActivityWatch server
2. **Queries** the window watcher bucket for recent events (last 2 minutes)
3. **Extracts** relevant data (app name, window title, timestamps)
4. **Formats** the data into a JSON payload
5. **Sends** to your Pipedream webhook via HTTP POST
6. **Repeats** every 2 minutes (or custom interval)

## Workflow Execution Log

Example output:

```
🚀 Starting ActivityWatch Webhook Workflow
   Webhook URL: https://eocky8fd9iom6rn.m.pipedream.net
   Poll Interval: 120 seconds
   ActivityWatch Server: http://127.0.0.1:5600

⏳ Waiting for first poll in 120 seconds...
   Press Ctrl+C to stop

⏰ [2026-07-14 18:55:00] Running workflow...
   📈 Captured 5 events
   📦 Payload size: 1245 bytes
📤 Sending data to webhook: https://eocky8fd9iom6rn.m.pipedream.net
✅ Successfully sent data (Status: 200)
```

## Troubleshooting

### "No window watcher bucket found"

Make sure the window watcher is running:

```bash
aw-watcher-window --testing --host 127.0.0.1 --port 5600 --poll-time 2
```

### "Error connecting to ActivityWatch server"

Ensure the server is running on the correct URL:

```bash
aw-server --testing --host 127.0.0.1 --port 5600
```

### "Error sending to webhook"

Check that your Pipedream webhook URL is correct and accessible. Test with curl:

```bash
curl -X POST https://eocky8fd9iom6rn.m.pipedream.net \
  -H "Content-Type: application/json" \
  -d '{"test": "data"}'
```

## Next Steps

- Create a dedicated API endpoint to receive this data
- Store the data in a database
- Build a dashboard to visualize the activity
- Add authentication to the webhook
- Add data filtering and aggregation
- Set up automatic notifications based on activity patterns

## Files

- `activity-webhook-workflow.py` - Main workflow script
- `WEBHOOK_WORKFLOW.md` - This documentation

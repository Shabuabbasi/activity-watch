# Getting Started with ActivityWatch

This guide will help you set up and run ActivityWatch locally for development.

## Prerequisites

Before you begin, ensure you have the following installed:

- **Python 3.13+** (or use your system Python)
- **Node.js 20+** (for the web UI)
- **Poetry** (Python dependency manager)
- **Git** (for version control)

### Check your versions:

```bash
python --version
node --version
npm --version
poetry --version
```

## Installation

### 1. Clone the repository

```bash
git clone https://github.com/ActivityWatch/activitywatch.git
cd activitywatch
```

### 2. Create a Python virtual environment

```bash
python -m venv .venv
source .venv/bin/activate  # On Windows: .venv\Scripts\activate
```

### 3. Install Python dependencies

```bash
poetry install
```

This installs all dependencies for:
- `aw-core` - Core library
- `aw-client` - Client library
- `aw-server` - Server
- `aw-watcher-afk` - AFK watcher
- `aw-watcher-window` - Window watcher

```bash
pip install -e ./aw-core
pip install -e ./aw-client
pip install -e ./aw-server
pip install -e ./aw-watcher-afk
pip install -e ./aw-watcher-window
```

### 4. Install Node.js dependencies for the web UI

```bash
cd ./aw-server/aw-webui
npm install
cd ../../
```

## Running the Project

### 1. Start the ActivityWatch server

```bash
source .venv/bin/activate  # If not already activated
aw-server --testing --host 127.0.0.1 --port 5600
```

The server will start at: **http://127.0.0.1:5600**

### 2. Start the Web UI (in a new terminal)

```bash
cd ./aw-server/aw-webui
npm run serve
```

The web UI will be available at: **http://127.0.0.1:8080**

### 3. Start the window watcher (in another new terminal)

```bash
source .venv/bin/activate
aw-watcher-window --testing --host 127.0.0.1 --port 5600 --poll-time 2
```

### 4. Start the AFK watcher (optional, in another terminal)

```bash
source .venv/bin/activate
aw-watcher-afk --testing --host 127.0.0.1 --port 5600
```

## macOS-Specific Setup

### Grant Permissions for Window Capture

If the window watcher fails with:
```
Not authorised to send Apple events to System Events.
```

You need to grant permissions:

1. Open **System Settings** → **Privacy & Security** → **Automation**
2. Find your terminal app (Terminal, iTerm, etc.)
3. Enable **System Events** checkbox
4. Also check **Accessibility** if prompted
5. Restart the watcher

## Verifying the Setup

### Check server API

```bash
curl http://127.0.0.1:5600/api/0/info
```

You should see server information like hostname, version, and device ID.

### Create a test bucket

```bash
curl -X POST http://127.0.0.1:5600/api/0/buckets/test-bucket \
  -H "Content-Type: application/json" \
  -d '{"type":"test","client":"test","hostname":"test"}'
```

### Send a test heartbeat

```bash
curl -X POST "http://127.0.0.1:5600/api/0/buckets/test-bucket/heartbeat?pulsetime=1" \
  -H "Content-Type: application/json" \
  -d '{"timestamp":"2026-07-14T18:00:00+00:00","duration":0,"data":{"app":"test","title":"test"}}'
```

## Troubleshooting

### Port already in use

If port 5600 is already in use, change it:

```bash
aw-server --testing --host 127.0.0.1 --port 5601
```

### Virtual environment not activating

Make sure you're in the project root directory:

```bash
cd /path/to/activitywatch
source .venv/bin/activate
```

### Node modules issues

If the web UI fails to start, reinstall dependencies:

```bash
cd ./aw-server/aw-webui
rm -rf node_modules package-lock.json
npm install
npm run serve
```

### Database issues

To reset the testing database:

```bash
rm -rf ~/.local/share/activitywatch/aw-server/peewee-sqlite-testing.v2.db
```

## Project Structure

```
activitywatch/
├── aw-core/              # Core data models and storage
├── aw-client/            # Client library for communicating with the server
├── aw-server/            # REST API server
│   └── aw-webui/         # Web UI (Vue.js frontend)
├── aw-watcher-afk/       # AFK detection watcher
├── aw-watcher-window/    # Active window tracking watcher
└── aw-watcher-input/     # Input/keyboard tracking watcher (optional)
```

## API Endpoints

Once the server is running, you can access:

- **Info**: `GET http://127.0.0.1:5600/api/0/info`
- **Buckets**: `GET http://127.0.0.1:5600/api/0/buckets/`
- **Create Bucket**: `POST http://127.0.0.1:5600/api/0/buckets/{bucket_id}`
- **Heartbeat**: `POST http://127.0.0.1:5600/api/0/buckets/{bucket_id}/heartbeat?pulsetime={seconds}`
- **Query Events**: `GET http://127.0.0.1:5600/api/0/buckets/{bucket_id}/events`

## Development Tips

### Enable debug logging

```bash
LOG_LEVEL=DEBUG aw-watcher-window --testing --host 127.0.0.1 --port 5600
```

### Run tests

```bash
cd aw-core && pytest
cd ../aw-server && pytest
```

### Build the project

```bash
make build
```

## Next Steps

- Read the full [project document](DOCUMENTATION.md) (architecture, enterprise dashboard, agent, API, deploy)
- Explore the [ActivityWatch Documentation](https://docs.activitywatch.net/)
- Check out the [GitHub Repository](https://github.com/ActivityWatch/activitywatch)
- Read the [Contributing Guide](CONTRIBUTING.md)

## Getting Help

If you encounter issues:

1. Check the [GitHub Issues](https://github.com/ActivityWatch/activitywatch/issues)
2. Review the [Documentation](https://docs.activitywatch.net/)
3. Join the [Discord Community](https://discord.gg/VU9Ayya)

---

**Last Updated**: 2026-07-14

aw-server
============

[![Build Status](https://github.com/ActivityWatch/aw-server/workflows/Build/badge.svg?branch=master)](https://github.com/ActivityWatch/aw-server/actions?query=workflow%3ABuild+branch%3Amaster)
[![Coverage Status](https://codecov.io/gh/ActivityWatch/aw-server/branch/master/graph/badge.svg)](https://codecov.io/gh/ActivityWatch/aw-server)


ActivityWatch server, for secure storage and retrieval of all your Quantified Self data.

**Note:** In the future this will no longer be the default server used by ActivityWatch, instead we will be using [aw-server-rust](https://github.com/ActivityWatch/aw-server-rust/). The fate of this repo is uncertain, but it will likely be around and maintained for a while (as a reference implementation, for prototyping, etc).


## Build and Install

To install program and dependencies, Poetry is required. You'll want to activate a `venv` before building.

```bash
make build
```

The `aw-server` binary should now be available to you in your PATH (if it is set correctly).

## Usage

Run aw-server:

```bash
aw-server
```

### Forward events to your local backend

Every stored heartbeat (including window and AFK events) is forwarded to the
local dashboard backend (`activitywatch-dashboard/server`), which stores them in
its database and streams them live to the dashboard UI.

By default `aw-server` posts to `http://localhost:4000/api/events/ingest`, so
running it with the backend up is enough. To point at a different backend, pass
`--backend-url`:

```bash
aw-server --backend-url "http://localhost:4000/api/events/ingest"
```

The endpoint is called asynchronously, so an unavailable backend does not
interrupt local ActivityWatch collection. The URL can instead be set
persistently as `backend_url` in the `[server]` section of the `aw-server`
configuration file. To disable forwarding entirely, set `backend_url` to an
empty string.

## Development

If you want to run aw-server in development, you probably want to run a
development instance beside your personal (stable) instance. You can do
this by giving aw-server the `--testing` flag. This will start the server
on another port and use a separate datastore.

```bash
aw-server --testing
```


## API Examples

You can also get a very decent API browser by browsing to `localhost:5600` after starting the server.

There are also some API examples in the [documentation](https://docs.activitywatch.net/en/latest/api.html).


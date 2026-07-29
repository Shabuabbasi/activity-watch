"""PyInstaller entry point for the Windows desktop idle agent."""

from sterlings_idle_agent.__main__ import _entry


if __name__ == "__main__":
    raise SystemExit(_entry())

#!/usr/bin/env python3
"""
ActivityWatch Webhook Workflow
Captures screen/window data and sends it to a Pipedream endpoint every 2 minutes.

Usage:
    python activity-webhook-workflow.py

Environment variables:
    WEBHOOK_URL: Pipedream endpoint URL (required)
    POLL_INTERVAL: Polling interval in seconds (default: 120)
    AW_SERVER_URL: ActivityWatch server URL (default: http://127.0.0.1:5600)
"""

import os
import sys
import json
import time
import requests
from datetime import datetime, timedelta
from typing import Dict, List, Any

# Try to import ActivityWatch client
try:
    from aw_client import ActivityWatchClient
except ImportError:
    print("Error: aw-client not installed. Install with: pip install -e ./aw-client")
    sys.exit(1)


class ActivityWebhookWorkflow:
    """Captures ActivityWatch data and sends it to a webhook."""

    def __init__(
        self,
        webhook_url: str,
        poll_interval: int = 120,
        aw_server_url: str = "http://127.0.0.1:5600",
    ):
        """
        Initialize the workflow.

        Args:
            webhook_url: Pipedream endpoint URL
            poll_interval: Interval between data captures (seconds)
            aw_server_url: ActivityWatch server URL
        """
        self.webhook_url = webhook_url
        self.poll_interval = poll_interval
        self.aw_server_url = aw_server_url
        self.client = ActivityWatchClient("activity-webhook-workflow", host="127.0.0.1", port=5600)
        self.last_sent_time = None

    def get_window_data(self) -> List[Dict[str, Any]]:
        """
        Get recent window/screen data from ActivityWatch.

        Returns:
            List of events with window/screen information
        """
        try:
            # Get all available buckets
            buckets = self.client.get_buckets()

            events_data = []

            # Look for window watcher bucket
            window_bucket = None
            for bucket_id in buckets:
                if "window" in bucket_id.lower():
                    window_bucket = bucket_id
                    break

            if not window_bucket:
                print("⚠️  No window watcher bucket found. Available buckets:")
                for bucket_id in buckets:
                    print(f"   - {bucket_id}")
                return []

            print(f"📊 Querying bucket: {window_bucket}")

            # Get events from the last 2 minutes
            now = datetime.now()
            start_time = now - timedelta(minutes=2)

            try:
                events = self.client.get_events(window_bucket, limit=100)
            except Exception as e:
                print(f"❌ Error querying bucket: {e}")
                return []

            # Extract relevant data
            for event in events:
                # Convert timedelta to seconds
                duration_seconds = event.duration.total_seconds() if hasattr(event.duration, 'total_seconds') else float(event.duration)
                
                event_data = {
                    "timestamp": event.timestamp.isoformat() if hasattr(event.timestamp, 'isoformat') else str(event.timestamp),
                    "duration": duration_seconds,
                    "app": event.data.get("app", "Unknown"),
                    "title": event.data.get("title", "Unknown"),
                    "window": event.data.get("window", "Unknown"),
                }
                events_data.append(event_data)

            return events_data

        except Exception as e:
            print(f"❌ Error getting window data: {e}")
            return []

    def send_to_webhook(self, data: Dict[str, Any]) -> bool:
        """
        Send captured data to the Pipedream webhook.

        Args:
            data: Data to send

        Returns:
            True if successful, False otherwise
        """
        try:
            print(f"📤 Sending data to webhook: {self.webhook_url}")
            response = requests.post(
                self.webhook_url,
                json=data,
                headers={"Content-Type": "application/json"},
                timeout=10,
            )
            response.raise_for_status()
            print(f"✅ Successfully sent data (Status: {response.status_code})")
            return True
        except requests.exceptions.RequestException as e:
            print(f"❌ Error sending to webhook: {e}")
            return False

    def prepare_payload(self, events: List[Dict[str, Any]]) -> Dict[str, Any]:
        """
        Prepare the payload to send to the webhook.

        Args:
            events: List of captured events

        Returns:
            Formatted payload
        """
        return {
            "timestamp": datetime.now().isoformat(),
            "user": os.getenv("USER", "unknown"),
            "hostname": os.getenv("HOSTNAME", "unknown"),
            "event_count": len(events),
            "events": events,
            "metadata": {
                "poll_interval": self.poll_interval,
                "aw_server": self.aw_server_url,
            },
        }

    def run(self):
        """Start the workflow loop."""
        print("🚀 Starting ActivityWatch Webhook Workflow")
        print(f"   Webhook URL: {self.webhook_url}")
        print(f"   Poll Interval: {self.poll_interval} seconds")
        print(f"   ActivityWatch Server: {self.aw_server_url}")
        print(f"\n⏳ Waiting for first poll in {self.poll_interval} seconds...")
        print("   Press Ctrl+C to stop\n")

        try:
            while True:
                time.sleep(self.poll_interval)

                print(f"\n⏰ [{datetime.now().strftime('%Y-%m-%d %H:%M:%S')}] Running workflow...")

                # Get window data
                events = self.get_window_data()
                print(f"   📈 Captured {len(events)} events")

                # Prepare and send payload
                if events:
                    payload = self.prepare_payload(events)
                    print(f"   📦 Payload size: {len(json.dumps(payload))} bytes")
                    self.send_to_webhook(payload)
                else:
                    print("   ⚠️  No events captured")

        except KeyboardInterrupt:
            print("\n\n🛑 Workflow stopped by user")
            sys.exit(0)
        except Exception as e:
            print(f"\n❌ Unexpected error: {e}")
            sys.exit(1)


def main():
    """Main entry point."""
    # Get configuration from environment or use defaults
    webhook_url = os.getenv("WEBHOOK_URL")
    if not webhook_url:
        print("❌ Error: WEBHOOK_URL environment variable not set")
        print("\nUsage:")
        print("   WEBHOOK_URL=<url> python activity-webhook-workflow.py")
        print("\nExample:")
        print("   WEBHOOK_URL=https://eocky8fd9iom6rn.m.pipedream.net python activity-webhook-workflow.py")
        sys.exit(1)

    poll_interval = int(os.getenv("POLL_INTERVAL", "120"))
    aw_server_url = os.getenv("AW_SERVER_URL", "http://127.0.0.1:5600")

    # Create and run workflow
    workflow = ActivityWebhookWorkflow(
        webhook_url=webhook_url,
        poll_interval=poll_interval,
        aw_server_url=aw_server_url,
    )

    workflow.run()


if __name__ == "__main__":
    main()

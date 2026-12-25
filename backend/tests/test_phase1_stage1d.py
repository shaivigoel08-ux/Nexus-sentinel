"""Stage 1D tests: WebSocket limits, origin checks, timeouts, failure isolation, and shutdown cleanup."""

from __future__ import annotations

import asyncio
from unittest.mock import patch

import pytest
from starlette.websockets import WebSocketDisconnect

from app.core.config import settings
from app.websocket.manager import ConnectionManager


class _FakeWebSocket:
    def __init__(self, *, origin: str | None = None, slow: bool = False, fail: bool = False) -> None:
        self.headers = {"origin": origin} if origin else {}
        self.slow = slow
        self.fail = fail
        self.accepted = False
        self.closed_code: int | None = None
        self.sent: list[dict] = []

    async def accept(self) -> None:
        self.accepted = True

    async def close(self, code: int = 1000, reason: str = "") -> None:
        self.closed_code = code

    async def send_json(self, message: dict) -> None:
        if self.fail:
            raise RuntimeError("broken pipe")
        if self.slow:
            await asyncio.sleep(0.5)
        self.sent.append(message)


def test_ws_connection_limit_and_origin_enforcement():
    async def scenario():
        mgr = ConnectionManager()
        with patch.object(settings, "max_websocket_connections", 2):
            ws1 = _FakeWebSocket()
            ws2 = _FakeWebSocket()
            ws3 = _FakeWebSocket()
            bad_origin = _FakeWebSocket(origin="https://evil.example")

            assert await mgr.connect(bad_origin) is False
            assert bad_origin.closed_code == 1008
            assert mgr.connection_count == 0

            assert await mgr.connect(ws1) is True
            assert await mgr.connect(ws2) is True
            assert mgr.connection_count == 2

            assert await mgr.connect(ws3) is False
            assert ws3.closed_code == 1013
            assert mgr.connection_count == 2

            await mgr.close_all()
            assert mgr.connection_count == 0
            assert ws1.closed_code == 1001
            assert ws2.closed_code == 1001

    asyncio.run(scenario())


def test_ws_send_timeout_and_failure_isolation():
    async def scenario():
        mgr = ConnectionManager()
        healthy = _FakeWebSocket()
        failing = _FakeWebSocket(fail=True)
        slow = _FakeWebSocket(slow=True)

        with patch.object(settings, "ws_send_timeout_seconds", 0.05):
            assert await mgr.connect(healthy) is True
            assert await mgr.connect(failing) is True
            assert await mgr.connect(slow) is True
            # Initial connection ack already disconnected failing & slow or will on broadcast
            await mgr.broadcast("telemetry", {"event_uid": "EVT-1"}, "telemetry")

            assert mgr.connection_count == 1
            assert any(msg.get("type") == "telemetry" for msg in healthy.sent)

    asyncio.run(scenario())


def test_ws_concurrent_connect_disconnect_and_endpoint_limit(client):
    async def scenario():
        mgr = ConnectionManager()
        sockets = [_FakeWebSocket() for _ in range(10)]
        await asyncio.gather(*(mgr.connect(ws) for ws in sockets))
        assert mgr.connection_count == 10
        await asyncio.gather(*(mgr.disconnect(ws) for ws in sockets[:5]))
        assert mgr.connection_count == 5
        await mgr.close_all()
        assert mgr.connection_count == 0

    asyncio.run(scenario())

    # End-to-end endpoint check with disallowed origin
    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect("/ws", headers={"Origin": "https://evil.example"}):
            pass

    # End-to-end endpoint check with allowed origin
    with client.websocket_connect("/ws", headers={"Origin": "http://localhost:3000"}) as ws:
        hello = ws.receive_json()
        assert hello["type"] == "connection"
        assert hello["status"] == "connected"
        ws.send_json({"type": "ping"})
        assert ws.receive_json()["type"] == "pong"

        # Multibyte Unicode message under 4096 chars (1500 chars) but > 4096 UTF-8 bytes (6000 bytes)
        oversized_text = "🚀" * 1500
        assert len(oversized_text) < settings.ws_max_message_bytes
        assert len(oversized_text.encode("utf-8")) > settings.ws_max_message_bytes
        ws.send_text(oversized_text)
        err = ws.receive_json()
        assert err["type"] == "error"
        assert err["detail"] == "Message too large"

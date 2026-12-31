"""Async WebSocket manager with validated client messages and safe broadcasting."""

from __future__ import annotations

import asyncio
import json
import logging
from datetime import datetime, timezone
from typing import Any

from fastapi import WebSocket, WebSocketDisconnect

from app.core.config import settings

logger = logging.getLogger("nexus.websocket")

ALLOWED_CHANNELS = {"telemetry", "detection", "incident", "node", "simulation", "response", "notification"}


class ConnectionManager:
    def __init__(self) -> None:
        self._connections: dict[WebSocket, set[str]] = {}
        self._lock = asyncio.Lock()
        self._loop: asyncio.AbstractEventLoop | None = None

    def bind_loop(self) -> None:
        try:
            self._loop = asyncio.get_running_loop()
        except RuntimeError:
            self._loop = None

    def broadcast_sync(self, event_type: str, data: dict[str, Any], channel: str | None = None) -> None:
        """Schedule broadcast safely from synchronous worker threads."""
        loop = self._loop
        if loop is None or loop.is_closed():
            return
        coro = self.broadcast(event_type, data, channel)
        try:
            running = asyncio.get_running_loop()
        except RuntimeError:
            asyncio.run_coroutine_threadsafe(coro, loop)
        else:
            if running is loop:
                loop.create_task(coro)
            else:
                asyncio.run_coroutine_threadsafe(coro, loop)

    async def connect(self, websocket: WebSocket, channels: set[str] | None = None) -> bool:
        self.bind_loop()
        origin = websocket.headers.get("origin")
        normalized_origin = origin.strip().rstrip("/").lower() if origin else None
        if normalized_origin and normalized_origin not in settings.normalized_allowed_origins:
            logger.warning(
                "WebSocket connection rejected: disallowed origin=%r (allowed_count=%d)",
                origin,
                len(settings.normalized_allowed_origins),
            )
            await websocket.close(code=1008, reason="Origin not allowed")
            return False

        async with self._lock:
            if len(self._connections) >= max(1, settings.max_websocket_connections):
                await websocket.close(code=1013, reason="WebSocket connection limit reached")
                return False
            await websocket.accept()
            self._connections[websocket] = set(channels) if channels else set(ALLOWED_CHANNELS)
            subscribed = sorted(self._connections[websocket])

        await self.send_personal(
            websocket,
            {
                "type": "connection",
                "status": "connected",
                "channels": subscribed,
                "timestamp": datetime.now(timezone.utc).isoformat(),
            },
        )
        return True

    async def disconnect(self, websocket: WebSocket) -> None:
        async with self._lock:
            self._connections.pop(websocket, None)

    async def close_all(self) -> None:
        """Close all active WebSocket connections cleanly on application shutdown."""
        async with self._lock:
            sockets = list(self._connections.keys())
            self._connections.clear()
        if not sockets:
            return
        await asyncio.gather(
            *(self._safe_close(ws) for ws in sockets),
            return_exceptions=True,
        )

    @staticmethod
    async def _safe_close(websocket: WebSocket) -> None:
        try:
            await asyncio.wait_for(websocket.close(code=1001, reason="Server shutting down"), timeout=2.0)
        except Exception:
            pass

    async def _send_with_timeout(self, websocket: WebSocket, message: dict[str, Any]) -> None:
        await asyncio.wait_for(
            websocket.send_json(message),
            timeout=max(0.1, settings.ws_send_timeout_seconds),
        )

    async def send_personal(self, websocket: WebSocket, message: dict[str, Any]) -> None:
        try:
            await self._send_with_timeout(websocket, message)
        except Exception:
            await self.disconnect(websocket)

    async def handle_client_message(self, websocket: WebSocket, raw: str) -> None:
        if len(raw.encode("utf-8")) > settings.ws_max_message_bytes:
            await self.send_personal(websocket, {"type": "error", "detail": "Message too large"})
            return
        try:
            payload = json.loads(raw)
        except json.JSONDecodeError:
            await self.send_personal(websocket, {"type": "error", "detail": "Invalid JSON"})
            return
        if not isinstance(payload, dict):
            await self.send_personal(websocket, {"type": "error", "detail": "Expected JSON object"})
            return
        msg_type = payload.get("type")
        if msg_type == "ping":
            await self.send_personal(websocket, {"type": "pong", "timestamp": datetime.now(timezone.utc).isoformat()})
        elif msg_type == "subscribe":
            requested = payload.get("channels", [])
            if not isinstance(requested, list) or not all(isinstance(c, str) for c in requested):
                await self.send_personal(websocket, {"type": "error", "detail": "channels must be a list of strings"})
                return
            valid = {c for c in requested if c in ALLOWED_CHANNELS}
            async with self._lock:
                if websocket in self._connections:
                    self._connections[websocket] = valid or set(ALLOWED_CHANNELS)
            await self.send_personal(websocket, {"type": "subscribed", "channels": sorted(valid or ALLOWED_CHANNELS)})
        else:
            await self.send_personal(websocket, {"type": "error", "detail": "Unsupported message type"})

    async def broadcast(self, event_type: str, data: dict[str, Any], channel: str | None = None) -> None:
        message = {
            "type": event_type,
            "channel": channel or event_type,
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "data": data,
        }
        async with self._lock:
            targets = [
                ws
                for ws, channels in self._connections.items()
                if channel is None or channel in channels or "notification" in channels
            ]
        if not targets:
            return
        results = await asyncio.gather(
            *(self._send_with_timeout(ws, message) for ws in targets),
            return_exceptions=True,
        )
        dead = [ws for ws, result in zip(targets, results) if isinstance(result, Exception)]
        for ws in dead:
            await self.disconnect(ws)

    @property
    def connection_count(self) -> int:
        return len(self._connections)


manager = ConnectionManager()


async def websocket_endpoint(websocket: WebSocket) -> None:
    accepted = await manager.connect(websocket)
    if not accepted:
        return
    try:
        while True:
            raw = await websocket.receive_text()
            await manager.handle_client_message(websocket, raw)
    except WebSocketDisconnect:
        await manager.disconnect(websocket)
    except Exception:
        logger.exception("WebSocket connection error")
        await manager.disconnect(websocket)

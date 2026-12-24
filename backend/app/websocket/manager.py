"""Async WebSocket manager with validated client messages and safe broadcasting."""

from __future__ import annotations

import asyncio
import json
import logging
from datetime import datetime, timezone
from typing import Any

from fastapi import WebSocket, WebSocketDisconnect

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

    async def connect(self, websocket: WebSocket, channels: set[str] | None = None) -> None:
        self.bind_loop()
        await websocket.accept()
        async with self._lock:
            self._connections[websocket] = channels or set(ALLOWED_CHANNELS)
        await self.send_personal(
            websocket,
            {
                "type": "connection",
                "status": "connected",
                "channels": sorted(self._connections[websocket]),
                "timestamp": datetime.now(timezone.utc).isoformat(),
            },
        )

    async def disconnect(self, websocket: WebSocket) -> None:
        async with self._lock:
            self._connections.pop(websocket, None)

    async def send_personal(self, websocket: WebSocket, message: dict[str, Any]) -> None:
        try:
            await websocket.send_json(message)
        except Exception:
            await self.disconnect(websocket)

    async def handle_client_message(self, websocket: WebSocket, raw: str) -> None:
        if len(raw) > 4096:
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
            *(ws.send_json(message) for ws in targets),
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
    await manager.connect(websocket)
    try:
        while True:
            raw = await websocket.receive_text()
            await manager.handle_client_message(websocket, raw)
    except WebSocketDisconnect:
        await manager.disconnect(websocket)
    except Exception:
        logger.exception("WebSocket connection error")
        await manager.disconnect(websocket)

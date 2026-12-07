"""Event bus in-memory untuk live update Execution melalui WebSocket."""

from __future__ import annotations

import asyncio
from dataclasses import dataclass, field
from typing import Any


def execution_summary(exec_data: dict[str, Any]) -> dict[str, Any]:
    summary: dict[str, Any] = {
        "id": exec_data["id"],
        "workflowId": exec_data["workflowId"],
        "status": exec_data["status"],
        "startedAt": exec_data["startedAt"],
    }
    if exec_data.get("finishedAt") is not None:
        summary["finishedAt"] = exec_data["finishedAt"]
    return summary


@dataclass(eq=False)
class Subscriber:
    workflow_ids: set[str] = field(default_factory=set)
    execution_ids: set[str] = field(default_factory=set)
    queue: asyncio.Queue[dict[str, Any]] = field(default_factory=lambda: asyncio.Queue(maxsize=256))

    def matches(self, event: dict[str, Any]) -> bool:
        wf_id = event.get("workflowId")
        if isinstance(wf_id, str) and wf_id in self.workflow_ids:
            return True
        exec_id = event.get("executionId")
        if isinstance(exec_id, str) and exec_id in self.execution_ids:
            return True
        return False


class EventBus:
    """Pub/sub ringan per subscriber queue untuk streaming event Execution."""

    def __init__(self) -> None:
        self._subscribers: set[Subscriber] = set()

    def subscribe(self) -> Subscriber:
        sub = Subscriber()
        self._subscribers.add(sub)
        return sub

    def unsubscribe(self, sub: Subscriber) -> None:
        self._subscribers.discard(sub)

    def emit(self, event: dict[str, Any]) -> None:
        for sub in list(self._subscribers):
            if not sub.matches(event):
                continue
            if sub.queue.full():
                try:
                    sub.queue.get_nowait()
                except asyncio.QueueEmpty:
                    pass
            try:
                sub.queue.put_nowait(event)
            except asyncio.QueueFull:
                pass

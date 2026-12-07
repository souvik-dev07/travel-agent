"""Opt-in in-process outbox runner for local development without AWS SQS."""

from __future__ import annotations

import asyncio
import json
import logging
import uuid
from typing import Any

from config.db import get_session_factory
from functions.browser.consumer import process_record as process_browser_record
from functions.evidence_collector.consumer import process_record as process_evidence_record
from functions.orchestrator.execution.checkpointer import TransactionBoundCheckpointer
from functions.orchestrator.execution.completion_consumer import (
    process_record as process_completion_record,
)
from functions.orchestrator.execution.consumer import process_record as process_graph_record
from functions.orchestrator.execution.reconciliation import CompletionReconciliationService
from functions.orchestrator.execution.relay import OutboxRelayService
from functions.orchestrator.execution.runner import GraphRunnerService
from functions.orchestrator.execution.transport import OutboxMessage, TransportAdapter
from functions.orchestrator.graphs.trip_planner import compile_trip_planning_workflow
from functions.orchestrator.graphs.trip_planner.providers import schedule_itinerary_model_warmup

logger = logging.getLogger(__name__)


class InProcessLocalTransportAdapter(TransportAdapter):
    """Routes outbox messages directly to local consumer handlers without SQS."""

    def __init__(self, session_factory: Any) -> None:
        self._session_factory = session_factory
        checkpointer = TransactionBoundCheckpointer(session_factory=session_factory)
        default_graph = compile_trip_planning_workflow(checkpointer=checkpointer)
        self._graph_runner = GraphRunnerService(
            session_factory,
            default_graph=default_graph,
            max_runtime_seconds=120.0,
        )
        self._reconciler = CompletionReconciliationService(
            session_factory, default_graph=default_graph
        )

    async def publish(self, message: OutboxMessage) -> None:
        kind = message.kind
        if kind in ("EXECUTION_START", "EXECUTION_RESUME"):
            record = {"body": message.to_json()}
            await process_graph_record(record, self._graph_runner)
            return

        if kind == "TASK_DISPATCH":
            worker = str(message.payload.get("worker", "EVIDENCE")).upper()
            record = {"body": message.to_json()}
            if worker == "EVIDENCE":
                await process_evidence_record(record, self._session_factory)
            elif worker == "BROWSER":
                await process_browser_record(record, self._session_factory)
            else:
                logger.warning("Local runner ignoring unsupported TASK_DISPATCH worker=%s", worker)
            return

        if kind in ("TASK_COMPLETED", "TASK_FAILED", "TASK_CANCELLED"):
            completion_body = {
                "id": str(message.event_id),
                "kind": kind,
                "execution_id": str(message.execution_id),
                "task_id": str(message.task_id) if message.task_id else None,
                **message.payload,
            }
            await process_completion_record({"body": json.dumps(completion_body)}, self._reconciler)
            return

        logger.debug("Local runner marked terminal/informational outbox event %s (%s)", message.event_id, kind)


class LocalOutboxRunner:
    """Lightweight polling worker for local FastAPI development (`ENVIRONMENT=local`)."""

    def __init__(
        self,
        *,
        session_factory: Any | None = None,
        poll_interval_seconds: float = 0.75,
        batch_size: int = 20,
    ) -> None:
        self._session_factory = session_factory or get_session_factory()
        self._poll_interval_seconds = poll_interval_seconds
        self._relay_token = uuid.uuid4()
        self._transport = InProcessLocalTransportAdapter(self._session_factory)
        self._relay_service = OutboxRelayService(
            session_factory=self._session_factory,
            transport=self._transport,
            batch_size=batch_size,
            lease_seconds=150,
            provider_timeout_seconds=120.0,
        )
        self._running = False
        self._task: asyncio.Task[None] | None = None
        self._warmup_task: asyncio.Task[Any] | None = None

    async def _run_loop(self) -> None:
        logger.info("LocalOutboxRunner started (polling outbox_events in-process)")
        while self._running:
            try:
                batch = await self._relay_service.claim_due_batch(relay_token=self._relay_token)
                if not batch:
                    await asyncio.sleep(self._poll_interval_seconds)
                    continue
                await self._relay_service.process_batch(batch, relay_token=self._relay_token)
            except asyncio.CancelledError:
                break
            except Exception as exc:
                logger.exception("LocalOutboxRunner poll iteration failed: %s", exc)
                await asyncio.sleep(self._poll_interval_seconds)
        logger.info("LocalOutboxRunner stopped")

    def start(self) -> None:
        if self._running:
            return
        self._running = True
        self._warmup_task = schedule_itinerary_model_warmup()
        self._task = asyncio.create_task(self._run_loop(), name="local-outbox-runner")

    async def stop(self) -> None:
        self._running = False
        for task in (self._warmup_task, self._task):
            if task is not None and not task.done():
                task.cancel()
                try:
                    await task
                except asyncio.CancelledError:
                    pass
        self._task = None
        self._warmup_task = None

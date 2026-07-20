"""Versioned, lazy SQLite storage for confirmed memory and compact action metadata."""

from __future__ import annotations

import hashlib
import json
import sqlite3
from collections.abc import Iterable
from contextlib import closing, contextmanager
from datetime import datetime, timezone
from pathlib import Path
from threading import RLock
from uuid import uuid4

from backend.app.schemas.actions import (
    ACActionPayload,
    ActionProposal,
    ActionResult,
    ActionType,
    AuthorizationStatus,
    ExecutionStatus,
    MusicActionPayload,
)
from backend.app.schemas.events import NetworkScope
from backend.app.schemas.persistence import (
    MemoryConfirmationRequest,
    MemoryRecord,
    PersistedAction,
    PersistedAuditRecord,
)
from backend.app.schemas.phase4 import WeatherSnapshot, WeatherSource


DEFAULT_DATABASE_PATH = Path("data/demo.sqlite3")
SCHEMA_VERSION = 2


class ActionNotFound(KeyError):
    pass


_MIGRATION_1 = """
CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS memories (
    memory_id TEXT PRIMARY KEY,
    context TEXT NOT NULL CHECK (context = 'workday_evening'),
    preference TEXT NOT NULL CHECK (preference = 'calm_piano'),
    confirmed INTEGER NOT NULL CHECK (confirmed = 1),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (context, preference)
);

CREATE TABLE IF NOT EXISTS actions (
    action_id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    action_type TEXT NOT NULL CHECK (action_type IN ('PLAY_MUSIC', 'SET_AC')),
    authorization_status TEXT NOT NULL CHECK (
        authorization_status IN ('PENDING', 'APPROVED', 'REJECTED', 'EXPIRED', 'REVOKED')
    ),
    execution_status TEXT NOT NULL CHECK (
        execution_status IN ('NOT_STARTED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'CANCELLED')
    ),
    payload TEXT NOT NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    authorized_at TEXT,
    executed_at TEXT,
    result TEXT
);

CREATE INDEX IF NOT EXISTS idx_actions_session_id ON actions(session_id);

CREATE TABLE IF NOT EXISTS audit_log (
    audit_id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    event_type TEXT NOT NULL,
    network_scope TEXT NOT NULL CHECK (network_scope IN ('LOCAL', 'LAN', 'INTERNET')),
    privacy_result TEXT NOT NULL,
    payload_digest TEXT NOT NULL CHECK (length(payload_digest) = 64),
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_session_id ON audit_log(session_id);
"""

_MIGRATION_2 = """
CREATE TABLE IF NOT EXISTS weather_cache (
    city_code TEXT PRIMARY KEY CHECK (city_code = '310000'),
    temperature_c REAL NOT NULL CHECK (temperature_c >= -80 AND temperature_c <= 80),
    condition TEXT NOT NULL CHECK (length(condition) BETWEEN 1 AND 32),
    provider TEXT NOT NULL CHECK (provider = 'OPEN_METEO'),
    fetched_at TEXT NOT NULL
);
"""

_MIGRATIONS = {1: _MIGRATION_1, 2: _MIGRATION_2}


def canonical_payload_digest(payload: dict[str, object]) -> str:
    encoded = json.dumps(
        payload, ensure_ascii=False, sort_keys=True, separators=(",", ":")
    ).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def _timestamp(value: datetime) -> str:
    if value.tzinfo is None or value.utcoffset() is None:
        raise ValueError("SQLite timestamps must be timezone-aware")
    return value.astimezone(timezone.utc).isoformat()


def _parse_timestamp(value: str | None) -> datetime | None:
    return datetime.fromisoformat(value) if value is not None else None


def _json(value: object) -> str:
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


class SQLitePersistence:
    """Small repository facade; creating an instance performs no filesystem I/O."""

    def __init__(self, path: str | Path = DEFAULT_DATABASE_PATH) -> None:
        self.path = Path(path)
        self._initialized = False
        self._lock = RLock()

    def initialize(self) -> None:
        with self._lock:
            if self._initialized:
                return
            self.path.parent.mkdir(parents=True, exist_ok=True)
            with closing(self._raw_connection()) as connection:
                try:
                    connection.execute(
                        "CREATE TABLE IF NOT EXISTS schema_migrations ("
                        "version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)"
                    )
                    applied = {
                        row[0]
                        for row in connection.execute(
                            "SELECT version FROM schema_migrations"
                        )
                    }
                    for version, script in _MIGRATIONS.items():
                        if version in applied:
                            continue
                        connection.executescript(script)
                        connection.execute(
                            "INSERT INTO schema_migrations(version, applied_at) VALUES (?, ?)",
                            (version, datetime.now(timezone.utc).isoformat()),
                        )
                    connection.commit()
                except Exception:
                    connection.rollback()
                    raise
            self._initialized = True

    def migration_versions(self) -> list[int]:
        with self._connection() as connection:
            return [row["version"] for row in connection.execute(
                "SELECT version FROM schema_migrations ORDER BY version"
            )]

    def confirm_memory(
        self, request: MemoryConfirmationRequest, now: datetime
    ) -> MemoryRecord:
        memory_id = f"memory-{uuid4().hex}"
        timestamp = _timestamp(now)
        with self._connection() as connection:
            connection.execute(
                """
                INSERT INTO memories(
                    memory_id, context, preference, confirmed, created_at, updated_at
                ) VALUES (?, ?, ?, 1, ?, ?)
                ON CONFLICT(context, preference) DO UPDATE SET updated_at = excluded.updated_at
                """,
                (memory_id, request.context, request.preference, timestamp, timestamp),
            )
            row = connection.execute(
                "SELECT * FROM memories WHERE context = ? AND preference = ?",
                (request.context, request.preference),
            ).fetchone()
        return self._memory_from_row(row)

    def list_memories(self) -> list[MemoryRecord]:
        with self._connection() as connection:
            rows = connection.execute(
                "SELECT * FROM memories ORDER BY created_at, memory_id"
            ).fetchall()
        return [self._memory_from_row(row) for row in rows]

    def delete_memory(self, memory_id: str) -> bool:
        with self._connection() as connection:
            cursor = connection.execute(
                "DELETE FROM memories WHERE memory_id = ?", (memory_id,)
            )
        return cursor.rowcount == 1

    def create_actions(self, proposals: Iterable[ActionProposal]) -> None:
        values = []
        for proposal in proposals:
            payload = proposal.payload.model_dump(mode="json")
            values.append(
                (
                    proposal.action_id,
                    proposal.session_id,
                    proposal.action_type.value,
                    AuthorizationStatus.PENDING.value,
                    ExecutionStatus.NOT_STARTED.value,
                    _json(payload),
                    _timestamp(proposal.proposed_at),
                    _timestamp(proposal.expires_at),
                )
            )
        with self._connection() as connection:
            connection.execute("BEGIN IMMEDIATE")
            try:
                connection.executemany(
                    """
                    INSERT INTO actions(
                        action_id, session_id, action_type, authorization_status,
                        execution_status, payload, created_at, expires_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    values,
                )
                connection.commit()
            except Exception:
                connection.rollback()
                raise

    def update_authorization(
        self, action_id: str, status: AuthorizationStatus, now: datetime
    ) -> None:
        with self._connection() as connection:
            cursor = connection.execute(
                """
                UPDATE actions
                SET authorization_status = ?, authorized_at = ?
                WHERE action_id = ?
                """,
                (status.value, _timestamp(now), action_id),
            )
        if cursor.rowcount != 1:
            raise ActionNotFound(action_id)

    def mark_running(self, action_id: str) -> None:
        with self._connection() as connection:
            cursor = connection.execute(
                "UPDATE actions SET execution_status = ? WHERE action_id = ?",
                (ExecutionStatus.RUNNING.value, action_id),
            )
        if cursor.rowcount != 1:
            raise ActionNotFound(action_id)

    def finish_action(self, result: ActionResult) -> None:
        with self._connection() as connection:
            cursor = connection.execute(
                """
                UPDATE actions
                SET execution_status = ?, executed_at = ?, result = ?
                WHERE action_id = ?
                """,
                (
                    result.execution_status.value,
                    _timestamp(result.completed_at),
                    _json(result.result),
                    result.action_id,
                ),
            )
        if cursor.rowcount != 1:
            raise ActionNotFound(result.action_id)

    def get_action(self, action_id: str) -> PersistedAction:
        with self._connection() as connection:
            row = connection.execute(
                "SELECT * FROM actions WHERE action_id = ?", (action_id,)
            ).fetchone()
        if row is None:
            raise ActionNotFound(action_id)
        return self._action_from_row(row)

    def list_actions(self, session_id: str | None = None) -> list[PersistedAction]:
        with self._connection() as connection:
            if session_id is None:
                rows = connection.execute(
                    "SELECT * FROM actions ORDER BY created_at, action_id"
                ).fetchall()
            else:
                rows = connection.execute(
                    "SELECT * FROM actions WHERE session_id = ? ORDER BY created_at, action_id",
                    (session_id,),
                ).fetchall()
        return [self._action_from_row(row) for row in rows]

    def append_audit(
        self,
        *,
        audit_id: str,
        session_id: str,
        event_type: str,
        network_scope: NetworkScope,
        privacy_result: str,
        payload: dict[str, object],
        created_at: datetime,
    ) -> PersistedAuditRecord:
        record = PersistedAuditRecord(
            audit_id=audit_id,
            session_id=session_id,
            event_type=event_type,
            network_scope=network_scope,
            privacy_result=privacy_result,
            payload_digest=canonical_payload_digest(payload),
            created_at=created_at,
        )
        with self._connection() as connection:
            connection.execute(
                """
                INSERT INTO audit_log(
                    audit_id, session_id, event_type, network_scope,
                    privacy_result, payload_digest, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    record.audit_id,
                    record.session_id,
                    record.event_type,
                    record.network_scope.value,
                    record.privacy_result,
                    record.payload_digest,
                    _timestamp(record.created_at),
                ),
            )
        return record

    def list_audits(self, session_id: str | None = None) -> list[PersistedAuditRecord]:
        with self._connection() as connection:
            if session_id is None:
                rows = connection.execute(
                    "SELECT * FROM audit_log ORDER BY created_at, audit_id"
                ).fetchall()
            else:
                rows = connection.execute(
                    "SELECT * FROM audit_log WHERE session_id = ? ORDER BY created_at, audit_id",
                    (session_id,),
                ).fetchall()
        return [self._audit_from_row(row) for row in rows]

    def save_weather_cache(self, snapshot: WeatherSnapshot) -> None:
        if snapshot.source is not WeatherSource.REAL_API or snapshot.provider != "OPEN_METEO":
            raise ValueError("only normalized real weather can populate the cache")
        with self._connection() as connection:
            connection.execute(
                """
                INSERT INTO weather_cache(
                    city_code, temperature_c, condition, provider, fetched_at
                ) VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(city_code) DO UPDATE SET
                    temperature_c = excluded.temperature_c,
                    condition = excluded.condition,
                    provider = excluded.provider,
                    fetched_at = excluded.fetched_at
                """,
                (
                    snapshot.city_code,
                    snapshot.temperature_c,
                    snapshot.condition,
                    snapshot.provider,
                    _timestamp(snapshot.fetched_at),
                ),
            )

    def get_weather_cache(self, city_code: str) -> WeatherSnapshot | None:
        with self._connection() as connection:
            row = connection.execute(
                "SELECT * FROM weather_cache WHERE city_code = ?", (city_code,)
            ).fetchone()
        if row is None:
            return None
        return WeatherSnapshot(
            city_code=row["city_code"],
            temperature_c=row["temperature_c"],
            condition=row["condition"],
            source=WeatherSource.CACHE,
            fetched_at=_parse_timestamp(row["fetched_at"]),
            provider=row["provider"],
        )

    def recover_actions(self, now: datetime) -> tuple[int, int]:
        """Coordinate unsafe restart states without invoking any executor."""

        now_text = _timestamp(now)
        expired = 0
        interrupted = 0
        with self._connection() as connection:
            connection.execute("BEGIN IMMEDIATE")
            try:
                expired_rows = connection.execute(
                    """
                    SELECT action_id, session_id FROM actions
                    WHERE authorization_status = 'APPROVED'
                      AND execution_status = 'NOT_STARTED'
                      AND expires_at <= ?
                    """,
                    (now_text,),
                ).fetchall()
                running_rows = connection.execute(
                    """
                    SELECT action_id, session_id FROM actions
                    WHERE execution_status = 'RUNNING'
                    """
                ).fetchall()
                for row in expired_rows:
                    connection.execute(
                        "UPDATE actions SET authorization_status = 'EXPIRED' WHERE action_id = ?",
                        (row["action_id"],),
                    )
                    self._append_recovery_audit(
                        connection,
                        session_id=row["session_id"],
                        event_type="ACTION_RECOVERY_EXPIRED",
                        payload={"action_id": row["action_id"], "auto_executed": False},
                        now=now,
                    )
                    expired += 1
                for row in running_rows:
                    result = {
                        "code": "INTERRUPTED_BY_RESTART",
                        "mock": True,
                        "physical_action_performed": False,
                    }
                    connection.execute(
                        """
                        UPDATE actions
                        SET execution_status = 'FAILED', executed_at = ?, result = ?
                        WHERE action_id = ?
                        """,
                        (now_text, _json(result), row["action_id"]),
                    )
                    self._append_recovery_audit(
                        connection,
                        session_id=row["session_id"],
                        event_type="ACTION_RECOVERY_INTERRUPTED",
                        payload={"action_id": row["action_id"], "auto_retried": False},
                        now=now,
                    )
                    interrupted += 1
                connection.commit()
            except Exception:
                connection.rollback()
                raise
        return expired, interrupted

    def _append_recovery_audit(
        self,
        connection: sqlite3.Connection,
        *,
        session_id: str,
        event_type: str,
        payload: dict[str, object],
        now: datetime,
    ) -> None:
        connection.execute(
            """
            INSERT INTO audit_log(
                audit_id, session_id, event_type, network_scope,
                privacy_result, payload_digest, created_at
            ) VALUES (?, ?, ?, 'LOCAL', 'NOT_APPLICABLE', ?, ?)
            """,
            (
                f"audit-{uuid4().hex}",
                session_id,
                event_type,
                canonical_payload_digest(payload),
                _timestamp(now),
            ),
        )

    @contextmanager
    def _connection(self):
        self.initialize()
        connection = self._raw_connection()
        try:
            with connection:
                yield connection
        finally:
            connection.close()

    def _raw_connection(self) -> sqlite3.Connection:
        connection = sqlite3.connect(self.path, timeout=5.0)
        connection.row_factory = sqlite3.Row
        connection.execute("PRAGMA foreign_keys = ON")
        connection.execute("PRAGMA journal_mode = WAL")
        return connection

    @staticmethod
    def _memory_from_row(row: sqlite3.Row) -> MemoryRecord:
        return MemoryRecord(
            memory_id=row["memory_id"],
            context=row["context"],
            preference=row["preference"],
            confirmed=bool(row["confirmed"]),
            created_at=_parse_timestamp(row["created_at"]),
            updated_at=_parse_timestamp(row["updated_at"]),
        )

    @staticmethod
    def _action_from_row(row: sqlite3.Row) -> PersistedAction:
        action_type = ActionType(row["action_type"])
        payload_data = json.loads(row["payload"])
        payload = (
            MusicActionPayload.model_validate(payload_data)
            if action_type is ActionType.PLAY_MUSIC
            else ACActionPayload.model_validate(payload_data)
        )
        return PersistedAction(
            action_id=row["action_id"],
            session_id=row["session_id"],
            action_type=action_type,
            authorization_status=AuthorizationStatus(row["authorization_status"]),
            execution_status=ExecutionStatus(row["execution_status"]),
            payload=payload,
            created_at=_parse_timestamp(row["created_at"]),
            expires_at=_parse_timestamp(row["expires_at"]),
            authorized_at=_parse_timestamp(row["authorized_at"]),
            executed_at=_parse_timestamp(row["executed_at"]),
            result=json.loads(row["result"]) if row["result"] is not None else None,
        )

    @staticmethod
    def _audit_from_row(row: sqlite3.Row) -> PersistedAuditRecord:
        return PersistedAuditRecord(
            audit_id=row["audit_id"],
            session_id=row["session_id"],
            event_type=row["event_type"],
            network_scope=NetworkScope(row["network_scope"]),
            privacy_result=row["privacy_result"],
            payload_digest=row["payload_digest"],
            created_at=_parse_timestamp(row["created_at"]),
        )

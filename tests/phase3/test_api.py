from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from backend.app.adapters import AdapterHealth, PerceptionSource, VisionAdapter
from backend.app.api import DemoASGIApp
from backend.app.live import LiveCoordinator
from backend.app.orchestrator import Orchestrator
from backend.app.persistence import SQLitePersistence
from tests.phase1c.helpers import FixedClock
from tests.phase2.helpers import json_request
from tests.phase3.helpers import FailingAudio, FailingStep3


class HealthAudio(FailingAudio):
    def health(self):
        return AdapterHealth("STEPAUDIO", False, "MODEL_UNAVAILABLE", 3)


class HealthStep3(FailingStep3):
    def health(self):
        return AdapterHealth("STEP3", False, "MODEL_UNAVAILABLE", 4)


class Phase3APIContractTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self) -> None:
        self.temporary = tempfile.TemporaryDirectory()
        self.orchestrator = Orchestrator(
            clock=FixedClock(),
            persistence=SQLitePersistence(Path(self.temporary.name) / "demo.sqlite3"),
        )
        self.live = LiveCoordinator(
            self.orchestrator,
            vision=VisionAdapter(
                observers=[
                    (PerceptionSource.STATIC_SYNTHETIC, lambda: (True, None))
                ]
            ),
            audio=HealthAudio(),
            step3=HealthStep3(),
            confirmation_samples=2,
        )
        self.app = DemoASGIApp(self.orchestrator, live=self.live)

    async def asyncTearDown(self) -> None:
        self.temporary.cleanup()

    async def test_health_discloses_status_but_not_internal_urls_or_paths(self) -> None:
        status, body = await json_request(self.app, "GET", "/v1/live/health")
        self.assertEqual(status, 200)
        self.assertEqual(body["mode"], "LIVE_WITH_SAFE_FALLBACKS")
        self.assertFalse(body["raw_media_persisted"])
        serialized = str(body)
        self.assertNotIn("stepaudio:8010", serialized)
        self.assertNotIn("step3-vl:8000", serialized)

    async def test_live_requests_reject_extra_or_free_text(self) -> None:
        status, response = await json_request(
            self.app, "POST", "/v1/live/perception/poll", {"path": "private.wav"}
        )
        self.assertEqual(status, 422)
        await json_request(self.app, "POST", "/v1/live/perception/poll")
        _, result = await json_request(self.app, "POST", "/v1/live/perception/poll")
        session_id = result["session"]["session_id"]
        status, response = await json_request(
            self.app,
            "POST",
            f"/v1/live/sessions/{session_id}/transcript",
            {"text": "任意真实用户文本"},
        )
        self.assertEqual(status, 422)
        self.assertEqual(response["error"], "VALIDATION_ERROR")

    async def test_tts_failure_returns_text_only_and_never_claims_audio(self) -> None:
        await json_request(self.app, "POST", "/v1/live/perception/poll")
        _, result = await json_request(self.app, "POST", "/v1/live/perception/poll")
        session_id = result["session"]["session_id"]
        await json_request(
            self.app,
            "POST",
            f"/v1/live/sessions/{session_id}/transcript",
            {"text": "今天有点累"},
        )
        status, tts = await json_request(
            self.app, "POST", f"/v1/live/sessions/{session_id}/tts"
        )
        self.assertEqual(status, 200)
        self.assertEqual(tts["status"], "TEXT_ONLY")
        self.assertIsNone(tts["audio_ref"])


if __name__ == "__main__":
    unittest.main()

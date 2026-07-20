"""Strict Step3-VL adapter with deterministic safe fallback."""

from __future__ import annotations

import base64
import json
import time

from pydantic import ValidationError

from backend.app.schemas.step3 import Step3Output

from .contracts import AdapterError, AdapterHealth
from .transport import JsonTransport, LocalJSONTransport


FORBIDDEN_MODEL_KEYS = frozenset(
    {"authorization_status", "execute", "skip_confirmation", "write_memory"}
)


def fixed_step3_fallback() -> Step3Output:
    return Step3Output.model_validate(
        {
            "state_hypotheses": [
                {"label": "PHYSICAL_FATIGUE", "confidence": 0.58, "evidence": ["fixed transcript rule"]},
                {"label": "EMOTIONAL_LOW", "confidence": 0.37, "evidence": ["ambiguous tiredness phrase"]},
                {"label": "OTHER", "confidence": 0.05, "evidence": []},
            ],
            "recommended_action": {"type": "SUGGEST_MUSIC", "category": "calm_piano"},
            "recommendation_reason": [
                {"code": "rule-fallback", "text": "Fixed local fallback; authorization remains with deterministic policy and the user."}
            ],
            "clarification_candidates": [
                {
                    "question_id": "clarify-fatigue",
                    "question": "主要是身体累，还是心情低落？",
                    "target_labels": ["PHYSICAL_FATIGUE", "EMOTIONAL_LOW"],
                }
            ],
        }
    )


class Step3Adapter:
    def __init__(self, base_url: str, *, transport: JsonTransport | None = None) -> None:
        self.base_url = base_url
        self.transport = transport or LocalJSONTransport()

    def health(self) -> AdapterHealth:
        started = time.monotonic()
        try:
            response = self.transport.request(
                "GET", self.base_url, "/health", None,
                timeout_seconds=2.0, max_response_bytes=16_384,
            )
        except AdapterError as error:
            latency = max(0, round((time.monotonic() - started) * 1000))
            return AdapterHealth("STEP3", False, error.code, latency)
        return AdapterHealth("STEP3", response.status == 200, "READY", response.latency_ms)

    def analyze(self, transcript: str, jpeg: bytes | None = None) -> tuple[Step3Output, int]:
        content: list[dict[str, object]] = [
            {"type": "text", "text": self._prompt(transcript)}
        ]
        if jpeg is not None:
            if len(jpeg) > 524_288:
                raise AdapterError("VISION_FRAME_TOO_LARGE", "Step3 frame exceeded 512 KiB")
            encoded = base64.b64encode(jpeg).decode("ascii")
            content.append(
                {"type": "image_url", "image_url": {"url": f"data:image/jpeg;base64,{encoded}"}}
            )
        response = self.transport.request(
            "POST",
            self.base_url,
            "/v1/chat/completions",
            {
                "model": "step3-vl",
                "messages": [{"role": "user", "content": content}],
                "response_format": {"type": "json_object"},
                "temperature": 0,
            },
            timeout_seconds=30.0,
            max_response_bytes=262_144,
        )
        choices = response.body.get("choices")
        if not isinstance(choices, list) or len(choices) != 1 or not isinstance(choices[0], dict):
            raise AdapterError("STEP3_INVALID_ENVELOPE", "Step3 response must contain exactly one choice")
        message = choices[0].get("message")
        if not isinstance(message, dict) or "tool_calls" in message:
            raise AdapterError("STEP3_TOOL_CALL_REJECTED", "Step3 tool calls are forbidden")
        raw_content = message.get("content")
        if not isinstance(raw_content, str):
            raise AdapterError("STEP3_INVALID_ENVELOPE", "Step3 message content must be JSON text")
        try:
            decoded = json.loads(raw_content)
        except json.JSONDecodeError as error:
            raise AdapterError("STEP3_INVALID_JSON", "Step3 content was not JSON") from error
        self._reject_forbidden_keys(decoded)
        try:
            output = Step3Output.model_validate(decoded)
        except ValidationError as error:
            raise AdapterError("STEP3_SCHEMA_REJECTED", "Step3 output failed the strict schema") from error
        return output, response.latency_ms

    @staticmethod
    def _prompt(transcript: str) -> str:
        return (
            "Return only one JSON object matching the Demo Step3 schema. "
            "Provide state_hypotheses, recommended_action, recommendation_reason, "
            "and clarification_candidates. Never authorize, execute, skip confirmation, "
            f"or write memory. Transcript: {transcript}"
        )

    @classmethod
    def _reject_forbidden_keys(cls, value: object) -> None:
        if isinstance(value, dict):
            for key, nested in value.items():
                if str(key).casefold() in FORBIDDEN_MODEL_KEYS:
                    raise AdapterError("STEP3_FORBIDDEN_FIELD", f"forbidden Step3 field: {key}")
                cls._reject_forbidden_keys(nested)
        elif isinstance(value, list):
            for nested in value:
                cls._reject_forbidden_keys(nested)

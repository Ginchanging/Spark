"""Strict adapter for the existing LOCAL StepAudio service."""

from __future__ import annotations

import re
import time

from .contracts import AdapterError, AdapterHealth, TranscriptResult, TTSResult
from .transport import JsonTransport, LocalJSONTransport


SAFE_FILENAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,254}$")


class StepAudioAdapter:
    def __init__(
        self,
        base_url: str,
        filename: str | None,
        *,
        transport: JsonTransport | None = None,
    ) -> None:
        self.base_url = base_url
        self.filename = filename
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
            return AdapterHealth("STEPAUDIO", False, error.code, latency)
        return AdapterHealth("STEPAUDIO", response.status == 200, "READY", response.latency_ms)

    def transcribe(self) -> TranscriptResult:
        if self.filename is None or not SAFE_FILENAME.fullmatch(self.filename):
            raise AdapterError("ASR_FILENAME_UNAVAILABLE", "a safe shared synthetic audio filename is required")
        response = self.transport.request(
            "POST",
            self.base_url,
            "/v1/audio/transcribe",
            {"filename": self.filename},
            timeout_seconds=15.0,
            max_response_bytes=65_536,
        )
        allowed = {"text", "transcript"}
        if not set(response.body).issubset(allowed):
            raise AdapterError("ASR_INVALID_RESPONSE", "ASR response contains undeclared fields")
        values = [response.body[key] for key in allowed if key in response.body]
        if len(values) != 1 or not isinstance(values[0], str):
            raise AdapterError("ASR_INVALID_RESPONSE", "ASR response must contain one transcript string")
        text = values[0].strip()
        if not 1 <= len(text) <= 500:
            raise AdapterError("ASR_INVALID_RESPONSE", "ASR transcript length is invalid")
        return TranscriptResult(text=text, latency_ms=response.latency_ms)

    def synthesize(self, text: str) -> TTSResult:
        if not 1 <= len(text.strip()) <= 200:
            raise AdapterError("TTS_TEXT_INVALID", "TTS text length is invalid")
        response = self.transport.request(
            "POST",
            self.base_url,
            "/v1/audio/synthesize",
            {"text": text, "voice": "female", "max_tokens": 1024},
            timeout_seconds=15.0,
            max_response_bytes=65_536,
        )
        allowed = {"filename", "audio_file"}
        if not set(response.body).issubset(allowed):
            raise AdapterError("TTS_INVALID_RESPONSE", "TTS response contains undeclared fields")
        values = [response.body[key] for key in allowed if key in response.body]
        if len(values) != 1 or not isinstance(values[0], str) or not SAFE_FILENAME.fullmatch(values[0]):
            raise AdapterError("TTS_INVALID_RESPONSE", "TTS response must contain one safe filename")
        return TTSResult("READY", "STEPAUDIO", values[0], response.latency_ms)

# Phase 3 Adapter Runtime

Phase 3 adds a `LIVE` pipeline without changing the existing `/v1/mock` API.
Model and media calls are LOCAL only. Music and AC execution remain explicit Mock
results in this phase and never claim physical execution.

## Non-secret configuration

The default ASGI application reads only these optional environment variables:

| Variable | Default | Constraint |
| --- | --- | --- |
| `SPARK_STEPAUDIO_URL` | `http://stepaudio:8010` | Allowlisted internal hostname, loopback, or private IP; HTTP only |
| `SPARK_STEP3_URL` | `http://step3-vl:8000` | Allowlisted internal hostname, loopback, or private IP; HTTP only |
| `SPARK_STEPAUDIO_FILENAME` | unset | Basename of an already-mounted synthetic WAV; no path separators |
| `SPARK_CAMERA_INDEX` | `0` | Non-negative integer |
| `SPARK_DEMO_VIDEO_PATH` | unset | File beneath `data/demo_inputs/` only |

Do not place real user audio or video in `data/demo_inputs/`. The directory is
Git-ignored. Do not put credentials in these variables or print the process
environment in completion evidence.

## Runtime behavior

- The console polls lightweight perception once per second. Two consecutive
  observations confirm appearance or departure.
- Vision tries Camera, then an approved Demo video, then an in-memory synthetic
  static scene. Every fallback is visible in the Session and audit timeline.
- If StepAudio cannot transcribe the configured synthetic file, the Session stays
  in `LISTENING` and accepts only the fixed text fallback `今天有点累`.
- Step3 responses are rejected if they contain tool calls, forbidden execution or
  authorization fields, invalid JSON, or data outside the strict schema. The
  deterministic rule candidate then continues through the existing Policy Engine.
- TTS is text-first. Unsupported or unavailable TTS returns `TEXT_ONLY`; Phase 3
  does not add an audio player.
- Raw frames, audio, model requests, and model responses are never written to
  SQLite or audit Payloads. Adapter audit events store only bounded metadata and
  latency.

## Current verification boundary

The development machine used for Phase 3 cannot resolve the internal model DNS
names and has no confirmed camera. Automated acceptance therefore uses synthetic
sources and fake LOCAL transports. Real camera, StepAudio, and Step3 results must
not be claimed until the same tests are executed from the existing internal model
network with approved synthetic media.

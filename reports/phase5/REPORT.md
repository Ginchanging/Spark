# Phase 5 Test, Performance, and Recovery Report

Generated: `2026-07-20T08:29:28.763338+00:00`

Overall: **PASS**

## Interface benchmarks

All percentiles use the nearest-rank method over all attempts. A P95 is present only when count is at least 20. MEASURED means availability was observed but success was not required because the Demo must pass its separate degraded E2E gate.

| Interface | Implementation | Count | Success | Failure | Rate | Min ms | Mean ms | P50 ms | P95 ms | Result |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| MOCK_STEP3 | MOCK | 20 | 20 | 0 | 100.0% | 0.006 | 0.019 | 0.007 | 0.011 | PASS |
| REAL_STEP3 | LOCAL_ADAPTER | 20 | 0 | 20 | 0.0% | 2680.914 | 2693.719 | 2693.512 | 2704.616 | MEASURED |
| MOCK_ASR | MOCK | 20 | 20 | 0 | 100.0% | 0.000 | 0.000 | 0.000 | 0.002 | PASS |
| REAL_ASR | LOCAL_ADAPTER_SYNTHETIC_FILENAME | 20 | 0 | 20 | 0.0% | 2679.816 | 2693.211 | 2694.220 | 2698.581 | MEASURED |
| WEATHER_CONNECTOR | REAL_OPEN_METEO_INTERNET | 20 | 13 | 7 | 65.0% | 1781.742 | 3418.373 | 2811.156 | 5023.667 | MEASURED |
| SQLITE_MEMORY | TEMP_SQLITE_ROUND_TRIP | 20 | 20 | 0 | 100.0% | 23.259 | 26.405 | 24.077 | 24.822 | PASS |
| ACTION_AUTHORIZATION | ASGI_DETERMINISTIC_POLICY | 20 | 20 | 0 | 100.0% | 0.073 | 0.116 | 0.082 | 0.153 | PASS |
| PRIVACY_GUARD | DETERMINISTIC_ALLOWLIST | 20 | 20 | 0 | 100.0% | 0.006 | 0.008 | 0.008 | 0.013 | PASS |
| MUSIC_EXECUTOR | REAL_LOCAL_MINIAUDIO | 20 | 20 | 0 | 100.0% | 106.952 | 607.960 | 634.146 | 635.048 | PASS |
| AC_MOCK | LOCAL_MOCK | 20 | 20 | 0 | 100.0% | 0.009 | 0.014 | 0.009 | 0.021 | PASS |

## End-to-end

- `FIXED_MOCK_DEMO`: 5/5, unique sessions 5, PASS
- `MODEL_UNAVAILABLE_DEGRADED_DEMO`: 5/5, unique sessions 5, PASS

## Fault matrix

- `CAMERA_FAILURE`: PASS (`SAFE_TERMINAL`)
- `ASR_FAILURE`: PASS (`SAFE_TERMINAL`)
- `STEP3_TIMEOUT`: PASS (`SAFE_TERMINAL`)
- `STEP3_INVALID_SCHEMA`: PASS (`REJECTED`)
- `WEATHER_API_FAILURE`: PASS (`SAFE_TERMINAL`)
- `EXTERNAL_CONNECTOR_UNAVAILABLE`: PASS (`FIXED_DEMO`)
- `TTS_DELAY`: PASS (`TEXT_ONLY_FALLBACK`)
- `SQLITE_FAILURE`: PASS (`WRITE_BLOCKED`)
- `PRIVACY_REJECTION`: PASS (`BLOCKED_BEFORE_CONNECTOR`)
- `MUSIC_FAILURE`: PASS (`FAILED_NO_PHYSICAL_ACTION`)
- `AC_MOCK_FAILURE`: PASS (`FAILED_MOCK_ONLY`)
- `ACTION_AUTHORIZATION_EXPIRED`: PASS (`EXPIRED_NO_EXECUTION`)
- `ACTION_ID_MISMATCH`: PASS (`REJECTED_NO_EXECUTION`)
- `DUPLICATE_ACTION_EXECUTION`: PASS (`REJECTED_AFTER_FIRST`)

## Recovery

- `DEMO_OWNED_BACKEND_PROCESS_RESTART`: PASS; automatic executions=0; console reloaded=true; connector recreated=true

## Model restart

`NOT_RUN_NO_AUTHORIZATION`

Real Step3/ASR failures remain failures. AC is a Mock. Recording playback is used only in deterministic E2E, while the Music Executor benchmark uses the real LOCAL miniaudio device.

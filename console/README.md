# Phase 2 Console

This React/Vite console is a local surface for the repository's pure-Mock backend.
It does not call models, devices, or public APIs directly.

```powershell
cd console
npm ci
npm run test -- --run
npm run build
cd ..
python -m uvicorn backend.app.api:app --host 127.0.0.1 --port 8000
```

Open `http://127.0.0.1:8000/console/`. The built assets are served by the same
ASGI application as the Demo API and WebSocket. All execution results shown by
this phase are Mock results and explicitly report that no physical action occurred.

The **启动真实 / 降级链** control uses the Phase 3 `/v1/live` adapters. When a
camera or existing LOCAL model service is unavailable, the page displays the exact
fallback source and reason. Runtime configuration and privacy constraints are in
`docs/PHASE_3_ADAPTERS.md`.

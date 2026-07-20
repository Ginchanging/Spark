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

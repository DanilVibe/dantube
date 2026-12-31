# MUHA AI COMPANY

Autonomous AI headquarters — prototype v0.1.

## Stack
- FastAPI control plane
- Three.js 3D office frontend
- PostgreSQL (planned persistent state)
- Redis worker queue (planned)
- LLM agent runtime (planned)

## Run locally
```bash
pip install -r requirements.txt
uvicorn app:app --host 0.0.0.0 --port 8000
```

## Prototype status
The current version provides a 3D office interface, a 30-role roster across seven departments, an API-backed task inbox and a dashboard. Agent activity shown in this prototype is illustrative. Live autonomous model execution, persistent memory, background workers and Telegram reporting must be configured before this can operate as a real autonomous company.

External actions, spending, publishing and destructive operations must remain behind owner approval.

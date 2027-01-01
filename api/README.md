# SkillsBridge API

FastAPI backend. Setup is described in the [main README](../README.md); all variables are listed in `.env.example`.

| Area | Routes (under `/api`) |
| --- | --- |
| Auth | `/auth/register`, `/auth/login`, `/auth/google` |
| Skills | `/user-skills`, `/assessment/*` |
| Matching and chat | `/match`, `/chat/*` |
| Meetings and push | `/meetings/*`, `/push/*` |
| Analytics | `/analytics/track`, `/analytics/export` (needs `DATA_TEAM_API_KEY`) |

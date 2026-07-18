# SkillsBridge FastAPI

Minimal FastAPI scaffold to replace the existing Node backend.

Setup

```bash
cd api
python -m venv .venv
.venv\Scripts\activate   # Windows
pip install -r requirements.txt
```

Run (dev)

```bash
uvicorn main:app --host 0.0.0.0 --port 5000 --reload
```

Environment

Copy `.env.example` to `.env` and update the values:

```
DB_HOST=localhost
DB_PORT=3306
DB_USER=root
DB_PASS=...
DB_NAME=skillsbridge
JWT_SECRET=some_secret
ALLOWED_ORIGINS=http://localhost:5173
```

Notes

- This is a scaffold with endpoints matching the original Node API: auth, user-skills, assessment, match, chat.
- The AI quiz generator is a simple fallback; integrate your Groq AI client if desired.
 - This is a scaffold with endpoints matching the original Node API: auth, user-skills, assessment, match, chat.
- The AI quiz generator will use `GROQ_API_KEY` if provided. Install `groq` in the Python environment to enable AI generation.
 - For production, run with `gunicorn -c gunicorn_conf.py api.main:app` or deploy using the provided `Procfile`.

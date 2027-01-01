# SkillsBridge

*Connect skills, build the future.* A web platform where people share skills, get matched, chat and meet to learn from each other.

**Live:** https://skillsbridge-eight.vercel.app

## Features

- Sign up with email and password or Google
- Skill management and AI skill assessment quizzes
- Matching between learners using skill embeddings
- Chat, scheduled meetings with missed-meeting bans, and web push notifications
- Arabic/English interface and themes
- Usage event tracking, analysed in a Power BI dashboard (`analytics/`)

## Tech stack

FastAPI · MySQL · React + Vite · Groq and Hugging Face · Vercel · Docker

## Project structure

```text
api/         FastAPI application (routes under /api)
frontend/    React + Vite application
analytics/   Power BI event analysis dashboard
vercel.json  Vercel build and routing
```

## Run locally

You need a MySQL database that already has the tables. This repository does not include the schema or migrations.

```bash
# backend
cd api
python -m venv .venv
.venv\Scripts\activate        # macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env           # fill in the values
uvicorn main:app --port 5000 --reload

# frontend, in a second terminal
cd frontend
npm install
cp .env.example .env
npm run dev
```

Set `JWT_SECRET` to a long random value; never run a public server with the default. Google sign-in needs `VITE_GOOGLE_CLIENT_ID` in `frontend/.env`.

Or with Docker: `docker compose up --build`.

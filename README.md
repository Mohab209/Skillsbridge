# SkillsBridge

Connect Skills, Build Future - A platform for skill sharing and learning.

## Features
- Authentication (Email/Password + Google OAuth)
- Skill Management
- Skill Matching
- Real-time Chat
- AI Skill Assessment

## Tech Stack
- Backend: Python + FastAPI + MySQL
- Frontend: React + Vite
- Deployment: Vercel (frontend + Python API serverless), Docker, Gunicorn

## Local Development
1. Clone the repository
2. Backend setup:
   - `cd api`
   - `python -m venv .venv`
   - `.venv\Scripts\activate` (Windows)
   - `pip install -r requirements.txt`
   - Copy `.env.example` to `.env` and set values
3. Frontend setup:
   - `cd ../frontend`
   - `npm install`
4. Run both:
   - `cd api` and `uvicorn main:app --host 0.0.0.0 --port 5000`
   - `cd ../frontend` and `npm run dev`

## Vercel Deployment
- The frontend is built to `frontend/dist`.
- The Python API is served from `api/[...slug].py` using Vercel Python functions.
- Ensure `vercel.json` is present and the `api` directory contains `requirements.txt`.

## Optional Docker Run
- `docker compose up --build`

## API Notes
- The backend now runs in FastAPI and exposes `/api/*` routes.
- The frontend proxy is configured in `frontend/vite.config.js`.
- `Procfile` and `gunicorn_conf.py` are provided for production deployment outside Vercel.

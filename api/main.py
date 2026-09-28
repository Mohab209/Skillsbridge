from fastapi import FastAPI, APIRouter, HTTPException, Depends, Header
import logging
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
import os
import json
from datetime import datetime, timedelta, timezone
from dotenv import load_dotenv
from databases import Database
import jwt
import hashlib
import binascii
import secrets
from typing import Optional, List

load_dotenv()

JWT_SECRET = os.getenv("JWT_SECRET", "dev_secret")
DB_USER = os.getenv("DB_USER", "root")
DB_PASS = os.getenv("DB_PASS", "")
DB_HOST = os.getenv("DB_HOST", "127.0.0.1")
DB_PORT = os.getenv("DB_PORT", "3306")
DB_NAME = os.getenv("DB_NAME", "skillsbridge")

DATABASE_URL = f"mysql+aiomysql://{DB_USER}:{DB_PASS}@{DB_HOST}:{DB_PORT}/{DB_NAME}"

# Initialize DB lazily and handle import/startup errors so Vercel function runtime doesn't fail on import
db = None
try:
    from databases import Database as _Database
    db = _Database(DATABASE_URL)
except Exception as e:
    # log to stdout; Vercel will capture these logs
    logging.basicConfig(level=logging.INFO)
    logger = logging.getLogger("skillsbridge")
    logger.error("Database initialization failed at import: %s", e)

app = FastAPI(title="SkillsBridge API (FastAPI)")

# basic logging for runtime debugging
logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("skillsbridge")

# Allow CORS for development & production origins configured in .env
allowed = os.getenv("ALLOWED_ORIGINS")
origins = allowed.split(",") if allowed else ["http://localhost:5173"]
app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Web Push configuration (VAPID)
VAPID_PUBLIC_KEY = os.getenv("VAPID_PUBLIC_KEY")
VAPID_PRIVATE_KEY = os.getenv("VAPID_PRIVATE_KEY")
VAPID_CLAIM_EMAIL = os.getenv("VAPID_CLAIM_EMAIL", "mailto:admin@example.com")


def send_push_notification(subscription_info: dict, title: str, body: str, url: str = "/") -> str:
    """
    Returns 'sent' if delivery succeeded,
    'expired' if subscription is 404/410 (should be removed),
    'error' for other failures.
    """
    if not VAPID_PRIVATE_KEY or not VAPID_PUBLIC_KEY:
        return "error"
    try:
        from pywebpush import webpush, WebPushException
        webpush(
            subscription_info=subscription_info,
            data=json.dumps({"title": title, "body": body, "url": url}),
            vapid_private_key=VAPID_PRIVATE_KEY,
            vapid_claims={"sub": VAPID_CLAIM_EMAIL},
        )
        return "sent"
    except Exception as e:
        status = getattr(getattr(e, "response", None), "status_code", None)
        logger.info("Push notification failed (status=%s): %s", status, e)
        if status in (404, 410):
            return "expired"
        return "error"


async def notify_user(user_id: int, title: str, body: str, url: str = "/"):
    """
    Sends a push notification to all active web-push subscriptions for user_id.
    Silently cleans up expired subscriptions (404/410).
    """
    if db is None:
        return
    try:
        subs = await db.fetch_all(
            "SELECT Endpoint, P256DH, Auth FROM push_subscriptions WHERE User_ID = :uid",
            values={"uid": user_id},
        )
    except Exception as e:
        logger.info("Could not load push subscriptions for user %s: %s", user_id, e)
        return

    for s in subs:
        subscription_info = {
            "endpoint": s["Endpoint"],
            "keys": {
                "p256dh": s["P256DH"],
                "auth": s["Auth"],
            },
        }
        result = send_push_notification(subscription_info, title, body, url)
        if result == "expired":
            try:
                await db.execute(
                    "DELETE FROM push_subscriptions WHERE Endpoint = :ep",
                    values={"ep": s["Endpoint"]},
                )
            except Exception:
                pass


def hash_password(password: str) -> str:
    salt = secrets.token_hex(16)
    dk = hashlib.pbkdf2_hmac(
        'sha512',
        password.encode(),
        salt.encode(),
        1000,
        dklen=64
    )
    return f"{salt}:{binascii.hexlify(dk).decode()}"


def verify_password(password: str, stored: str) -> bool:
    try:
        salt, hashed = stored.split(":")
        dk = hashlib.pbkdf2_hmac(
            'sha512',
            password.encode(),
            salt.encode(),
            1000,
            dklen=64
        )
        return binascii.hexlify(dk).decode() == hashed
    except Exception:
        return False


def create_token(user_id: int) -> str:
    payload = {"id": user_id}
    return jwt.encode(payload, JWT_SECRET, algorithm="HS256")


async def get_current_user(authorization: Optional[str] = Header(None)) -> int:
    if not authorization:
        raise HTTPException(status_code=401, detail="Access token required")
    try:
        token = authorization.split(" ")[1]
        decoded = jwt.decode(token, JWT_SECRET, algorithms=["HS256"])
        user_id = int(decoded.get("id"))
    except Exception:
        raise HTTPException(status_code=403, detail="Invalid token")

    # Check if the user is banned
    if db is not None:
        try:
            row = await db.fetch_one(
                "SELECT Is_Permanently_Banned, Ban_Until FROM users WHERE User_ID = :uid",
                values={"uid": user_id},
            )
        except Exception as e:
            logger.info("Could not check ban status for user %s: %s", user_id, e)
            row = None

        if row:
            if row["Is_Permanently_Banned"]:
                raise HTTPException(status_code=403, detail="banned_permanent")
            ban_until = row["Ban_Until"]
            if ban_until:
                if isinstance(ban_until, str):
                    try:
                        ban_until = datetime.fromisoformat(ban_until)
                    except Exception:
                        ban_until = None
                now = datetime.utcnow()
                if ban_until and ban_until.replace(tzinfo=None) > now:
                    iso_until = ban_until.replace(tzinfo=None).isoformat()
                    raise HTTPException(status_code=403, detail=f"banned_until:{iso_until}")

    return user_id


# Common skill acronyms and abbreviations expanded for fallback matching
_SKILL_ABBREVIATIONS = {
    "bi": "business intelligence",
    "ml": "machine learning",
    "ai": "artificial intelligence",
    "js": "javascript",
    "ts": "typescript",
    "db": "database",
    "ui": "user interface",
    "ux": "user experience",
    "hr": "human resources",
    "qa": "quality assurance",
    "ci": "continuous integration",
    "cd": "continuous deployment",
    "os": "operating system",
    "api": "application programming interface",
    "aws": "amazon web services",
    "gcp": "google cloud platform",
    "nlp": "natural language processing",
    "cv": "computer vision",
    "seo": "search engine optimization",
}


def _expand_words(text: str):
    words = [w.strip(",.()") for w in text.split() if w]
    expanded = []
    for w in words:
        if w in _SKILL_ABBREVIATIONS:
            expanded.extend(_SKILL_ABBREVIATIONS[w].split())
        elif w:
            expanded.append(w)
    return expanded


def calculate_similarity(skill1: str, skill2: str) -> int:
    """Deterministic fallback score (0 to 100) based on string overlap & expansions."""
    s1 = (skill1 or "").lower().strip()
    s2 = (skill2 or "").lower().strip()
    if not s1 or not s2:
        return 0
    if s1 == s2:
        return 100

    if s1 in s2 or s2 in s1:
        return 85

    words1 = _expand_words(s1)
    words2 = _expand_words(s2)
    if not words1 or not words2:
        return 0

    set1, set2 = set(words1), set(words2)
    if set1 == set2:
        return 100

    common = set1 & set2
    if not common:
        return 0

    shorter_set = set1 if len(set1) <= len(set2) else set2
    if common == shorter_set and len(shorter_set) >= 2:
        return 90

    union_len = len(set1 | set2)
    jaccard = len(common) / union_len if union_len > 0 else 0
    overlap_ratio = len(common) / max(len(words1), len(words2))
    raw = (jaccard * 0.4 + overlap_ratio * 0.6) * 100
    return round(raw)


def get_skill_embedding(text: str, raise_error: bool = False):
    """
    Calls HuggingFace Inference API to get a dense vector embedding for `text`.
    Returns list of floats, or None on error.
    """
    hf_token = os.getenv("HF_TOKEN")
    if not hf_token or not (text or "").strip():
        if raise_error:
            raise RuntimeError("HF_TOKEN is not configured or input text is empty")
        return None
    try:
        from huggingface_hub import InferenceClient
        client = InferenceClient(token=hf_token)
        model = os.getenv("HF_EMBEDDING_MODEL", "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2")
        raw = client.feature_extraction(text.strip(), model=model)
        vec = raw.tolist() if hasattr(raw, "tolist") else raw
        while isinstance(vec, list) and len(vec) == 1 and isinstance(vec[0], list):
            vec = vec[0]
        if vec and isinstance(vec[0], list):
            dim = len(vec[0])
            summed = [0.0] * dim
            for token_vec in vec:
                for i, v in enumerate(token_vec):
                    summed[i] += v
            vec = [v / len(vec) for v in summed]
        return vec
    except Exception as e:
        logger.info("Skill embedding generation failed for %r: %s", text, e)
        if raise_error:
            raise
        return None


def _cosine_similarity(a, b) -> float:
    if not a or not b or len(a) != len(b):
        return 0.0
    dot = sum(x * y for x, y in zip(a, b))
    mag_a = sum(x * x for x in a) ** 0.5
    mag_b = sum(x * x for x in b) ** 0.5
    if mag_a == 0 or mag_b == 0:
        return 0.0
    return dot / (mag_a * mag_b)


def _semantic_score(cos_sim: float) -> int:
    threshold = float(os.getenv("SKILL_EMBEDDING_MATCH_THRESHOLD", "0.55"))
    if cos_sim < threshold:
        return 0
    span = max(1.0 - threshold, 0.0001)
    return round(70 + (min(cos_sim, 1.0) - threshold) / span * 30)


def skill_similarity(name_a: str, embedding_a, name_b: str, embedding_b) -> int:
    """
    Computes a 0..100 similarity score using embeddings when available,
    falling back to `calculate_similarity`.
    """
    base = calculate_similarity(name_a, name_b)
    if base >= 60:
        return base

    if embedding_a and embedding_b:
        try:
            vec_a = json.loads(embedding_a) if isinstance(embedding_a, str) else embedding_a
            vec_b = json.loads(embedding_b) if isinstance(embedding_b, str) else embedding_b
            cos = _cosine_similarity(vec_a, vec_b)
            sem = _semantic_score(cos)
            return max(base, sem)
        except Exception as e:
            logger.info("Failed parsing embeddings for comparison (%s vs %s): %s", name_a, name_b, e)

    return base


_NON_SKILL_WORDS = {
    "sleeping", "sleep", "breathing", "breathe", "eating", "eat",
    "existing", "exist", "living", "live", "walking", "walk",
    "sitting", "sit", "standing", "stand", "blinking", "thinking",
    "نوم", "النوم", "تنفس", "التنفس", "اكل", "أكل", "الأكل", "وجود",
    "عيش", "مشي", "المشي", "جلوس", "الجلوس", "وقوف", "الوقوف",
}

SKILL_CATEGORIES = [
    "Programming & Technology",
    "Design & Creative",
    "Business & Management",
    "Languages",
    "Music & Performing Arts",
    "Sports & Fitness",
    "Health & Wellness",
    "Trades & Crafts",
    "Academic & Science",
    "Other",
]


def _basic_skill_heuristic(name: str) -> bool:
    n = name.strip().lower()
    if len(n) < 2:
        return False
    if n in _NON_SKILL_WORDS:
        return False
    return True


async def classify_skill_name(name: str, known_skills: Optional[List[str]] = None) -> dict:
    """
    Validates if `name` is a learnable skill, normalizes it, and assigns a category.
    Returns {"valid": bool, "reason": str, "normalized_name": str, "category": str}.
    """
    name = (name or "").strip()
    if not name:
        return {
            "valid": False,
            "reason": "Skill name required",
            "normalized_name": name,
            "category": "Other",
        }

    groq_key = os.getenv("GROQ_API_KEY")
    if not groq_key:
        ok = _basic_skill_heuristic(name)
        return {
            "valid": ok,
            "reason": "" if ok else f'"{name}" does not look like a real learnable skill',
            "normalized_name": name,
            "category": "Other",
        }

    try:
        from groq import Groq
        groq = Groq(api_key=groq_key)
        known_list_instructions = ""
        if known_skills:
            known_list_instructions = (
                "\n\nSkills already known to the system: "
                + "; ".join(known_skills[:300])
                + ". If the input clearly refers to the SAME skill/tool as one of these, "
                "set normalized_name to that EXISTING name so they unify."
            )

        system = (
            "You are a strict validator and classifier for a skill-sharing platform. "
            "Determine if the input is a real, learnable skill, capability, software, or domain "
            "(e.g., 'Python', 'Guitar', 'Graphic Design', 'Cooking', 'SEO', 'Data Analysis'). "
            "Reject basic physiological actions, absurd non-skills, gibberish, or inappropriate inputs "
            "(e.g. 'sleeping', 'breathing', 'asdfgh', 'eating').\n\n"
            "Return valid JSON with keys:\n"
            "- valid: boolean (true if it's a legitimate skill, false otherwise)\n"
            "- reason: string (empty if valid, or a friendly 1-sentence explanation if invalid)\n"
            "- normalized_name: string (clean title-cased or canonical form, e.g. 'JavaScript' for 'js', "
            "'Python' for 'python3', 'Search Engine Optimization (SEO)' for 'seo')\n"
            f"- category: string (MUST be ONE of: {', '.join(SKILL_CATEGORIES)})\n"
            + known_list_instructions
        )

        resp = groq.chat.completions.create(
            messages=[
                {"role": "system", "content": system},
                {"role": "user", "content": f'Input: "{name}"'},
            ],
            model=os.getenv("AI_MODEL", "llama-3.1-8b-instant"),
            temperature=0,
            response_format={"type": "json_object"},
        )
        content = resp.choices[0].message.content if hasattr(resp.choices[0].message, "content") else resp.choices[0].message
        data = json.loads(content) if isinstance(content, str) else content

        category = data.get("category") or "Other"
        if category not in SKILL_CATEGORIES:
            category = "Other"

        return {
            "valid": bool(data.get("valid")),
            "reason": data.get("reason") or "",
            "normalized_name": data.get("normalized_name") or name,
            "category": category,
        }
    except Exception as e:
        logger.info("AI skill classification failed: %s", e)
        ok = _basic_skill_heuristic(name)
        return {
            "valid": ok,
            "reason": "" if ok else f'"{name}" does not look like a real learnable skill',
            "normalized_name": name,
            "category": "Other",
        }


async def _find_skill_ci(name: str):
    q = "SELECT Skill_ID, Skill_Name, Category, Embedding FROM skills WHERE LOWER(TRIM(Skill_Name)) = LOWER(TRIM(:name))"
    row = await db.fetch_one(q, values={"name": name})
    if row and not row["Embedding"]:
        embedding = get_skill_embedding(row["Skill_Name"])
        if embedding:
            await db.execute(
                "UPDATE skills SET Embedding = :emb WHERE Skill_ID = :id",
                values={"emb": json.dumps(embedding), "id": row["Skill_ID"]},
            )
            row = dict(row)
            row["Embedding"] = json.dumps(embedding)
    return row


async def _get_known_skill_names(limit: int = 300) -> List[str]:
    rows = await db.fetch_all("SELECT DISTINCT Skill_Name FROM skills LIMIT :lim", values={"lim": limit})
    return [r["Skill_Name"] for r in rows]


async def resolve_skill_name(raw_name: str) -> dict:
    raw_name = (raw_name or "").strip()
    if not raw_name:
        return {"valid": False, "reason": "Skill name required", "name": raw_name, "category": "Other", "existing_id": None}

    known_skills = await _get_known_skill_names()
    check = await classify_skill_name(raw_name, known_skills=known_skills)
    if not check["valid"]:
        return {"valid": False, "reason": check["reason"], "name": raw_name, "category": "Other", "existing_id": None}

    canonical = (check["normalized_name"] or raw_name).strip()
    existing = await _find_skill_ci(raw_name) or await _find_skill_ci(canonical)
    if existing:
        return {
            "valid": True,
            "reason": "",
            "name": existing["Skill_Name"],
            "category": existing["Category"],
            "existing_id": existing["Skill_ID"],
        }

    return {
        "valid": True,
        "reason": "",
        "name": canonical,
        "category": check["category"],
        "existing_id": None,
    }


async def get_or_create_skill_id(raw_name: str) -> dict:
    resolved = await resolve_skill_name(raw_name)
    if not resolved["valid"]:
        return resolved

    if resolved["existing_id"]:
        return resolved

    embedding = get_skill_embedding(resolved["name"])
    embedding_json = json.dumps(embedding) if embedding else None

    query = "INSERT INTO skills (Skill_Name, Category, Embedding) VALUES (:name, :category, :embedding)"
    values = {
        "name": resolved["name"],
        "category": resolved["category"],
        "embedding": embedding_json,
    }
    skill_id = await db.execute(query, values=values)
    resolved["existing_id"] = skill_id
    return resolved


class RegisterPayload(BaseModel):
    email: str
    password: str
    name: str


class LoginPayload(BaseModel):
    email: str
    password: str


class SkillPayload(BaseModel):
    skill_name: str
    type: Optional[str] = "HAS"
    skill_level: Optional[str] = None


class QuizRequest(BaseModel):
    skill_name: str


class EvaluatePayload(BaseModel):
    skill_name: str
    frontend_score: Optional[int] = 0
    correct_count: Optional[int] = 0
    total_questions: Optional[int] = 4


class AnalyticsPayload(BaseModel):
    event_type: str
    page_url: Optional[str] = None
    referrer: Optional[str] = None
    session_id: Optional[str] = None
    user_id: Optional[int] = None
    metadata: Optional[dict] = None


class PushSubscriptionPayload(BaseModel):
    endpoint: str
    keys: dict


class MeetingCreatePayload(BaseModel):
    other_user_id: int
    scheduled_time: str


@app.on_event("startup")
async def startup():
    if db:
        try:
            await db.connect()
        except Exception as e:
            logger.error("DB connect failed during startup: %s", e)


@app.on_event("shutdown")
async def shutdown():
    if db:
        try:
            await db.disconnect()
        except Exception as e:
            logger.error("DB disconnect failed during shutdown: %s", e)


api_router = APIRouter(prefix="/api")


def require_db():
    if db is None:
        raise HTTPException(status_code=503, detail="Database unavailable")


def _iso_utc(value) -> Optional[str]:
    if value is None:
        return None
    if isinstance(value, str):
        return value if (value.endswith("Z") or "+" in value[10:]) else value + "Z"
    return value.isoformat() + "Z"


@app.get("/")
async def bare_root():
    return {"message": "Welcome to SkillsBridge API (FastAPI)", "version": "0.1.0"}


@api_router.get("/")
async def root():
    return {"message": "Welcome to SkillsBridge API (FastAPI)", "version": "0.1.0"}


@api_router.post("/auth/register")
async def register(payload: RegisterPayload):
    require_db()
    if not payload.email or not payload.password or not payload.name:
        raise HTTPException(status_code=400, detail="All fields required")

    existing = await db.fetch_one(
        "SELECT User_ID FROM users WHERE Email = :email",
        values={"email": payload.email},
    )
    if existing:
        raise HTTPException(status_code=400, detail="User already exists")

    hashed = hash_password(payload.password)
    result = await db.execute(
        "INSERT INTO users (Email, Password_Hash, Name) VALUES (:email, :hash, :name)",
        values={"email": payload.email, "hash": hashed, "name": payload.name},
    )
    user_id = result
    token = create_token(user_id)
    return {
        "success": True,
        "token": token,
        "user": {"id": user_id, "email": payload.email, "name": payload.name},
    }


@api_router.post("/auth/login")
async def login(payload: LoginPayload):
    require_db()
    if not payload.email or not payload.password:
        raise HTTPException(status_code=400, detail="Email and password required")

    user = await db.fetch_one(
        "SELECT User_ID, Email, Password_Hash, Name FROM users WHERE Email = :email",
        values={"email": payload.email},
    )

    if not user or not verify_password(payload.password, user["Password_Hash"]):
        raise HTTPException(status_code=401, detail="Invalid credentials")

    token = create_token(user["User_ID"])
    return {
        "success": True,
        "token": token,
        "user": {"id": user["User_ID"], "email": user["Email"], "name": user["Name"]},
    }


@api_router.post("/auth/google")
async def google_auth(payload: dict):
    require_db()
    try:
        email = payload.get("email")
        name = payload.get("name")
        picture = payload.get("picture")

        if not email or not name:
            raise HTTPException(status_code=400, detail="Email and name required")

        existing = await db.fetch_one(
            "SELECT User_ID FROM users WHERE Email = :email",
            values={"email": email.strip()},
        )

        if existing:
            user_id = existing["User_ID"]
        else:
            user_id = await db.execute(
                "INSERT INTO users (Email, Name) VALUES (:email, :name)",
                values={"email": email.strip(), "name": name},
            )

        token = create_token(user_id)
        return {
            "success": True,
            "token": token,
            "user": {"id": user_id, "email": email, "name": name, "picture": picture},
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@api_router.get("/user-skills")
async def get_user_skills(user_id: int = Depends(get_current_user)):
    require_db()
    query = (
        "SELECT us.ID as id, s.Skill_Name as skill_name, s.Category as category, "
        "us.level as skill_level, us.Type as type "
        "FROM user_skills us "
        "JOIN skills s ON us.Skill_ID = s.Skill_ID "
        "WHERE us.User_ID = :uid"
    )
    rows = await db.fetch_all(query, values={"uid": user_id})
    return {"success": True, "skills": [dict(r) for r in rows]}


@api_router.post("/user-skills")
async def post_user_skill(payload: SkillPayload, user_id: int = Depends(get_current_user)):
    require_db()
    if not payload.skill_name:
        raise HTTPException(status_code=400, detail="Skill name required")

    resolved = await get_or_create_skill_id(payload.skill_name)
    if not resolved["valid"]:
        raise HTTPException(status_code=400, detail=resolved["reason"])

    skill_id = resolved["existing_id"]
    skill_type = (payload.type or "has").lower()
    skill_level = (payload.skill_level or "beginner").lower()

    existing = await db.fetch_one(
        "SELECT ID FROM user_skills WHERE User_ID = :uid AND Skill_ID = :sid AND Type = :type",
        values={"uid": user_id, "sid": skill_id, "type": skill_type},
    )

    if existing:
        await db.execute(
            "UPDATE user_skills SET level = :lvl WHERE ID = :id",
            values={"lvl": skill_level, "id": existing["ID"]},
        )
    else:
        await db.execute(
            "INSERT INTO user_skills (User_ID, Skill_ID, Type, level) VALUES (:uid, :sid, :type, :lvl)",
            values={"uid": user_id, "sid": skill_id, "type": skill_type, "lvl": skill_level},
        )

    await check_and_notify_new_matches(user_id)
    return {"success": True, "message": "Skill added"}


@api_router.delete("/user-skills/{skill_id}")
async def delete_user_skill(skill_id: int, user_id: int = Depends(get_current_user)):
    require_db()
    await db.execute(
        "DELETE FROM user_skills WHERE ID = :id AND User_ID = :uid",
        values={"id": skill_id, "uid": user_id},
    )
    return {"success": True, "message": "Skill deleted"}


@api_router.post("/assessment/questions")
async def generate_quiz(req: QuizRequest, user_id: int = Depends(get_current_user)):
    require_db()
    check = await resolve_skill_name(req.skill_name)
    if not check["valid"]:
        raise HTTPException(status_code=400, detail=check["reason"])

    skill = check["name"]
    groq_key = os.getenv("GROQ_API_KEY")
    if groq_key:
        try:
            from groq import Groq
            groq = Groq(api_key=groq_key)
            prompt = (
                f"Generate a 4-question multiple-choice quiz testing proficiency in '{skill}'. "
                "Return JSON with key 'questions', an array of objects: "
                "{ 'type': 'mcq', 'question': string, 'options': [string, string, string, string], 'correct_answer': string }."
            )
            ai_resp = groq.chat.completions.create(
                messages=[
                    {"role": "system", "content": "You are an expert assessment generator. Return valid JSON only."},
                    {"role": "user", "content": prompt},
                ],
                model=os.getenv("AI_MODEL", "llama-3.1-8b-instant"),
                response_format={"type": "json_object"},
            )
            content = ai_resp.choices[0].message.content if hasattr(ai_resp.choices[0].message, "content") else ai_resp.choices[0].message
            data = json.loads(content) if isinstance(content, str) else content
            return {"success": True, "quiz": data, "validated_name": skill}
        except Exception as e:
            logger.info("Quiz generation via Groq failed: %s", e)

    questions = [
        {
            "type": "mcq",
            "question": f"Which core concept is central to mastering {skill}?",
            "options": ["Fundamentals and syntax/structure", "Irrelevant theory", "Outdated legacy syntax", "Unrelated framework"],
            "correct_answer": "Fundamentals and syntax/structure",
        },
        {
            "type": "mcq",
            "question": f"When troubleshooting an issue in {skill}, what is best practice?",
            "options": ["Systematic debugging and inspecting logs", "Guessing randomly", "Ignoring error outputs", "Reinstalling OS"],
            "correct_answer": "Systematic debugging and inspecting logs",
        },
        {
            "type": "mcq",
            "question": f"Which tool/workflow is most commonly paired with {skill}?",
            "options": ["Standard industry toolchain", "None", "Text-only typewriter", "Proprietary legacy format"],
            "correct_answer": "Standard industry toolchain",
        },
        {
            "type": "mcq",
            "question": f"What defines advanced proficiency in {skill}?",
            "options": ["Performance optimization, architecture, and security", "Basic syntax memorization", "Using defaults without changes", "Relying on copy-pasting"],
            "correct_answer": "Performance optimization, architecture, and security",
        },
    ]
    return {"success": True, "quiz": {"questions": questions}, "validated_name": skill}


@api_router.post("/assessment/evaluate-quiz")
async def evaluate_quiz(payload: EvaluatePayload, user_id: int = Depends(get_current_user)):
    require_db()
    pct = payload.frontend_score or 0
    if pct >= 90:
        lvl = "expert"
    elif pct >= 70:
        lvl = "advanced"
    elif pct >= 50:
        lvl = "intermediate"
    else:
        lvl = "beginner"

    resolved = await get_or_create_skill_id(payload.skill_name)
    if not resolved["valid"]:
        raise HTTPException(status_code=400, detail=resolved["reason"])

    skill_id = resolved["existing_id"]

    exists = await db.fetch_one(
        "SELECT ID FROM user_skills WHERE User_ID = :uid AND Skill_ID = :sid",
        values={"uid": user_id, "sid": skill_id},
    )

    if exists:
        await db.execute(
            "UPDATE user_skills SET level = :lvl, Type = 'has' WHERE User_ID = :uid AND Skill_ID = :sid",
            values={"lvl": lvl, "uid": user_id, "sid": skill_id},
        )
    else:
        await db.execute(
            "INSERT INTO user_skills (User_ID, Skill_ID, Type, level) VALUES (:uid, :sid, 'has', :lvl)",
            values={"uid": user_id, "sid": skill_id, "lvl": lvl},
        )

    await check_and_notify_new_matches(user_id)
    return {"success": True, "evaluation": {"level": lvl, "score": pct}, "skill": resolved["name"]}


async def compute_matches(user_id: int) -> list:
    my_has_rows = await db.fetch_all(
        "SELECT s.Skill_Name, s.Embedding FROM user_skills us JOIN skills s ON us.Skill_ID = s.Skill_ID WHERE us.User_ID = :uid AND us.Type = 'has'",
        values={"uid": user_id},
    )
    my_wants_rows = await db.fetch_all(
        "SELECT s.Skill_Name, s.Embedding FROM user_skills us JOIN skills s ON us.Skill_ID = s.Skill_ID WHERE us.User_ID = :uid AND us.Type = 'wants'",
        values={"uid": user_id},
    )

    my_has = [dict(r) for r in my_has_rows]
    my_wants = [dict(r) for r in my_wants_rows]

    if not my_has or not my_wants:
        return []

    all_has = await db.fetch_all(
        "SELECT us.User_ID as other_id, u.Name as name, u.Email as email, s.Skill_Name as skill_name, s.Embedding as embedding FROM user_skills us JOIN users u ON u.User_ID = us.User_ID JOIN skills s ON us.Skill_ID = s.Skill_ID WHERE us.User_ID != :uid AND us.Type = 'has'",
        values={"uid": user_id},
    )
    all_wants = await db.fetch_all(
        "SELECT us.User_ID as other_id, u.Name as name, u.Email as email, s.Skill_Name as skill_name, s.Embedding as embedding FROM user_skills us JOIN users u ON u.User_ID = us.User_ID JOIN skills s ON us.Skill_ID = s.Skill_ID WHERE us.User_ID != :uid AND us.Type = 'wants'",
        values={"uid": user_id},
    )

    others = {}
    for r in all_has:
        row = dict(r)
        oid = row["other_id"]
        entry = others.setdefault(oid, {"name": row["name"], "email": row["email"], "has": [], "wants": []})
        entry["has"].append({"Skill_Name": row["skill_name"], "Embedding": row["embedding"]})

    for r in all_wants:
        row = dict(r)
        oid = row["other_id"]
        entry = others.setdefault(oid, {"name": row["name"], "email": row["email"], "has": [], "wants": []})
        entry["wants"].append({"Skill_Name": row["skill_name"], "Embedding": row["embedding"]})

    matches = []
    for other_id, data in others.items():
        i_can_teach = []
        teach_score = 0
        for mh in my_has:
            for tw in data["wants"]:
                sim = skill_similarity(mh["Skill_Name"], mh["Embedding"], tw["Skill_Name"], tw["Embedding"])
                if sim >= 60:
                    i_can_teach.append({"my_skill": mh["Skill_Name"], "their_want": tw["Skill_Name"], "similarity": sim})
                    teach_score = max(teach_score, sim)

        they_can_teach = []
        learn_score = 0
        for th in data["has"]:
            for mw in my_wants:
                sim = skill_similarity(th["Skill_Name"], th["Embedding"], mw["Skill_Name"], mw["Embedding"])
                if sim >= 60:
                    they_can_teach.append({"their_skill": th["Skill_Name"], "my_want": mw["Skill_Name"], "similarity": sim})
                    learn_score = max(learn_score, sim)

        if i_can_teach and they_can_teach:
            overall = round((teach_score + learn_score) / 2)
            matches.append({
                "id": other_id,
                "name": data["name"],
                "email": data["email"],
                "i_can_teach": i_can_teach,
                "they_can_teach": they_can_teach,
                "overall_score": overall,
            })

    matches.sort(key=lambda x: x["overall_score"], reverse=True)
    return matches


async def check_and_notify_new_matches(user_id: int):
    if db is None:
        return
    try:
        matches = await compute_matches(user_id)
        for m in matches:
            other_id = m["id"]
            a = min(user_id, other_id)
            b = max(user_id, other_id)
            existing = await db.fetch_one(
                "SELECT ID FROM notified_matches WHERE User_A_ID = :a AND User_B_ID = :b",
                values={"a": a, "b": b},
            )
            if not existing:
                await db.execute(
                    "INSERT INTO notified_matches (User_A_ID, User_B_ID) VALUES (:a, :b)",
                    values={"a": a, "b": b},
                )
                me = await db.fetch_one("SELECT Name FROM users WHERE User_ID = :uid", values={"uid": user_id})
                my_name = me["Name"] if me else "Someone"
                await notify_user(other_id, "New match!", f"You matched with {my_name} 🎉", "/matches")
                await notify_user(user_id, "New match!", f"You matched with {m['name']} 🎉", "/matches")
    except Exception as e:
        logger.info("check_and_notify_new_matches failed: %s", e)


@api_router.get("/match")
async def match_users(user_id: int = Depends(get_current_user)):
    require_db()
    matches = await compute_matches(user_id)
    return {"success": True, "matches": matches}


@api_router.get("/chat/conversations")
async def get_conversations(user_id: int = Depends(get_current_user)):
    require_db()
    query = (
        "SELECT c.Conversation_ID as id, "
        "CASE WHEN c.User1_ID = :uid THEN c.User2_ID ELSE c.User1_ID END as other_user_id, "
        "u.Name as name, "
        "(SELECT Message FROM messages m WHERE m.Conversation_ID = c.Conversation_ID ORDER BY m.Created_At DESC LIMIT 1) as last_message "
        "FROM conversations c "
        "JOIN users u ON u.User_ID = CASE WHEN c.User1_ID = :uid THEN c.User2_ID ELSE c.User1_ID END "
        "WHERE c.User1_ID = :uid OR c.User2_ID = :uid"
    )
    rows = await db.fetch_all(query, values={"uid": user_id})
    return {"success": True, "conversations": [dict(r) for r in rows]}


@api_router.get("/chat/messages/{conversation_id}")
async def get_messages(conversation_id: int, user_id: int = Depends(get_current_user)):
    require_db()
    rows = await db.fetch_all(
        "SELECT * FROM messages WHERE Conversation_ID = :cid ORDER BY Created_At ASC",
        values={"cid": conversation_id},
    )
    msgs = []
    for row in rows:
        r = dict(row)
        msgs.append({
            "id": r.get('Message_ID') or r.get('id'),
            "sender_id": r.get('Sender_ID') or r.get('sender_id'),
            "message": r.get('Message') or r.get('message'),
            "created_at": _iso_utc(r.get('Created_At') or r.get('created_at')),
        })
    return {"success": True, "messages": msgs}


@api_router.post("/chat/conversations")
async def create_conversation(payload: dict, user_id: int = Depends(get_current_user)):
    require_db()
    user2 = payload.get("userId2")
    if not user2:
        raise HTTPException(status_code=400, detail="userId2 required")

    existing = await db.fetch_one(
        "SELECT Conversation_ID FROM conversations WHERE (User1_ID = :u1 AND User2_ID = :u2) OR (User1_ID = :u2 AND User2_ID = :u1)",
        values={"u1": user_id, "u2": user2},
    )
    if existing:
        return {"success": True, "conversationId": existing["Conversation_ID"]}

    cid = await db.execute(
        "INSERT INTO conversations (User1_ID, User2_ID) VALUES (:u1, :u2)",
        values={"u1": user_id, "u2": user2},
    )
    return {"success": True, "conversationId": cid}


@api_router.post("/chat/messages")
async def post_message(payload: dict, user_id: int = Depends(get_current_user)):
    require_db()
    conversation_id = payload.get("conversationId")
    receiver_id = payload.get("receiverId")
    message = payload.get("message")

    if not message:
        raise HTTPException(status_code=400, detail="Message required")

    if not conversation_id and receiver_id:
        existing = await db.fetch_one(
            "SELECT Conversation_ID FROM conversations WHERE (User1_ID = :u1 AND User2_ID = :u2) OR (User1_ID = :u2 AND User2_ID = :u1)",
            values={"u1": user_id, "u2": receiver_id},
        )
        if existing:
            conversation_id = existing["Conversation_ID"]
        else:
            conversation_id = await db.execute(
                "INSERT INTO conversations (User1_ID, User2_ID) VALUES (:u1, :u2)",
                values={"u1": user_id, "u2": receiver_id},
            )

    if not conversation_id:
        raise HTTPException(status_code=400, detail="conversationId or receiverId required")

    now = datetime.utcnow()
    res = await db.execute(
        "INSERT INTO messages (Conversation_ID, Sender_ID, Message, Created_At) VALUES (:cid, :sid, :msg, :created_at)",
        values={"cid": conversation_id, "sid": user_id, "msg": message, "created_at": now},
    )

    conv = await db.fetch_one(
        "SELECT User1_ID, User2_ID FROM conversations WHERE Conversation_ID = :cid",
        values={"cid": conversation_id},
    )
    if conv:
        other_id = conv["User2_ID"] if conv["User1_ID"] == user_id else conv["User1_ID"]
        sender = await db.fetch_one("SELECT Name FROM users WHERE User_ID = :uid", values={"uid": user_id})
        sender_name = sender["Name"] if sender else "Someone"
        preview = message[:120]
        await notify_user(other_id, sender_name, preview, f"/chat/{conversation_id}")

    return {"success": True, "messageId": res, "conversationId": conversation_id}


@api_router.get("/push/vapid-public-key")
async def get_vapid_public_key():
    if not VAPID_PUBLIC_KEY:
        raise HTTPException(status_code=503, detail="Push notifications are not configured")
    return {"publicKey": VAPID_PUBLIC_KEY}


@api_router.post("/push/subscribe")
async def push_subscribe(payload: PushSubscriptionPayload, user_id: int = Depends(get_current_user)):
    require_db()
    existing = await db.fetch_one(
        "SELECT ID FROM push_subscriptions WHERE User_ID = :uid AND Endpoint = :ep",
        values={"uid": user_id, "ep": payload.endpoint},
    )
    p256dh = payload.keys.get("p256dh")
    auth = payload.keys.get("auth")

    if existing:
        await db.execute(
            "UPDATE push_subscriptions SET P256DH = :p, Auth = :a WHERE ID = :id",
            values={"p": p256dh, "a": auth, "id": existing["ID"]},
        )
    else:
        await db.execute(
            "INSERT INTO push_subscriptions (User_ID, Endpoint, P256DH, Auth) VALUES (:uid, :ep, :p, :a)",
            values={"uid": user_id, "ep": payload.endpoint, "p": p256dh, "a": auth},
        )
    return {"success": True}


@api_router.post("/push/unsubscribe")
async def push_unsubscribe(payload: dict, user_id: int = Depends(get_current_user)):
    require_db()
    ep = payload.get("endpoint")
    if ep:
        await db.execute(
            "DELETE FROM push_subscriptions WHERE User_ID = :uid AND Endpoint = :ep",
            values={"uid": user_id, "ep": ep},
        )
    return {"success": True}


# ============ MEETINGS ============
MEETING_MISS_GRACE_MINUTES = int(os.getenv("MEETING_MISS_GRACE_MINUTES", "15"))
MEETING_JOIN_EARLY_MINUTES = int(os.getenv("MEETING_JOIN_EARLY_MINUTES", "10"))
MEETING_DURATION_MINUTES = int(os.getenv("MEETING_DURATION_MINUTES", "60"))
TEMP_BAN_DAYS = int(os.getenv("TEMP_BAN_DAYS", "7"))
TEMP_BAN_MISS_THRESHOLD = 2
PERMANENT_BAN_MISS_THRESHOLD = 5


async def _apply_miss_penalty(user_id: int):
    row = await db.fetch_one(
        "SELECT Missed_Meetings_Count FROM users WHERE User_ID = :uid",
        values={"uid": user_id},
    )
    count = ((row["Missed_Meetings_Count"] or 0) if row else 0) + 1

    set_clause = "Missed_Meetings_Count = :count"
    values = {"count": count, "uid": user_id}

    if count >= PERMANENT_BAN_MISS_THRESHOLD:
        set_clause += ", Is_Permanently_Banned = 1"
    elif count >= TEMP_BAN_MISS_THRESHOLD:
        until = datetime.utcnow() + timedelta(days=TEMP_BAN_DAYS)
        set_clause += ", Ban_Until = :ban_until"
        values["ban_until"] = until

    await db.execute(f"UPDATE users SET {set_clause} WHERE User_ID = :uid", values=values)

    try:
        if count >= PERMANENT_BAN_MISS_THRESHOLD:
            await notify_user(user_id, "Account banned", "Repeated no-shows led to a permanent ban.", "/")
        elif count >= TEMP_BAN_MISS_THRESHOLD:
            await notify_user(user_id, "Temporary ban", f"Missed meetings led to a {TEMP_BAN_DAYS}-day ban.", "/")
    except Exception as e:
        logger.info("Could not notify user %s of ban penalty: %s", user_id, e)


async def finalize_overdue_meetings_for_user(user_id: int):
    if db is None:
        return
    grace_cutoff = datetime.utcnow() - timedelta(minutes=MEETING_DURATION_MINUTES + MEETING_MISS_GRACE_MINUTES)
    try:
        rows = await db.fetch_all(
            "SELECT Meeting_ID, User1_ID, User2_ID, User1_Confirmed, User2_Confirmed "
            "FROM meetings WHERE Status = 'scheduled' AND Scheduled_Time <= :cutoff "
            "AND (User1_ID = :uid OR User2_ID = :uid)",
            values={"cutoff": grace_cutoff, "uid": user_id},
        )
    except Exception as e:
        logger.info("finalize_overdue_meetings_for_user error: %s", e)
        return

    for m in rows:
        u1_conf = bool(m["User1_Confirmed"])
        u2_conf = bool(m["User2_Confirmed"])
        both = u1_conf and u2_conf
        new_status = "completed" if both else "missed"

        try:
            await db.execute(
                "UPDATE meetings SET Status = :s WHERE Meeting_ID = :id",
                values={"s": new_status, "id": m["Meeting_ID"]},
            )
            if new_status == "missed":
                if not u1_conf:
                    await _apply_miss_penalty(m["User1_ID"])
                if not u2_conf:
                    await _apply_miss_penalty(m["User2_ID"])
        except Exception as e:
            logger.info("Could not finalize meeting %s: %s", m["Meeting_ID"], e)


@api_router.post("/meetings")
async def create_meeting(payload: MeetingCreatePayload, user_id: int = Depends(get_current_user)):
    require_db()
    if payload.other_user_id == user_id:
        raise HTTPException(status_code=400, detail="Cannot schedule with yourself")

    try:
        raw = payload.scheduled_time.replace("Z", "+00:00")
        scheduled = datetime.fromisoformat(raw)
        if scheduled.tzinfo:
            scheduled_utc = scheduled.astimezone(timezone.utc).replace(tzinfo=None)
        else:
            scheduled_utc = scheduled
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid scheduled_time format. Use ISO string.")

    now = datetime.utcnow()
    if scheduled_utc <= now:
        raise HTTPException(status_code=400, detail="Scheduled time must be in the future")

    room_name = f"skillsbridge-{secrets.token_hex(8)}"

    query = (
        "INSERT INTO meetings (User1_ID, User2_ID, Scheduled_Time, Room_Name, Status, Created_By) "
        "VALUES (:u1, :u2, :time, :room, 'scheduled', :by)"
    )
    meeting_id = await db.execute(
        query,
        values={
            "u1": user_id,
            "u2": payload.other_user_id,
            "time": scheduled_utc,
            "room": room_name,
            "by": user_id,
        },
    )

    me = await db.fetch_one("SELECT Name FROM users WHERE User_ID = :uid", values={"uid": user_id})
    my_name = me["Name"] if me else "Someone"
    await notify_user(payload.other_user_id, "New meeting scheduled", f"{my_name} scheduled a meeting with you", "/meetings")

    return {"success": True, "meeting_id": meeting_id, "room_name": room_name}


@api_router.get("/meetings")
async def list_meetings(user_id: int = Depends(get_current_user)):
    require_db()
    await finalize_overdue_meetings_for_user(user_id)

    query = (
        "SELECT m.Meeting_ID as id, m.User1_ID as user1_id, m.User2_ID as user2_id, "
        "m.Scheduled_Time as scheduled_time, m.Room_Name as room_name, m.Status as status, "
        "m.User1_Confirmed as user1_confirmed, m.User2_Confirmed as user2_confirmed, "
        "CASE WHEN m.User1_ID = :uid THEN u2.Name ELSE u1.Name END as other_name "
        "FROM meetings m "
        "JOIN users u1 ON u1.User_ID = m.User1_ID "
        "JOIN users u2 ON u2.User_ID = m.User2_ID "
        "WHERE m.User1_ID = :uid OR m.User2_ID = :uid "
        "ORDER BY m.Scheduled_Time DESC"
    )
    rows = await db.fetch_all(query, values={"uid": user_id})

    meetings = []
    for r in rows:
        row = dict(r)
        is_user1 = row["user1_id"] == user_id
        meetings.append({
            "id": row["id"],
            "other_user_id": row["user2_id"] if is_user1 else row["user1_id"],
            "other_name": row["other_name"],
            "scheduled_time": _iso_utc(row["scheduled_time"]),
            "room_name": row["room_name"],
            "status": row["status"],
            "my_confirmed": bool(row["user1_confirmed"] if is_user1 else row["user2_confirmed"]),
        })
    return {"success": True, "meetings": meetings}


@api_router.post("/meetings/{meeting_id}/join")
async def join_meeting(meeting_id: int, user_id: int = Depends(get_current_user)):
    require_db()
    await finalize_overdue_meetings_for_user(user_id)

    meeting = await db.fetch_one(
        "SELECT Meeting_ID, User1_ID, User2_ID, Room_Name, Status, Scheduled_Time FROM meetings WHERE Meeting_ID = :id",
        values={"id": meeting_id},
    )
    if not meeting:
        raise HTTPException(status_code=404, detail="Meeting not found")

    if meeting["User1_ID"] != user_id and meeting["User2_ID"] != user_id:
        raise HTTPException(status_code=403, detail="Not your meeting")

    if meeting["Status"] != "scheduled":
        raise HTTPException(status_code=400, detail=f"This meeting is {meeting['Status']}")

    earliest = meeting["Scheduled_Time"] - timedelta(minutes=MEETING_JOIN_EARLY_MINUTES)
    latest = meeting["Scheduled_Time"] + timedelta(minutes=MEETING_DURATION_MINUTES)
    now = datetime.utcnow()

    if now < earliest:
        iso_st = _iso_utc(meeting["Scheduled_Time"])
        raise HTTPException(status_code=400, detail=f"too_early:{iso_st}")

    if now > latest:
        await db.execute("UPDATE meetings SET Status = 'completed' WHERE Meeting_ID = :id", values={"id": meeting_id})
        raise HTTPException(status_code=400, detail="meeting_expired")

    col = "User1_Confirmed" if meeting["User1_ID"] == user_id else "User2_Confirmed"
    await db.execute(f"UPDATE meetings SET {col} = 1 WHERE Meeting_ID = :id", values={"id": meeting_id})

    return {"success": True, "room_name": meeting["Room_Name"]}


@api_router.post("/meetings/{meeting_id}/end")
async def end_meeting(meeting_id: int, user_id: int = Depends(get_current_user)):
    require_db()
    meeting = await db.fetch_one(
        "SELECT Meeting_ID, User1_ID, User2_ID, Status FROM meetings WHERE Meeting_ID = :id",
        values={"id": meeting_id},
    )
    if not meeting:
        raise HTTPException(status_code=404, detail="Meeting not found")

    if meeting["User1_ID"] != user_id and meeting["User2_ID"] != user_id:
        raise HTTPException(status_code=403, detail="Not your meeting")

    if meeting["Status"] != "scheduled":
        raise HTTPException(status_code=400, detail="Meeting is not active")

    await db.execute(
        "UPDATE meetings SET Status = 'completed' WHERE Meeting_ID = :id",
        values={"id": meeting_id},
    )
    return {"success": True, "message": "Meeting ended"}


@api_router.post("/meetings/{meeting_id}/cancel")
async def cancel_meeting(meeting_id: int, user_id: int = Depends(get_current_user)):
    require_db()
    meeting = await db.fetch_one(
        "SELECT Meeting_ID, User1_ID, User2_ID, Status FROM meetings WHERE Meeting_ID = :id",
        values={"id": meeting_id},
    )
    if not meeting:
        raise HTTPException(status_code=404, detail="Meeting not found")

    if meeting["User1_ID"] != user_id and meeting["User2_ID"] != user_id:
        raise HTTPException(status_code=403, detail="Not your meeting")

    if meeting["Status"] != "scheduled":
        raise HTTPException(status_code=400, detail="Only a scheduled meeting can be cancelled")

    await db.execute("UPDATE meetings SET Status = 'cancelled' WHERE Meeting_ID = :id", values={"id": meeting_id})

    other_id = meeting["User2_ID"] if meeting["User1_ID"] == user_id else meeting["User1_ID"]
    await notify_user(other_id, "Meeting cancelled", "A scheduled meeting was cancelled", "/meetings")

    return {"success": True}


@api_router.post("/analytics/track")
async def track_analytics(payload: AnalyticsPayload, authorization: Optional[str] = Header(None)):
    user_id = None
    if authorization:
        try:
            token = authorization.split(" ")[1]
            decoded = jwt.decode(token, JWT_SECRET, algorithms=["HS256"])
            user_id = int(decoded.get("id"))
        except Exception:
            pass

    if db is not None:
        try:
            query = (
                "INSERT INTO analytics_events (Event_Type, Page_URL, Referrer, Session_ID, User_ID, Metadata) "
                "VALUES (:event_type, :page_url, :referrer, :session_id, :user_id, :metadata)"
            )
            values = {
                "event_type": payload.event_type,
                "page_url": payload.page_url,
                "referrer": payload.referrer,
                "session_id": payload.session_id,
                "user_id": payload.user_id or user_id,
                "metadata": json.dumps(payload.metadata or {}),
            }
            await db.execute(query, values=values)
        except Exception as e:
            logger.info("Failed logging analytics event: %s", e)

    return {"success": True}

@api_router.get("/analytics/export")
async def export_analytics(
    x_api_key: Optional[str] = Header(None),
):
    """
    Export all analytics events as JSON.
    Requires x-api-key header.
    """

    require_db()

    # Get the analytics API key from Vercel environment variables
    analytics_api_key = os.getenv("ANALYTICS_API_KEY") or os.getenv("API_KEY")

    if not analytics_api_key:
        raise HTTPException(
            status_code=503,
            detail="ANALYTICS_API_KEY is not configured on the server"
        )

    if not x_api_key or x_api_key != analytics_api_key:
        raise HTTPException(
            status_code=403,
            detail="Invalid API key"
        )

    try:
        rows = await db.fetch_all(
            "SELECT * FROM analytics_events"
        )

        data = []

        for row in rows:
            item = dict(row)

            # Convert metadata JSON string back into an object
            if "Metadata" in item and isinstance(item["Metadata"], str):
                try:
                    item["Metadata"] = json.loads(item["Metadata"])
                except Exception:
                    pass

            data.append(item)

        return {
            "success": True,
            "count": len(data),
            "data": data,
        }

    except Exception as e:
        logger.error("Failed exporting analytics: %s", e)
        raise HTTPException(
            status_code=500,
            detail="Failed to export analytics"
        )


@api_router.post("/admin/backfill-embeddings")
async def backfill_embeddings(
    user_id: int = Depends(get_current_user),
    x_admin_secret: Optional[str] = Header(None),
):
    """
    Admin-only utility endpoint that loops over any skill in `skills` table
    missing an embedding and attempts to fetch it via HuggingFace Inference API.
    Useful after bulk imports or if early skills were saved with HF_TOKEN empty.
    Requires ADMIN_SECRET to be set on the server and sent back in the
    X-Admin-Secret header.
    """
    require_db()
    admin_secret = os.getenv("ADMIN_SECRET")
    if not admin_secret:
        raise HTTPException(status_code=503, detail="ADMIN_SECRET is not configured on the server")
    if not x_admin_secret or x_admin_secret != admin_secret:
        raise HTTPException(status_code=403, detail="Invalid admin secret")

    rows = await db.fetch_all("SELECT Skill_ID, Skill_Name FROM skills WHERE Embedding IS NULL OR Embedding = ''")
    updated = 0
    failed = []
    first_error = None
    for row in rows:
        try:
            embedding = get_skill_embedding(row["Skill_Name"], raise_error=True)
        except Exception as e:
            failed.append(row["Skill_Name"])
            if first_error is None:
                first_error = f"{type(e).__name__}: {e}"
            continue
        if embedding:
            await db.execute(
                "UPDATE skills SET Embedding = :emb WHERE Skill_ID = :id",
                values={"emb": json.dumps(embedding), "id": row["Skill_ID"]},
            )
            updated += 1
        else:
            failed.append(row["Skill_Name"])

    return {
        "success": True,
        "total_missing": len(rows),
        "updated": updated,
        "failed": failed,
        "first_error": first_error,
    }


app.include_router(api_router)
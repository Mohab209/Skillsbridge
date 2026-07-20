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

# CORS
allowed = os.getenv("ALLOWED_ORIGINS")
origins = allowed.split(",") if allowed else ["http://localhost:5173"]
app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# --- Web Push (VAPID) ---
VAPID_PUBLIC_KEY = os.getenv("VAPID_PUBLIC_KEY")
VAPID_PRIVATE_KEY = os.getenv("VAPID_PRIVATE_KEY")
VAPID_CLAIM_EMAIL = os.getenv("VAPID_CLAIM_EMAIL", "mailto:admin@example.com")

def send_push_notification(subscription_info: dict, title: str, body: str, url: str = "/") -> str:
    """Sends one Web Push notification. Best-effort: any failure (expired
    subscription, missing VAPID keys, network issue) is logged and
    swallowed, never raised - a failed push must never break the request
    that triggered it (e.g. sending a chat message).
    Returns "sent", "expired" (subscription is gone and should be deleted),
    or "error" (some other failure - keep the subscription, might be
    transient).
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
    """Looks up every push subscription the user has (they may have more
    than one device/browser) and sends the notification to each."""
    if db is None:
        return
    try:
        subs = await db.fetch_all("SELECT Endpoint, P256DH, Auth FROM push_subscriptions WHERE User_ID = :uid", values={"uid": user_id})
    except Exception as e:
        logger.info("Could not load push subscriptions for user %s: %s", user_id, e)
        return
    for s in subs:
        subscription_info = {
            "endpoint": s["Endpoint"],
            "keys": {"p256dh": s["P256DH"], "auth": s["Auth"]},
        }
        result = send_push_notification(subscription_info, title, body, url)
        if result == "expired":
            try:
                await db.execute("DELETE FROM push_subscriptions WHERE Endpoint = :ep", values={"ep": s["Endpoint"]})
            except Exception:
                pass


def hash_password(password: str) -> str:
    salt = secrets.token_hex(16)
    dk = hashlib.pbkdf2_hmac('sha512', password.encode(), salt.encode(), 1000, dklen=64)
    return f"{salt}:{binascii.hexlify(dk).decode()}"

def verify_password(password: str, stored: str) -> bool:
    try:
        salt, hashed = stored.split(":")
        dk = hashlib.pbkdf2_hmac('sha512', password.encode(), salt.encode(), 1000, dklen=64)
        return binascii.hexlify(dk).decode() == hashed
    except Exception:
        return False

def create_token(user_id: int) -> str:
    return jwt.encode({"id": user_id}, JWT_SECRET, algorithm="HS256")

async def get_current_user(authorization: Optional[str] = Header(None)) -> int:
    if not authorization:
        raise HTTPException(status_code=401, detail="Access token required")
    try:
        token = authorization.split(" ")[1]
        decoded = jwt.decode(token, JWT_SECRET, algorithms=["HS256"])
        user_id = int(decoded.get("id"))
    except Exception:
        raise HTTPException(status_code=403, detail="Invalid token")

    # No-show ban enforcement. Fails open (skips the check) if the ban
    # columns don't exist yet - e.g. the migration hasn't been applied -
    # so this can't lock everyone out of an unmigrated deployment.
    if db is not None:
        try:
            row = await db.fetch_one(
                "SELECT Is_Permanently_Banned, Ban_Until FROM users WHERE User_ID = :uid",
                values={"uid": user_id},
            )
        except Exception:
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
                    raise HTTPException(status_code=403, detail=f"banned_until:{ban_until.replace(tzinfo=None).isoformat()}")
    return user_id


# --- Helpers ---
# A small set of common tech/skill abbreviations, expanded before comparing
# words - without this, something like "Power BI" only shares the single
# word "power" with "Power Business Intelligence" and scores far below the
# 60% match threshold even though they're the same skill.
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
        # The shorter skill's words (after expansion) are fully covered by
        # the longer one - e.g. "Power BI" -> {power, business,
        # intelligence}, fully contained in "Power Business Intelligence".
        return 90

    return round((len(common) / max(len(words1), len(words2))) * 100)


def get_skill_embedding(text: str, raise_error: bool = False):
    """Returns a semantic embedding vector (list of floats) for `text` using
    a Hugging Face Inference model, or None if HF_TOKEN isn't set or the
    call fails. This is meant to be called ONCE per skill - at creation
    time, or lazily to backfill an older row - and the result cached in the
    skills.Embedding column. /match never calls this itself; it only does
    local cosine-similarity math against already-cached vectors, so page
    loads stay fast and don't rack up extra AI calls.
    Uses a multilingual sentence-embedding model (override with
    HF_EMBEDDING_MODEL) so Arabic and English skill names both embed
    meaningfully, not just English ones.
    If raise_error is True, failures are re-raised instead of swallowed -
    used by /admin/backfill-embeddings so the real error reaches the caller
    instead of only going to server logs.
    """
    hf_token = os.getenv("HF_TOKEN")
    if not hf_token or not (text or "").strip():
        if raise_error:
            raise RuntimeError("HF_TOKEN is not configured")
        return None
    try:
        from huggingface_hub import InferenceClient
        client = InferenceClient(token=hf_token)
        model = os.getenv("HF_EMBEDDING_MODEL", "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2")
        raw = client.feature_extraction(text.strip(), model=model)
        vec = raw.tolist() if hasattr(raw, "tolist") else raw

        # Unwrap a leading batch dimension of size 1 (e.g. the API wrapping
        # a single input's pooled vector as [[...]]).
        while isinstance(vec, list) and len(vec) == 1 and isinstance(vec[0], list):
            vec = vec[0]
        # Some models/providers return per-token embeddings (2D: one vector
        # per token) instead of one pooled sentence vector - mean-pool them
        # into a single vector so cosine similarity has something uniform
        # to compare.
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
    # Raw cosine similarity isn't a 0-100 percentage - short skill-name
    # embeddings for genuinely equivalent skills often land around 0.55-0.9,
    # not 1.0. SKILL_EMBEDDING_MATCH_THRESHOLD is the cosine value treated
    # as "just barely a match" (mapped to 70%); tune it via env once you can
    # see real scores for your data (log them, or temporarily print cos_sim).
    threshold = float(os.getenv("SKILL_EMBEDDING_MATCH_THRESHOLD", "0.55"))
    if cos_sim < threshold:
        return 0
    span = max(1.0 - threshold, 0.0001)
    return round(70 + (min(cos_sim, 1.0) - threshold) / span * 30)

def skill_similarity(name_a: str, embedding_a, name_b: str, embedding_b) -> int:
    """Combines the fast lexical/abbreviation check with a semantic check
    against cached embeddings (pure local math - no network call here).
    The embedding check only runs when the cheap check doesn't already
    clear the match bar, and only if both sides have a cached vector - it
    catches equivalences the lexical layer can't (different wording
    entirely, or different languages), while staying free and instant for
    the common cases the lexical layer already handles.
    """
    base = calculate_similarity(name_a, name_b)
    if base >= 60:
        return base
    if embedding_a and embedding_b:
        try:
            vec_a = json.loads(embedding_a) if isinstance(embedding_a, str) else embedding_a
            vec_b = json.loads(embedding_b) if isinstance(embedding_b, str) else embedding_b
            cos = _cosine_similarity(vec_a, vec_b)
            return max(base, _semantic_score(cos))
        except Exception:
            pass
    return base


# A tiny fallback blocklist used only when GROQ_API_KEY isn't configured -
# not exhaustive, just enough to keep obvious non-skills (bodily functions,
# states of being) from slipping through when AI validation is unavailable.
_NON_SKILL_WORDS = {
    "sleeping", "sleep", "breathing", "breathe", "eating", "eat",
    "existing", "exist", "living", "live", "walking", "walk",
    "sitting", "sit", "standing", "stand", "blinking", "thinking",
    "نوم", "النوم", "تنفس", "التنفس", "اكل", "أكل", "الأكل", "وجود",
    "عيش", "مشي", "المشي", "جلوس", "الجلوس", "وقوف", "الوقوف",
}

# Fixed set of skill categories so the `skills.Category` column stays
# meaningful and filterable instead of turning into free-text chaos.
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
    """Checks that `name` names a real, learnable/assessable skill (e.g. a
    programming language, sport, craft, professional or academic skill,
    language, instrument) rather than a meaningless entry like "sleeping",
    and returns a canonical spelling plus a category for it.
    If `known_skills` (the distinct skill names already in the DB) is given,
    the AI is asked to reuse one of them verbatim whenever the input is a
    synonym/abbreviation/rewording of an existing skill (e.g. "Power BI" and
    "Power Business Intelligence"), so equivalent skills converge onto the
    same DB row instead of relying on manual synonym lists at match time.
    Returns {"valid": bool, "reason": str, "normalized_name": str, "category": str}.
    Uses the Groq AI when GROQ_API_KEY is configured; otherwise falls back
    to a small heuristic blocklist (and an "Other" category) so this still
    does *something* useful without an AI key.
    """
    name = (name or "").strip()
    if not name:
        return {"valid": False, "reason": "Skill name required", "normalized_name": name, "category": "Other"}

    groq_key = os.getenv("GROQ_API_KEY")
    if not groq_key:
        ok = _basic_skill_heuristic(name)
        return {
            "valid": ok,
            "reason": "" if ok else f'"{name}" does not look like a real skill',
            "normalized_name": name,
            "category": "Other",
        }

    try:
        from groq import Groq
        groq = Groq(api_key=groq_key)
        known_list_instructions = ""
        if known_skills:
            known_list_instructions = (
                "\n\nSkills already known to the system: " + "; ".join(known_skills[:300]) + ". "
                "If the input clearly refers to the SAME skill/tool as one of these - a synonym, "
                "abbreviation, or differently-worded description of the same thing (e.g. 'Power BI' "
                "and 'Power Business Intelligence', or 'JS' and 'JavaScript', or 'Postgre SQL' and "
                "'PostgreSQL') - you MUST set normalized_name to that EXISTING name, copied exactly "
                "(same spelling and casing), so the two merge into the same skill instead of becoming "
                "duplicates. Only invent a new normalized_name if none of the known skills represent "
                "the same thing."
            )
        system = (
            "You are a strict validator/classifier for a skill-sharing app. Given a short piece "
            "of user input, decide whether it names a real, learnable/teachable SKILL - something "
            "a person can study, practice, and be meaningfully assessed on (examples: programming "
            "languages, sports, musical instruments, crafts, professional skills, spoken languages, "
            "academic subjects). REJECT vague non-skills, bodily functions, states of being, "
            "emotions, or nonsense/random input, such as 'sleeping', 'breathing', 'existing', "
            "'eating', or gibberish. The input may be in Arabic or English."
            + known_list_instructions +
            "\n\nIf valid, also: (1) normalize it to its canonical, commonly-used name/spelling in "
            "Title Case so equivalent inputs like 'js', 'javascript', ' JavaScript ' all map to the "
            "same normalized_name (e.g. 'JavaScript'), unless the known-skills rule above applies; "
            "keep the language of the input (Arabic stays Arabic); (2) pick exactly one category "
            "from this fixed list: " + ", ".join(SKILL_CATEGORIES) + ". "
            "Respond ONLY with a single valid JSON object and nothing else: "
            "{\"valid\": true|false, \"reason\": string, \"normalized_name\": string, \"category\": string}. "
            "reason should be a short, user-facing explanation in the same language as the input."
        )
        user_prompt = f'Input: "{name}"'
        resp = groq.chat.completions.create(
            messages=[{"role": "system", "content": system}, {"role": "user", "content": user_prompt}],
            model=os.getenv("AI_MODEL", "llama-3.1-8b-instant"),
            temperature=0,
            response_format={"type": "json_object"},
        )
        content = resp.choices[0].message.content if hasattr(resp.choices[0].message, "content") else resp.choices[0].message
        import json as _json
        data = _json.loads(content) if isinstance(content, str) else content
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
        logger.info("AI skill classification failed, falling back to heuristic: %s", e)
        ok = _basic_skill_heuristic(name)
        return {
            "valid": ok,
            "reason": "" if ok else f'"{name}" does not look like a real skill',
            "normalized_name": name,
            "category": "Other",
        }

async def _find_skill_ci(name: str):
    """Case-insensitive, whitespace-trimmed skill lookup, so 'Python',
    'python ' and ' PYTHON' all resolve to the same skill row. Lazily
    backfills a missing embedding on older rows (added before semantic
    matching existed) so the whole catalog gradually gains one."""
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
    """Distinct skill names already in the DB, given to the AI so it can
    reuse an existing skill instead of creating a near-duplicate."""
    rows = await db.fetch_all("SELECT DISTINCT Skill_Name FROM skills LIMIT :lim", values={"lim": limit})
    return [r["Skill_Name"] for r in rows]

async def resolve_skill_name(raw_name: str) -> dict:
    """Validates + normalizes a skill name without writing to the DB.
    Returns {"valid": bool, "reason": str, "name": str, "category": str, "existing_id": Optional[int]}.
    """
    raw_name = (raw_name or "").strip()
    if not raw_name:
        return {"valid": False, "reason": "Skill name required", "name": raw_name, "category": "Other", "existing_id": None}

    # Always classify, even if a row with this name already exists in the
    # skills table. Skipping this for "known" names would let a bad entry
    # that was inserted before this validation existed (or slipped through
    # some other way) bypass moderation forever, since it would keep
    # matching itself on every future lookup.
    known_skills = await _get_known_skill_names()
    check = await classify_skill_name(raw_name, known_skills=known_skills)
    if not check["valid"]:
        return {"valid": False, "reason": check["reason"], "name": raw_name, "category": "Other", "existing_id": None}

    canonical = (check["normalized_name"] or raw_name).strip()

    # Now that we know it's a real skill, reuse an existing row instead of
    # creating a duplicate - match either by the raw input or by the AI's
    # canonical form (which, when the AI recognized this as the same skill
    # as something already known, will be that existing skill's exact name -
    # e.g. "Power Business Intelligence" -> the existing "Power BI" row).
    existing = await _find_skill_ci(raw_name)
    if not existing and canonical.lower() != raw_name.lower():
        existing = await _find_skill_ci(canonical)
    if existing:
        return {"valid": True, "reason": "", "name": existing["Skill_Name"], "category": existing["Category"], "existing_id": existing["Skill_ID"]}

    return {"valid": True, "reason": "", "name": canonical, "category": check["category"], "existing_id": None}

async def get_or_create_skill_id(raw_name: str) -> dict:
    """Resolves a skill name to a Skill_ID, creating the skills row (with a
    canonical name + category) the first time this skill is seen. Centralizes
    validation + normalization so /user-skills and /assessment/evaluate-quiz
    stay consistent and skill-based matching stays reliable.
    """
    resolved = await resolve_skill_name(raw_name)
    if not resolved["valid"] or resolved["existing_id"]:
        return resolved
    embedding = get_skill_embedding(resolved["name"])
    insert_skill = "INSERT INTO skills (Skill_Name, Category, Embedding) VALUES (:name, :category, :embedding)"
    skill_id = await db.execute(insert_skill, values={
        "name": resolved["name"],
        "category": resolved["category"],
        "embedding": json.dumps(embedding) if embedding else None,
    })
    resolved["existing_id"] = skill_id
    return resolved


# --- Schemas ---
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
    keys: dict  # {"p256dh": "...", "auth": "..."}

class MeetingCreatePayload(BaseModel):
    other_user_id: int
    scheduled_time: str  # ISO 8601 datetime string, e.g. "2026-07-25T18:00:00"

# --- App events ---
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

# --- Routes ---
# All real endpoints live under /api, matching what the frontend calls
# (VITE_API_BASE_URL is "/api" or "http://localhost:5000/api") and what
# vercel.json routes to this function.
api_router = APIRouter(prefix="/api")

def require_db():
    if db is None:
        raise HTTPException(status_code=503, detail="Database unavailable")

def _iso_utc(value) -> Optional[str]:
    """Every DATETIME column in this app is stored as naive UTC. Python's
    isoformat() on a naive datetime omits the timezone, and the frontend's
    `new Date(...)` then (per spec) treats a timezone-less string as LOCAL
    time - not UTC - silently shifting it. Explicitly appending 'Z' fixes
    that: the browser converts it to the viewer's own timezone correctly,
    so two people in different timezones each see the right local time for
    the same real-world moment.
    """
    if value is None:
        return None
    if isinstance(value, str):
        # Already a string (e.g. from a raw driver) - append Z only if it
        # doesn't already carry a timezone marker.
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
    # basic validations
    if not payload.email or not payload.password or not payload.name:
        raise HTTPException(status_code=400, detail="All fields are required")
    q = "SELECT User_ID FROM users WHERE Email = :email"
    existing = await db.fetch_one(q, values={"email": payload.email})
    if existing:
        raise HTTPException(status_code=400, detail="User already exists")
    hashed = hash_password(payload.password)
    insert_q = "INSERT INTO users (Email, Password_Hash, Name) VALUES (:email, :hash, :name)"
    result = await db.execute(insert_q, values={"email": payload.email, "hash": hashed, "name": payload.name})
    token = create_token(result)
    return {"success": True, "token": token, "user": {"id": result, "email": payload.email, "name": payload.name}}

@api_router.post("/auth/login")
async def login(payload: LoginPayload):
    require_db()
    q = "SELECT User_ID, Email, Password_Hash, Name FROM users WHERE Email = :email"
    user = await db.fetch_one(q, values={"email": payload.email})
    if not user:
        raise HTTPException(status_code=401, detail="Invalid credentials")
    if not verify_password(payload.password, user["Password_Hash"]):
        raise HTTPException(status_code=401, detail="Invalid credentials")
    token = create_token(user["User_ID"])
    return {"success": True, "token": token, "user": {"id": user["User_ID"], "email": user["Email"], "name": user["Name"]}}


@api_router.post("/auth/google")
async def google_auth(payload: dict):
    require_db()
    try:
        logger.info("Received /api/auth/google request: %s", payload)
        email = payload.get("email")
        name = payload.get("name")
        picture = payload.get("picture")
        if not email or not name:
            raise HTTPException(status_code=400, detail="Email and name required")
        q = "SELECT User_ID, Email, Name FROM users WHERE Email = :email"
        existing = await db.fetch_one(q, values={"email": email.strip()})
        if not existing:
            insert_q = "INSERT INTO users (Email, Name, Password_Hash) VALUES (:email, :name, NULL)"
            user_id = await db.execute(insert_q, values={"email": email.strip(), "name": name})
        else:
            user_id = existing["User_ID"]
        token = create_token(user_id)
        return {"success": True, "token": token, "user": {"id": user_id, "email": email, "name": name, "picture": picture}}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@api_router.get("/user-skills")
async def get_user_skills(user_id: int = Depends(get_current_user)):
    require_db()
    q = "SELECT us.ID as id, s.Skill_Name as skill_name, s.Category as category, us.level as skill_level, us.Type as type FROM user_skills us JOIN skills s ON us.Skill_ID = s.Skill_ID WHERE us.User_ID = :uid"
    rows = await db.fetch_all(q, values={"uid": user_id})
    skills = [dict(row) for row in rows]
    return {"success": True, "skills": skills}

@api_router.post("/user-skills")
async def post_user_skill(payload: SkillPayload, user_id: int = Depends(get_current_user)):
    require_db()
    if not payload.skill_name:
        raise HTTPException(status_code=400, detail="Skill name required")

    resolved = await get_or_create_skill_id(payload.skill_name)
    if not resolved["valid"]:
        raise HTTPException(status_code=400, detail=resolved["reason"] or f'"{payload.skill_name}" is not a recognized skill')
    skill_id = resolved["existing_id"]
    skill_type = (payload.type or "has").lower()
    skill_level = (payload.skill_level or "beginner").lower()

    # A user can only have one row per (skill, type) - the table has a
    # uq_user_skill unique constraint on (User_ID, Skill_ID, Type). Update
    # the existing row instead of blindly inserting, which used to throw
    # an IntegrityError (and a 500) whenever a skill was re-added.
    check_q = "SELECT ID FROM user_skills WHERE User_ID = :uid AND Skill_ID = :sid AND Type = :type"
    existing = await db.fetch_one(check_q, values={"uid": user_id, "sid": skill_id, "type": skill_type})
    try:
        if existing:
            await db.execute(
                "UPDATE user_skills SET level = :lvl WHERE ID = :id",
                values={"lvl": skill_level, "id": existing["ID"]},
            )
        else:
            insert_user_skill = "INSERT INTO user_skills (User_ID, Skill_ID, Type, level) VALUES (:uid, :sid, :type, :lvl)"
            await db.execute(insert_user_skill, values={"uid": user_id, "sid": skill_id, "type": skill_type, "lvl": skill_level})
    except Exception as e:
        # Defensive fallback for a race between the SELECT and INSERT above.
        if "duplicate" in str(e).lower() or "uq_user_skill" in str(e).lower():
            raise HTTPException(status_code=400, detail="You already added this skill")
        raise

    await check_and_notify_new_matches(user_id)
    return {"success": True, "message": "Skill added"}

@api_router.delete("/user-skills/{skill_id}")
async def delete_user_skill(skill_id: int, user_id: int = Depends(get_current_user)):
    require_db()
    del_q = "DELETE FROM user_skills WHERE ID = :id AND User_ID = :uid"
    await db.execute(del_q, values={"id": skill_id, "uid": user_id})
    return {"success": True, "message": "Skill deleted"}

# Simple quiz generator fallback (returns 4 MCQs)
@api_router.post("/assessment/questions")
async def generate_quiz(req: QuizRequest, user_id: int = Depends(get_current_user)):
    require_db()
    skill = (req.skill_name or "").strip()
    if not skill:
        raise HTTPException(status_code=400, detail="Skill name required")

    check = await resolve_skill_name(skill)
    if not check["valid"]:
        raise HTTPException(status_code=400, detail=check["reason"] or f'"{skill}" is not a recognized skill')
    skill = check["name"] or skill

    # If GROQ_API_KEY is configured use the Groq AI to generate strict JSON
    groq_key = os.getenv("GROQ_API_KEY")
    if groq_key:
        try:
            # lazy import to avoid hard dependency when not used
            from groq import Groq
            groq = Groq(api_key=groq_key)
            system = (
                "You are a professional quiz generator. Produce ONLY a single, valid JSON object with no surrounding explanation. "
                "The JSON MUST parse and must be: {\"questions\":[{\"type\":\"mcq\",\"question\":string,\"options\": [4 strings],\"correct_answer\": \"A|B|C|D\" , optional: topic, difficulty}...]}"
            )
            user_prompt = (
                f"Generate 4 MCQ questions for the skill \"{skill}\" following the exact schema. "
                "Return only the JSON object."
            )
            ai_resp = groq.chat.completions.create(
                messages=[{"role":"system","content":system}, {"role":"user","content":user_prompt}],
                model=os.getenv("AI_MODEL", "llama-3.1-8b-instant"),
                temperature=0.2,
                response_format={"type":"json_object"}
            )
            # api may return an object or a string
            content = ai_resp.choices[0].message.content if hasattr(ai_resp.choices[0].message, 'content') else ai_resp.choices[0].message
            # make sure we have dict
            if isinstance(content, dict):
                return {"success": True, "quiz": content, "validated_name": skill}
            # fallback parse
            import json, re
            json_match = re.search(r"\{[\s\S]*\}", str(content))
            if json_match:
                data = json.loads(json_match.group(0))
                return {"success": True, "quiz": data, "validated_name": skill}
        except Exception:
            # fall through to safe generator
            pass

    # Minimal safe generator (fallback when AI not available)
    questions = []
    for i in range(4):
        questions.append({
            "type": "mcq",
            "question": f"What is a core concept of {skill}? (Q{i+1})",
            "options": [f"A) Option A{i+1}", f"B) Option B{i+1}", f"C) Option C{i+1}", f"D) Option D{i+1}"],
            "correct_answer": "A",
            "topic": skill,
            "difficulty": "medium"
        })
    return {"success": True, "quiz": {"questions": questions}, "validated_name": skill}

@api_router.post("/assessment/evaluate-quiz")
async def evaluate_quiz(payload: EvaluatePayload, user_id: int = Depends(get_current_user)):
    require_db()
    percentage = payload.frontend_score or 0
    # Thresholds mirror the frontend's own grading in Skills.jsx (evaluateQuiz),
    # so the level the user sees on the results screen matches the level saved to the DB.
    level = "beginner"
    if percentage >= 90:
        level = "expert"
    elif percentage >= 70:
        level = "advanced"
    elif percentage >= 50:
        level = "intermediate"
    # persist skill level similar to original
    resolved = await get_or_create_skill_id(payload.skill_name)
    if not resolved["valid"]:
        raise HTTPException(status_code=400, detail=resolved["reason"] or f'"{payload.skill_name}" is not a recognized skill')
    name = resolved["name"]
    skill_id = resolved["existing_id"]
    check_q = "SELECT ID FROM user_skills WHERE User_ID = :uid AND Skill_ID = :sid"
    exists = await db.fetch_one(check_q, values={"uid": user_id, "sid": skill_id})
    if exists:
        await db.execute("UPDATE user_skills SET level = :lvl, Type = 'has' WHERE USER_ID = :uid AND Skill_ID = :sid", values={"lvl": level, "uid": user_id, "sid": skill_id})
    else:
        await db.execute("INSERT INTO user_skills (User_ID, Skill_ID, Type, level) VALUES (:uid, :sid, 'has', :lvl)", values={"uid": user_id, "sid": skill_id, "lvl": level})
    await check_and_notify_new_matches(user_id)
    return {"success": True, "evaluation": {"level": level, "score": percentage, "points": f"{payload.correct_count}/{payload.total_questions}", "feedback": "Updated via FastAPI"}, "skill": name}


# ============ MATCHING ============
async def compute_matches(user_id: int) -> list:
    """Core matching computation, reused by both the /match endpoint and
    the new-match push-notification hook (check_and_notify_new_matches)."""
    my_has_q = "SELECT s.Skill_Name, s.Embedding, us.level FROM user_skills us JOIN skills s ON us.Skill_ID = s.Skill_ID WHERE us.User_ID = :uid AND (us.Type = 'HAS' OR us.Type = 'has')"
    my_wants_q = "SELECT s.Skill_Name, s.Embedding FROM user_skills us JOIN skills s ON us.Skill_ID = s.Skill_ID WHERE us.User_ID = :uid AND (us.Type = 'WANTS' OR us.Type = 'wants')"
    my_has = [dict(r) for r in await db.fetch_all(my_has_q, values={"uid": user_id})]
    my_wants = [dict(r) for r in await db.fetch_all(my_wants_q, values={"uid": user_id})]

    if len(my_has) == 0 or len(my_wants) == 0:
        return []

    # Everyone else's HAS/WANTS skills in two queries total, instead of
    # two extra DB round trips per candidate user (was O(N) for N other
    # users - now a fixed number of queries no matter how many users
    # exist).
    all_has_q = (
        "SELECT us.User_ID as other_id, u.Name as name, u.Email as email, "
        "s.Skill_Name as skill_name, s.Embedding as embedding, us.level as level "
        "FROM user_skills us "
        "JOIN users u ON u.User_ID = us.User_ID "
        "JOIN skills s ON us.Skill_ID = s.Skill_ID "
        "WHERE us.User_ID != :uid AND (us.Type = 'HAS' OR us.Type = 'has')"
    )
    all_wants_q = (
        "SELECT us.User_ID as other_id, u.Name as name, u.Email as email, "
        "s.Skill_Name as skill_name, s.Embedding as embedding "
        "FROM user_skills us "
        "JOIN users u ON u.User_ID = us.User_ID "
        "JOIN skills s ON us.Skill_ID = s.Skill_ID "
        "WHERE us.User_ID != :uid AND (us.Type = 'WANTS' OR us.Type = 'wants')"
    )
    all_has_rows = await db.fetch_all(all_has_q, values={"uid": user_id})
    all_wants_rows = await db.fetch_all(all_wants_q, values={"uid": user_id})

    others = {}  # other_id -> {name, email, has:[...], wants:[...]}
    for r in all_has_rows:
        row = dict(r)
        entry = others.setdefault(row["other_id"], {"name": row["name"], "email": row["email"], "has": [], "wants": []})
        entry["has"].append({"Skill_Name": row["skill_name"], "Embedding": row["embedding"], "level": row["level"]})
    for r in all_wants_rows:
        row = dict(r)
        entry = others.setdefault(row["other_id"], {"name": row["name"], "email": row["email"], "has": [], "wants": []})
        entry["wants"].append({"Skill_Name": row["skill_name"], "Embedding": row["embedding"]})

    matches = []
    for other_id, data in others.items():
        their_has = data["has"]
        their_wants = data["wants"]

        # Every matching pair is kept (not just the best one), so if you
        # can exchange more than one skill with the same person - either
        # as teacher or as learner - they all show up.
        i_can_teach = []
        teach_score = 0
        for my_skill in my_has:
            for their_want in their_wants:
                sim = skill_similarity(my_skill.get("Skill_Name"), my_skill.get("Embedding"), their_want.get("Skill_Name"), their_want.get("Embedding"))
                if sim >= 60:
                    i_can_teach.append({"my_skill": my_skill.get("Skill_Name"), "their_want": their_want.get("Skill_Name"), "similarity": sim})
                    teach_score = max(teach_score, sim)

        they_can_teach = []
        learn_score = 0
        for their_skill in their_has:
            for my_want in my_wants:
                sim = skill_similarity(their_skill.get("Skill_Name"), their_skill.get("Embedding"), my_want.get("Skill_Name"), my_want.get("Embedding"))
                if sim >= 60:
                    they_can_teach.append({"their_skill": their_skill.get("Skill_Name"), "my_want": my_want.get("Skill_Name"), "similarity": sim})
                    learn_score = max(learn_score, sim)

        if i_can_teach and they_can_teach:
            matches.append({
                "id": other_id,
                "name": data["name"],
                "email": data["email"],
                "i_can_teach": i_can_teach,
                "they_can_teach": they_can_teach,
                "overall_score": round((teach_score + learn_score) / 2)
            })

    matches.sort(key=lambda x: x["overall_score"], reverse=True)
    return matches

async def check_and_notify_new_matches(user_id: int):
    """Recomputes this user's matches and push-notifies both sides of any
    match that hasn't been notified before (tracked in notified_matches).
    Called after a skill add/update, since that's the only thing that can
    create a new match. Best-effort: never raises - a notification hiccup
    must not break the skill-add request that triggered it.
    """
    if db is None:
        return
    try:
        matches = await compute_matches(user_id)
        for m in matches:
            other_id = m["id"]
            a, b = min(user_id, other_id), max(user_id, other_id)
            existing = await db.fetch_one(
                "SELECT ID FROM notified_matches WHERE User_A_ID = :a AND User_B_ID = :b",
                values={"a": a, "b": b},
            )
            if existing:
                continue
            await db.execute(
                "INSERT INTO notified_matches (User_A_ID, User_B_ID) VALUES (:a, :b)",
                values={"a": a, "b": b},
            )
            me = await db.fetch_one("SELECT Name FROM users WHERE User_ID = :uid", values={"uid": user_id})
            my_name = me["Name"] if me else "Someone"
            await notify_user(other_id, "New match!", f"You matched with {my_name} 🎉", "/matches")
            await notify_user(user_id, "New match!", f"You matched with {m['name']} 🎉", "/matches")
    except Exception as e:
        logger.info("check_and_notify_new_matches failed for user %s: %s", user_id, e)

@api_router.get("/match")
async def match_users(user_id: int = Depends(get_current_user)):
    require_db()
    try:
        matches = await compute_matches(user_id)
        return {"success": True, "matches": matches}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


# ============ CHAT ============
@api_router.get("/chat/conversations")
async def get_conversations(user_id: int = Depends(get_current_user)):
    try:
        q = (
            "SELECT c.Conversation_ID as id, "
            "CASE WHEN c.User1_ID = :uid THEN c.User2_ID ELSE c.User1_ID END as other_user_id, "
            "u.Name as name, "
            "(SELECT Message FROM messages m WHERE m.Conversation_ID = c.Conversation_ID ORDER BY m.Created_At DESC LIMIT 1) as last_message "
            "FROM conversations c "
            "JOIN users u ON u.User_ID = CASE WHEN c.User1_ID = :uid THEN c.User2_ID ELSE c.User1_ID END "
            "WHERE c.User1_ID = :uid OR c.User2_ID = :uid"
        )
        rows = await db.fetch_all(q, values={"uid": user_id})
        conv = [dict(r) for r in rows]
        return {"success": True, "conversations": conv}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@api_router.get("/chat/messages/{conversation_id}")
async def get_messages(conversation_id: int, user_id: int = Depends(get_current_user)):
    try:
        q = "SELECT * FROM messages WHERE Conversation_ID = :cid ORDER BY Created_At ASC"
        rows = await db.fetch_all(q, values={"cid": conversation_id})
        msgs = []
        for r in rows:
            row = dict(r)
            # Normalize keys expected by frontend
            msg = {}
            # id
            msg['id'] = row.get('id') or row.get('ID') or row.get('Message_ID') or row.get('message_id')
            # sender_id
            msg['sender_id'] = row.get('sender_id') or row.get('Sender_ID') or row.get('SenderId')
            # message body
            msg['message'] = row.get('message') or row.get('Message') or row.get('msg')
            # created_at
            msg['created_at'] = _iso_utc(row.get('created_at') or row.get('Created_At') or row.get('createdAt'))
            msgs.append(msg)
        return {"success": True, "messages": msgs}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@api_router.post("/chat/conversations")
async def create_conversation(payload: dict, user_id: int = Depends(get_current_user)):
    try:
        user2 = payload.get("userId2")
        if not user2:
            raise HTTPException(status_code=400, detail="userId2 required")
        q = ("SELECT Conversation_ID FROM conversations WHERE (User1_ID = :u1 AND User2_ID = :u2) OR (User1_ID = :u2 AND User2_ID = :u1)")
        existing = await db.fetch_one(q, values={"u1": user_id, "u2": user2})
        if existing:
            return {"success": True, "conversationId": existing["Conversation_ID"]}
        insert_q = "INSERT INTO conversations (User1_ID, User2_ID) VALUES (:u1, :u2)"
        res = await db.execute(insert_q, values={"u1": user_id, "u2": user2})
        return {"success": True, "conversationId": res}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@api_router.post("/chat/messages")
async def post_message(payload: dict, user_id: int = Depends(get_current_user)):
    try:
        conversation_id = payload.get("conversationId")
        receiver_id = payload.get("receiverId")
        message = payload.get("message")
        if not message:
            raise HTTPException(status_code=400, detail="Message required")

        # If receiverId provided, ensure conversation exists (create or fetch)
        if not conversation_id and receiver_id:
            q = ("SELECT Conversation_ID FROM conversations WHERE (User1_ID = :u1 AND User2_ID = :u2) OR (User1_ID = :u2 AND User2_ID = :u1)")
            existing = await db.fetch_one(q, values={"u1": user_id, "u2": receiver_id})
            if existing:
                conversation_id = existing.get("Conversation_ID") or existing.get("conversation_id") or list(existing.values())[0]
            else:
                insert_q = "INSERT INTO conversations (User1_ID, User2_ID) VALUES (:u1, :u2)"
                conversation_id = await db.execute(insert_q, values={"u1": user_id, "u2": receiver_id})

        if not conversation_id:
            raise HTTPException(status_code=400, detail="conversationId or receiverId required")

        insert_q = "INSERT INTO messages (Conversation_ID, Sender_ID, Message, Created_At) VALUES (:cid, :sid, :msg, :created_at)"
        res = await db.execute(insert_q, values={"cid": conversation_id, "sid": user_id, "msg": message, "created_at": datetime.utcnow()})

        # Push-notify the other participant even if they're not on the site
        # right now. Best-effort: never let a notification failure affect
        # the message send itself.
        try:
            conv = await db.fetch_one("SELECT User1_ID, User2_ID FROM conversations WHERE Conversation_ID = :cid", values={"cid": conversation_id})
            if conv:
                other_id = conv["User2_ID"] if conv["User1_ID"] == user_id else conv["User1_ID"]
                sender = await db.fetch_one("SELECT Name FROM users WHERE User_ID = :uid", values={"uid": user_id})
                sender_name = sender["Name"] if sender else "Someone"
                await notify_user(other_id, sender_name, message[:120], f"/chat/{conversation_id}")
        except Exception as e:
            logger.info("Could not send message push notification: %s", e)

        return {"success": True, "messageId": res, "conversationId": conversation_id}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


# ============ PUSH NOTIFICATIONS ============
@api_router.get("/push/vapid-public-key")
async def get_vapid_public_key():
    if not VAPID_PUBLIC_KEY:
        raise HTTPException(status_code=503, detail="Push notifications are not configured on the server")
    return {"publicKey": VAPID_PUBLIC_KEY}

@api_router.post("/push/subscribe")
async def push_subscribe(payload: PushSubscriptionPayload, user_id: int = Depends(get_current_user)):
    require_db()
    keys = payload.keys or {}
    p256dh = keys.get("p256dh")
    auth = keys.get("auth")
    if not payload.endpoint or not p256dh or not auth:
        raise HTTPException(status_code=400, detail="Invalid subscription")
    existing = await db.fetch_one(
        "SELECT ID FROM push_subscriptions WHERE User_ID = :uid AND Endpoint = :ep",
        values={"uid": user_id, "ep": payload.endpoint},
    )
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
    endpoint = payload.get("endpoint")
    if not endpoint:
        raise HTTPException(status_code=400, detail="endpoint required")
    await db.execute(
        "DELETE FROM push_subscriptions WHERE User_ID = :uid AND Endpoint = :ep",
        values={"uid": user_id, "ep": endpoint},
    )
    return {"success": True}


# ============ MEETINGS ============
MEETING_MISS_GRACE_MINUTES = int(os.getenv("MEETING_MISS_GRACE_MINUTES", "15"))
MEETING_JOIN_EARLY_MINUTES = int(os.getenv("MEETING_JOIN_EARLY_MINUTES", "10"))
TEMP_BAN_DAYS = int(os.getenv("TEMP_BAN_DAYS", "7"))
TEMP_BAN_MISS_THRESHOLD = 2
PERMANENT_BAN_MISS_THRESHOLD = 5

async def _apply_miss_penalty(user_id: int):
    """Increments a user's no-show count and escalates the ban: temporary
    ban (TEMP_BAN_DAYS) once they hit TEMP_BAN_MISS_THRESHOLD misses,
    permanent once they hit PERMANENT_BAN_MISS_THRESHOLD - the count never
    resets, so repeat offenses after a temp ban still count toward the
    permanent one."""
    row = await db.fetch_one("SELECT Missed_Meetings_Count FROM users WHERE User_ID = :uid", values={"uid": user_id})
    count = ((row["Missed_Meetings_Count"] or 0) if row else 0) + 1
    values = {"count": count, "uid": user_id}
    set_clause = "Missed_Meetings_Count = :count"
    if count >= PERMANENT_BAN_MISS_THRESHOLD:
        set_clause += ", Is_Permanently_Banned = 1"
    elif count >= TEMP_BAN_MISS_THRESHOLD:
        values["ban_until"] = datetime.utcnow() + timedelta(days=TEMP_BAN_DAYS)
        set_clause += ", Ban_Until = :ban_until"
    await db.execute(f"UPDATE users SET {set_clause} WHERE User_ID = :uid", values=values)
    try:
        if count >= PERMANENT_BAN_MISS_THRESHOLD:
            await notify_user(user_id, "Account banned", "Repeated meeting no-shows led to a permanent ban.", "/")
        elif count >= TEMP_BAN_MISS_THRESHOLD:
            await notify_user(user_id, "Temporary ban", f"Missed meetings led to a {TEMP_BAN_DAYS}-day ban.", "/")
    except Exception:
        pass

async def finalize_overdue_meetings_for_user(user_id: int):
    """Lazily resolves this user's meetings that are past their grace
    period and still marked 'scheduled': completed if both sides confirmed
    attendance, missed (with a penalty for whoever didn't confirm)
    otherwise. Run on every /meetings read instead of a cron job."""
    if db is None:
        return
    grace_cutoff = datetime.utcnow() - timedelta(minutes=MEETING_MISS_GRACE_MINUTES)
    try:
        rows = await db.fetch_all(
            "SELECT Meeting_ID, User1_ID, User2_ID, User1_Confirmed, User2_Confirmed "
            "FROM meetings WHERE Status = 'scheduled' AND Scheduled_Time <= :cutoff "
            "AND (User1_ID = :uid OR User2_ID = :uid)",
            values={"cutoff": grace_cutoff, "uid": user_id},
        )
    except Exception as e:
        logger.info("finalize_overdue_meetings_for_user: query failed (has the migration run?): %s", e)
        return
    for m in rows:
        both_confirmed = bool(m["User1_Confirmed"]) and bool(m["User2_Confirmed"])
        new_status = "completed" if both_confirmed else "missed"
        try:
            await db.execute("UPDATE meetings SET Status = :s WHERE Meeting_ID = :id", values={"s": new_status, "id": m["Meeting_ID"]})
            if new_status == "missed":
                if not m["User1_Confirmed"]:
                    await _apply_miss_penalty(m["User1_ID"])
                if not m["User2_Confirmed"]:
                    await _apply_miss_penalty(m["User2_ID"])
        except Exception as e:
            logger.info("finalize_overdue_meetings_for_user: could not finalize meeting %s: %s", m["Meeting_ID"], e)

@api_router.post("/meetings")
async def create_meeting(payload: MeetingCreatePayload, user_id: int = Depends(get_current_user)):
    require_db()
    if payload.other_user_id == user_id:
        raise HTTPException(status_code=400, detail="Cannot schedule a meeting with yourself")
    try:
        raw = payload.scheduled_time.replace("Z", "+00:00")
        scheduled = datetime.fromisoformat(raw)
        # Convert to true UTC and store naive (this app's convention for
        # every DATETIME column) - astimezone() correctly shifts the clock
        # by the offset, unlike the old code which just discarded it.
        scheduled_utc = scheduled.astimezone(timezone.utc).replace(tzinfo=None) if scheduled.tzinfo else scheduled
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid scheduled_time - use ISO format e.g. 2026-07-25T18:00:00Z")
    if scheduled_utc <= datetime.utcnow():
        raise HTTPException(status_code=400, detail="Scheduled time must be in the future")

    other = await db.fetch_one("SELECT Name FROM users WHERE User_ID = :uid", values={"uid": payload.other_user_id})
    if not other:
        raise HTTPException(status_code=404, detail="User not found")

    room_name = f"skillsbridge-{secrets.token_hex(8)}"
    insert_q = (
        "INSERT INTO meetings (User1_ID, User2_ID, Scheduled_Time, Room_Name, Status, Created_By) "
        "VALUES (:u1, :u2, :time, :room, 'scheduled', :by)"
    )
    meeting_id = await db.execute(insert_q, values={
        "u1": user_id, "u2": payload.other_user_id, "time": scheduled_utc,
        "room": room_name, "by": user_id,
    })

    me = await db.fetch_one("SELECT Name FROM users WHERE User_ID = :uid", values={"uid": user_id})
    my_name = me["Name"] if me else "Someone"
    await notify_user(payload.other_user_id, "New meeting scheduled", f"{my_name} scheduled a meeting with you", "/meetings")

    return {"success": True, "meeting_id": meeting_id, "room_name": room_name}

@api_router.get("/meetings")
async def list_meetings(user_id: int = Depends(get_current_user)):
    require_db()
    await finalize_overdue_meetings_for_user(user_id)
    rows = await db.fetch_all(
        "SELECT m.Meeting_ID as id, m.User1_ID as user1_id, m.User2_ID as user2_id, "
        "m.Scheduled_Time as scheduled_time, m.Room_Name as room_name, m.Status as status, "
        "m.User1_Confirmed as user1_confirmed, m.User2_Confirmed as user2_confirmed, "
        "CASE WHEN m.User1_ID = :uid THEN u2.Name ELSE u1.Name END as other_name "
        "FROM meetings m "
        "JOIN users u1 ON u1.User_ID = m.User1_ID "
        "JOIN users u2 ON u2.User_ID = m.User2_ID "
        "WHERE m.User1_ID = :uid OR m.User2_ID = :uid "
        "ORDER BY m.Scheduled_Time DESC",
        values={"uid": user_id},
    )
    meetings = []
    for r in rows:
        row = dict(r)
        is_user1 = row["user1_id"] == user_id
        my_confirmed = row["user1_confirmed"] if is_user1 else row["user2_confirmed"]
        meetings.append({
            "id": row["id"],
            "other_user_id": row["user2_id"] if is_user1 else row["user1_id"],
            "other_name": row["other_name"],
            "scheduled_time": _iso_utc(row["scheduled_time"]),
            "room_name": row["room_name"],
            "status": row["status"],
            "my_confirmed": bool(my_confirmed),
        })
    return {"success": True, "meetings": meetings}

@api_router.post("/meetings/{meeting_id}/join")
async def join_meeting(meeting_id: int, user_id: int = Depends(get_current_user)):
    require_db()
    # Resolve anything already overdue first, so a meeting that should
    # already be 'missed' can't still be joined just because nobody had
    # loaded /meetings since it lapsed.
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
        raise HTTPException(status_code=400, detail=f"This meeting is {meeting['Status']}, not joinable")

    # Attendance only counts within a window around the real scheduled
    # time - otherwise clicking Join days early would immediately mark you
    # as having attended, making the whole no-show tracking meaningless.
    earliest = meeting["Scheduled_Time"] - timedelta(minutes=MEETING_JOIN_EARLY_MINUTES)
    now = datetime.utcnow()
    if now < earliest:
        raise HTTPException(status_code=400, detail=f"too_early:{_iso_utc(meeting['Scheduled_Time'])}")

    col = "User1_Confirmed" if meeting["User1_ID"] == user_id else "User2_Confirmed"
    await db.execute(f"UPDATE meetings SET {col} = 1 WHERE Meeting_ID = :id", values={"id": meeting_id})
    return {"success": True, "room_name": meeting["Room_Name"]}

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
    await notify_user(other_id, "Meeting cancelled", "A meeting was cancelled", "/meetings")
    return {"success": True}


# ============ ANALYTICS ============
# analytics.js (frontend) fires this on every page view, login, skill add, etc.
# It's fire-and-forget with keepalive, and works for anonymous visitors too,
# so this endpoint must not require auth and must never fail the request -
# an event that can't be stored (e.g. the analytics_events table doesn't
# exist yet) is just logged and dropped rather than turning into a 500/404.
@api_router.post("/analytics/track")
async def track_analytics(payload: AnalyticsPayload, authorization: Optional[str] = Header(None)):
    user_id = None
    if authorization:
        try:
            token = authorization.split(" ")[1]
            decoded = jwt.decode(token, JWT_SECRET, algorithms=["HS256"])
            user_id = int(decoded.get("id"))
        except Exception:
            pass  # anonymous or expired token - still track the event

    if db is not None:
        try:
            import json as _json
            insert_q = (
                "INSERT INTO analytics_events "
                "(Event_Type, Page_URL, Referrer, Session_ID, User_ID, Metadata) "
                "VALUES (:event_type, :page_url, :referrer, :session_id, :user_id, :metadata)"
            )
            await db.execute(insert_q, values={
                "event_type": payload.event_type,
                "page_url": payload.page_url,
                "referrer": payload.referrer,
                "session_id": payload.session_id,
                "user_id": payload.user_id or user_id,
                "metadata": _json.dumps(payload.metadata or {}),
            })
        except Exception as e:
            logger.info("Analytics event not persisted (%s): %s", payload.event_type, e)

    return {"success": True}


# ============ ADMIN / MAINTENANCE ============
@api_router.post("/admin/backfill-embeddings")
async def backfill_embeddings(user_id: int = Depends(get_current_user), x_admin_secret: Optional[str] = Header(None)):
    """One-off maintenance endpoint: computes and stores an embedding for
    every skill row that doesn't have one yet - e.g. skills added before
    semantic matching existed, or ones a prior embedding call failed for.
    Safe to run more than once: it only touches rows where Embedding is
    still empty, so re-running just catches any stragglers.
    Requires ADMIN_SECRET to be set on the server and sent back in the
    X-Admin-Secret header, so a regular logged-in user can't trigger it and
    rack up Groq API calls.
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

    return {"success": True, "total_missing": len(rows), "updated": updated, "failed": failed, "first_error": first_error}


app.include_router(api_router)

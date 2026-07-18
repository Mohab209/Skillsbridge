from fastapi import FastAPI, HTTPException, Depends, Header
import logging
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
import os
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

# --- Utils ---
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
        return int(decoded.get("id"))
    except Exception:
        raise HTTPException(status_code=403, detail="Invalid token")


# --- Helpers ---
def calculate_similarity(skill1: str, skill2: str) -> int:
    s1 = (skill1 or "").lower().strip()
    s2 = (skill2 or "").lower().strip()
    if s1 == s2:
        return 100
    if s1 in s2 or s2 in s1:
        return 85
    words1 = [w for w in s1.split() if w]
    words2 = [w for w in s2.split() if w]
    common = [w for w in words1 if w in words2]
    if common:
        return round((len(common) / max(len(words1), len(words2))) * 100)
    return 0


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

def require_db():
    if db is None:
        raise HTTPException(status_code=503, detail="Database unavailable")

@app.get("/")
async def root():
    return {"message": "Welcome to SkillsBridge API (FastAPI)", "version": "0.1.0"}

@app.post("/auth/register")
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

@app.post("/auth/login")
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


@app.post("/auth/google")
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

@app.get("/user-skills")
async def get_user_skills(user_id: int = Depends(get_current_user)):
    require_db()
    q = "SELECT us.ID as id, s.Skill_Name as skill_name, us.level as skill_level, us.Type as type FROM user_skills us JOIN skills s ON us.Skill_ID = s.Skill_ID WHERE us.User_ID = :uid"
    rows = await db.fetch_all(q, values={"uid": user_id})
    skills = [dict(row) for row in rows]
    return {"success": True, "skills": skills}

@app.post("/user-skills")
async def post_user_skill(payload: SkillPayload, user_id: int = Depends(get_current_user)):
    require_db()
    if not payload.skill_name:
        raise HTTPException(status_code=400, detail="Skill name required")
    name = payload.skill_name.strip()
    find_q = "SELECT Skill_ID FROM skills WHERE Skill_Name = :name"
    skill = await db.fetch_one(find_q, values={"name": name})
    if not skill:
        insert_skill = "INSERT INTO skills (Skill_Name) VALUES (:name)"
        skill_id = await db.execute(insert_skill, values={"name": name})
    else:
        skill_id = skill["Skill_ID"]
    insert_user_skill = "INSERT INTO user_skills (User_ID, Skill_ID, Type, level) VALUES (:uid, :sid, :type, :lvl)"
    await db.execute(insert_user_skill, values={"uid": user_id, "sid": skill_id, "type": (payload.type or "has").lower(), "lvl": (payload.skill_level or "beginner").lower()})
    return {"success": True, "message": "Skill added"}

@app.delete("/user-skills/{skill_id}")
async def delete_user_skill(skill_id: int, user_id: int = Depends(get_current_user)):
    require_db()
    del_q = "DELETE FROM user_skills WHERE ID = :id AND User_ID = :uid"
    await db.execute(del_q, values={"id": skill_id, "uid": user_id})
    return {"success": True, "message": "Skill deleted"}

# Simple quiz generator fallback (returns 4 MCQs)
@app.post("/assessment/questions")
async def generate_quiz(req: QuizRequest, user_id: int = Depends(get_current_user)):
    # quiz generator does not require DB; keep safe if AI lib missing
    skill = req.skill_name or "Skill"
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
                return {"success": True, "quiz": content}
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

@app.post("/assessment/evaluate-quiz")
async def evaluate_quiz(payload: EvaluatePayload, user_id: int = Depends(get_current_user)):
    require_db()
    percentage = payload.frontend_score or 0
    level = "beginner"
    if percentage >= 75:
        level = "advanced"
    elif percentage >= 40:
        level = "intermediate"
    # persist skill level similar to original
    name = payload.skill_name.strip()
    find_q = "SELECT Skill_ID FROM skills WHERE Skill_Name = :name"
    skill = await db.fetch_one(find_q, values={"name": name})
    if not skill:
        insert_skill = "INSERT INTO skills (Skill_Name) VALUES (:name)"
        skill_id = await db.execute(insert_skill, values={"name": name})
    else:
        skill_id = skill["Skill_ID"]
    check_q = "SELECT ID FROM user_skills WHERE User_ID = :uid AND Skill_ID = :sid"
    exists = await db.fetch_one(check_q, values={"uid": user_id, "sid": skill_id})
    if exists:
        await db.execute("UPDATE user_skills SET level = :lvl, Type = 'has' WHERE USER_ID = :uid AND Skill_ID = :sid", values={"lvl": level, "uid": user_id, "sid": skill_id})
    else:
        await db.execute("INSERT INTO user_skills (User_ID, Skill_ID, Type, level) VALUES (:uid, :sid, 'has', :lvl)", values={"uid": user_id, "sid": skill_id, "lvl": level})
    return {"success": True, "evaluation": {"level": level, "score": percentage, "points": f"{payload.correct_count}/{payload.total_questions}", "feedback": "Updated via FastAPI"}, "skill": name}


# ============ MATCHING ============
@app.get("/match")
async def match_users(user_id: int = Depends(get_current_user)):
    require_db()
    try:
        my_has_q = "SELECT s.Skill_Name, us.level FROM user_skills us JOIN skills s ON us.Skill_ID = s.Skill_ID WHERE us.User_ID = :uid AND (us.Type = 'HAS' OR us.Type = 'has')"
        my_wants_q = "SELECT s.Skill_Name FROM user_skills us JOIN skills s ON us.Skill_ID = s.Skill_ID WHERE us.User_ID = :uid AND (us.Type = 'WANTS' OR us.Type = 'wants')"
        my_has_rows = await db.fetch_all(my_has_q, values={"uid": user_id})
        my_wants_rows = await db.fetch_all(my_wants_q, values={"uid": user_id})
        my_has = [dict(r) for r in my_has_rows]
        my_wants = [dict(r) for r in my_wants_rows]

        if len(my_has) == 0 or len(my_wants) == 0:
            return {"success": True, "matches": []}

        all_users_q = "SELECT DISTINCT User_ID, Name, Email FROM users WHERE User_ID != :uid"
        all_users = await db.fetch_all(all_users_q, values={"uid": user_id})
        matches = []

        for other in all_users:
            other_id = other["User_ID"]
            their_has_q = "SELECT s.Skill_Name, us.level FROM user_skills us JOIN skills s ON us.Skill_ID = s.Skill_ID WHERE us.User_ID = :oid AND (us.Type = 'HAS' OR us.Type = 'has')"
            their_wants_q = "SELECT s.Skill_Name FROM user_skills us JOIN skills s ON us.Skill_ID = s.Skill_ID WHERE us.User_ID = :oid AND (us.Type = 'WANTS' OR us.Type = 'wants')"
            their_has_rows = await db.fetch_all(their_has_q, values={"oid": other_id})
            their_wants_rows = await db.fetch_all(their_wants_q, values={"oid": other_id})
            their_has = [dict(r) for r in their_has_rows]
            their_wants = [dict(r) for r in their_wants_rows]

            i_can_teach = []
            teach_score = 0
            for my_skill in my_has:
                for their_want in their_wants:
                    sim = calculate_similarity(my_skill.get("Skill_Name"), their_want.get("Skill_Name"))
                    if sim >= 60:
                        i_can_teach.append({"my_skill": my_skill.get("Skill_Name"), "their_want": their_want.get("Skill_Name"), "similarity": sim})
                        teach_score = max(teach_score, sim)

            they_can_teach = []
            learn_score = 0
            for their_skill in their_has:
                for my_want in my_wants:
                    sim = calculate_similarity(their_skill.get("Skill_Name"), my_want.get("Skill_Name"))
                    if sim >= 60:
                        they_can_teach.append({"their_skill": their_skill.get("Skill_Name"), "my_want": my_want.get("Skill_Name"), "similarity": sim})
                        learn_score = max(learn_score, sim)

            if i_can_teach and they_can_teach:
                matches.append({
                    "id": other["User_ID"],
                    "name": other["Name"],
                    "email": other["Email"],
                    "i_can_teach": i_can_teach,
                    "they_can_teach": they_can_teach,
                    "overall_score": round((teach_score + learn_score) / 2)
                })

        matches.sort(key=lambda x: x["overall_score"], reverse=True)
        return {"success": True, "matches": matches}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


# ============ CHAT ============
@app.get("/chat/conversations")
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

@app.get("/chat/messages/{conversation_id}")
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
            msg['created_at'] = row.get('created_at') or row.get('Created_At') or row.get('createdAt')
            msgs.append(msg)
        return {"success": True, "messages": msgs}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@app.post("/chat/conversations")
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

@app.post("/chat/messages")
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

        insert_q = "INSERT INTO messages (Conversation_ID, Sender_ID, Message) VALUES (:cid, :sid, :msg)"
        res = await db.execute(insert_q, values={"cid": conversation_id, "sid": user_id, "msg": message})
        return {"success": True, "messageId": res, "conversationId": conversation_id}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


# NOTE: This is a starting scaffold. More endpoints (matching, chat, advanced AI integration)
# can be added next, preserving the same behavior as the Node implementation.

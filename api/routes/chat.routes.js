import express from "express";
import { authenticateToken } from "../middleware/auth.js";
import { getConversations, getMessages, sendMessage } from "../services/chat.service.js";

const router = express.Router();
router.get("/conversations", authenticateToken, getConversations);
router.get("/messages/:otherUserId", authenticateToken, getMessages);
router.post("/messages", authenticateToken, sendMessage);

export default router;

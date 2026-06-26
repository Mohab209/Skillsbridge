import express from "express";
import { authenticateToken } from "../middleware/auth.js";
import { assessSkill } from "../services/assessment.service.js";

const router = express.Router();
router.post("/", authenticateToken, assessSkill);

export default router;

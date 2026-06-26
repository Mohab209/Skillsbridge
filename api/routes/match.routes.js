import express from "express";
import { authenticateToken } from "../middleware/auth.js";
import { findMatches } from "../services/skillMatching.service.js";

const router = express.Router();
router.get("/", authenticateToken, findMatches);

export default router;

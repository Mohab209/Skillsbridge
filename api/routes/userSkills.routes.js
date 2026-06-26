import express from "express";
import { authenticateToken } from "../middleware/auth.js";
import { getUserSkills, addUserSkill, updateUserSkill, deleteUserSkill } from "../services/userSkills.service.js";

const router = express.Router();
router.get("/", authenticateToken, getUserSkills);
router.post("/", authenticateToken, addUserSkill);
router.put("/:id", authenticateToken, updateUserSkill);
router.delete("/:id", authenticateToken, deleteUserSkill);

export default router;

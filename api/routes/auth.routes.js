import express from "express";
import { register, login, googleLogin } from "../services/auth.service.js";

const router = express.Router();
router.post("/register", register);
router.post("/login", login);
router.post("/google", googleLogin);

export default router;

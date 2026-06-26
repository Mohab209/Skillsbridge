import express from "express";
import cors from "cors";
import dotenv from "dotenv";

dotenv.config();

const app = express();

app.use(cors({
  origin: process.env.ALLOWED_ORIGINS?.split(",") || ["http://localhost:5173"],
  credentials: true
}));
app.use(express.json());

import authRoutes from "./routes/auth.routes.js";
import userSkillsRoutes from "./routes/userSkills.routes.js";
import matchRoutes from "./routes/match.routes.js";
import chatRoutes from "./routes/chat.routes.js";
import assessmentRoutes from "./routes/assessment.routes.js";

app.use("/api/auth", authRoutes);
app.use("/api/user-skills", userSkillsRoutes);
app.use("/api/match", matchRoutes);
app.use("/api/chat", chatRoutes);
app.use("/api/assessment", assessmentRoutes);

app.get("/api/health", (req, res) => {
  res.json({ 
    status: "OK", 
    timestamp: new Date().toISOString(),
    version: "1.0.0"
  });
});

app.get("/api", (req, res) => {
  res.json({ 
    message: "SkillsBridge API",
    version: "1.0.0"
  });
});

export default app;

import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import mysql from "mysql2/promise";

dotenv.config();

const app = express();

app.use(cors({
  origin: process.env.ALLOWED_ORIGINS?.split(",") || ["http://localhost:5173"],
  credentials: true
}));
app.use(express.json());

// Database connection
const db = mysql.createPool({
  host: process.env.DB_HOST,
  port: parseInt(process.env.DB_PORT || "3306", 10),
  user: process.env.DB_USER,
  password: process.env.DB_PASS,
  database: process.env.DB_NAME,
  waitForConnections: true,
  connectionLimit: 10,
  timezone: "Z",
  ssl: process.env.NODE_ENV === "production" ? { rejectUnauthorized: false } : false
});

// Test database connection
app.get("/api/health", async (req, res) => {
  try {
    const [rows] = await db.query("SELECT 1");
    res.json({ 
      status: "OK", 
      database: "Connected",
      timestamp: new Date().toISOString(),
      version: "1.0.0"
    });
  } catch (error) {
    res.status(500).json({ 
      status: "ERROR", 
      database: "Failed",
      error: error.message,
      timestamp: new Date().toISOString()
    });
  }
});

app.get("/api", (req, res) => {
  res.json({ message: "SkillsBridge API", version: "1.0.0" });
});

export default app;

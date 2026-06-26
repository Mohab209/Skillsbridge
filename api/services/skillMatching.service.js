import { db } from "../config/db.js";

export const findMatches = async (req, res) => {
  try {
    const userId = req.userId;
    const [userSkills] = await db.query("SELECT skill_name FROM user_skills WHERE user_id = ?", [userId]);
    if (userSkills.length === 0) {
      return res.json({ success: true, matches: [] });
    }
    const skillNames = userSkills.map((s) => s.skill_name);
    const [matches] = await db.query(
      'SELECT DISTINCT u.id, u.name, u.email, u.picture, us.skill_name, us.skill_level FROM users u JOIN user_skills us ON u.id = us.user_id WHERE u.id != ? AND us.skill_name IN (?) ORDER BY u.name',
      [userId, skillNames]
    );
    res.json({ success: true, matches });
  } catch (error) {
    res.status(500).json({ message: "Failed to find matches", error: error.message });
  }
};

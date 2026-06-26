import { db } from "../config/db.js";

export const getUserSkills = async (req, res) => {
  try {
    const [skills] = await db.query("SELECT * FROM user_skills WHERE user_id = ?", [req.userId]);
    res.json({ success: true, skills });
  } catch (error) {
    res.status(500).json({ message: "Failed to fetch skills", error: error.message });
  }
};

export const addUserSkill = async (req, res) => {
  try {
    const { skill_name, skill_level, description, category } = req.body;
    const [result] = await db.query(
      "INSERT INTO user_skills (user_id, skill_name, skill_level, description, category) VALUES (?, ?, ?, ?, ?)",
      [req.userId, skill_name, skill_level, description, category]
    );
    res.status(201).json({ success: true, message: "Skill added successfully", skillId: result.insertId });
  } catch (error) {
    res.status(500).json({ message: "Failed to add skill", error: error.message });
  }
};

export const updateUserSkill = async (req, res) => {
  try {
    const { id } = req.params;
    const { skill_name, skill_level, description, category } = req.body;
    await db.query(
      "UPDATE user_skills SET skill_name = ?, skill_level = ?, description = ?, category = ? WHERE id = ? AND user_id = ?",
      [skill_name, skill_level, description, category, id, req.userId]
    );
    res.json({ success: true, message: "Skill updated successfully" });
  } catch (error) {
    res.status(500).json({ message: "Failed to update skill", error: error.message });
  }
};

export const deleteUserSkill = async (req, res) => {
  try {
    const { id } = req.params;
    await db.query("DELETE FROM user_skills WHERE id = ? AND user_id = ?", [id, req.userId]);
    res.json({ success: true, message: "Skill deleted successfully" });
  } catch (error) {
    res.status(500).json({ message: "Failed to delete skill", error: error.message });
  }
};

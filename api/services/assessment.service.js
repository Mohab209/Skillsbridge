import fetch from "node-fetch";

export const assessSkill = async (req, res) => {
  try {
    const { skill_name, description } = req.body;
    const prompt = 'Assess the following skill and provide a proficiency level (Beginner, Intermediate, Advanced, Expert) with a brief explanation:\n\nSkill: ' + skill_name + '\nDescription: ' + description;
    const response = await fetch("https://open.bigmodel.cn/api/paas/v4/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: 'Bearer ' + process.env.GLM_API_KEY,
      },
      body: JSON.stringify({
        model: "glm-4-flash",
        messages: [{ role: "user", content: prompt }],
      }),
    });
    const data = await response.json();
    const assessment = data.choices[0].message.content;
    res.json({ success: true, assessment });
  } catch (error) {
    res.status(500).json({ message: "Assessment failed", error: error.message });
  }
};

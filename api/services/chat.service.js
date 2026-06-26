import { db } from "../config/db.js";

export const getConversations = async (req, res) => {
  try {
    const userId = req.userId;
    const [conversations] = await db.query(
      'SELECT DISTINCT CASE WHEN m.sender_id = ? THEN m.receiver_id ELSE m.sender_id END as other_user_id, u.name, u.picture, m.message as last_message, m.created_at as last_message_time FROM messages m JOIN users u ON u.id = CASE WHEN m.sender_id = ? THEN m.receiver_id ELSE m.sender_id END WHERE m.sender_id = ? OR m.receiver_id = ? ORDER BY m.created_at DESC',
      [userId, userId, userId, userId]
    );
    res.json({ success: true, conversations });
  } catch (error) {
    res.status(500).json({ message: "Failed to fetch conversations", error: error.message });
  }
};

export const getMessages = async (req, res) => {
  try {
    const userId = req.userId;
    const otherUserId = req.params.otherUserId;
    const [messages] = await db.query(
      'SELECT * FROM messages WHERE (sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?) ORDER BY created_at ASC',
      [userId, otherUserId, otherUserId, userId]
    );
    res.json({ success: true, messages });
  } catch (error) {
    res.status(500).json({ message: "Failed to fetch messages", error: error.message });
  }
};

export const sendMessage = async (req, res) => {
  try {
    const { receiverId, message } = req.body;
    const [result] = await db.query(
      "INSERT INTO messages (sender_id, receiver_id, message) VALUES (?, ?, ?)",
      [req.userId, receiverId, message]
    );
    res.status(201).json({ success: true, message: "Message sent successfully", messageId: result.insertId });
  } catch (error) {
    res.status(500).json({ message: "Failed to send message", error: error.message });
  }
};

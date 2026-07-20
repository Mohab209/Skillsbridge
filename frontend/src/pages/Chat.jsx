import { useEffect, useState } from "react";
import { useParams, Link } from "react-router-dom";
import api from "../api/api.js";
import { useAuth } from "../context/AuthContext.jsx";

const Chat = () => {
  const [conversations, setConversations] = useState([]);
  const [selectedUser, setSelectedUser] = useState(null);
  const [messages, setMessages] = useState([]);
  const [newMessage, setNewMessage] = useState("");
  const { user } = useAuth();

  const params = useParams();

  useEffect(() => { fetchConversations(); }, []);
  useEffect(() => {
    if (params.id) {
      // load conversation by id
      (async () => {
        try {
          const convs = await api.get("/chat/conversations");
          const list = convs.data.conversations || [];
          const found = list.find(c => String(c.id) === String(params.id));
          if (found) {
            setSelectedUser({ id: found.other_user_id, name: found.name, conversationId: found.id });
            fetchMessages(found.id);
          } else {
            // fallback: try fetch messages directly
            setSelectedUser({ id: null, name: "Conversation", conversationId: params.id });
            fetchMessages(params.id);
          }
        } catch (e) { console.error(e); }
      })();
    } else if (selectedUser) {
      fetchMessages(selectedUser.conversationId);
    }
    // Depend on the conversation id, not the whole selectedUser object -
    // selectedUser is a new object every time it's set, so depending on it
    // directly would re-trigger this effect (and re-fetch) on every update.
  }, [params.id, selectedUser?.conversationId]);

  const fetchConversations = async () => {
    try { const response = await api.get("/chat/conversations"); setConversations(response.data.conversations || []); }
    catch (error) { console.error("Failed to fetch conversations:", error); }
  };

  const fetchMessages = async (conversationId) => {
    try { const response = await api.get('/chat/messages/' + conversationId); setMessages(response.data.messages || []); }
    catch (error) { console.error("Failed to fetch messages:", error); }
  };

  const handleSendMessage = async (e) => {
    e.preventDefault();
    if (!newMessage.trim()) return;
    try {
      const payload = selectedUser?.conversationId ? { conversationId: selectedUser.conversationId, message: newMessage } : { receiverId: selectedUser.id, message: newMessage };
      const res = await api.post("/chat/messages", payload);
      setNewMessage("");
      const convId = res.data.conversationId || selectedUser?.conversationId;
      if (convId) fetchMessages(convId);
    } catch (error) { console.error("Failed to send message:", error); }
  };

  return (
    <div className="container" style={{ padding: "2rem 1rem" }}>
      <h1 style={{ fontSize: "2rem", marginBottom: "2rem" }}>Messages</h1>
      <div style={{ display: "grid", gridTemplateColumns: "300px 1fr", gap: "1.5rem", height: "calc(100vh - 200px)" }}>
        <div className="card" style={{ overflow: "auto" }}>
          <h2 style={{ fontSize: "1.25rem", marginBottom: "1rem" }}>Conversations</h2>
          {conversations.length === 0 ? <p style={{ color: "var(--text-secondary)" }}>No conversations yet</p> : (
            conversations.map((conv, index) => (
              <div key={index} onClick={() => setSelectedUser({ id: conv.other_user_id, name: conv.name, conversationId: conv.id })} style={{ padding: "1rem", borderBottom: "1px solid var(--border-color)", cursor: "pointer", backgroundColor: selectedUser?.conversationId === conv.id ? "var(--bg-secondary)" : "transparent", borderRadius: "0.5rem", marginBottom: "0.5rem" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "0.75rem" }}>
                  <div style={{ width: "40px", height: "40px", borderRadius: "50%", backgroundColor: "var(--primary-color)", display: "flex", alignItems: "center", justifyContent: "center", color: "white", fontWeight: "bold" }}>{conv.name?.charAt(0).toUpperCase()}</div>
                  <div style={{ flex: 1 }}>
                    <p style={{ fontWeight: "600", marginBottom: "0.25rem" }}>{conv.name}</p>
                    <p style={{ fontSize: "0.875rem", color: "var(--text-secondary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{conv.last_message}</p>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
        <div className="card" style={{ display: "flex", flexDirection: "column" }}>
          {!selectedUser ? (
            <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", color: "var(--text-secondary)" }}>Select a conversation to start chatting</div>
          ) : (
            <>
              <div style={{ padding: "1rem", borderBottom: "1px solid var(--border-color)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <h2 style={{ fontSize: "1.25rem" }}>{selectedUser.name}</h2>
                {selectedUser.id && (
                  <Link to={`/meetings?with=${selectedUser.id}`} className="btn btn-secondary" style={{ padding: "0.4rem 0.8rem", fontSize: "0.875rem" }}>
                    📅 Schedule Meeting
                  </Link>
                )}
              </div>
              <div style={{ flex: 1, overflow: "auto", padding: "1rem" }}>
                {messages.map((msg) => {
                  const isMine = String(msg.sender_id) === String(user?.id);
                  return (
                    <div key={msg.id} style={{ marginBottom: "1rem", display: "flex", justifyContent: isMine ? "flex-end" : "flex-start" }}>
                      <div style={{ maxWidth: "70%", padding: "0.75rem 1rem", borderRadius: "1rem", backgroundColor: isMine ? "var(--primary-color)" : "var(--bg-secondary)", color: isMine ? "white" : "var(--text-primary)" }}>
                        <p>{msg.message}</p>
                        <p style={{ fontSize: "0.75rem", opacity: 0.7, marginTop: "0.25rem" }}>{new Date(msg.created_at).toLocaleTimeString()}</p>
                      </div>
                    </div>
                  );
                })}
              </div>
              <form onSubmit={handleSendMessage} style={{ padding: "1rem", borderTop: "1px solid var(--border-color)", display: "flex", gap: "0.5rem" }}>
                <input type="text" className="input" value={newMessage} onChange={(e) => setNewMessage(e.target.value)} placeholder="Type a message..." style={{ flex: 1 }} />
                <button type="submit" className="btn btn-primary">Send</button>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

export default Chat;

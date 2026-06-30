import { createContext, useContext, useState, useEffect } from "react";
import api from "../api/api.js";

const AuthContext = createContext();

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used within AuthProvider");
  return context;
};

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const token = localStorage.getItem("token");
    const userData = localStorage.getItem("user");
    
    console.log("AuthContext init - Token:", token ? "exists" : "missing", "User:", userData);
    
    if (token && userData) {
      try {
        setUser(JSON.parse(userData));
      } catch (err) {
        console.error("Failed to parse user data:", err);
        localStorage.removeItem("token");
        localStorage.removeItem("user");
      }
    }
    setLoading(false);
  }, []);

  const login = async (email, password) => {
    console.log("Login attempt:", email);
    const response = await api.post("/auth/login", { email, password });
    const { token, user: userData } = response.data;
    
    console.log("Login success - Token:", token, "User:", userData);
    
    localStorage.setItem("token", token);
    localStorage.setItem("user", JSON.stringify(userData));
    setUser(userData);
    return userData;
  };

  const signup = async (name, email, password) => {
    console.log("Signup attempt:", email);
    const response = await api.post("/auth/register", { name, email, password });
    const { token, user: userData } = response.data;
    
    console.log("Signup success - Token:", token, "User:", userData);
    
    localStorage.setItem("token", token);
    localStorage.setItem("user", JSON.stringify(userData));
    setUser(userData);
    return userData;
  };

  const googleLogin = async (credentialResponse) => {
    const token = credentialResponse.credential;
    const payload = JSON.parse(atob(token.split(".")[1]));
    
    console.log("Google login - Email:", payload.email);
    
    const response = await api.post("/auth/google", {
      token: token,
      email: payload.email,
      name: payload.name
    });
    
    const { token: jwtToken, user: userData } = response.data;
    
    console.log("Google login success - Token:", jwtToken, "User:", userData);
    
    localStorage.setItem("token", jwtToken);
    localStorage.setItem("user", JSON.stringify(userData));
    setUser(userData);
    return userData;
  };

  const logout = () => {
    console.log("Logout");
    localStorage.removeItem("token");
    localStorage.removeItem("user");
    setUser(null);
  };

  return (
    <AuthContext.Provider value={{ user, login, signup, googleLogin, logout, loading }}>
      {children}
    </AuthContext.Provider>
  );
};

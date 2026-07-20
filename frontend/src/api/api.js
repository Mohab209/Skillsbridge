import axios from "axios";

const api = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL || import.meta.env.VITE_API_URL || "/api",
  timeout: 10000,
});

// Request interceptor - add token to every request
api.interceptors.request.use(
  (config) => {
    const token = localStorage.getItem("token");
    console.log("API Request:", config.url, "Token:", token ? "exists" : "missing");
    
    if (token) {
      config.headers.Authorization = "Bearer " + token;
    }
    
    return config;
  },
  (error) => {
    console.error("API Request Error:", error);
    return Promise.reject(error);
  }
);

// Response interceptor - handle errors
api.interceptors.response.use(
  (response) => response,
  (error) => {
    console.error("API Response Error:", error.response?.status, error.response?.data);

    if (error.response?.status === 401) {
      // Token expired or invalid
      localStorage.removeItem("token");
      localStorage.removeItem("user");
      window.location.href = "/login";
    }

    if (error.response?.status === 403) {
      const detail = error.response?.data?.detail || "";
      if (typeof detail === "string" && detail.startsWith("banned_")) {
        sessionStorage.setItem("banReason", detail);
        if (window.location.pathname !== "/banned") {
          window.location.href = "/banned";
        }
      }
    }

    return Promise.reject(error);
  }
);

export default api;

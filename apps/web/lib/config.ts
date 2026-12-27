export const API_URL = (process.env.TWIGGY_API_URL || "http://localhost:4000").replace(/\/$/, "");
export const MCP_URL = `${API_URL}/mcp`;
export const TOKEN_COOKIE = "twiggy_token";
export const MODEL_ID = process.env.OPENROUTER_MODEL || "google/gemini-3.5-flash-lite";
export const HIGH_VALUE_LIMIT = 2000;

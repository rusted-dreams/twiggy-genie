import { createMCPClient } from "@ai-sdk/mcp";
import { MCP_URL } from "./config";

export async function connectMcp(token: string) {
  return createMCPClient({
    transport: { type: "http", url: MCP_URL, headers: { Authorization: `Bearer ${token}` } },
  });
}

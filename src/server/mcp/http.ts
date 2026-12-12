import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { requireApiKey } from "../auth.js";
import { errorResponse, HttpError, json } from "../http.js";
import { buildMcpServer } from "./server.js";

/** Stateless Streamable HTTP: every POST builds a server for the key's founder and answers with JSON. */
export async function handleMcp(req: Request): Promise<Response> {
  try {
    if (req.method === "GET" || req.method === "DELETE") {
      // No server-initiated streams or sessions in stateless mode.
      return json({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed. Send JSON-RPC over POST." }, id: null }, 405,
        { allow: "POST" });
    }
    if (req.method !== "POST") throw new HttpError(405, "method_not_allowed", "Use POST.");
    let founder;
    try {
      founder = await requireApiKey(req);
    } catch (e) {
      if (e instanceof HttpError) {
        return json({ jsonrpc: "2.0", error: { code: -32001, message: e.message }, id: null }, e.status,
          { "www-authenticate": 'Bearer realm="afterbuild"' });
      }
      throw e;
    }
    const server = buildMcpServer(founder);
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    await server.connect(transport);
    try {
      return await transport.handleRequest(req);
    } finally {
      // Close after the response is produced so nothing leaks between invocations.
      queueMicrotask(() => { server.close().catch(() => {}); });
    }
  } catch (e) {
    return errorResponse(e);
  }
}

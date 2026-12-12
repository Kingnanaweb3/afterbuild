import type { Config } from "@netlify/functions";
import { handleMcp } from "../../src/server/mcp/http.js";

export default (req: Request) => handleMcp(req);

export const config: Config = { path: "/mcp" };

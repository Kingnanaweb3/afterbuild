import type { Config } from "@netlify/functions";
import { handleApi } from "../../src/server/api/router.js";
import { errorResponse } from "../../src/server/http.js";

export default async (req: Request) => {
  try {
    return await handleApi(req);
  } catch (e) {
    return errorResponse(e);
  }
};

export const config: Config = { path: "/api/*" };

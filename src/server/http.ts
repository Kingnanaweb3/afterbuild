export class HttpError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) {
    super(message);
  }
}

export function json(data: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });
}

export function errorResponse(e: unknown) {
  if (e instanceof HttpError) {
    return json({ error: { code: e.code, message: e.message, details: e.details ?? null } }, e.status);
  }
  console.error("Unhandled error", e);
  const message = e instanceof Error ? e.message : String(e);
  return json({ error: { code: "internal_error", message } }, 500);
}

export async function readJson<T = any>(req: Request, maxBytes = 5_500_000): Promise<T> {
  const text = await req.text();
  if (text.length > maxBytes) {
    throw new HttpError(413, "payload_too_large", `Request body is larger than ${Math.round(maxBytes / 1e6)} MB. Send it in smaller batches.`);
  }
  if (!text) throw new HttpError(400, "empty_body", "Request body is empty; expected JSON.");
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new HttpError(400, "invalid_json", "Request body is not valid JSON.");
  }
}

/** Validates with a zod schema and turns issues into a 400 that names each bad field. */
export function parseWith<T>(schema: { safeParse: (v: unknown) => any }, value: unknown): T {
  const r = schema.safeParse(value);
  if (!r.success) {
    const issues = r.error.issues.map((i: any) => `${i.path.join(".") || "(body)"}: ${i.message}`);
    throw new HttpError(400, "invalid_request", "Request did not match the expected shape.", issues);
  }
  return r.data as T;
}

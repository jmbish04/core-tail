/**
 * @fileoverview Sign-in for the dashboard and the API.
 *
 * Trimmed from the shared template (colby-ecosystem workers/utils/auth.ts), without OAuth.
 * A caller is authorized by `Authorization: Bearer <key>` (scripts) or by a session cookie
 * (the dashboard). The cookie holds a signed expiry, never the key. The key must never be
 * sent to a browser. Nothing a visitor can see names the secret: it is "the passcode".
 */
import { getWorkerApiKey } from "./utils/secrets.ts";

const SESSION_COOKIE = "session";
const SESSION_TTL_SECONDS = 400 * 24 * 60 * 60; // the longest a browser keeps a cookie

const encoder = new TextEncoder();

async function requireKey(env: Env): Promise<string> {
  const key = await getWorkerApiKey(env);
  if (!key) throw new Error("The sign-in secret is not configured");
  return key;
}

async function sign(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const bytes = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(payload)));
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

/** Compares in constant time, so timing does not show how much of a guess is right. */
function timingSafeEqual(a: string, b: string): boolean {
  const ab = encoder.encode(a);
  const bb = encoder.encode(b);
  let diff = ab.length ^ bb.length;
  for (let i = 0; i < Math.max(ab.length, bb.length); i++) diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0);
  return diff === 0;
}

export async function verifyPasscode(env: Env, candidate: string): Promise<boolean> {
  return timingSafeEqual(candidate, await requireKey(env));
}

/** The Set-Cookie value for a new session. */
export async function sessionCookie(env: Env): Promise<string> {
  const body = `session.${Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS}`;
  const token = `${body}.${await sign(await requireKey(env), body)}`;
  return `${SESSION_COOKIE}=${token}; Max-Age=${SESSION_TTL_SECONDS}; HttpOnly; Secure; SameSite=Lax; Path=/`;
}

export const clearedSessionCookie = `${SESSION_COOKIE}=; Max-Age=0; HttpOnly; Secure; SameSite=Lax; Path=/`;

/** True for a request that carries the key as a Bearer token, or a valid session cookie. */
export async function isAuthorized(env: Env, request: Request): Promise<boolean> {
  const bearer = /^bearer\s+(.+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  if (bearer && (await verifyPasscode(env, bearer.trim()))) return true;

  const cookie = /(?:^|;\s*)session=([^;]+)/.exec(request.headers.get("cookie") ?? "")?.[1];
  const [kind, exp, signature, ...rest] = (cookie ?? "").split(".");
  if (kind !== "session" || !signature || rest.length || !(Number(exp) * 1000 > Date.now())) {
    return false;
  }
  return timingSafeEqual(signature, await sign(await requireKey(env), `${kind}.${exp}`));
}

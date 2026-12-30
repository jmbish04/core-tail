import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";

import { Hono } from "hono";

import { authMiddleware } from "../src/backend/api/middleware/auth.ts";
import { gate, safeNext } from "../src/backend/gate.ts";

const KEY = "planted-test-key-1";
const env = { WORKER_API_KEY: { get: async () => KEY } } as unknown as Env;
const at = "https://tail.example";
const req = (path: string, init?: RequestInit) => new Request(at + path, init);
const signIn = (passcode: string, next = "/realtime") =>
  gate(req("/auth/login", { method: "POST", body: new URLSearchParams({ passcode, next }) }), env);
const cookieFor = async (passcode = KEY) =>
  (await signIn(passcode))!.headers.get("set-cookie")!.split(";")[0];

test("a visitor without a session is sent to the passcode page", async () => {
  for (const path of ["/", "/realtime", "/core-tail-logs?x=1", "/worker/a", "/%72ealtime"]) {
    const res = await gate(req(path), env);
    assert.equal(res?.status, 303, path);
    assert.equal(res.headers.get("location"), `/login?next=${encodeURIComponent(path)}`);
  }
  assert.equal((await gate(req("/_astro/x.js"), env))?.status, 401);
});

test("the right passcode gives an HttpOnly session that opens pages, and never holds the key", async () => {
  const res = (await signIn(KEY))!;
  assert.equal(res.status, 303);
  assert.equal(res.headers.get("location"), "/realtime");
  const cookie = res.headers.get("set-cookie")!;
  assert.match(cookie, /HttpOnly; Secure; SameSite=Lax/);
  assert.ok(!cookie.includes(KEY));
  assert.equal(await gate(req("/", { headers: { cookie: `a=b; ${await cookieFor()}` } }), env), null);
});

test("a wrong or empty passcode gives 401 and no cookie", async () => {
  for (const guess of ["", "wrong", KEY + "x", KEY.slice(0, -1)]) {
    const res = (await signIn(guess))!;
    assert.equal(res.status, 401, guess);
    assert.equal(res.headers.get("set-cookie"), null);
    assert.ok(!(await res.text()).includes(KEY));
  }
});

test("a changed, expired or foreign cookie is refused", async () => {
  const [name, token] = (await cookieFor()).split("=");
  const [kind, exp, sig] = token.split(".");
  for (const bad of [
    `${kind}.${Number(exp) + 1}.${sig}`,
    `${kind}.1.${sig}`,
    `${kind}.${exp}.`,
    `${kind}.${exp}.${sig}.x`,
    `code.${exp}.${sig}`,
    "",
  ]) {
    assert.equal((await gate(req("/", { headers: { cookie: `${name}=${bad}` } }), env))?.status, 303, bad);
  }
  const other = { WORKER_API_KEY: { get: async () => "rotated" } } as unknown as Env;
  assert.equal((await gate(req("/", { headers: { cookie: `${name}=${token}` } }), other))?.status, 303);
});

test("a missing secret never opens the gate", async () => {
  const none = { WORKER_API_KEY: { get: async () => "" } } as unknown as Env;
  await assert.rejects(async () => gate(req("/", { headers: { authorization: "Bearer x" } }), none));
});

test("the API accepts the Bearer key or a session, also on an encoded path", async () => {
  const app = new Hono<{ Bindings: Env }>();
  app.use("/api/stream/*", authMiddleware);
  app.get("/api/stream/logs", (c) => c.text("logs"));
  app.get("/api/stream", (c) => c.text("root"));
  const status = async (path: string, headers = {}) => (await app.request(at + path, { headers }, env)).status;
  assert.equal(await status("/api/stream/logs"), 401);
  assert.equal(await status("/api/%73tream/logs"), 401);
  assert.equal(await status("/api/stream"), 401);
  assert.equal(await status("/api/stream/logs", { authorization: "Bearer nope" }), 401);
  assert.equal(await status("/api/stream/logs", { authorization: `Bearer ${KEY}` }), 200);
  assert.equal(await status("/api/stream/logs", { cookie: await cookieFor() }), 200);
});

test("next cannot leave the site", () => {
  for (const bad of ["//evil.example", "/\\evil.example", "https://evil.example", "", "/\t/evil.example"]) {
    assert.equal(safeNext(bad, at), "/", bad);
  }
  assert.equal(safeNext("/worker/a?b=1", at), "/worker/a?b=1");
});

test("no page source reads a secret, and the live stream route is protected", () => {
  const dir = new URL("../src/frontend/", import.meta.url);
  const files = readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((f) => /\.(astro|tsx?)$/.test(f));
  assert.ok(files.length > 20, `read only ${files.length} files`);
  for (const f of files) {
    assert.doesNotMatch(readFileSync(new URL(f, dir), "utf8"), /WORKER_API_KEY|utils\/secrets/, f);
  }
  assert.match(
    readFileSync(new URL("../src/backend/api/index.ts", import.meta.url), "utf8"),
    /app\.use\("\/api\/stream\/\*", authMiddleware\);\s*app\.route\("\/api\/stream"/,
  );
});

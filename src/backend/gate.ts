/**
 * @fileoverview The sign-in page, and the gate in front of every page.
 */
import { html } from "hono/html";

import { clearedSessionCookie, isAuthorized, sessionCookie, verifyPasscode } from "./auth.ts";

/** Not checked here. The /api routes check access themselves, with authMiddleware. */
function isPublic(path: string): boolean {
  return (
    path.startsWith("/api/") ||
    ["/openapi.json", "/swagger", "/scalar", "/docs", "/apple-touch-icon.png"].includes(path) ||
    /^\/(favicon|logo)\.(svg|ico|png)$/.test(path)
  );
}

/** A path on this site, or "/". Refuses "//host" and "/\host", which leave the site. */
export function safeNext(next: string, origin: string): string {
  if (!next.startsWith("/")) return "/";
  try {
    const url = new URL(next, origin);
    return url.origin === origin ? url.pathname + url.search : "/";
  } catch {
    return "/";
  }
}

async function loginPage(next: string, error = ""): Promise<Response> {
  const page = await html`<!doctype html>
    <html lang="en" class="dark">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>Sign in · Core Tail</title>
        <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
        <style>
          :root { color-scheme: dark; }
          * { box-sizing: border-box; }
          body { margin: 0; min-height: 100dvh; display: grid; place-items: center; padding: 24px;
            background: #131313; color: #fafafa; font: 15px/1.5 ui-sans-serif, system-ui, sans-serif; }
          main { width: 100%; max-width: 360px; background: #1c1c1c; padding: 28px;
            border: 1px solid rgba(255,255,255,.12); border-radius: 14px; }
          img { width: 40px; height: 40px; margin-bottom: 18px; }
          h1 { margin: 0 0 18px; font-size: 19px; font-weight: 600; }
          label { display: block; font-size: 13px; font-weight: 500; margin-bottom: 7px; }
          input { width: 100%; padding: 10px 12px; font-size: 16px; color: inherit; background: #141414;
            border: 1px solid rgba(255,255,255,.4); border-radius: 9px; }
          button { width: 100%; margin-top: 16px; padding: 10px 12px; font-size: 15px; font-weight: 600;
            color: #131313; background: #fafafa; border: 0; border-radius: 9px; cursor: pointer; }
          :focus-visible { outline: 2px solid #fafafa; outline-offset: 2px; }
          .err { margin: 0 0 16px; font-size: 13px; color: #fecaca; }
        </style>
      </head>
      <body>
        <main>
          <img src="/favicon.svg" alt="" />
          <h1>Core Tail</h1>
          ${error ? html`<p class="err" role="alert">${error}</p>` : ""}
          <form method="post" action="/auth/login">
            <input type="hidden" name="next" value="${next}" />
            <label for="passcode">Passcode</label>
            <input id="passcode" name="passcode" type="password" required autofocus autocomplete="current-password" />
            <button type="submit">Sign in</button>
          </form>
        </main>
      </body>
    </html>`;
  return new Response(String(page), {
    status: error ? 401 : 200,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });
}

const redirect = (location: string, cookie?: string) =>
  new Response(null, {
    status: 303,
    headers: { Location: location, "Cache-Control": "no-store", ...(cookie && { "Set-Cookie": cookie }) },
  });

/** Answers the sign-in routes and refuses unknown visitors. Null means: carry on. */
export async function gate(request: Request, env: Env): Promise<Response | null> {
  const { pathname, search, searchParams, origin } = new URL(request.url);

  if (pathname === "/login") return loginPage(safeNext(searchParams.get("next") ?? "/", origin));
  if (pathname === "/auth/login" && request.method === "POST") {
    const form = await request.formData().catch(() => new FormData());
    const next = safeNext(String(form.get("next") ?? "/"), origin);
    if (await verifyPasscode(env, String(form.get("passcode") ?? ""))) {
      return redirect(next, await sessionCookie(env));
    }
    return loginPage(next, "That passcode is not right.");
  }
  if (pathname === "/auth/logout" && request.method === "POST") {
    return redirect("/login", clearedSessionCookie);
  }

  if (isPublic(pathname) || (await isAuthorized(env, request))) return null;
  if (pathname.startsWith("/_astro/")) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  return redirect(`/login?next=${encodeURIComponent(pathname + search)}`);
}

import { createMiddleware } from "hono/factory";

import { isAuthorized } from "../../auth.ts";

export const authMiddleware = createMiddleware<{ Bindings: Env }>(async (c, next) => {
  if (await isAuthorized(c.env, c.req.raw)) return next();
  return c.json({ error: "Unauthorized" }, 401);
});

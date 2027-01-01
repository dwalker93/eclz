import { countAttempt } from "@workspace/auth";
import type { Db, PaymentService } from "@workspace/domain";
import { Hono } from "hono";
import { clientIp, type SessionConfig } from "./session";

const PER_ADDRESS = { limit: 60, windowMs: 10 * 60_000 };
/** When no address is known (no proxy and no peer), everyone shares one count, set high so ordinary use never meets it. */
const EVERYONE = { limit: 1000, windowMs: 10 * 60_000 };

/** What needs no sign-in. A verification code is 144 random bits, so the limit is against flooding, not guessing. */
export function createPublicRoutes({ db, payments, session, now = () => new Date() }: { db: Db; payments: PaymentService; session: SessionConfig; now?: () => Date }) {
  const app = new Hono();
  app.get("/receipts/:code", async (c) => {
    c.header("cache-control", "no-store");
    const ip = clientIp(c as never, session);
    await countAttempt(db, `receipt-check:${ip ?? "*"}`, ip ? PER_ADDRESS : EVERYONE, now());
    const code = c.req.param("code");
    // Anything that cannot be a code is answered like an unknown one.
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(code)) return c.json({ status: "not_found" });
    return c.json(await payments.checkReceiptPublicly(code));
  });
  return app;
}

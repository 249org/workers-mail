import { createDb } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { env } from "@/lib/env";
import { hashPassword } from "@/lib/crypto";
import { newId } from "@/lib/ids";
import { createSession, findUserByEmail, hasAnyUser, sessionCookie } from "@/lib/auth/session";
import { isSecureRequest, sessionMeta } from "@/lib/auth/user-agent";
import { clientKey, rateLimit } from "@/lib/rate-limit";
import { passwordIssue } from "@/lib/auth/password";
import { isEmailAddress } from "@/lib/mail/address";
import { DEFAULT_SESSION_TTL_DAYS } from "@/lib/privacy";
import { SIGNUPS_CLOSED, signupsOpen } from "@/lib/auth/signups";

type RegisterBody = { email?: string; password?: string; name?: string };

/**
 * The first account is the admin. After that, anyone can make an account only while
 * the admin has sign-ups open; those accounts are members.
 */
export async function POST(request: Request): Promise<Response> {
  const cloudflare = env();
  const limit = await rateLimit(cloudflare.SESSION_STORE, clientKey(request, "register"), 5, 900);
  if (!limit.allowed) {
    return Response.json({ error: "Too many attempts." }, { status: 429 });
  }

  const db = createDb(cloudflare.DB);
  const first = !(await hasAnyUser(db));
  if (!first && !(await signupsOpen(cloudflare.SESSION_STORE))) {
    return Response.json({ error: SIGNUPS_CLOSED }, { status: 403 });
  }

  const body = (await request.json().catch(() => ({}))) as RegisterBody;
  const email = body.email?.trim().toLowerCase() ?? "";
  const password = body.password ?? "";

  if (!isEmailAddress(email)) {
    return Response.json({ error: "Enter a valid email address." }, { status: 400 });
  }
  const issue = passwordIssue(password);
  if (issue) {
    return Response.json({ error: issue }, { status: 400 });
  }
  if (await findUserByEmail(db, email)) {
    return Response.json({ error: "That address is already registered." }, { status: 409 });
  }

  const id = newId("usr");
  await db.insert(users).values({
    id,
    email,
    name: body.name?.trim() || null,
    passwordHash: await hashPassword(password),
    role: first ? "admin" : "member",
    sessionTtlDays: DEFAULT_SESSION_TTL_DAYS,
  });

  const session = await createSession(cloudflare.SESSION_STORE, id, sessionMeta(request));
  return Response.json(
    { ok: true },
    {
      headers: {
        "set-cookie": sessionCookie(session.token, session.maxAge, isSecureRequest(request)),
      },
    },
  );
}

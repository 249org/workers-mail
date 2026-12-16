import { authenticate, errorResponse, readJson, requireAdminUser } from "@/lib/auth/api";
import { setSignupsOpen, signupsOpen } from "@/lib/auth/signups";
import { env as cloudflareEnv } from "@/lib/env";

export async function GET(request: Request): Promise<Response> {
  try {
    const { user, env } = await authenticate(request, cloudflareEnv());
    requireAdminUser(user);
    return Response.json({ open: await signupsOpen(env.SESSION_STORE) });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PUT(request: Request): Promise<Response> {
  try {
    const { user, env, viaApiKey } = await authenticate(request, cloudflareEnv());
    requireAdminUser(user);
    if (viaApiKey) return Response.json({ error: "Change this from settings." }, { status: 403 });
    const body = await readJson<{ open?: boolean }>(request);
    await setSignupsOpen(env.SESSION_STORE, body.open === true);
    return Response.json({ open: body.open === true });
  } catch (error) {
    return errorResponse(error);
  }
}

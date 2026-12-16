import { redirect } from "next/navigation";
import { createDb } from "@/lib/db";
import { env } from "@/lib/env";
import { currentUser } from "@/lib/auth/server";
import { hasAnyUser } from "@/lib/auth/session";
import { signupsOpen } from "@/lib/auth/signups";
import { oauthAvailability } from "@/lib/oauth/providers";
import { SITE_TITLE } from "@/lib/seo";
import { AuthScreen } from "./auth-screen";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: { absolute: SITE_TITLE },
  alternates: { canonical: "/login" },
  openGraph: { url: "/login" },
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ signup?: string }>;
}) {
  if (await currentUser()) redirect("/mail");

  const cloudflare = env();
  const setupNeeded = !(await hasAnyUser(createDb(cloudflare.DB)));
  const encryptionReady = Boolean(cloudflare.MAIL_ENCRYPTION_KEY);
  const canSignUp = !setupNeeded && (await signupsOpen(cloudflare.SESSION_STORE));
  const askedToSignUp = (await searchParams).signup === "1";

  return (
    <AuthScreen
      setupNeeded={setupNeeded}
      canSignUp={canSignUp}
      startOnSignUp={canSignUp && askedToSignUp}
      encryptionReady={encryptionReady}
      oauth={oauthAvailability(cloudflare)}
    />
  );
}

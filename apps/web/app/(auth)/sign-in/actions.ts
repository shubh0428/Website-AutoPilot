"use server";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { supabaseServer } from "@/lib/supabase/server";

export interface SignInState {
  status: "idle" | "sent" | "error";
  message?: string;
  email?: string;
}

const safeNext = (n: unknown) =>
  typeof n === "string" && n.startsWith("/") && !n.startsWith("//") ? n : "/app";

async function origin() {
  const h = await headers();
  return process.env.APP_URL ?? `${h.get("x-forwarded-proto") ?? "http"}://${h.get("host")}`;
}

export async function sendMagicLink(_prev: SignInState, form: FormData): Promise<SignInState> {
  const parsed = z.string().trim().email().safeParse(form.get("email"));
  if (!parsed.success) return { status: "error", message: "Enter a valid email address." };
  const next = safeNext(form.get("next"));
  const sb = await supabaseServer();
  const { error } = await sb.auth.signInWithOtp({
    email: parsed.data,
    options: {
      emailRedirectTo: `${await origin()}/auth/callback?next=${encodeURIComponent(next)}`,
      shouldCreateUser: true,
    },
  });
  if (error)
    return {
      status: "error",
      message: "We could not send the link. Try again in a minute.",
      email: parsed.data,
    };
  return { status: "sent", email: parsed.data };
}
/**
 * Signs in with a password. The emailed link is one time and capped at a couple of messages an hour,
 * which is fine for a first visit and hopeless when someone needs to get in now, on a borrowed laptop,
 * in front of a client. A password has neither limit, so it is the way in that always works.
 */
export async function signInWithPassword(_prev: SignInState, form: FormData): Promise<SignInState> {
  const email = z.string().trim().email().safeParse(form.get("email"));
  const password = z.string().min(1).safeParse(form.get("password"));
  if (!email.success) return { status: "error", message: "Enter a valid email address." };
  if (!password.success) return { status: "error", message: "Enter your password.", email: email.data };
  const sb = await supabaseServer();
  const { error } = await sb.auth.signInWithPassword({ email: email.data, password: password.data });
  if (error)
    return {
      status: "error",
      // Never say which of the two was wrong: that would confirm whether an account exists.
      message: "That email and password do not match. Try again, or ask for a sign in link.",
      email: email.data,
    };
  redirect(safeNext(form.get("next")));
}

export async function signInWithGoogle(form: FormData) {
  const next = safeNext(form.get("next"));
  const sb = await supabaseServer();
  const { data, error } = await sb.auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo: `${await origin()}/auth/callback?next=${encodeURIComponent(next)}` },
  });
  if (error || !data.url) redirect(`/sign-in?error=google`);
  redirect(data.url);
}

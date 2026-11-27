import type { Metadata } from "next";
import Link from "next/link";
import { SignInForm } from "./sign-in-form";

export const metadata: Metadata = { title: "Sign in" };

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; error?: string }>;
}) {
  const sp = await searchParams;
  const next = sp.next?.startsWith("/") && !sp.next.startsWith("//") ? sp.next : "/app";
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-[400px] flex-col justify-center gap-8 px-5 py-12">
      <Link
        href="/"
        className="touch-target inline-flex h-8 items-center self-start text-[14px] font-semibold"
      >
        Autopilot Core
      </Link>
      <div>
        <h1 className="text-[24px] leading-8 font-semibold">Sign in</h1>
        <p className="mt-1 text-[14px] text-muted">No password needed. We email you a one time link.</p>
      </div>
      {sp.error ? (
        <p role="alert" className="rounded-[8px] border border-bad/60 p-3 text-[13px] text-bad">
          {sp.error === "google"
            ? "Google sign in is not available right now. Use the email link instead."
            : "That link did not work. Ask for a new one."}
        </p>
      ) : null}
      <SignInForm next={next} googleEnabled={process.env.NEXT_PUBLIC_AUTH_GOOGLE === "1"} />
    </main>
  );
}

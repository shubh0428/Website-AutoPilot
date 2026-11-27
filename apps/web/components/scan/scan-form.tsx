"use client";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import Script from "next/script";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";

const TURNSTILE_SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;

// Cloudflare Turnstile, loaded only when NEXT_PUBLIC_TURNSTILE_SITE_KEY is set.
declare global {
  interface Window {
    turnstile?: {
      render(
        el: HTMLElement,
        opts: {
          sitekey: string;
          theme: "dark" | "light";
          callback: (token: string) => void;
          "expired-callback": () => void;
        },
      ): string;
      reset(widgetId: string): void;
      remove(widgetId: string): void;
    };
  }
}

/** The free scan URL input: the main call to action on the landing page and on /scan. */
export function ScanForm({ autoFocus = false }: { autoFocus?: boolean }) {
  const id = useId();
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const token = useRef<string | null>(null);
  const widgetBox = useRef<HTMLDivElement>(null);
  const widgetId = useRef<string | null>(null);

  function renderTurnstile() {
    const api = window.turnstile;
    if (!TURNSTILE_SITE_KEY || !api || !widgetBox.current || widgetId.current) return;
    widgetId.current = api.render(widgetBox.current, {
      sitekey: TURNSTILE_SITE_KEY,
      theme: document.documentElement.dataset.theme === "light" ? "light" : "dark",
      callback: (t) => (token.current = t),
      "expired-callback": () => (token.current = null),
    });
  }

  useEffect(
    () => () => {
      if (widgetId.current) window.turnstile?.remove(widgetId.current);
      widgetId.current = null;
    },
    [],
  );

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const url = new FormData(e.currentTarget).get("url");
    setPending(true);
    setError(null);
    try {
      const res = await fetch("/api/scan", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url, turnstileToken: token.current ?? undefined }),
      });
      const data = (await res.json().catch(() => ({}))) as { id?: string; error?: string };
      if (!res.ok || !data.id) {
        setError(data.error ?? "We could not start the scan. Try again in a minute.");
        setPending(false);
        if (widgetId.current) window.turnstile?.reset(widgetId.current);
        token.current = null;
        return;
      }
      // Keep the button busy until the result page takes over.
      router.push(`/scan/${data.id}`);
    } catch {
      setError("We could not reach our server. Check your connection and try again.");
      setPending(false);
    }
  }

  const errorId = `${id}-error`;
  const hintId = `${id}-hint`;
  return (
    <form onSubmit={onSubmit} noValidate className="flex w-full max-w-[560px] flex-col gap-2">
      <label htmlFor={`${id}-url`} className="text-[14px] font-medium">
        Website address
      </label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          id={`${id}-url`}
          name="url"
          type="text"
          inputMode="url"
          autoComplete="url"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          required
          autoFocus={autoFocus}
          placeholder="yourcompany.com"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${errorId} ${hintId}` : hintId}
          className="h-11 min-w-0 rounded-[8px] border border-line bg-surface-2 px-3 text-[16px] placeholder:text-muted focus:border-line-strong sm:flex-1"
        />
        <Button type="submit" variant="primary" loading={pending} className="h-11 px-5 text-[15px]">
          Scan my site
        </Button>
      </div>
      {error ? (
        <p id={errorId} role="alert" className="text-[14px] text-bad">
          {error}
        </p>
      ) : null}
      <p id={hintId} className="text-[13px] text-muted">
        Free, no account needed. Takes about 2 minutes and only reads public pages.
      </p>
      {TURNSTILE_SITE_KEY ? (
        <>
          <div ref={widgetBox} />
          <Script
            src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"
            strategy="afterInteractive"
            onReady={renderTurnstile}
          />
        </>
      ) : null}
    </form>
  );
}

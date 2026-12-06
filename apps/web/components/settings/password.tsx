"use client";
import { useState, useTransition } from "react";
import { Button } from "../ui/button";
import { useToast } from "../toast";
import { setPassword } from "@/app/(app)/[org]/sites/[siteId]/settings/actions";

/** Sets a password for the signed in person, so getting in never depends on an email arriving. */
export function PasswordSetting() {
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const toast = useToast();

  return (
    <form
      className="flex flex-col gap-3 sm:max-w-[420px]"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        start(async () => {
          const res = await setPassword(value);
          if (res.ok) {
            setValue("");
            toast.show({ message: "Password saved. You can sign in with it from any device." });
          } else {
            setError(res.error);
          }
        });
      }}
    >
      <label htmlFor="new-password" className="text-[13px] font-medium">
        New password
      </label>
      <input
        id="new-password"
        type="password"
        autoComplete="new-password"
        minLength={10}
        required
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder="At least 10 characters"
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? "password-error" : undefined}
        className="h-11 rounded-[8px] border border-line bg-surface-2 px-3 text-[16px] placeholder:text-muted focus:border-line-strong"
      />
      {error ? (
        <p id="password-error" role="alert" className="text-[13px] text-bad">
          {error}
        </p>
      ) : null}
      <Button type="submit" variant="secondary" loading={pending} className="h-11 self-start">
        Save password
      </Button>
    </form>
  );
}

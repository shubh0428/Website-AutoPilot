import type { Metadata } from "next";
import { OnboardingForm } from "./form";

export const metadata: Metadata = { title: "Set up your workspace" };

export default function OnboardingPage() {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-[440px] flex-col justify-center gap-8 px-5 py-12">
      <div>
        <p className="text-[14px] font-semibold">Autopilot Core</p>
        <h1 className="mt-6 text-[24px] leading-8 font-semibold">Add your first website</h1>
        <p className="mt-1 text-[14px] text-muted">
          Your workspace holds your sites, your team and every change the agents make.
        </p>
      </div>
      <OnboardingForm />
    </main>
  );
}

// The 8 onboarding steps of spec section 9. The step number lives in the URL and in sites.onboarding_step.

export interface WizardStep {
  n: number;
  name: string;
  plain: string;
}

export const STEPS: readonly WizardStep[] = [
  { n: 1, name: "Paste URL", plain: "The only thing we need to start." },
  { n: 2, name: "Free scan", plain: "Scout, Lens and Doctor read your site the way Google and AI do." },
  { n: 3, name: "Stack detected", plain: "Where your site is hosted and how it is built." },
  {
    n: 4,
    name: "Hand over keys",
    plain: "Each key unlocks more of the autopilot. None of them is required.",
  },
  { n: 5, name: "Map and confirm", plain: "Your facts, brand, approver and competitors." },
  { n: 6, name: "Baseline", plain: "The starting scores every change is measured against." },
  { n: 7, name: "First fixes", plain: "What the agents fix first, and what waits for your yes." },
  { n: 8, name: "Autopilot on", plain: "Checks, reports and fixes start running on their own." },
];

export const LAST_STEP = STEPS.length;

export const wizardPath = (org: string, siteId: string, step: number) =>
  `/onboarding/${org}/${siteId}/${step}`;

/** Idempotency keys so each onboarding job is queued once per site. */
export const jobKey = {
  scan: (siteId: string) => `onboarding-scan-${siteId}`,
  ledger: (siteId: string) => `onboarding-ledger-${siteId}`,
  oracle: (siteId: string) => `onboarding-oracle-${siteId}`,
  fix: (issueId: string) => `onboarding-fix-${issueId}`,
};

/** Rules with an automatic fix the agents can ship first (step 7). */
export const FIRST_FIX_RULES = [
  "R002",
  "R003",
  "R004",
  "R006",
  "R011",
  "R012",
  "R014",
  "R015",
  "R018",
  "R029",
] as const;

"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check, ExternalLink, RefreshCw } from "lucide-react";
import { pickDesign, saveMix, sendNotQuite } from "@/app/(app)/[org]/sites/[siteId]/design/actions";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";
import { NotQuiteDialog } from "./not-quite-dialog";
import { OPTION_TITLE, type OptionLabel, type OptionView, type PageDesignView } from "./types";

function Shot({
  src,
  alt,
  caption,
  tall,
}: {
  src: string | null;
  alt: string;
  caption: string;
  tall?: boolean;
}) {
  return (
    <figure className={cn("m-0 flex flex-col gap-1", tall ? "w-20 shrink-0" : "min-w-0 flex-1")}>
      {src ? (
        // Screenshots are signed links into the private design bucket, so there is no fixed host.
        <img
          src={src}
          alt={alt}
          loading="lazy"
          className={cn(
            "w-full rounded-[8px] border border-line bg-surface-2 object-cover object-top",
            tall ? "aspect-[9/16]" : "aspect-[16/10]",
          )}
        />
      ) : (
        <div
          className={cn(
            "grid w-full place-items-center rounded-[8px] border border-line bg-surface-2 p-2 text-center text-[12px] text-muted",
            tall ? "aspect-[9/16]" : "aspect-[16/10]",
          )}
        >
          Picture not ready yet
        </div>
      )}
      <figcaption className="text-[12px] text-muted">{caption}</figcaption>
    </figure>
  );
}

/**
 * One page the design team worked on: the plan for the page, then the versions they built, side by
 * side, each with a line saying why it looks the way it does.
 */
export function PageDesign({
  siteId,
  basePath,
  page,
  canDecide,
}: {
  siteId: string;
  /** This site's section of the dashboard, used to build the link to a rendered design. */
  basePath: string;
  page: PageDesignView;
  canDecide: boolean;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [notQuiteFor, setNotQuiteFor] = useState<OptionView | null>(null);
  const [mixOpen, setMixOpen] = useState(Object.keys(page.mix).length > 0);
  const [mix, setMix] = useState<Record<string, OptionLabel>>(page.mix);
  const toast = useToast();
  const router = useRouter();

  const picked = page.options.find((o) => o.status === "picked" || o.status === "built");
  const canMix = page.sections.length > 0 && page.options.length > 1;

  async function pick(option: OptionView) {
    setBusy(`pick:${option.id}`);
    const res = await pickDesign(siteId, option.id);
    setBusy(null);
    if (!res.ok) {
      toast.show({ message: res.error, tone: "error" });
      return;
    }
    toast.show({ message: `You picked the ${OPTION_TITLE[option.label].toLowerCase()} version.` });
    router.refresh();
  }

  async function notQuite(reasons: string[], note: string) {
    const option = notQuiteFor;
    if (!option) return;
    setBusy(`not-quite:${option.id}`);
    const res = await sendNotQuite(siteId, option.id, reasons, note);
    setBusy(null);
    if (!res.ok) {
      toast.show({ message: res.error, tone: "error" });
      return;
    }
    setNotQuiteFor(null);
    toast.show({ message: "Thank you. We have asked the design team for a new set." });
    router.refresh();
  }

  async function sendMix() {
    setBusy("mix");
    const choices = Object.entries(mix).map(([sectionType, label]) => ({ sectionType, label }));
    const res = await saveMix(siteId, page.pageType, choices);
    setBusy(null);
    if (!res.ok) {
      toast.show({ message: res.error, tone: "error" });
      return;
    }
    toast.show({ message: "Your mix is saved. The design team will put those parts together." });
    router.refresh();
  }

  const titleId = `design-${page.pageType}-title`;

  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-4">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 id={titleId} className="text-[20px] leading-7 font-semibold">
          {page.pageName}
        </h2>
        {page.pageUrl ? (
          <a
            href={page.pageUrl}
            target="_blank"
            rel="noreferrer"
            className="touch-target inline-flex h-6 items-center gap-1.5 rounded-[8px] text-[13px] text-muted underline-offset-4 hover:text-fg hover:underline"
          >
            <ExternalLink aria-hidden className="size-4" strokeWidth={1.75} />
            Your page today
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        ) : null}
      </div>
      {page.pagePurpose ? <p className="max-w-[68ch] text-[14px] text-muted">{page.pagePurpose}</p> : null}

      {picked ? (
        <p className="flex items-start gap-2 rounded-[10px] border border-line bg-surface p-3 text-[13px]">
          <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-ok" strokeWidth={1.75} />
          <span>
            You picked the {OPTION_TITLE[picked.label].toLowerCase()} version. Builder turns it into a pull
            request with a preview, and nothing goes live until you approve it.
          </span>
        </p>
      ) : null}
      {page.askedAgain && !picked ? (
        <p className="flex items-start gap-2 rounded-[10px] border border-line bg-surface p-3 text-[13px]">
          <RefreshCw aria-hidden className="mt-0.5 size-4 shrink-0 text-warn" strokeWidth={1.75} />
          <span>
            A new set has been asked for. The versions below stay here until the new ones arrive, and you will
            get a message when they do.
          </span>
        </p>
      ) : null}

      <div className="rounded-[10px] border border-line bg-surface p-4">
        <h3 className="text-[14px] font-semibold">The plan for this page</h3>
        {page.sections.length ? (
          <ol className="mt-3 flex flex-col gap-2">
            {page.sections.map((section, i) => (
              <li key={section.sectionType} className="flex gap-3 text-[13px]">
                <span className="tabular grid size-6 shrink-0 place-items-center rounded-[8px] border border-line bg-surface-2 font-mono text-[12px] text-muted">
                  {i + 1}
                </span>
                <span className="flex min-w-0 flex-col">
                  <span className="font-medium">{section.name}</span>
                  {section.copyGoal ? <span className="text-muted">{section.copyGoal}</span> : null}
                </span>
              </li>
            ))}
          </ol>
        ) : (
          <p className="mt-2 text-[13px] text-muted">
            The running order for this page has not been recorded yet.
          </p>
        )}
      </div>

      <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {page.options.map((option) => {
          const title = OPTION_TITLE[option.label];
          const isPicked = option.status === "picked" || option.status === "built";
          return (
            <li
              key={option.id}
              className={cn(
                "flex flex-col gap-3 rounded-[10px] border bg-surface p-4",
                isPicked ? "border-accent" : "border-line",
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-[16px] font-semibold">{title}</h3>
                {isPicked ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface-2 px-2.5 py-0.5 text-[12px]">
                    <Check aria-hidden className="size-3.5 text-ok" strokeWidth={1.75} />
                    Picked
                  </span>
                ) : null}
              </div>
              <p className="text-[13px] text-muted">{option.reason}</p>
              <div className="flex gap-3">
                <Shot
                  src={option.desktopUrl}
                  alt={`The ${title.toLowerCase()} version of your ${page.pageName.toLowerCase()} page on a computer`}
                  caption="On a computer"
                />
                <Shot
                  src={option.mobileUrl}
                  alt={`The ${title.toLowerCase()} version of your ${page.pageName.toLowerCase()} page on a phone`}
                  caption="On a phone"
                  tall
                />
              </div>
              {option.hasPreview ? (
                <a
                  href={`${basePath}/design/preview/${option.id}`}
                  target="_blank"
                  rel="noreferrer"
                  className="touch-target inline-flex h-6 items-center gap-1.5 self-start rounded-[8px] text-[13px] underline-offset-4 hover:underline"
                >
                  <ExternalLink aria-hidden className="size-4 text-muted" strokeWidth={1.75} />
                  Look at the whole page
                  <span className="sr-only"> (opens in a new tab)</span>
                </a>
              ) : null}
              <div className="mt-auto flex flex-wrap gap-2 pt-1">
                {isPicked ? null : (
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={!canDecide}
                    loading={busy === `pick:${option.id}`}
                    onClick={() => pick(option)}
                  >
                    Pick this
                  </Button>
                )}
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={!canDecide || !canMix}
                  onClick={() => setMixOpen(true)}
                >
                  Mix
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={!canDecide}
                  loading={busy === `not-quite:${option.id}`}
                  onClick={() => setNotQuiteFor(option)}
                >
                  Not quite
                </Button>
              </div>
            </li>
          );
        })}
      </ul>

      {canDecide ? null : (
        <p className="text-[13px] text-muted">Only owners and admins can choose a design.</p>
      )}

      {mixOpen && canMix ? (
        <div className="rounded-[10px] border border-line bg-surface p-4">
          <h3 className="text-[14px] font-semibold">Mix the parts you like</h3>
          <p className="mt-1 max-w-[68ch] text-[13px] text-muted">
            Go down the page and pick whose version you want for each part. Leave a part blank if you do not
            mind.
          </p>
          <ul className="mt-3 flex flex-col gap-3">
            {page.sections.map((section) => (
              <li key={section.sectionType}>
                <fieldset>
                  <legend className="text-[13px] font-medium">{section.name}</legend>
                  <div className="mt-1.5 flex flex-wrap gap-2">
                    {page.options.map((option) => {
                      const on = mix[section.sectionType] === option.label;
                      return (
                        <label
                          key={option.id}
                          className={cn(
                            "touch-target inline-flex items-center gap-2 rounded-[8px] border px-3 py-2 text-[13px]",
                            on ? "border-accent bg-surface-2" : "border-line bg-surface-2",
                          )}
                        >
                          <input
                            type="radio"
                            name={`${page.pageType}-${section.sectionType}`}
                            className="size-4 accent-[var(--accent)]"
                            checked={on}
                            onChange={() =>
                              setMix((prev) => ({ ...prev, [section.sectionType]: option.label }))
                            }
                          />
                          {OPTION_TITLE[option.label]}
                        </label>
                      );
                    })}
                  </div>
                </fieldset>
              </li>
            ))}
          </ul>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <Button variant="primary" loading={busy === "mix"} onClick={sendMix}>
              Save my mix
            </Button>
            <Button variant="ghost" onClick={() => setMixOpen(false)}>
              Close
            </Button>
          </div>
        </div>
      ) : null}

      <NotQuiteDialog
        open={notQuiteFor !== null}
        optionTitle={notQuiteFor ? OPTION_TITLE[notQuiteFor.label] : ""}
        pageName={page.pageName}
        saving={busy?.startsWith("not-quite:") ?? false}
        onCancel={() => setNotQuiteFor(null)}
        onSend={notQuite}
      />
    </section>
  );
}

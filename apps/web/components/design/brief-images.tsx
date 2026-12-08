"use client";
import { useRef, useState } from "react";
import Link from "next/link";
import { ImagePlus, RefreshCw, Sparkles, Upload } from "lucide-react";
import type { PageSection, SectionBrief, SlotChoice } from "@autopilot/core";
import {
  createAssetUpload,
  finishAssetUpload,
  generateSectionImage,
} from "@/app/(app)/[org]/sites/[siteId]/design/brief-actions";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";
import {
  formatBytes,
  slotChoiceFor,
  slotSpec,
  slotsOf,
  type AssetView,
  type ImageKeyAccess,
} from "./brief-state";

/**
 * The pictures for one band. One slot per picture the layout expects, and four ways to fill it:
 * send one up from this device, take one the crawler already found on the site, make one with the
 * site's own key, or leave what is there.
 *
 * Where every picture came from is kept with it, so a made one is never mistaken for a photograph of
 * the client's own work.
 */

const SOURCE_LABEL: Record<AssetView["source"], string> = {
  existing: "Already on your site",
  uploaded: "You sent this up",
  generated: "Made by us, not a photograph",
};

const INPUT =
  "w-full rounded-[8px] border border-line bg-surface-2 px-3 py-2 text-[16px] placeholder:text-muted focus:border-line-strong md:text-[14px]";

async function measure(file: File): Promise<{ width: number | null; height: number | null }> {
  try {
    const bitmap = await createImageBitmap(file);
    const size = { width: bitmap.width, height: bitmap.height };
    bitmap.close();
    return size;
  } catch {
    return { width: null, height: null };
  }
}

function AssetTile({
  asset,
  selected,
  onPick,
  disabled,
}: {
  asset: AssetView;
  selected: boolean;
  onPick: () => void;
  disabled: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onPick}
      disabled={disabled}
      aria-pressed={selected}
      className={cn(
        "flex flex-col gap-1 rounded-[8px] border p-1 text-left disabled:cursor-not-allowed disabled:opacity-60",
        selected ? "border-accent bg-surface-2" : "border-line hover:border-line-strong",
      )}
    >
      {asset.url ? (
        <img
          src={asset.url}
          alt={asset.alt || "A picture from your library"}
          loading="lazy"
          className="h-20 w-full rounded-[5px] object-cover"
        />
      ) : (
        <span className="flex h-20 w-full items-center justify-center rounded-[5px] border border-line bg-surface-2 text-[11px] text-muted">
          No preview
        </span>
      )}
      <span className="px-1 text-[11px] leading-4 text-muted">{SOURCE_LABEL[asset.source]}</span>
    </button>
  );
}

export function BriefImages({
  siteId,
  path,
  section,
  brief,
  assets,
  imageKey,
  canEdit,
  request,
  onChoose,
  onNewAsset,
}: {
  siteId: string;
  path: string;
  section: PageSection;
  brief: SectionBrief;
  assets: AssetView[];
  imageKey: ImageKeyAccess;
  canEdit: boolean;
  request: string;
  onChoose: (choice: SlotChoice) => void;
  onNewAsset: (asset: AssetView) => void;
}) {
  const [openSlot, setOpenSlot] = useState<number | null>(null);
  const [busySlot, setBusySlot] = useState<number | null>(null);
  const [making, setMaking] = useState<number | null>(null);
  const [prompt, setPrompt] = useState(request);
  const [attempts, setAttempts] = useState(0);
  const fileInputs = useRef(new Map<number, HTMLInputElement | null>());
  const toast = useToast();

  const slots = slotsOf(section);
  if (!slots.length)
    return (
      <div className="flex flex-col gap-1">
        <h4 className="text-[14px] font-semibold">Pictures</h4>
        <p className="text-[13px] text-muted">
          This part of the page has no picture in it, so there is nothing to choose here.
        </p>
      </div>
    );

  async function upload(slot: number, file: File) {
    setBusySlot(slot);
    const started = await createAssetUpload(siteId, file.type, file.size);
    if (!started.ok) {
      setBusySlot(null);
      toast.show({ message: started.error, tone: "error" });
      return;
    }
    const { storagePath, token } = started.data;
    const { error } = await supabaseBrowser()
      .storage.from("design")
      .uploadToSignedUrl(storagePath, token, file);
    if (error) {
      setBusySlot(null);
      toast.show({ message: "That picture did not reach us. Try again.", tone: "error" });
      return;
    }
    const size = await measure(file);
    const saved = await finishAssetUpload(siteId, storagePath, {
      alt: file.name.replace(/\.[a-z0-9]+$/i, "").slice(0, 120),
      width: size.width,
      height: size.height,
      bytes: file.size,
    });
    setBusySlot(null);
    if (!saved.ok) {
      toast.show({ message: saved.error, tone: "error" });
      return;
    }
    onNewAsset(saved.data);
    onChoose({ slot, source: "uploaded", assetId: saved.data.id });
  }

  async function generate(slot: number) {
    const spec = slotSpec(section, slot);
    const attempt = attempts + 1;
    setAttempts(attempt);
    setMaking(slot);
    const made = await generateSectionImage(siteId, {
      path,
      sectionName: section.name,
      sectionText: section.text.slice(0, 400),
      request: prompt,
      width: spec.width,
      height: spec.height,
      variation: attempt,
    });
    setMaking(null);
    if (!made.ok) {
      toast.show({ message: made.error, tone: "error" });
      return;
    }
    onNewAsset(made.data);
    onChoose({ slot, source: "generated", assetId: made.data.id });
    toast.show({ message: "Made and saved to your library, labelled as made by us." });
  }

  return (
    <div className="flex flex-col gap-3">
      <h4 className="text-[14px] font-semibold">Pictures in this part</h4>
      <div className="flex flex-col gap-3">
        {slots.map((slot) => {
          const spec = slotSpec(section, slot);
          const choice = slotChoiceFor(brief, slot);
          const chosen = choice?.assetId ? assets.find((a) => a.id === choice.assetId) : null;
          const here = section.images[slot];
          const open = openSlot === slot;

          return (
            <div key={slot} className="rounded-[10px] border border-line bg-surface-2 p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex flex-col gap-0.5">
                  <p className="text-[13px] font-medium">
                    Picture {slot + 1} of {slots.length}
                  </p>
                  <p className="text-[12px] text-muted">
                    Shape {spec.ratioLabel}, shown at about {spec.width} by {spec.height}.{" "}
                    {spec.from === "page"
                      ? "Measured from the picture in this place today."
                      : "Our usual size, because there is no picture here to measure."}
                  </p>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={!canEdit}
                  onClick={() => setOpenSlot(open ? null : slot)}
                >
                  {open ? "Done with this one" : "Choose a picture"}
                </Button>
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-3">
                {chosen?.url ? (
                  <img
                    src={chosen.url}
                    alt={chosen.alt || "The picture you chose"}
                    className="h-20 w-32 rounded-[6px] object-cover"
                  />
                ) : here?.src ? (
                  <img
                    src={here.src}
                    alt={here.alt || "The picture in this place today"}
                    className="h-20 w-32 rounded-[6px] object-cover"
                  />
                ) : (
                  <span className="flex h-20 w-32 items-center justify-center rounded-[6px] border border-dashed border-line text-[11px] text-muted">
                    Nothing chosen
                  </span>
                )}
                <p className="text-[12px] text-muted">
                  {chosen
                    ? `${SOURCE_LABEL[chosen.source]}. ${chosen.bytes ? formatBytes(chosen.bytes) : "Size unknown"}.`
                    : choice?.source === "keep"
                      ? "Keeping what is there now."
                      : here?.src
                        ? `What is there now, ${here.bytes ? formatBytes(here.bytes) : "size unknown"}.`
                        : "This slot is empty on your page today."}
                </p>
              </div>

              {open ? (
                <div className="mt-3 flex flex-col gap-3 border-t border-line pt-3">
                  <div className="flex flex-wrap gap-2">
                    <input
                      ref={(el) => {
                        fileInputs.current.set(slot, el);
                      }}
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/avif,image/gif"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = "";
                        if (file) void upload(slot, file);
                      }}
                    />
                    <Button
                      variant="secondary"
                      size="sm"
                      loading={busySlot === slot}
                      disabled={!canEdit}
                      onClick={() => fileInputs.current.get(slot)?.click()}
                    >
                      <Upload aria-hidden className="size-4" strokeWidth={1.75} />
                      Send one up
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={!canEdit}
                      onClick={() => onChoose({ slot, source: "keep", assetId: null })}
                    >
                      <ImagePlus aria-hidden className="size-4" strokeWidth={1.75} />
                      Keep what is there
                    </Button>
                    {imageKey.saved ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        loading={making === slot}
                        disabled={!canEdit}
                        onClick={() => void generate(slot)}
                      >
                        {attempts ? (
                          <RefreshCw aria-hidden className="size-4" strokeWidth={1.75} />
                        ) : (
                          <Sparkles aria-hidden className="size-4" strokeWidth={1.75} />
                        )}
                        {attempts ? "Make another one" : "Make one for me"}
                      </Button>
                    ) : (
                      <Button variant="secondary" size="sm" disabled>
                        <Sparkles aria-hidden className="size-4" strokeWidth={1.75} />
                        Make one for me
                      </Button>
                    )}
                  </div>

                  {imageKey.saved ? (
                    <label className="flex flex-col gap-1">
                      <span className="text-[12px] text-muted">
                        What should the made picture show? We never put a recognisable face in one unless you
                        ask for it here.
                      </span>
                      <input
                        value={prompt}
                        onChange={(e) => setPrompt(e.target.value)}
                        disabled={!canEdit}
                        className={INPUT}
                        placeholder="For example: a wide shot of a finished room in daylight"
                      />
                    </label>
                  ) : (
                    <p className="text-[12px] text-muted">
                      {imageKey.reason}{" "}
                      <Link href={imageKey.href} prefetch={false} className="underline hover:text-fg">
                        Paste a key
                      </Link>
                      . The other three ways to fill this slot still work.
                    </p>
                  )}

                  <div className="flex flex-col gap-2">
                    <p className="text-[12px] text-muted">
                      {assets.length
                        ? "Pictures we already have for this site. Anything you send up or we make is kept here and can be used on any page."
                        : "There are no pictures in your library yet. Send one up, or make one."}
                    </p>
                    {assets.length ? (
                      <div className="grid max-h-64 grid-cols-3 gap-2 overflow-y-auto sm:grid-cols-5">
                        {assets.map((asset) => (
                          <AssetTile
                            key={asset.id}
                            asset={asset}
                            selected={choice?.assetId === asset.id}
                            disabled={!canEdit}
                            onPick={() => onChoose({ slot, source: asset.source, assetId: asset.id })}
                          />
                        ))}
                      </div>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}

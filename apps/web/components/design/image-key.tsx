"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check } from "lucide-react";
import { clearImageKey, saveImageKey } from "@/app/(app)/[org]/sites/[siteId]/design/actions";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import type { ImageKeyState } from "./load";

const INPUT =
  "h-11 w-full rounded-[8px] border border-line bg-surface-2 px-3 text-[16px] placeholder:text-muted focus:border-line-strong md:h-9 md:text-[14px]";

/**
 * The site owner's own image generation key. It goes straight into the vault, so once it is saved
 * the page can only show the last four characters, never the key.
 */
export function ImageKey({
  org,
  siteId,
  state,
  canEdit,
}: {
  org: string;
  siteId: string;
  state: ImageKeyState;
  canEdit: boolean;
}) {
  const [value, setValue] = useState("");
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const router = useRouter();

  const showForm = !state.saved || editing;

  async function save() {
    setBusy(true);
    const res = await saveImageKey(org, siteId, value);
    setBusy(false);
    if (!res.ok) {
      toast.show({ message: res.error, tone: "error" });
      return;
    }
    setValue("");
    setEditing(false);
    toast.show({ message: "Your key is saved in the vault. It never comes back to this page." });
    router.refresh();
  }

  async function remove() {
    setBusy(true);
    const res = await clearImageKey(org, siteId);
    setBusy(false);
    if (!res.ok) {
      toast.show({ message: res.error, tone: "error" });
      return;
    }
    setValue("");
    setEditing(false);
    toast.show({ message: "Your key is removed. No more pictures will be generated." });
    router.refresh();
  }

  return (
    <section aria-labelledby="image-key-title" className="rounded-[10px] border border-line bg-surface p-4">
      <h2 id="image-key-title" className="text-[16px] font-semibold">
        Pictures for your pages
      </h2>
      <p className="mt-1 max-w-[68ch] text-[14px] text-muted">
        Your own key pays for the pictures, so they stay yours and we never put them on someone
        else{"'"}s account.
      </p>

      <div className="mt-4 flex max-w-[520px] flex-col gap-2">
        <label htmlFor="image-gen-key" className="text-[13px] font-semibold">
          Image Generation API Key (Gemini)
        </label>
        <p id="image-gen-key-help" className="text-[13px] text-muted">
          This key lets the design team generate pictures for a page. Until it is set, no pictures are
          generated. Get one free from Google AI Studio at aistudio.google.com, under Get API key.
        </p>

        {showForm ? (
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <input
              id="image-gen-key"
              name="image-gen-key"
              type="password"
              autoComplete="off"
              spellCheck={false}
              disabled={!canEdit || busy}
              value={value}
              aria-describedby="image-gen-key-help"
              placeholder="Paste your key here"
              className={INPUT}
              onChange={(e) => setValue(e.target.value)}
            />
            <div className="flex items-center gap-2">
              <Button
                variant="primary"
                loading={busy}
                disabled={!canEdit || !value.trim()}
                onClick={save}
              >
                Save key
              </Button>
              {state.saved ? (
                <Button
                  variant="secondary"
                  disabled={busy}
                  onClick={() => {
                    setEditing(false);
                    setValue("");
                  }}
                >
                  Cancel
                </Button>
              ) : null}
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <p className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface-2 px-2.5 py-1 text-[13px]">
              <Check aria-hidden className="size-4 text-ok" strokeWidth={1.75} />
              {state.last4 ? `Saved, ending ${state.last4}` : "Saved"}
            </p>
            <Button variant="secondary" disabled={!canEdit || busy} onClick={() => setEditing(true)}>
              Replace
            </Button>
            <Button variant="secondary" loading={busy} disabled={!canEdit} onClick={remove}>
              Remove
            </Button>
          </div>
        )}

        <p className="text-[13px] text-muted">
          {canEdit
            ? "The key is stored in our vault. It is never shown again, not even to you."
            : "Only owners and admins can change this key."}
        </p>
      </div>
    </section>
  );
}

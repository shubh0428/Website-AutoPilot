"use client";
import { createContext, useCallback, useContext, useRef, useState } from "react";
import { X } from "lucide-react";
import { cn } from "./ui/cn";

interface ToastItem {
  id: number;
  message: string;
  tone?: "default" | "error";
  undo?: () => void;
}

const Ctx = createContext<{ show: (t: Omit<ToastItem, "id">) => void } | null>(null);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const id = useRef(0);
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());

  const dismiss = useCallback((tid: number) => {
    setItems((xs) => xs.filter((x) => x.id !== tid));
    clearTimeout(timers.current.get(tid));
    timers.current.delete(tid);
  }, []);

  const arm = useCallback(
    (tid: number) =>
      timers.current.set(
        tid,
        setTimeout(() => dismiss(tid), 6000),
      ),
    [dismiss],
  );

  const show = useCallback(
    (t: Omit<ToastItem, "id">) => {
      const tid = ++id.current;
      setItems((xs) => [...xs.slice(-2), { ...t, id: tid }]);
      arm(tid);
    },
    [arm],
  );

  return (
    <Ctx.Provider value={{ show }}>
      {children}
      <ol
        aria-live="polite"
        className="fixed right-4 bottom-4 z-50 flex w-[min(380px,calc(100vw-2rem))] flex-col gap-2"
      >
        {items.map((t) => (
          <li
            key={t.id}
            role={t.tone === "error" ? "alert" : "status"}
            onMouseEnter={() => clearTimeout(timers.current.get(t.id))}
            onMouseLeave={() => arm(t.id)}
            className={cn(
              "flex items-start gap-3 rounded-[10px] border bg-surface-2 p-3 text-[13px] shadow-[var(--shadow-pop)]",
              t.tone === "error" ? "border-bad/60" : "border-line",
            )}
          >
            <p className="flex-1 pt-0.5">{t.message}</p>
            {t.undo ? (
              <button
                type="button"
                className="touch-target rounded-[8px] px-2 py-0.5 font-medium text-accent hover:bg-surface"
                onClick={() => {
                  t.undo?.();
                  dismiss(t.id);
                }}
              >
                Undo
              </button>
            ) : null}
            <button
              type="button"
              aria-label="Dismiss"
              className="touch-target grid size-6 place-items-center rounded-[8px] text-muted hover:text-fg"
              onClick={() => dismiss(t.id)}
            >
              <X aria-hidden className="size-4" />
            </button>
          </li>
        ))}
      </ol>
    </Ctx.Provider>
  );
}

export function useToast() {
  const c = useContext(Ctx);
  if (!c) throw new Error("useToast needs ToastProvider");
  return c;
}

import { ChevronRight, FileCode2 } from "lucide-react";
import { cn } from "./ui/cn";

export interface DiffFile {
  path: string;
  additions: number;
  deletions: number;
  /** Unified diff text for this file (hunks only or with headers). */
  patch?: string;
}

export interface DiffViewerProps {
  files: DiffFile[];
  /** Render the unified patch under each file that has one. Default true. */
  showPatches?: boolean;
  /** Open every patch on first render. Default false. */
  defaultOpen?: boolean;
  className?: string;
}

const BLOCKS = 5;

/** Five block bar in the style of a code review tool: green for added share, red for removed share. */
function ChangeBar({ additions, deletions }: { additions: number; deletions: number }) {
  const total = additions + deletions;
  const add = total ? Math.round((additions / total) * BLOCKS) : 0;
  const del = total ? Math.min(BLOCKS - add, Math.round((deletions / total) * BLOCKS)) : 0;
  return (
    <span aria-hidden className="flex gap-0.5">
      {Array.from({ length: BLOCKS }, (_, i) => (
        <span
          key={i}
          className={cn(
            "size-2 rounded-[2px]",
            i < add ? "bg-ok" : i < add + del ? "bg-bad" : "bg-line-strong",
          )}
        />
      ))}
    </span>
  );
}

function Patch({ patch }: { patch: string }) {
  const lines = patch.replace(/\n$/, "").split("\n");
  return (
    <pre className="overflow-x-auto border-t border-line bg-bg py-2 font-mono text-[12px] leading-5">
      <code className="block min-w-max">
        {lines.map((line, i) => {
          const hunk = line.startsWith("@@");
          const meta = /^(diff |index |--- |\+\+\+ )/.test(line);
          const add = !meta && line.startsWith("+");
          const del = !meta && line.startsWith("-");
          return (
            <span
              key={i}
              className={cn(
                "flex px-3",
                add && "bg-ok/10",
                del && "bg-bad/10",
                (hunk || meta) && "text-muted",
              )}
            >
              <span
                aria-hidden
                className={cn("w-4 shrink-0 select-none", add && "text-ok", del && "text-bad")}
              >
                {add ? "+" : del ? "-" : " "}
              </span>
              <span className="sr-only">{add ? "Added: " : del ? "Removed: " : ""}</span>
              <span className="whitespace-pre">{add || del ? line.slice(1) : line}</span>
            </span>
          );
        })}
      </code>
    </pre>
  );
}

/** List of changed files with additions and deletions, and optional unified patches. Works on server and client. */
export function DiffViewer({ files, showPatches = true, defaultOpen = false, className }: DiffViewerProps) {
  if (!files.length) {
    return <p className={cn("text-[13px] text-muted", className)}>No file changes recorded for this fix.</p>;
  }
  const additions = files.reduce((s, f) => s + f.additions, 0);
  const deletions = files.reduce((s, f) => s + f.deletions, 0);
  return (
    <div className={cn("overflow-hidden rounded-[8px] border border-line", className)}>
      <p className="flex items-center gap-3 border-b border-line px-3 py-2 text-[13px]">
        <span>
          {files.length} {files.length === 1 ? "file" : "files"} changed
        </span>
        <span className="tabular ml-auto font-mono text-[12px]">
          <span className="text-ok">+{additions}</span> <span className="text-bad">-{deletions}</span>
        </span>
      </p>
      <ul className="divide-y divide-line">
        {files.map((f) => {
          const row = (
            <>
              <FileCode2 aria-hidden className="size-4 shrink-0 text-muted" strokeWidth={1.75} />
              <span className="min-w-0 flex-1 truncate font-mono text-[12px]" title={f.path}>
                {f.path}
              </span>
              <span className="tabular shrink-0 font-mono text-[12px]">
                <span className="text-ok">+{f.additions}</span>{" "}
                <span className="text-bad">-{f.deletions}</span>
                <span className="sr-only">
                  {" "}
                  ({f.additions} lines added, {f.deletions} removed)
                </span>
              </span>
              <ChangeBar additions={f.additions} deletions={f.deletions} />
            </>
          );
          if (!showPatches || !f.patch) {
            return (
              <li key={f.path} className="flex items-center gap-2 px-3 py-2">
                <span aria-hidden className="w-4 shrink-0" />
                {row}
              </li>
            );
          }
          return (
            <li key={f.path}>
              <details open={defaultOpen} className="group">
                <summary className="touch-target flex cursor-pointer list-none items-center gap-2 px-3 py-2 hover:bg-surface-2 [&::-webkit-details-marker]:hidden">
                  <ChevronRight
                    aria-hidden
                    className="size-4 shrink-0 text-muted transition-transform duration-150 group-open:rotate-90"
                    strokeWidth={1.75}
                  />
                  {row}
                </summary>
                <Patch patch={f.patch} />
              </details>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

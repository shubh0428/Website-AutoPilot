import type { AgentName } from "@autopilot/core";

// One monoline glyph per agent, 24 px grid, same stroke weight as Lucide (DESIGN.md).
const GLYPHS: Record<AgentName, React.ReactNode> = {
  Conductor: (
    <>
      <circle cx="12" cy="12" r="2.5" />
      <path d="M12 3.5v5M12 15.5v5M4.5 7.5l5.3 3M19.5 7.5l-5.3 3M4.5 16.5l5.3-3M19.5 16.5l-5.3-3" />
    </>
  ),
  Strategist: (
    <>
      <path d="M4 20h16M6.5 20l1.8-8h7.4l1.8 8" />
      <path d="M8.3 12L7 5.5l5 3 5-3-1.3 6.5" />
    </>
  ),
  Scout: (
    <>
      <circle cx="10.5" cy="10.5" r="6" />
      <path d="M20 20l-5-5" />
      <path d="M8 10.5h5" />
    </>
  ),
  Lens: (
    <>
      <path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12z" />
      <circle cx="12" cy="12" r="2.6" />
    </>
  ),
  Oracle: (
    <>
      <path d="M4 5h16v11H10l-6 4z" />
      <path d="M12 8v5M9.5 10.5h5" />
    </>
  ),
  Rival: (
    <>
      <circle cx="9" cy="12" r="5.5" />
      <circle cx="15" cy="12" r="5.5" />
    </>
  ),
  Radar: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <circle cx="12" cy="12" r="4.5" />
      <path d="M12 12l6-6" />
    </>
  ),
  Doctor: (
    <>
      <path d="M3 12h4l2.2-5 4.6 10 2.2-5h5" />
    </>
  ),
  Ledger: (
    <>
      <rect x="4" y="4" width="16" height="16" rx="2" />
      <path d="M4 9.5h16M4 14.5h16M10 4v16" />
    </>
  ),
  Gatekeeper: (
    <>
      <path d="M12 3l7 3v6c0 4.4-3 7.6-7 9-4-1.4-7-4.6-7-9V6z" />
      <path d="M9 12l2 2 4-4" />
    </>
  ),
  Renderer: (
    <>
      <path d="M8 7l-5 5 5 5M16 7l5 5-5 5" />
      <path d="M13.5 5l-3 14" />
    </>
  ),
  Marker: (
    <>
      <path d="M3.5 12V4h8l9 9-8 8z" />
      <circle cx="8" cy="8.5" r="1.3" />
    </>
  ),
  Cartographer: (
    <>
      <path d="M3 6.5l6-2.5 6 2.5 6-2.5v13.5l-6 2.5-6-2.5-6 2.5z" />
      <path d="M9 4v13.5M15 6.5V20" />
    </>
  ),
  Architect: (
    <>
      <path d="M4 20V10l8-6 8 6v10z" />
      <path d="M10 20v-6h4v6" />
    </>
  ),
  Scribe: (
    <>
      <path d="M4 20l4.5-1L19 8.5 15.5 5 5 15.5z" />
      <path d="M13.5 7l3.5 3.5" />
    </>
  ),
  Polyglot: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3c3.2 3.2 3.2 14.8 0 18M12 3c-3.2 3.2-3.2 14.8 0 18" />
    </>
  ),
  Sprinter: (
    <>
      <path d="M13 2.5L5 13h6l-1 8.5 8-10.5h-6z" />
    </>
  ),
  Imagesmith: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <circle cx="8.5" cy="10" r="1.6" />
      <path d="M3 16.5l4.5-4 3.5 3 4-5 6 6" />
    </>
  ),
  Lantern: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" />
    </>
  ),
  Herald: (
    <>
      <path d="M3.5 10v4h4l7.5 5V5l-7.5 5z" />
      <path d="M18.5 9a4 4 0 010 6" />
    </>
  ),
  Judge: (
    <>
      <path d="M12 4v16M7 20h10M5 8h14" />
      <path d="M5 8l-2.5 5.5h5zM19 8l-2.5 5.5h5z" />
    </>
  ),
  Courier: (
    <>
      <path d="M21 3L3 10.5l7 2.5 2.5 7z" />
      <path d="M10 13L21 3" />
    </>
  ),
  Sentinel: (
    <>
      <path d="M12 3v3M7.5 21l1.8-12h5.4l1.8 12" />
      <path d="M8.5 15h7M6 9h12" />
    </>
  ),
  // The Design Studio team.
  Muse: (
    <>
      <circle cx="8.5" cy="8.5" r="4.5" />
      <path d="M12 12.5l7.5 7.5M14.5 7.5h5M17 5v5" />
    </>
  ),
  Wayfinder: (
    <>
      <path d="M12 3l9 18-9-4-9 4z" />
      <path d="M12 7v6" />
    </>
  ),
  Composer: (
    <>
      <path d="M3.5 4.5h17v15h-17z" />
      <path d="M3.5 9.5h17M9 9.5v10" />
    </>
  ),
  Animator: (
    <>
      <path d="M3 17c4-10 14-10 18 0" />
      <circle cx="6" cy="14" r="1.6" />
      <circle cx="18" cy="14" r="1.6" />
    </>
  ),
  Critic: (
    <>
      <path d="M12 3.5l2.6 5.6 6 .7-4.5 4.2 1.2 6-5.3-3-5.3 3 1.2-6-4.5-4.2 6-.7z" />
    </>
  ),
  Guard: (
    <>
      <path d="M12 3l7.5 3v6c0 4.5-3 7.5-7.5 9-4.5-1.5-7.5-4.5-7.5-9V6z" />
      <path d="M9 12l2.2 2.2L15.5 10" />
    </>
  ),
  Builder: (
    <>
      <path d="M13.5 4.5l6 6-9 9H4.5v-6z" />
      <path d="M11 7l6 6" />
    </>
  ),
};

export function AgentGlyph({
  name,
  className,
  size = 20,
}: {
  name: AgentName;
  className?: string;
  size?: number;
}) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      {GLYPHS[name]}
    </svg>
  );
}

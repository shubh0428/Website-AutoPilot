import { AGENTS, LAYERS, LAYER_BY_ID } from "@autopilot/core/agents";
import { AgentGlyph } from "@/components/agent-glyph";

const layerColor = (id: string) => `var(--layer-${id})`;

/**
 * Meet the 22 agents. First a card arc carousel ([data-fx="arc"]: a sideways scroller that becomes a scroll
 * driven arc on wide screens), then one sticky card per layer that stacks as you scroll.
 */
export function AgentsShowcase() {
  return (
    <section id="agents" aria-labelledby="agents-heading" className="flex flex-col">
      <div data-fx="arc" className="flex min-h-dvh flex-col justify-center gap-10 py-24 md:py-16">
        <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-4 px-5">
          <h2 id="agents-heading" className="font-display text-[32px] leading-[1.1] md:text-[48px]">
            Meet the 22 agents
          </h2>
          <p className="max-w-[56ch] text-[16px] text-muted">
            Each one has a single job, from finding pages to writing headings to rolling back a bad change.
            You can watch all of them work, live, on the Agent Floor.
          </p>
        </div>
        <div
          data-arc-scroller
          role="region"
          aria-label="All 22 agents, scroll sideways"
          tabIndex={0}
          className="snap-x snap-mandatory overflow-x-auto pb-6 [scrollbar-width:thin]"
        >
          <ul
            data-arc-track
            className="relative flex w-max gap-4 px-5 pt-2 pb-10 md:px-[max(20px,calc(50%-600px))]"
          >
            {AGENTS.map((a) => (
              <li
                key={a.name}
                data-arc-card
                className="flex w-[240px] shrink-0 snap-start flex-col gap-3 rounded-[10px] border border-line bg-surface p-4"
                style={{ borderTopColor: layerColor(a.layer), borderTopWidth: 2 }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="grid size-9 place-items-center rounded-[8px] bg-surface-2 text-fg">
                    <AgentGlyph name={a.name} />
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-[12px] text-muted">
                    <span
                      aria-hidden
                      className="size-1.5 rounded-full"
                      style={{ background: layerColor(a.layer) }}
                    />
                    {LAYER_BY_ID[a.layer].label}
                  </span>
                </div>
                <div>
                  <h3 className="text-[16px] font-semibold">{a.name}</h3>
                  <p className="text-[13px] text-muted">{a.subtitle}</p>
                </div>
                <p className="text-[14px] leading-[1.45]">{a.job}</p>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-8 px-5 pb-24">
        <div className="flex max-w-[56ch] flex-col gap-3">
          <h2 className="text-[24px] leading-[1.2] font-semibold">Six layers, one team</h2>
          <p className="text-[16px] text-muted">
            The agents work in layers. Each layer hands its work to the next, and nothing reaches your live
            site without passing the last one.
          </p>
        </div>
        <ol data-fx="stack" className="flex flex-col gap-6">
          {LAYERS.map((layer, i) => {
            const members = AGENTS.filter((a) => a.layer === layer.id);
            return (
              <li
                key={layer.id}
                data-stack-card
                className="grid origin-top gap-6 rounded-[10px] border border-line bg-surface p-5 motion-safe:sticky motion-safe:top-[calc(24px+var(--i)*16px)] md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] md:p-8"
                style={
                  { borderTopColor: layerColor(layer.id), borderTopWidth: 2, "--i": i } as React.CSSProperties
                }
              >
                <div className="flex flex-col gap-2">
                  <p className="tabular font-mono text-[13px] text-muted">
                    Layer {i + 1} of {LAYERS.length}
                  </p>
                  <h3 className="text-[24px] leading-[1.2] font-semibold">{layer.label}</h3>
                  <p className="text-[16px] text-muted">{layer.purpose}.</p>
                </div>
                <ul className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
                  {members.map((a) => (
                    <li key={a.name} className="flex items-start gap-2">
                      <AgentGlyph name={a.name} size={16} className="mt-0.5 shrink-0 text-muted" />
                      <span className="flex flex-col">
                        <span className="text-[14px] font-medium">{a.name}</span>
                        <span className="text-[13px] text-muted">{a.subtitle}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              </li>
            );
          })}
        </ol>
      </div>
    </section>
  );
}

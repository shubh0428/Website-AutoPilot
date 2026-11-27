// Demo graph (P0 acceptance): moves cards through queued, working and done so the Realtime
// round trip is visible on the Agent Floor. Conductor plans, Scout and Doctor work, Conductor wraps up.
import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import type { JobContext } from "../runtime/context";
import { sleep } from "../runtime/sleep";
import { env } from "../env";

const State = Annotation.Root({
  steps: Annotation<string[]>({ reducer: (a, b) => a.concat(b), default: () => [] }),
});

export async function demoGraph(ctx: JobContext): Promise<Record<string, unknown>> {
  const e = ctx.emitter;
  if (!e) throw new Error("demo job needs a site");
  const step = env.demoStepMs;
  const signal = ctx.signal;

  const graph = new StateGraph(State)
    .addNode("plan", async () => {
      await e.status("Conductor", "thinking", "Planning the test job");
      await sleep(step, signal);
      await e.status("Conductor", "working", "Handing the test job to Scout", { progress: 0.2 });
      await e.handoff("Conductor", "Scout", "Conductor handed the test job to Scout");
      return { steps: ["plan"] };
    })
    .addNode("scout", async () => {
      await e.status("Scout", "working", "Looking at 3 sample pages", { progress: 0 });
      for (let i = 1; i <= 3; i++) {
        await sleep(step, signal);
        await e.emit("Scout", "thought_summary", `Read sample page ${i} of 3`, {
          progress: i / 3,
          state: "working",
        });
      }
      await e.status("Scout", "idle", "Done: 3 sample pages read", { payload: { phase: "done" } });
      await e.handoff("Scout", "Doctor", "Scout handed 3 pages to Doctor");
      return { steps: ["scout"] };
    })
    .addNode("doctor", async () => {
      await e.status("Doctor", "working", "Checking the sample pages against the problem library", {
        progress: 0.5,
      });
      await sleep(step, signal);
      await e.emit("Doctor", "finding", "Test finding: this is a demo, nothing on your site changed", {
        payload: { demo: true },
        foundDelta: 1,
      });
      await e.status("Doctor", "idle", "Done: 1 test finding", { payload: { phase: "done" } });
      return { steps: ["doctor"] };
    })
    .addNode("finish", async () => {
      await e.status("Conductor", "working", "Wrapping up the test job", { progress: 0.9 });
      await sleep(step / 2, signal);
      await e.status("Conductor", "idle", "Done: test job finished", { payload: { phase: "done" } });
      return { steps: ["finish"] };
    })
    .addEdge(START, "plan")
    .addEdge("plan", "scout")
    .addEdge("scout", "doctor")
    .addEdge("doctor", "finish")
    .addEdge("finish", END)
    .compile();

  const result = await graph.invoke({ steps: [] }, { signal });
  return { steps: result.steps };
}

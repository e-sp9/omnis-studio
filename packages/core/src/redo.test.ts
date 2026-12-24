import { it, expect } from "vitest";
import { defaults, initialSync, sync, pending } from "./index";

it("replays a slider gesture and invalidates the future after a different edit", () => {
  let state = initialSync(defaults(), "batch");
  for (const gain of [1100, 1250]) {
    const draft = defaults();
    draft.pointer.gain = gain;
    state = sync(state, { type: "edit", group: "drag1", draft });
  }
  const previous = sync(state, { type: "undo" });
  expect(pending(previous)).toHaveLength(0);
  const next = sync(previous, { type: "redo" });
  expect(next.draft.pointer.gain).toBe(1250);
  expect(next.undo).toHaveLength(1);
  const draft = defaults();
  draft.mode = "Windows";
  const branch = sync(previous, { type: "edit", draft });
  expect(sync(branch, { type: "redo" })).toBe(branch);
});
it("queues redo against the last live write, even while undo is in flight", () => {
  const state = sync(initialSync(defaults()), { type: "attach", device: defaults() });
  const draft = defaults();
  draft.mode = "Windows";
  const first = sync(state, { type: "edit", draft });
  const undo = sync(sync(first, { type: "written", id: first.writing!.id, at: 1 }), { type: "undo" });
  const redo = sync(undo, { type: "redo" });
  expect(sync(redo, { type: "written", id: undo.writing!.id, at: 2 }).writing?.target.mode).toBe("Windows");
});

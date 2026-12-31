import { cut, defaults, diff, initialSync, pending, sync, unitKey, writesLive, type Settings, type SyncEvent, type SyncState } from "./index";

// Test helper, not part of the package's exports. A random sequence of 40
// events against a simulated keyboard, checked after every step. Returns the
// first broken rule, or null. `check` adds rules for a quiet, attached state.
function rng(seed: number) {
  return () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
}
export function randomRun(seed: number, check: (s: SyncState, where: string) => string | null = () => null) {
  const r = rng(seed);
  const pick = <T,>(a: readonly T[]) => a[Math.floor(r() * a.length)];
  const D = defaults();
  const vals = ["Esc", "Tab", "Del"];
  let kb: Settings = structuredClone(D);
  let s = sync(initialSync(D, "live"), { type: "attach", device: kb });
  const log: string[] = [];
  for (let step = 0; step < 40; step++) {
    const prev = s;
    const roll = r();
    let e: SyncEvent | null = null;
    let name = "";
    if (roll < 0.3) {
      const d = structuredClone(s.draft);
      const id = Math.floor(r() * 4);
      d.layers[0][id].tap = r() < 0.35 ? D.layers[0][id].tap : pick(vals);
      e = { type: "edit", draft: d };
      name = "edit";
    } else if (roll < 0.36) {
      const d = structuredClone(s.draft);
      for (const id of [0, 1, 2]) d.layers[0][id].tap = pick([...vals, D.layers[0][id].tap]);
      e = { type: "edit", draft: d, bulk: true };
      name = "bulk";
    } else if (roll < 0.39) [e, name] = [{ type: "edit", draft: structuredClone(D), bulk: true }, "defaults"];
    else if (roll < 0.45) [e, name] = [{ type: "undo" }, "undo"];
    else if (roll < 0.49) [e, name] = [{ type: "discard" }, "discard"];
    else if (roll < 0.53) [e, name] = [{ type: "mode", mode: s.mode === "live" ? "batch" : "live" }, "mode"];
    else if (roll < 0.58) [e, name] = [{ type: "commit" }, "commit"];
    else if (roll < 0.8 && s.writing) {
      if (r() < 0.7) {
        kb = s.writing.target;
        [e, name] = [{ type: "written", id: s.writing.id, at: step }, "written"];
      } else {
        // It may have arrived all the same
        if (r() < 0.5) kb = s.writing.target;
        [e, name] = [{ type: "failed", id: s.writing.id, reason: "x" }, "failed"];
      }
    } else if (roll < 0.84 && s.attached) [e, name] = [{ type: "detach" }, "detach"];
    else if (roll < 0.9 && !s.attached) [e, name] = [{ type: "attach", device: kb }, "attach"];
    else if (roll < 0.93) {
      // A reload, at any moment of a write: the saved edits come back, then the
      // keyboard is attached
      if (s.writing && r() < 0.5) kb = s.writing.target;
      s = sync(s, { type: "restore", origin: s.device, draft: s.draft, ...cut(s) });
      [e, name] = [{ type: "attach", device: kb }, "reload"];
    } else continue;
    s = sync(s, e);
    log.push(name);
    const where = `seed ${seed} step ${step} [${log.join(",")}]`;
    const started = s.writing && s.writing !== prev.writing;
    if (s.attached && !s.tried && diff(s.device, kb).length) return `${where}: the screen's copy of the keyboard is wrong`;
    if (!s.attached && s.writing) return `${where}: writing while detached`;
    if (started && name === "edit" && !writesLive(prev) && !prev.writing) return `${where}: wrote while held or in batch mode`;
    if (started && ["bulk", "defaults", "mode"].includes(name)) return `${where}: wrote on ${name}`;
    if (s.attached && !s.writing && s.queue.length === 0) {
      const left = pending(s).map(unitKey);
      const n = left.length;
      if (n === 0 && diff(s.draft, kb).length) return `${where}: nothing unwritten, but the keyboard differs from the screen`;
      if (s.mode === "live" && n > 0 && !s.held) return `${where}: live with ${n} unwritten, not held`;
      if (n === 0 && (s.held || s.failure)) return `${where}: nothing unwritten, held=${s.held} failure=${!!s.failure}`;
      if (s.failure && !left.includes(unitKey(s.failure.unit))) return `${where}: the failed change is no longer unwritten`;
      if (writesLive(s)) {
        const d = structuredClone(s.draft);
        d.layers[0][30].tap = d.layers[0][30].tap === "Esc" ? "Tab" : "Esc";
        if (!sync(s, { type: "edit", draft: d }).writing) return `${where}: live but a single change is not written`;
      }
      const extra = check(s, where);
      if (extra) return extra;
    }
  }
  // Write everything: nothing unwritten and the keyboard matches the screen
  if (!s.attached) s = sync(s, { type: "attach", device: kb });
  const drain = () => {
    for (let i = 0; i < 400 && s.writing; i++) {
      kb = s.writing.target;
      s = sync(s, { type: "written", id: s.writing.id, at: 0 });
    }
  };
  drain();
  s = sync(s, { type: "commit" });
  drain();
  if (pending(s).length || s.held || s.failure) return `seed ${seed} at the end: ${pending(s).length} unwritten, held=${s.held}`;
  if (diff(s.draft, kb).length) return `seed ${seed} at the end: the keyboard differs from the screen`;
  return null;
}

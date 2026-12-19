import {
  allUnits,
  applyUnit,
  diff,
  differs,
  rebase,
  unitKey,
  type Unit,
} from "./changes";
import type { Settings } from "./settings";

// How edits reach the keyboard. The reducer is pure: it decides what to
// write next and records it in `writing`; whoever owns the transport runs
// that write and reports back with "written" or "failed".
//
// - "live": an edit made while a keyboard is attached is written right away,
//   one unit at a time, in the order the edits were made. If a unit is edited
//   again before its turn, the newest value is written.
// - Nothing else is written by itself. Edits made before attaching, edits
//   made in "batch" mode and edits whose write failed stay unwritten until
//   the person presses write ("commit").
// - A failed write keeps the unit unwritten, records the reason and pauses
//   live writing until the next commit, so a failing keyboard is not retried
//   on every keystroke.
export type SyncMode = "live" | "batch";

export type Write = {
  id: number;
  unit: Unit;
  // What the keyboard holds once this unit is written
  target: Settings;
};

export type SyncState = {
  mode: SyncMode;
  attached: boolean;
  // What the current edits were made against. On attach, the edits
  // (origin -> draft) are rebased onto what the keyboard holds.
  origin: Settings;
  // Last contents of the keyboard that a read or a write confirmed
  device: Settings;
  // What is on screen
  draft: Settings;
  queue: string[];
  writing: Write | null;
  // Progress of an explicit commit
  commit: { total: number; done: number } | null;
  failure: {
    reason: string;
    unit: Unit;
    written: number;
    total: number;
  } | null;
  paused: boolean;
  // Units written since the keyboard was last idle, and the finished group
  // with the keyboard's contents before and after it
  burst: Unit[];
  burstFrom: Settings | null;
  last: { at: number; units: Unit[]; from: Settings; to: Settings } | null;
  undo: { draft: Settings; group?: string }[];
  seq: number;
  at: number;
};

export type SyncEvent =
  // An edit on screen. Edits that share `group` (one slider drag) undo together.
  | { type: "edit"; draft: Settings; group?: string }
  | { type: "undo" }
  | { type: "discard" }
  | { type: "mode"; mode: SyncMode }
  | { type: "commit" }
  | { type: "attach"; device: Settings }
  | { type: "detach"; reason?: string }
  | { type: "written"; id: number; at: number }
  | { type: "failed"; id: number; reason: string }
  // Start over from these settings, with nothing unwritten
  | { type: "reset"; settings: Settings }
  // Bring back unwritten edits made against `origin`, without a keyboard
  | { type: "restore"; origin: Settings; draft: Settings };

const UNDO_LIMIT = 50;

export function initialSync(
  settings: Settings,
  mode: SyncMode = "live",
): SyncState {
  return {
    mode,
    attached: false,
    origin: settings,
    device: settings,
    draft: settings,
    queue: [],
    writing: null,
    commit: null,
    failure: null,
    paused: false,
    burst: [],
    burstFrom: null,
    last: null,
    undo: [],
    seq: 0,
    at: 0,
  };
}

// Units that differ between the keyboard and the screen
export const pending = (s: SyncState) => diff(s.device, s.draft);

const byKey = new Map(allUnits.map((u) => [unitKey(u), u]));

function enqueue(queue: string[], units: Unit[]) {
  const next = [...queue];
  for (const u of units) {
    const k = unitKey(u);
    if (!next.includes(k)) next.push(k);
  }
  return next;
}

function settle(s: SyncState): SyncState {
  return {
    ...s,
    commit: null,
    burst: [],
    burstFrom: null,
    last:
      s.burst.length && s.burstFrom
        ? { at: s.at, units: s.burst, from: s.burstFrom, to: s.device }
        : s.last,
  };
}

// Start the next write if nothing is in flight
function pump(s: SyncState): SyncState {
  if (s.writing || !s.attached) return s;
  let queue = s.queue;
  while (queue.length) {
    const u = byKey.get(queue[0])!;
    queue = queue.slice(1);
    if (!differs(s.device, s.draft, u)) continue;
    const seq = s.seq + 1;
    return {
      ...s,
      queue,
      seq,
      writing: { id: seq, unit: u, target: applyUnit(s.device, s.draft, u) },
    };
  }
  return settle({ ...s, queue });
}

function withDraft(
  s: SyncState,
  draft: Settings,
  undo: SyncState["undo"],
): SyncState {
  const changed = diff(s.draft, draft);
  let next: SyncState = { ...s, draft, undo };
  if (s.attached && s.mode === "live" && !s.paused)
    next = { ...next, queue: enqueue(next.queue, changed) };
  return pump(next);
}

const pushUndo = (s: SyncState, group?: string) =>
  [...s.undo, { draft: s.draft, group }].slice(-UNDO_LIMIT);

export function sync(s: SyncState, e: SyncEvent): SyncState {
  switch (e.type) {
    case "edit": {
      if (diff(s.draft, e.draft).length === 0) return s;
      const top = s.undo[s.undo.length - 1];
      const grouped = e.group !== undefined && top?.group === e.group;
      return withDraft(s, e.draft, grouped ? s.undo : pushUndo(s, e.group));
    }
    case "undo": {
      const top = s.undo[s.undo.length - 1];
      if (!top) return s;
      return withDraft(s, top.draft, s.undo.slice(0, -1));
    }
    case "discard": {
      if (diff(s.draft, s.device).length === 0) return s;
      // Treated as an edit back to the keyboard's contents, so a unit whose
      // write is still in flight is written back in live mode.
      return { ...withDraft(s, s.device, pushUndo(s)), failure: null };
    }
    case "mode":
      // Switching never writes by itself. Leaving live mode stops the queue
      // after the write in flight; entering it applies to later edits only.
      return { ...s, mode: e.mode, queue: e.mode === "batch" ? [] : s.queue };
    case "commit": {
      if (!s.attached) return s;
      const units = pending(s);
      if (units.length === 0) return s;
      return pump({
        ...s,
        queue: enqueue(s.queue, units),
        commit: { total: units.length, done: 0 },
        failure: null,
        paused: false,
      });
    }
    case "attach":
      return {
        ...initialSync(e.device, s.mode),
        attached: true,
        draft: rebase(s.origin, s.draft, e.device),
        last: null,
        seq: s.seq,
      };
    case "detach": {
      const cut = s.writing && {
        reason: e.reason ?? "キーボードとの接続が切れました。",
        unit: s.writing.unit,
        written: s.commit?.done ?? 0,
        total: s.commit?.total ?? 1,
      };
      return {
        ...settle(s),
        attached: false,
        origin: s.device,
        queue: [],
        writing: null,
        failure: cut || s.failure,
        paused: false,
      };
    }
    case "written": {
      if (!s.writing || s.writing.id !== e.id) return s;
      const unit = s.writing.unit;
      return pump({
        ...s,
        device: s.writing.target,
        writing: null,
        commit: s.commit && { ...s.commit, done: s.commit.done + 1 },
        burst: [...s.burst.filter((u) => unitKey(u) !== unitKey(unit)), unit],
        burstFrom: s.burstFrom ?? s.device,
        at: e.at,
      });
    }
    case "failed": {
      if (!s.writing || s.writing.id !== e.id) return s;
      return {
        ...settle(s),
        writing: null,
        queue: [],
        failure: {
          reason: e.reason,
          unit: s.writing.unit,
          written: s.commit?.done ?? 0,
          total: s.commit?.total ?? 1,
        },
        paused: true,
      };
    }
    case "reset":
      return { ...initialSync(e.settings, s.mode), seq: s.seq };
    case "restore":
      return { ...initialSync(e.origin, s.mode), draft: e.draft, seq: s.seq };
  }
}

// Run one write with a time limit. The transport call is the only effect;
// the result is the event to feed back into `sync`.
export async function runWrite(
  write: Write,
  send: (s: Settings) => Promise<void>,
  {
    timeoutMs = 4000,
    now = () => Date.now(),
  }: { timeoutMs?: number; now?: () => number } = {},
): Promise<SyncEvent> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), timeoutMs);
  });
  try {
    const result = await Promise.race([send(write.target), timeout]);
    if (result === "timeout")
      return {
        type: "failed",
        id: write.id,
        reason: "キーボードから応答がありませんでした（時間切れ）。",
      };
    return { type: "written", id: write.id, at: now() };
  } catch (err) {
    return {
      type: "failed",
      id: write.id,
      reason:
        err instanceof Error && err.message
          ? err.message
          : "書き込みに失敗しました。",
    };
  } finally {
    clearTimeout(timer);
  }
}

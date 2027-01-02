import {
  allUnits,
  applyUnit,
  atRisk,
  diff,
  differs,
  goneSince,
  leftBy,
  rebase,
  unitKey,
  unsent,
  type Unit,
} from "./changes";
import { sameBoard } from "./custom";
import type { Settings } from "./settings";
import { compile } from "./vial";

// How edits reach the keyboard. The reducer is pure: it decides what to
// write next and records it in `writing`; whoever owns the transport runs
// that write and reports back with "written" or "failed".
//
// - "live": a change made while a keyboard is attached is written right
//   away, one unit at a time, in the order the changes were made. If a unit
//   is changed again before its turn, the newest value is written. One edit
//   may touch a few units (a key and the macro it plays); it stops at the
//   first one that fails.
// - Live writing is held while anything that was not written live is still
//   unwritten: changes made before attaching, changes marked `bulk` (a
//   settings file, the defaults) and an undo or redo of one, changes made in
//   "batch" mode before switching to live, and writes that failed. While
//   held, new changes are not written either.
// - The hold ends when nothing is unwritten any more (the changes were
//   written, set back or discarded), or when the person presses write
//   ("commit"), which writes everything that is unwritten.
// - Whenever nothing is on its way in live mode, anything unwritten holds
//   live writing, whatever path left it unwritten.
// - A failed write keeps the change unwritten and records the reason. The
//   reason goes once that change is no longer unwritten.
// - Nobody knows how far a failed write got. What it was sending stays
//   unwritten, even when it is set back on screen, until a write ends well:
//   that one reads the keyboard first and corrects all that differs. A discard
//   starts such a write by itself. Settings that no keyboard can hold are never
//   sent: set back on screen, nothing of them is left.
// - Units go out one at a time as long as the keyboard can hold what is
//   there in between. When two keys of a combo trade places, or one macro
//   shrinks to make room for another, it cannot: then the next units of the
//   queue go along in the same write, until what results is valid.
//
// Whose the unwritten edits are. There is always one pair only: what they were made
// against, and what is on screen.
//
// - Made without a keyboard (or in the demo), they are for the first one that is
//   connected. They are rebased onto what that one holds, once.
// - From then on they are for that keyboard (`bound`, `id`), and so are those that are
//   made while one is connected, whether a write was begun or not. They never go over
//   to another one: that one is turned down until they are written or given up. To take
//   settings from one to another there are settings files.
export type SyncMode = "live" | "batch";

export type Write = {
  id: number;
  // The first of `units`
  unit: Unit;
  units: Unit[];
  // What the keyboard holds once these units are written
  target: Settings;
  // The write before it did not end well: read all of the keyboard first
  reread: boolean;
};

export type SyncState = {
  mode: SyncMode;
  attached: boolean;
  // What the current edits were made against while no keyboard is
  // attached. On attach, those edits are rebased onto what the keyboard holds.
  origin: Settings;
  // Last contents of the keyboard that a read or a write confirmed
  device: Settings;
  // Which keyboard that was, if it has a number (see `Info`)
  id: string | null;
  // What a discard goes back to: `device`, with what a write that was cut off
  // took along put back
  base: Settings;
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
  // Live writing is held (see above)
  held: boolean;
  // `device` with what the writes since then were sending, when they did not
  // end well. Until one does, or the keyboard is read, it may hold either, and
  // other things may be missing there too (see `basis`).
  tried: Settings | null;
  // What is not written yet is for the keyboard `id` (see above). While one is
  // attached it is so for all that is not written, whatever this says (see `begun`).
  // It ends when all of it is written, or with a discard.
  bound: boolean;
  // The keyboard in use is the virtual one: edits are for no keyboard yet
  virtual: boolean;
  // The unwritten edits as they were before the keyboard in use, which is a guess: its
  // two interfaces may be of two keyboards (see `Snapshot.guess`), and then what was
  // read says nothing about these. Nothing but a copy to go back to, as a whole, when
  // that is so. It is over once a write ends well, with a discard, or when it turns out
  // to have been one keyboard.
  before: Edits | null;
  // Why the keyboard could not take the edits when it was attached. It stays
  // detached, and the edits stay on screen.
  refused: { reason: string } | null;
  // Units written since the keyboard was last idle, and the finished group
  // with the keyboard's contents before and after it
  burst: Unit[];
  burstFrom: Settings | null;
  last: { at: number; units: Unit[]; from: Settings; to: Settings } | null;
  // `bulk`: going back over this step changes many things at once
  undo: { draft: Settings; group?: string; bulk?: boolean }[];
  redo: { draft: Settings; bulk?: boolean }[];
  seq: number;
  at: number;
};

export type SyncEvent =
  // An edit on screen. Edits that share `group` (one slider drag) undo
  // together. `bulk` marks a change of many things at once (a settings
  // file, the defaults); it is never written live.
  | { type: "edit"; draft: Settings; group?: string; bulk?: boolean }
  | { type: "undo" }
  | { type: "redo" }
  | { type: "discard" }
  | { type: "mode"; mode: SyncMode }
  | { type: "commit" }
  | { type: "attach"; device: Settings; id?: string | null; guess?: boolean; virtual?: boolean }
  | { type: "detach"; reason?: string }
  // Whether the guess that was in use until now may have been two keyboards.
  // `sent`: false when no write can have got to any of them.
  | { type: "judged"; two: boolean; sent?: boolean }
  | { type: "written"; id: number; at: number }
  | { type: "failed"; id: number; reason: string }
  // Start over from these settings, with nothing unwritten
  | { type: "reset"; settings: Settings }
  // Bring back unwritten edits made against `origin`, without a keyboard
  | ({ type: "restore"; before?: Edits } & Edits);
// What unwritten edits are for (`bound`, `id`), and what a write that may have been
// cut off adds to them
export type Cut = { tried?: Settings; base?: Settings; bound?: true; id?: string };
export type Edits = { origin: Settings; draft: Settings } & Cut;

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
    id: null,
    base: settings,
    draft: settings,
    queue: [],
    writing: null,
    commit: null,
    failure: null,
    held: false,
    tried: null,
    bound: false,
    virtual: false,
    before: null,
    refused: null,
    burst: [],
    burstFrom: null,
    last: null,
    undo: [],
    redo: [],
    seq: 0,
    at: 0,
  };
}

// Units that differ between the keyboard and the screen, or may
export const pending = (s: SyncState) => unsent(s.device, s.draft, s.tried);
// What the keyboard holds of an unwritten unit, or may hold
export const onKeyboard = (s: SyncState, u: Unit) => (s.tried && !differs(s.device, s.draft, u) ? s.tried : s.device);

const unfit = (s: Settings): string | undefined => compile(s).problems[0];

// `tried`, with the write on its way: it may be cut off at any moment. What
// does not fit is turned down before anything is sent.
function attempt(s: SyncState): Settings | null {
  const { device, tried, writing } = s;
  if (writing && unfit(writing.target)) return tried;
  const sent = writing?.units.filter((u) => differs(device, writing.target, u)) ?? [];
  return sent.length ? sent.reduce((to, u) => applyUnit(to, writing!.target, u), tried ?? device) : tried;
}
// Whether what is unwritten is for one keyboard only
const begun = (s: SyncState) => s.bound || (s.attached && !s.virtual && pending(s).length > 0) || attempt(s) !== s.tried;
// Kept across a reload with the edits. It has to be there before the first
// report of a write goes out.
export const cut = (s: SyncState): Cut => {
  const tried = attempt(s);
  const base = diff(s.base, s.device).length ? s.base : null;
  if (!tried && !base && !(begun(s) && pending(s).length)) return {};
  return { ...(tried && { tried }), ...(base && { base }), bound: true, ...(s.id && { id: s.id }) };
};
const edits = (s: SyncState): Edits => ({ origin: s.device, draft: s.draft, ...cut(s) });
// The same, with the copy from before a guess
export const lasts = (s: SyncState): Cut & { before?: Edits } => ({ ...cut(s), ...(s.before && { before: s.before }) });

// Back to how it was before a guess, as a whole
const rolledBack = (s: SyncState): SyncState => (s.before ? sync(s, { type: "restore", ...s.before }) : s);

// What has to outlast the page, and what other keyboards are compared with. When
// nothing is left unwritten on a guess, it may be that the person set it back. But it
// may also be that what was read held some of it already, and that may have been of
// another keyboard: then it is what was unwritten before.
export function kept(s: SyncState): SyncState {
  if (!s.before || pending(s).length) return s;
  const old = rolledBack(s);
  const there = laid(old, s.device);
  return there && diff(s.device, there).length >= pending(old).length ? { ...s, before: null } : old;
}

// The edits on screen, or `to`, on what a keyboard holds. Throws when there is no room.
const place = (s: SyncState, onto: Settings, to = s.draft) => rebase(basis(s, to), to, onto, attempt(s));
function laid(s: SyncState, onto: Settings): Settings | null {
  try {
    return place(s, onto);
  } catch {
    return null;
  }
}

// The page was loaded again while a guess was in use, and nobody said what that was.
// It goes on with the edits on screen. Of those of before, some may not be among them
// because what was read then held them already. Only when one of these is missing on this
// keyboard, it was another one that had it, and it goes back. One that was left to write
// then and is not on screen any more was set back by hand, and says nothing.
function resumed(s: SyncState, device: Settings, id: string | null): SyncState {
  if (!s.before || (sameBoard(s.id, id) !== false && !diff(s.device, device).length)) return s;
  // (Turned down, see `attach`)
  if (pending(s).length && sameBoard(s.id, id) === false) return s;
  const old = rolledBack(s);
  const now = laid(s, device);
  return now && goneSince(basis(old), old.draft, [s.device, s.draft], now) ? old : s;
}
// A keyboard that is just what these edits are for and were made against: reading it
// adds nothing to them, so there is nothing to go back to
const known = (s: SyncState, device: Settings, id: string | null) =>
  s.bound && s.id === id && !s.tried && !diff(s.base, s.device).length && !diff(s.device, device).length;

// What is known of the keyboard that the unwritten edits are for, which may be without
// a combo or a macro since a write was cut off: what it held (`device`), and what was
// on its way there (`tried`), unless that has been read since. Null when nothing is
// left to write to it.
export type Owed = { device: Settings; tried: Settings | null; id: string | null };
export const owed = (s: SyncState): Owed | null => (Object.keys(cut(s)).length ? { device: s.device, tried: attempt(s), id: s.id } : null);
// Whether a keyboard that holds `now`, with the number `id`, can be that one.
// Any other one must not use up what is left for it. The numbers decide when
// both are known: settings can be changed elsewhere, and two keyboards can hold
// the same.
export const isOwed = (left: Owed, now: Settings, id: string | null) => sameBoard(left.id, id) ?? leftBy(left.device, left.tried, now);

// What edits, those on screen or `to`, were made against, for the next time a
// keyboard is attached
export const basis = (s: SyncState, to = s.draft) => atRisk(s.attached ? s.device : s.origin, to, attempt(s));

// Whether a change made now would be written right away
export const writesLive = (s: SyncState) =>
  s.attached && s.mode === "live" && !s.held;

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

// Once nothing is on its way, the hold and the failure follow what is
// unwritten:
// - nothing unwritten: the failure no longer describes anything on screen
//   and live writing resumes
// - the failed unit is no longer unwritten but others are: only the failure
//   goes; the hold stays
// - live and attached with something unwritten: held. A write that was in
//   flight while the queue was emptied (a bulk change, a mode switch) can
//   land after the screen moved on, leaving its unit unwritten.
function release(s: SyncState): SyncState {
  if (s.writing || s.queue.length) return s;
  const left = pending(s);
  if (!left.length)
    return s.held || s.failure || s.base !== s.device ? { ...s, base: s.device, held: false, failure: null } : s;
  let next = s;
  const f = s.failure;
  if (f && !left.some((u) => unitKey(u) === unitKey(f.unit)))
    next = { ...next, failure: null };
  if (next.attached && next.mode === "live" && !next.held)
    next = { ...next, held: true };
  return next;
}

// All of it is written, or was given up: the next edits are for any keyboard
const free = (s: SyncState): SyncState => (s.bound && !s.writing && !pending(s).length ? { ...s, bound: false, id: s.attached ? s.id : null } : s);

// Start the next write if nothing is in flight
function pump(s: SyncState): SyncState {
  if (s.writing || !s.attached) return release(s);
  const left = new Set(pending(s).map(unitKey));
  const at = s.queue.findIndex((k) => left.has(k));
  if (at < 0) return release(settle({ ...s, queue: [] }));
  const start = (units: Unit[], target: Settings, end: number): SyncState => ({
    ...s,
    queue: s.queue.slice(end),
    seq: s.seq + 1,
    writing: { id: s.seq + 1, unit: units[0], units, target, reread: !!s.tried },
  });
  const units: Unit[] = [];
  let target = s.device;
  for (let i = at; i < s.queue.length; i++) {
    const u = byKey.get(s.queue[i])!;
    if (!left.has(s.queue[i])) continue;
    units.push(u);
    target = applyUnit(target, s.draft, u);
    if (!unfit(target)) return start(units, target, i + 1);
  }
  // Not even all of it fits. The first unit goes alone, and the keyboard
  // says what is wrong with it.
  return start(units.slice(0, 1), applyUnit(s.device, s.draft, units[0]), at + 1);
}

function withDraft(
  s: SyncState,
  draft: Settings,
  undo: SyncState["undo"],
  bulk = false,
): SyncState {
  const changed = diff(s.draft, draft);
  let next: SyncState = { ...s, draft, undo };
  if (s.attached && s.mode === "live" && changed.length) {
    // A bulk change, or anything while held, waits for a commit. The write
    // in flight finishes; nothing queued after it is sent.
    if (s.held || bulk)
      next = { ...next, held: true, queue: [] };
    else next = { ...next, queue: enqueue(next.queue, changed) };
  }
  return pump(next);
}

const pushUndo = (s: SyncState, group?: string, bulk?: boolean) =>
  [...s.undo, { draft: s.draft, group, bulk }].slice(-UNDO_LIMIT);

export function sync(s: SyncState, e: SyncEvent): SyncState {
  switch (e.type) {
    case "edit": {
      if (diff(s.draft, e.draft).length === 0) return s;
      const top = s.undo[s.undo.length - 1];
      const grouped =
        !e.bulk && e.group !== undefined && top?.group === e.group;
      return withDraft(
        { ...s, redo: [] },
        e.draft,
        grouped ? s.undo : pushUndo(s, e.group, e.bulk),
        e.bulk,
      );
    }
    case "undo": {
      const top = s.undo[s.undo.length - 1];
      if (!top) return s;
      return withDraft(
        { ...s, redo: [...s.redo, { draft: s.draft, bulk: top.bulk }] },
        top.draft,
        s.undo.slice(0, -1),
        top.bulk,
      );
    }
    case "redo": {
      const top = s.redo.at(-1);
      if (!top) return s;
      return withDraft({ ...s, redo: s.redo.slice(0, -1) }, top.draft, pushUndo(s, undefined, top.bulk), top.bulk);
    }
    case "discard": {
      const changed = diff(s.draft, s.base);
      if (!changed.length && !pending(s).length) return s;
      const next: SyncState = {
        ...s,
        draft: s.base,
        ...(changed.length && { undo: pushUndo(s, undefined, changed.length > 1), redo: [] }),
        queue: [],
        commit: null,
        failure: null,
        held: false,
        before: null,
      };
      // The screen goes back to what the keyboard held. A unit whose write is
      // still in flight is written back once it lands, and so is all that a
      // write which did not end well may have changed, so both end equal.
      const back = s.attached ? [...(s.writing?.units ?? []), ...pending(next)] : [];
      return free(pump({ ...next, queue: enqueue([], back) }));
    }
    case "mode": {
      // Switching never writes by itself. Leaving live mode stops the queue
      // after the write in flight. Entering it with something unwritten
      // holds live writing until that is written or set back.
      if (e.mode === s.mode) return s;
      if (e.mode === "batch") return { ...s, mode: e.mode, queue: [] };
      return release({ ...s, mode: e.mode, held: pending(s).length > 0 });
    }
    case "commit": {
      if (!s.attached) return s;
      const units = pending(s);
      if (units.length === 0) return release(s);
      // Checked as a whole first, so that no half of it is written
      const reason = unfit(s.draft);
      if (reason)
        return { ...s, queue: [], commit: null, held: true, failure: { reason, unit: units[0], written: 0, total: units.length } };
      return pump({
        ...s,
        queue: enqueue(s.queue, units),
        commit: { total: units.length, done: 0 },
        failure: null,
        held: false,
      });
    }
    case "attach": {
      const id = e.id ?? null;
      const from = resumed(s, e.device, id);
      const bound = begun(from) && pending(from).length > 0;
      // What is left is for that one, until it is given up
      if (bound && sameBoard(from.id, id) === false)
        return { ...s, refused: { reason: "未反映の変更は、別の Omnis のものです。この Omnis にはつなぎませんでした。" } };
      let draft: Settings;
      try {
        draft = place(from, e.device);
      } catch (err) {
        return { ...s, refused: { reason: (err as Error).message } };
      }
      // The guard is several settings of RMK's and is recorded after them, so
      // a write that was cut off in between leaves some that reading it does
      // not show
      const [was, now] = [from.device.feel.guard, e.device.feel.guard];
      const guard = attempt(from)?.feel.guard ?? was;
      const next: SyncState = {
        ...initialSync(e.device, s.mode),
        attached: true,
        virtual: !!e.virtual,
        // (Taken for the one that is waited for, so it goes by the number of that)
        id: id ?? (bound ? from.id : null),
        // (One without room for it is another one: nothing is missing)
        base: laid({ ...from, draft: from.base }, e.device) ?? e.device,
        draft,
        tried: guard !== was && now === was ? { ...e.device, feel: { ...e.device.feel, guard } } : null,
        seq: s.seq,
      };
      const left = pending(next).length > 0;
      const before = from.before ?? (pending(from).length && !known(from, e.device, id) ? edits(from) : null);
      return release({ ...next, held: left, bound: left && (bound || !e.virtual), before: e.guess ? before : null });
    }
    case "detach": {
      const failure = s.writing && {
        reason: e.reason ?? "キーボードとの接続が切れました。",
        unit: s.writing.unit,
        written: s.commit?.done ?? 0,
        total: s.commit?.total ?? s.writing.units.length,
      };
      return {
        ...settle(s),
        attached: false,
        origin: s.device,
        queue: [],
        writing: null,
        failure: failure || s.failure,
        held: false,
        tried: attempt(s),
        bound: begun(s),
        virtual: false,
        id: begun(s) ? s.id : null,
      };
    }
    case "judged": {
      if (s.attached) return s;
      if (e.two && s.before) return rolledBack(s);
      // (A write that was turned down before any of it went out)
      const unsent = e.two && e.sent === false && s.tried;
      return s.before || unsent ? { ...s, before: null, tried: unsent ? null : s.tried } : s;
    }
    case "written": {
      if (!s.writing || s.writing.id !== e.id) return s;
      const { units, target } = s.writing;
      const written = new Set(units.map(unitKey));
      return free(pump({
        ...s,
        device: target,
        base: units.reduce((to, u) => applyUnit(to, target, u), s.base),
        writing: null,
        tried: null,
        before: null,
        commit: s.commit && { ...s.commit, done: s.commit.done + units.length },
        burst: [...s.burst.filter((u) => !written.has(unitKey(u))), ...units],
        burstFrom: s.burstFrom ?? s.device,
        at: e.at,
      }));
    }
    case "failed": {
      if (!s.writing || s.writing.id !== e.id) return s;
      return release({
        ...settle(s),
        writing: null,
        queue: [],
        failure: {
          reason: e.reason,
          unit: s.writing.unit,
          written: s.commit?.done ?? 0,
          total: s.commit?.total ?? s.writing.units.length,
        },
        held: true,
        tried: attempt(s),
        bound: begun(s),
      });
    }
    case "reset":
      return { ...initialSync(e.settings, s.mode), seq: s.seq };
    case "restore": {
      const bound = !!(e.bound || e.tried || e.base);
      return { ...initialSync(e.origin, s.mode), draft: e.draft, base: e.base ?? e.origin, tried: e.tried ?? null, bound, id: (bound && e.id) || null, before: e.before ?? null, seq: s.seq };
    }
  }
}

// Run one write with a time limit. The transport call is the only effect;
// the result is the event to feed back into `sync`.
//
// A write reported as timed out may still reach the keyboard later. A real
// transport reads the keyboard back before the write after a failed one
// (device.ts, store).
export async function runWrite(
  write: Write,
  send: (s: Settings, reread: boolean) => Promise<void>,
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
    const result = await Promise.race([send(write.target, write.reread), timeout]);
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

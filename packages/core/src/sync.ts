import {
  allUnits,
  applyUnit,
  atRisk,
  changedIn,
  diff,
  differs,
  leftBy,
  rebase,
  unitKey,
  unsent,
  type Except,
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
  // A write to the keyboard `id` was begun and did not end well, so what is not
  // written yet is meant for that one. Reading it again says how far the write
  // got (`tried`), and does not change that. It ends when nothing is left to
  // write, or with a discard.
  bound: boolean;
  // The edits are of two times: those of `was`, and on top of them what was changed
  // since `draft` was on screen. Each were made against something else, so they are
  // kept apart (see `place`).
  // `guess`: the keyboard in use is one. Its two interfaces may be of two keyboards
  // (see `Snapshot.guess`), and then what was read says nothing about the one the
  // edits of `was` are for. They are kept until a write ends well, the edits are
  // discarded, or it turns out to have been one keyboard. If not, `guess` is over,
  // and `device` and `draft` show the edits of both times (see `kept`).
  before: { was: SyncState; draft: Settings; guess: boolean } | null;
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
  | { type: "attach"; device: Settings; id?: string | null; guess?: boolean }
  | { type: "detach"; reason?: string }
  // Whether the guess that was in use until now may have been two keyboards.
  // `sent`: false when no write can have got to any of them.
  | { type: "judged"; two: boolean; sent?: boolean }
  | { type: "written"; id: number; at: number }
  | { type: "failed"; id: number; reason: string }
  // Start over from these settings, with nothing unwritten
  | { type: "reset"; settings: Settings }
  // Bring back unwritten edits made against `origin`, without a keyboard
  | ({ type: "restore"; origin: Settings; draft: Settings } & Cut);
// What a write that may have been cut off adds to unwritten edits, and which
// keyboard they are for since. `before`: see `SyncState`, `shown` is its `draft`.
export type Cut = { tried?: Settings; base?: Settings; bound?: true; id?: string; before?: Before };
export type Before = { origin: Settings; draft: Settings; shown: Settings; guess?: true } & Cut;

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
// Whether what is unwritten is for this keyboard only, with the write on its way
const begun = (s: SyncState) => s.bound || attempt(s) !== s.tried;
// Kept across a reload with the edits. It has to be there before the first
// report of a write goes out.
export const cut = (s: SyncState): Cut => {
  const tried = attempt(s);
  const base = diff(s.base, s.device).length ? s.base : null;
  if (!tried && !base && !(begun(s) && pending(s).length)) return {};
  return { ...(tried && { tried }), ...(base && { base }), bound: true, ...(s.id && { id: s.id }) };
};

const isCut = (s: SyncState) => Object.keys(cut(s)).length > 0;
// The same, with the edits from before
export const lasts = (s: SyncState): Cut => {
  if (!s.before) return cut(s);
  const { was, draft, guess } = s.before;
  return { ...cut(s), before: { origin: was.device, draft: was.draft, shown: draft, ...(guess && { guess }), ...lasts(was) } };
};

const put = (to: Settings, from: Settings, units: Unit[]) => units.reduce((t, u) => applyUnit(t, from, u), to);
// `to` with what a write that did not end well was sending
const sending = (s: SyncState, to: Settings) => {
  const tried = attempt(s);
  return tried ? put(to, tried, diff(s.device, tried)) : to;
};

// What has to outlast the keyboard in use: while that one is a guess, the edits
// as they were before it, for the same keyboard as before, and with what was
// changed on screen since. This is what is saved, what other keyboards are
// compared with, and what is left when the guess was wrong. A write since then
// that did not end well may have got somewhere (`sent`), so it is kept as well.
export function kept(s: SyncState, sent = true): SyncState {
  if (!s.before?.guess) return s;
  const { was, draft } = s.before;
  const restore = (origin: Settings, draft: Settings, more: Cut = {}) => sync(s, { type: "restore", origin, draft, ...more });
  // Nothing was unwritten: only what was changed since counts
  if (!pending(was).length) return sent ? { ...s, before: null } : restore(s.device, s.draft);
  const begun = sent && sending(s, s.device) !== s.device;
  if (!begun && !diff(draft, s.draft).length) return { ...restore(was.device, was.draft, cut(was)), before: was.before };
  const own = { ...restore(s.device, s.draft, sent ? cut(s) : {}), before: s.before };
  const { id } = board(own);
  const { origin, draft: to, ...more } = both(own);
  return {
    ...restore(origin, to, { ...more, ...((isCut(was) || begun) && { bound: true, ...(id && { id }) }) }),
    before: { was: own, draft: to, guess: false },
  };
}

// The edits of both times as one, to show and to count them. What was changed
// since is a change from what the guess held, and the rest from what was known
// before: with one of the two for all, what is the same there would be no change.
function both(s: SyncState): { origin: Settings; draft: Settings; tried?: Settings; base?: Settings } {
  const { was, draft } = s.before!;
  try {
    const to = rebase(draft, s.draft, was.draft);
    const held = rebase(s.draft, put(s.draft, s.device, diff(draft, s.draft)), to);
    const origin = put(was.device, held, diff(held, to).filter((u) => !differs(was.device, to, u)));
    const tried = sending(s, sending(was, origin));
    const lost = diff(was.base, was.device);
    return { origin, draft: to, ...(tried !== origin && { tried }), ...(lost.length && { base: put(origin, was.base, lost) }) };
  } catch {
    // No room for both: what was on screen stays there
    const { tried, base } = cut(s);
    return { origin: s.device, draft: s.draft, ...(tried && { tried }), ...(base && { base }) };
  }
}

// The edits on screen, placed on what a keyboard holds: those from before first,
// and then what was changed since. Throws when there is no room (see `rebase`).
//
// What was changed since is not placed from before as well (`later`: the same, of
// the edits on top of these). And when that set it back to where it began, it is
// no change at all: whatever the keyboard has there stays.
function place(s: SyncState, onto: Settings, later?: Except): Settings {
  const from = basis(s);
  if (!s.before && !later) return rebase(from, s.draft, onto);
  later ??= { names: new Set(), macros: s.draft.macros.filter((_, slot) => differs(s.device, s.draft, { kind: "macro", slot })) };
  // What a write may have taken along is brought back in any case
  const along = changedIn(s.device, from);
  const except = (names: Iterable<string>): Except => ({
    names: new Set([...names].filter((n) => !along.has(n))),
    macros: [...later.macros, ...s.device.macros.filter((_, slot) => along.has(unitKey({ kind: "macro", slot })))],
  });
  if (!s.before) return rebase(from, s.draft, onto, except(later.names));
  const { was, draft, guess } = s.before;
  if (!guess && !pending(s).length) return onto;
  const since = changedIn(draft, s.draft);
  // (On a guess, what it had already may still be a change from before it)
  const left = [changedIn(s.device, s.draft), changedIn(s.device, attempt(s) ?? s.device), ...(guess ? [changedIn(was.device, s.draft)] : [])];
  const none = [...since].filter((n) => !left.some((l) => l.has(n)));
  // (Macros go by their numbers, which are others there)
  const first = place(was, onto, { names: new Set([...later.names, ...since].filter((n) => !n.startsWith("macro:"))), macros: later.macros });
  const names = [...later.names, ...none];
  return guess ? rebase(put(draft, from, diff(s.device, from)), s.draft, first, except(names)) : rebase(draft, s.draft, first, { names: new Set(names), macros: later.macros });
}
// The same for what a discard goes back to
function placeBase(s: SyncState, onto: Settings): Settings {
  if (s.before && !s.before.guess) return placeBase(s.before.was, onto);
  return rebase(basis(s, s.base), s.base, s.before ? placeBase(s.before.was, onto) : onto);
}

// The keyboard that what is unwritten is for: the one a write was begun on first
type Board = Pick<SyncState, "device" | "tried" | "base" | "id">;
function board(s: SyncState): Board {
  const own = { device: s.device, tried: attempt(s), base: s.base, id: s.id };
  if (!s.before) return own;
  const { was, guess } = s.before;
  if (!guess) return board(was);
  if (!isCut(was)) return own;
  const first = board(was);
  const tried = sending(s, first.tried ?? first.device);
  return tried === (first.tried ?? first.device) ? first : { ...first, tried, id: first.id ?? s.id };
}

// What is known of the keyboard that a write was cut off on, and may be without
// a combo or a macro since: what it held (`device`), and what was on its way
// there (`tried`), unless that has been read since. Null when nothing is left
// to write to it.
export type Owed = { device: Settings; tried: Settings | null; id: string | null };
export const owed = (s: SyncState): Owed | null => {
  if (!isCut(s)) return null;
  const { device, tried, id } = board(s);
  return { device, tried, id };
};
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

// Reading the same as at the last guess goes on where that was, so that what is
// kept does not grow each time the page is loaded
function sameAgain({ before, draft }: SyncState, device: Settings): SyncState["before"] {
  if (!before || before.guess || diff(before.draft, draft).length) return null;
  const { was } = before;
  return !was.tried && was.base === was.device && !diff(was.device, device).length ? was.before : null;
}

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
const free = (s: SyncState): SyncState => (s.bound && !s.writing && !pending(s).length ? { ...s, bound: false } : s);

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
      // Edits of two times are given up as one. What a write may have left on a
      // keyboard is put back there, so from now on it is about that one alone.
      if (s.before && !s.before.guess && (s.tried || diff(s.base, s.device).length)) {
        const { device, tried, base, id } = board(s);
        const one = sync(s, { type: "restore", origin: device, draft: s.draft, base, bound: true, ...(tried && { tried }), ...(id && { id }) });
        return sync({ ...one, undo: s.undo, redo: s.redo }, e);
      }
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
      };
      // (Given up, so nothing from before the keyboard in use is kept either)
      next.before = null;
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
      // Nobody has said yet what the one before this was
      if (s.before?.guess) return sync(kept(s), e);
      const bound = begun(s) && pending(s).length > 0;
      // What is left is for the one it was begun on, until it is given up
      if (bound && sameBoard(s.id, e.id ?? null) === false)
        return { ...s, refused: { reason: "未反映の変更は、書き込みが途中で切れた別の Omnis のものです。この Omnis にはつなぎませんでした。" } };
      // Edits are what differs from the keyboard while attached, and from
      // the origin while not
      let draft: Settings;
      try {
        draft = place(s, e.device);
      } catch (err) {
        return { ...s, refused: { reason: (err as Error).message } };
      }
      let base = e.device;
      try {
        base = placeBase(s, e.device);
      } catch {
        // A keyboard without room for it is another one: nothing is missing
      }
      // The guard is several settings of RMK's and is recorded after them, so
      // a write that was cut off in between leaves some that reading it does
      // not show
      const { device, tried } = board(s);
      const [was, now] = [device.feel.guard, e.device.feel.guard];
      const guard = tried?.feel.guard ?? was;
      const next: SyncState = {
        ...initialSync(e.device, s.mode),
        attached: true,
        // (Taken for the one that is waited for, so it goes by the number of that)
        id: e.id ?? (bound ? s.id : null),
        base,
        draft,
        tried: guard !== was && now === was ? { ...e.device, feel: { ...e.device.feel, guard } } : null,
        seq: s.seq,
      };
      const left = pending(next).length > 0;
      const before = e.guess ? (sameAgain(s, e.device) ?? { was: s, draft, guess: true }) : null;
      return release({ ...next, held: left, bound: left && bound, before });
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
        // What was never sent is for no keyboard more than for any other
        id: begun(s) ? s.id : null,
      };
    }
    case "judged": {
      if (!s.before?.guess || s.attached) return s;
      return e.two ? kept(s, e.sent) : { ...s, before: null };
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
      const before = e.before ? { was: sync(s, { type: "restore", ...e.before }), draft: e.before.shown, guess: !!e.before.guess } : null;
      const bound = !!(e.bound || e.tried || e.base);
      return { ...initialSync(e.origin, s.mode), draft: e.draft, base: e.base ?? e.origin, tried: e.tried ?? null, bound, id: (bound && e.id) || null, before, seq: s.seq };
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

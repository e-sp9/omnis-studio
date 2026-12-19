// Why a change was refused. "save": it is in effect but was not saved;
// "shortcut": the new shortcut could not be registered and the old one stays.
export class Failure extends Error {
  constructor(
    readonly kind: "shortcut" | "save" | "other",
    message: string,
  ) {
    super(message);
  }
}
// What the Rust side sends for a refused change: { kind, message }
export function failure(e: unknown): Failure {
  if (e instanceof Failure) return e;
  const f = e as { kind?: unknown; message?: unknown } | null;
  if (f && typeof f === "object" && typeof f.message === "string") return new Failure(f.kind === "shortcut" || f.kind === "save" ? f.kind : "other", f.message);
  return new Failure("other", String(e));
}
// The text to show for any error
export const reasonOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

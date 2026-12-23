/**
 * Quest token triggers, as pure functions: what one watches and what it sees now. With a condition it works like a
 * plate (on when met, off when not); without one, any change of its token sets it off. Token names are only passed to
 * the getter, never used as object keys, so names like `__proto__` work.
 */
import { parseTokenRequirements, tokensSatisfy, type TokenValue } from "../runtime/tokens";

type Obj = { kind: string; trapType?: string; props?: Readonly<Record<string, unknown>> };

export function isTokenTrigger(o: Obj | null | undefined): boolean {
  return !!o && o.kind === "trap" && o.trapType === "tokenTrigger";
}

/** Its Condition, trimmed; "" when blank. */
export function tokenConditionText(o: Obj): string {
  return typeof o.props?.condition === "string" ? o.props.condition.trim() : "";
}

export function hasTokenCondition(o: Obj | null | undefined): boolean {
  return isTokenTrigger(o) && tokenConditionText(o!) !== "";
}

/** A token value as text; a missing token, "", 1, "1" and true all differ. */
export function encodeSeenToken(v: TokenValue | undefined): string {
  return v === undefined ? "" : JSON.stringify(v);
}

/** What it has "seen" before its level is first visited: the starting value, or "0" (not met) with a condition. */
export function initialTokenSeen(o: Obj, startToken: (key: string) => TokenValue | undefined): string {
  if (!isTokenTrigger(o)) return "";
  const condition = tokenConditionText(o);
  if (condition) return "0";
  const key = typeof o.props?.key === "string" ? o.props.key.trim() : "";
  if (!key) return "";
  return encodeSeenToken(startToken(key));
}

/** What it sees now, and the event that goes with it (none without a condition); null when it watches nothing. */
export function readTokenTrigger(o: Obj, getToken: (key: string) => TokenValue | undefined): { seen: string; event: "on" | "off" | undefined } | null {
  if (!isTokenTrigger(o)) return null;
  const condition = tokenConditionText(o);
  if (condition) {
    const met = tokensSatisfy(parseTokenRequirements(condition).requirements, getToken);
    return { seen: met ? "1" : "0", event: met ? "on" : "off" };
  }
  const key = typeof o.props?.key === "string" ? o.props.key.trim() : "";
  if (!key) return null;
  return { seen: encodeSeenToken(getToken(key)), event: undefined };
}

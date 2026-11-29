import type { AttributeValue } from '../lib/generated/AttributeValue';

/** Attribute name -> value, as a shape or a keypoint holds them. */
export type AttributeValues = { [key in string]: AttributeValue };

/** One attribute given a new value; `null` removes it. */
export interface AttributeChange {
  name: string;
  value: AttributeValue | null;
}

/** `values` with `change` applied; undefined when no value is left. */
export function withAttribute(
  values: AttributeValues | undefined,
  change: AttributeChange,
): AttributeValues | undefined {
  const next = { ...(values ?? {}) };
  if (change.value === null) delete next[change.name];
  else next[change.name] = change.value;
  return Object.keys(next).length ? next : undefined;
}

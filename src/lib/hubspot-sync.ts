/**
 * HubSpot workflow ("flow") parsing — extracting the fields a workflow READS vs WRITES.
 *
 * This is the core of the dependency mapping. HubSpot flows are a JSON tree of
 * enrollment criteria + actions. A property reference means very different things
 * depending on where it appears:
 *
 *   - READ   → enrollment / branch filters, under keys `property` or `propertyName`.
 *   - WRITE  → "set property" actions (actionTypeId "0-5"), where the target field
 *              lives under `fields.property_name`.
 *
 * The original implementation only collected `property` / `propertyName`, so it
 * missed 100% of writes. Adding `property_name` restored write detection — and with
 * it, the ability to model causal "workflow A feeds into workflow B" chains.
 *
 * Sanitized representative extract — no live credentials or data.
 */

export type Usage = "read" | "write" | "enrollment";

export interface PropRef {
  property: string;
  usage: Usage;
}

/** HubSpot "set property" action type. Its target field is nested at fields.property_name. */
const SET_PROPERTY_ACTION_TYPE = "0-5";

/**
 * Recursively walk a flow definition and collect every property reference with its usage.
 *
 * Deduped on `${property}|${usage}` so a field read in five branches counts once.
 */
export function collectPropertyRefs(
  node: unknown,
  ctx: { enrollment: boolean; write: boolean } = { enrollment: false, write: false },
  out: Map<string, PropRef> = new Map(),
): Map<string, PropRef> {
  if (Array.isArray(node)) {
    for (const child of node) collectPropertyRefs(child, ctx, out);
    return out;
  }
  if (node === null || typeof node !== "object") return out;

  const obj = node as Record<string, unknown>;

  // Context flips as we descend into enrollment criteria or set-property actions.
  const nextCtx = {
    enrollment: ctx.enrollment || "enrollmentCriteria" in obj,
    write: ctx.write || obj.actionTypeId === SET_PROPERTY_ACTION_TYPE,
  };

  for (const [key, value] of Object.entries(obj)) {
    // A `property_name` value is the target of a set-property action → always a WRITE.
    if (key === "property_name" && typeof value === "string" && value) {
      add(out, { property: value, usage: "write" });
      continue;
    }
    // `property` / `propertyName` are enrollment or branch filters → READS.
    if ((key === "property" || key === "propertyName") && typeof value === "string" && value) {
      const usage: Usage = nextCtx.write ? "write" : nextCtx.enrollment ? "enrollment" : "read";
      add(out, { property: value, usage });
      continue;
    }
    collectPropertyRefs(value, nextCtx, out);
  }
  return out;
}

function add(out: Map<string, PropRef>, ref: PropRef) {
  const dedupeKey = `${ref.property}|${ref.usage}`;
  if (!out.has(dedupeKey)) out.set(dedupeKey, ref);
}

/**
 * Collapse a flow's references into one row per field, where "write wins":
 * if a flow both reads and writes a field, we treat the link as a write, because
 * that's the edge that matters for cascade / causality analysis.
 */
export function fieldLinksForFlow(flowDetail: unknown): Array<{ property: string; readOnly: boolean }> {
  const refs = collectPropertyRefs(flowDetail);
  const writeByProperty = new Map<string, boolean>();
  for (const ref of refs.values()) {
    const isWrite = ref.usage === "write";
    writeByProperty.set(ref.property, (writeByProperty.get(ref.property) ?? false) || isWrite);
  }
  return [...writeByProperty.entries()].map(([property, isWrite]) => ({
    property,
    readOnly: !isWrite, // read_only === false means this workflow SETS the field
  }));
}

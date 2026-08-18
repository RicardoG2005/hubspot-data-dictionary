/**
 * Impact "blast radius" scoring for a field.
 *
 * Given the dependency edges for a single field (workflows, lists, forms,
 * calculated properties that read or write it), classify how risky a change is.
 * Writes are weighted implicitly because a write means an automation is actively
 * maintaining the field's value.
 *
 * Sanitized representative extract.
 */

export interface DependencyEdge {
  dependencyType: "workflow" | "form" | "list" | "calculation";
  dependencyName: string;
  readOnly: boolean; // false === the dependency writes/sets the field
}

export type Severity = "safe" | "low" | "medium" | "high";

export interface BlastRadius {
  total: number;
  writes: number;
  reads: number;
  byType: Record<string, number>;
  severity: Severity;
  summary: string;
}

function severityFor(total: number): Severity {
  if (total === 0) return "safe";
  if (total <= 5) return "low";
  if (total <= 15) return "medium";
  return "high";
}

export function assessBlastRadius(edges: DependencyEdge[]): BlastRadius {
  const total = edges.length;
  const writes = edges.filter((e) => !e.readOnly).length;
  const reads = total - writes;

  const byType: Record<string, number> = {};
  for (const e of edges) byType[e.dependencyType] = (byType[e.dependencyType] ?? 0) + 1;

  const severity = severityFor(total);
  const writeNote = writes > 0 ? " · includes writes" : "";

  const summary =
    total === 0
      ? "Safe to edit or delete — nothing depends on this field."
      : `${labelFor(severity)}${writeNote} — ${total} reference${total === 1 ? "" : "s"} ` +
        `(${reads} read / ${writes} write). Review before changing.`;

  return { total, writes, reads, byType, severity, summary };
}

function labelFor(s: Severity): string {
  return { safe: "Safe", low: "Low impact", medium: "Medium impact", high: "High impact" }[s];
}

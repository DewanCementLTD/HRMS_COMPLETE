import type { OrgChartNode } from "@/services/orgChartService";

export interface OrgTreeNode extends OrgChartNode {
  children: OrgTreeNode[];
}

const CADRE_ORDER = [
  "SM-4", "SM-3", "SM-2", "SM-1",
  "MM-4", "MM-3", "MM-2", "MM-1",
  "JM-4", "JM-3", "JM-2", "JM-1",
  "NM-4", "NM-3", "NM-2", "NM-1",
  "WR-4", "WR-3", "WR-2", "WR-1",
];
const CADRE_RANK = new Map(CADRE_ORDER.map((cadre, index) => [cadre, index]));

export function orgCadreRank(grade: string | null | undefined): number {
  return CADRE_RANK.get(grade?.trim().toUpperCase() ?? "") ?? CADRE_ORDER.length;
}

export function compareOrgCadre(a: OrgChartNode, b: OrgChartNode): number {
  return orgCadreRank(a.grade_cd) - orgCadreRank(b.grade_cd) || a.name.localeCompare(b.name);
}

/**
 * Converts the flat parent-pointer list (rpt_officer -> manager's empcode)
 * into a forest. A node becomes a root when it has no rpt_officer, is its
 * own manager, its manager isn't in the current filtered set, or its manager
 * chain loops back to itself — orphans and bad data are always shown as
 * extra roots, never silently dropped.
 */
export function buildOrgTree(flat: OrgChartNode[]): OrgTreeNode[] {
  const byId = new Map<string, OrgTreeNode>();
  for (const n of flat) byId.set(n.empcode, { ...n, children: [] });

  const roots: OrgTreeNode[] = [];

  for (const node of byId.values()) {
    const parentId = node.rpt_officer?.trim() || "";
    if (!parentId || parentId === node.empcode || !byId.has(parentId)) {
      roots.push(node);
      continue;
    }

    // Cycle guard: walk the manager chain from the parent; if it loops back
    // to `node` before running out of nodes, treat node as a root instead of
    // attaching it — never infinite-recurse on bad RPT_OFFICER data.
    let cur = parentId;
    let hops = 0;
    let cyclic = false;
    while (cur && hops < flat.length + 1) {
      if (cur === node.empcode) { cyclic = true; break; }
      cur = byId.get(cur)?.rpt_officer?.trim() || "";
      hops++;
    }
    if (cyclic) {
      if (process.env.NODE_ENV !== "production") {
        console.warn(`[org-chart] cycle detected in RPT_OFFICER chain at empcode=${node.empcode}; showing as a root`);
      }
      roots.push(node);
      continue;
    }

    byId.get(parentId)!.children.push(node);
  }

  for (const node of byId.values()) node.children.sort(compareOrgCadre);
  roots.sort(compareOrgCadre);
  return roots;
}

/** BFS from each root, returns the set of empcodes expanded by default (top `depth` levels). */
export function computeInitialExpanded(roots: OrgTreeNode[], depth = 2): Set<string> {
  const expanded = new Set<string>();
  let frontier = roots;
  for (let level = 0; level < depth && frontier.length; level++) {
    const next: OrgTreeNode[] = [];
    for (const n of frontier) {
      expanded.add(n.empcode);
      next.push(...n.children);
    }
    frontier = next;
  }
  return expanded;
}

/** All empcodes in the tree — used for "Expand All". */
export function allNodeIds(roots: OrgTreeNode[]): Set<string> {
  const ids = new Set<string>();
  const stack = [...roots];
  while (stack.length) {
    const n = stack.pop()!;
    ids.add(n.empcode);
    stack.push(...n.children);
  }
  return ids;
}

/**
 * Search: the matches, plus each match's line — its manager chain up to the
 * top (preceding) and everyone reporting under it, at any depth (succeeding).
 * `keep` is what the chart shows (everyone else is removed, like the
 * department filter); `matches` render normally and the rest of `keep` is
 * dimmed by the caller.
 */
export function searchLineage(
  flat: OrgChartNode[], isMatch: (n: OrgChartNode) => boolean
): { matches: Set<string>; keep: Set<string> } {
  const byId = new Map(flat.map((n) => [n.empcode, n]));
  const reports = new Map<string, string[]>();
  for (const n of flat) {
    const m = n.rpt_officer?.trim() || "";
    if (!m || m === n.empcode) continue;
    if (!reports.has(m)) reports.set(m, []);
    reports.get(m)!.push(n.empcode);
  }
  const matches = new Set(flat.filter(isMatch).map((n) => n.empcode));
  const keep = new Set<string>();
  for (const id of matches) {
    // Up: the manager chain (stops at a loop or a manager outside the set).
    let cur: string = id;
    while (cur && byId.has(cur) && !keep.has(cur)) {
      keep.add(cur);
      cur = byId.get(cur)!.rpt_officer?.trim() || "";
    }
    // Down: the whole team under the match.
    const stack = [...(reports.get(id) ?? [])];
    while (stack.length) {
      const d = stack.pop()!;
      if (keep.has(d)) continue;
      keep.add(d);
      stack.push(...(reports.get(d) ?? []));
    }
  }
  return { matches, keep };
}

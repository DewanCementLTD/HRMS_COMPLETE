"use client";

import type { ReactNode } from "react";
import { Tree, TreeNode } from "react-organizational-chart";
import { EmployeeCard, CompanyRootCard, CardGroup } from "./OrgChartCard";
import { compareOrgCadre, orgCadreRank, type OrgTreeNode } from "./buildOrgTree";
import type { DeptColor } from "./deptColors";

export interface TreeRenderProps {
  expanded: Set<string>;
  onToggleExpand: (empcode: string) => void;
  collapsedGroups: Set<string>;
  onToggleGroup: (key: string) => void;
  photoUrlFor: (empcode: string) => string | null;
  deptColors: Map<string, DeptColor>;
  visibleSet: Set<string> | null; // null = no filter active (nothing dimmed)
  interactive: boolean;
  /** Stacked teams wrap into another column after this many cards. */
  maxRows?: number;
  /** From this depth down, subtrees are listed vertically (compact print layout). */
  compactFrom?: number;
}

export const deptGroupKey = (deptNo: string | null) => `dept:${deptNo ?? ""}`;
export const teamGroupKey = (empcode: string) => `team:${empcode}`;

function card(node: OrgTreeNode, depth: number, p: TreeRenderProps) {
  const isExpanded = p.expanded.has(node.empcode);
  return (
    <EmployeeCard
      key={node.empcode}
      node={node}
      depth={depth}
      photoUrl={p.photoUrlFor(node.empcode)}
      deptColor={node.dept_no ? p.deptColors.get(node.dept_no) ?? null : null}
      dimmed={p.visibleSet !== null && !p.visibleSet.has(node.empcode)}
      isExpanded={isExpanded}
      onToggle={p.interactive ? () => p.onToggleExpand(node.empcode) : undefined}
    />
  );
}

const STUB = "absolute -left-5 w-5 border-t-[1.5px] border-dashed border-gray-400";

/** A manager with their whole team listed downward and indented. */
function CompactSubtree({ node, depth, p }: { node: OrgTreeNode; depth: number; p: TreeRenderProps }) {
  const open = p.expanded.has(node.empcode) && node.children.length > 0;
  return (
    <div className="inline-flex flex-col items-start text-left align-top">
      {card(node, depth, p)}
      {open && (
        <div className="ml-10 pl-5 pt-1 flex flex-col items-start gap-2 border-l-[1.5px] border-dashed border-gray-400">
          {childRuns(node.children).map((run) => (
            <div key={run.nodes[0].empcode} className="relative">
              <span className={STUB} style={{ top: run.kind === "branch" ? 48 : 60 }} />
              {run.kind === "branch" ? (
                <CompactSubtree node={run.nodes[0]} depth={depth + 1} p={p} />
              ) : run.nodes.length > 1 ? (
                <CardGroup count={run.nodes.length} maxRows={p.maxRows}>
                  {run.nodes.map((leaf) => card(leaf, depth + 1, p))}
                </CardGroup>
              ) : (
                card(run.nodes[0], depth + 1, p)
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

type ChildRun = { kind: "branch" | "leaves"; nodes: OrgTreeNode[] };

function childRuns(children: OrgTreeNode[]): ChildRun[] {
  const runs: ChildRun[] = [];
  for (const child of children) {
    if (child.children.length > 0) {
      runs.push({ kind: "branch", nodes: [child] });
    } else {
      const last = runs[runs.length - 1];
      if (last?.kind === "leaves") last.nodes.push(child);
      else runs.push({ kind: "leaves", nodes: [child] });
    }
  }
  return runs;
}

function renderNode(node: OrgTreeNode, depth: number, p: TreeRenderProps): ReactNode {
  if (p.compactFrom !== undefined && depth >= p.compactFrom && node.children.length > 0) {
    return <TreeNode key={node.empcode} label={<CompactSubtree node={node} depth={depth} p={p} />} />;
  }
  // Children are built as an array: the library counts a `false` child as a
  // child and draws a dangling connector under collapsed cards.
  const kids: ReactNode[] = [];
  if (p.expanded.has(node.empcode)) {
    // Keep sibling order by cadre while grouping adjacent leaf-only teams to
    // retain the compact layout.
    for (const run of childRuns(node.children)) {
      if (run.kind === "branch") {
        kids.push(renderNode(run.nodes[0], depth + 1, p));
      } else if (run.nodes.length > 1) {
        kids.push(
          <TreeNode
            key={`${teamGroupKey(node.empcode)}:${run.nodes[0].empcode}`}
            label={<CardGroup count={run.nodes.length} maxRows={p.maxRows}>{run.nodes.map((leaf) => card(leaf, depth + 1, p))}</CardGroup>}
          />
        );
      } else {
        const leaf = run.nodes[0];
        kids.push(<TreeNode key={leaf.empcode} label={card(leaf, depth + 1, p)} />);
      }
    }
  }
  return <TreeNode key={node.empcode} label={card(node, depth, p)}>{kids}</TreeNode>;
}

export function OrgChartTree({
  roots, companyName, compc, subtitle, total, ...p
}: {
  roots: OrgTreeNode[];
  companyName: string;
  compc?: string;
  subtitle?: string;
  total: number;
} & TreeRenderProps) {
  const heads = roots.filter((r) => r.children.length > 0);
  const loners = roots.filter((r) => r.children.length === 0).sort(compareOrgCadre);

  // Employees with no reporting line are grouped by department under the
  // company, so they are still shown without turning into one endless row.
  const byDept = new Map<string, OrgTreeNode[]>();
  for (const n of loners) {
    const k = n.dept_no ?? "";
    if (!byDept.has(k)) byDept.set(k, []);
    byDept.get(k)!.push(n);
  }
  const deptGroups = [...byDept.entries()]
    .map(([deptNo, nodes]) => ({
      deptNo,
      nodes: nodes.sort(compareOrgCadre),
      name: nodes[0].department || "No department",
      cadreRank: Math.min(...nodes.map((node) => orgCadreRank(node.grade_cd))),
    }))
    .filter((g) => p.visibleSet === null || g.nodes.some((n) => p.visibleSet!.has(n.empcode)))
    .sort((a, b) => a.cadreRank - b.cadreRank || a.name.localeCompare(b.name));

  const kids = [
    ...heads.map((head) => ({
      cadreRank: orgCadreRank(head.grade_cd),
      name: head.name,
      key: head.empcode,
      content: renderNode(head, 0, p),
    })),
    ...deptGroups.map((group) => {
      const key = deptGroupKey(group.deptNo || null);
      return {
        cadreRank: group.cadreRank,
        name: group.name,
        key,
        content: (
          <TreeNode
            key={key}
            label={
              <CardGroup
                title={group.name}
                color={p.deptColors.get(group.deptNo)?.dot}
                count={group.nodes.length}
                maxRows={p.maxRows}
                collapsed={p.collapsedGroups.has(key)}
                onToggle={p.interactive ? () => p.onToggleGroup(key) : undefined}
              >
                {group.nodes.map((node) => card(node, 1, p))}
              </CardGroup>
            }
          />
        ),
      };
    }),
  ]
    .sort((a, b) => a.cadreRank - b.cadreRank || a.name.localeCompare(b.name))
    .map((item) => item.content);

  return (
    <div className="px-6 py-6">
      <Tree
        lineWidth="1.5px"
        lineColor="#9ca3af"
        lineStyle="dashed"
        lineHeight="28px"
        lineBorderRadius="10px"
        nodePadding="10px"
        label={<CompanyRootCard companyName={companyName} compc={compc} subtitle={subtitle} total={total} />}
      >
        {kids}
      </Tree>
    </div>
  );
}


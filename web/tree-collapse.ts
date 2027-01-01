import type { Graph } from "../src/graph";
import { relative } from "./common";

type Link = Graph["relationships"][number];

export type CollapseDirection = "up" | "down";

export type CollapseIndex = {
  anchorId: string;
  component: Set<string>;
  ancestry: Set<string>;
  parentsOf: Map<string, string[]>;
  childrenOf: Map<string, string[]>;
  adjacent: Map<string, Set<string>>;
  branches: Map<string, { hidden: Set<string>; direction: CollapseDirection }>;
  sideCouples: Map<string, Set<string>>;
};

export type VisibilityResult = {
  visibleIds: Set<string>;
  hiddenTotal: number;
  hiddenByNode: Map<string, number>;
};

function edgeKey(a: string, b: string) {
  return a < b ? a + "\0" + b : b + "\0" + a;
}

// Mirrors family-layout.ts link selection so collapse matches rendered lines.
function activeLinks(g: Graph): Link[] {
  const known = new Set(g.people.map((p) => p.id));
  const groups = new Map(g.people.map((p) => [p.id, [p.id]]));
  const join = (a: string, b: string) => {
    let left = groups.get(a)!,
      right = groups.get(b)!;
    if (left === right) return false;
    if (left.length < right.length) [left, right] = [right, left];
    left.push(...right);
    for (const id of right) groups.set(id, left);
    return true;
  };
  const direct: Link[] = [];
  const additional: Link[] = [];
  for (const r of g.relationships) {
    if (!known.has(r.from) || !known.has(r.to)) continue;
    if (r.kind === "parent" || r.kind === "partner") {
      join(r.from, r.to);
      direct.push(r);
    } else {
      additional.push(r);
    }
  }
  const priority = {
    guardian: 0,
    sibling: 1,
    uncle_aunt: 2,
    cousin: 3,
    parent: 0,
    partner: 0,
  };
  additional.sort((a, b) => priority[a.kind] - priority[b.kind]);
  return direct.concat(additional.filter((r) => join(r.from, r.to)));
}

function bfsReachable(
  start: string,
  adjacent: Map<string, Set<string>>,
  cutEdges: Set<string>,
  stopNodes: Set<string>,
): Set<string> {
  const visited = new Set<string>();
  if (!adjacent.has(start)) return visited;
  visited.add(start);
  const queue = [start];
  for (let i = 0; i < queue.length; i++) {
    const cur = queue[i];
    if (stopNodes.has(cur)) continue;
    for (const next of adjacent.get(cur) ?? []) {
      if (visited.has(next)) continue;
      if (cutEdges.has(edgeKey(cur, next))) continue;
      visited.add(next);
      queue.push(next);
    }
  }
  return visited;
}

function cutsForNode(
  u: string,
  anchorId: string,
  ancestry: Set<string>,
  parentsOf: Map<string, string[]>,
  childrenOf: Map<string, string[]>,
): {
  cutEdges: string[];
  stopNode: boolean;
  direction: CollapseDirection;
} {
  if (u === anchorId) {
    const cutEdges: string[] = [];
    for (const child of childrenOf.get(anchorId) ?? []) {
      for (const parent of parentsOf.get(child) ?? []) {
        cutEdges.push(edgeKey(parent, child));
      }
    }
    return { cutEdges, stopNode: false, direction: "down" };
  }
  if (ancestry.has(u)) {
    const parents = parentsOf.get(u) ?? [];
    if (parents.length > 0) {
      return {
        cutEdges: parents.map((p) => edgeKey(u, p)),
        stopNode: false,
        direction: "up",
      };
    }
    const sideChildren = (childrenOf.get(u) ?? []).filter(
      (c) => !ancestry.has(c),
    );
    const cutEdges: string[] = [];
    for (const child of sideChildren) {
      for (const parent of parentsOf.get(child) ?? []) {
        cutEdges.push(edgeKey(parent, child));
      }
    }
    return { cutEdges, stopNode: false, direction: "down" };
  }
  return { cutEdges: [], stopNode: true, direction: "down" };
}

export function buildCollapseIndex(g: Graph, rootId?: string): CollapseIndex {
  const anchorId =
    (rootId && g.people.some((p) => p.id === rootId) ? rootId : "") ||
    (g.root && g.people.some((p) => p.id === g.root) ? g.root : "") ||
    g.people[0]?.id ||
    "";

  const parentsOf = new Map<string, string[]>();
  const childrenOf = new Map<string, string[]>();
  const adjacent = new Map<string, Set<string>>(
    g.people.map((p) => [p.id, new Set<string>()]),
  );

  const links = activeLinks(g);
  for (const r of links) {
    adjacent.get(r.from)!.add(r.to);
    adjacent.get(r.to)!.add(r.from);
    if (r.kind === "parent") {
      const ps = parentsOf.get(r.to) ?? [];
      if (!ps.includes(r.from)) ps.push(r.from);
      parentsOf.set(r.to, ps);
      const cs = childrenOf.get(r.from) ?? [];
      if (!cs.includes(r.to)) cs.push(r.to);
      childrenOf.set(r.from, cs);
    }
  }

  const ancestry = new Set<string>();
  if (anchorId) {
    ancestry.add(anchorId);
    for (const id of ancestry) {
      for (const p of parentsOf.get(id) ?? []) ancestry.add(p);
    }
  }

  const component = anchorId
    ? bfsReachable(anchorId, adjacent, new Set(), new Set())
    : new Set<string>();

  const branches = new Map<
    string,
    { hidden: Set<string>; direction: CollapseDirection }
  >();
  const sideCouples = new Map<string, Set<string>>();

  for (const u of component) {
    const { cutEdges, stopNode, direction } = cutsForNode(
      u,
      anchorId,
      ancestry,
      parentsOf,
      childrenOf,
    );
    if (!stopNode && cutEdges.length === 0) continue;
    const reachable = bfsReachable(
      anchorId,
      adjacent,
      new Set(cutEdges),
      stopNode ? new Set([u]) : new Set(),
    );
    const hidden = new Set<string>();
    for (const id of component) {
      if (!reachable.has(id) && id !== u) hidden.add(id);
    }
    if (hidden.size > 0) {
      branches.set(u, { hidden, direction });
      if (ancestry.has(u) && u !== anchorId && !(parentsOf.get(u)?.length)) {
        const coParents = new Set<string>();
        for (const child of childrenOf.get(u) ?? []) {
          if (ancestry.has(child)) continue;
          for (const p of parentsOf.get(child) ?? []) {
            if (p !== u && ancestry.has(p) && !(parentsOf.get(p)?.length)) {
              coParents.add(p);
            }
          }
        }
        if (coParents.size > 0) sideCouples.set(u, coParents);
      }
    }
  }

  return {
    anchorId,
    component,
    ancestry,
    parentsOf,
    childrenOf,
    adjacent,
    branches,
    sideCouples,
  };
}

export function computeVisibility(
  g: Graph,
  index: CollapseIndex,
  collapsed: ReadonlySet<string>,
): VisibilityResult {
  const cutEdges = new Set<string>();
  const stopNodes = new Set<string>();

  for (const u of collapsed) {
    if (!index.branches.has(u)) continue;
    const spec = cutsForNode(
      u,
      index.anchorId,
      index.ancestry,
      index.parentsOf,
      index.childrenOf,
    );
    for (const e of spec.cutEdges) cutEdges.add(e);
    if (spec.stopNode) stopNodes.add(u);
  }

  const visibleIds = index.anchorId
    ? bfsReachable(index.anchorId, index.adjacent, cutEdges, stopNodes)
    : new Set<string>();

  // Keep people in disconnected components visible.
  for (const p of g.people) {
    if (!index.component.has(p.id)) visibleIds.add(p.id);
  }

  const hiddenByNode = new Map<string, number>();
  for (const u of collapsed) {
    if (!visibleIds.has(u)) continue;
    const branch = index.branches.get(u);
    if (!branch) continue;
    let count = 0;
    for (const id of branch.hidden) {
      if (!visibleIds.has(id)) count++;
    }
    if (count > 0) hiddenByNode.set(u, count);
  }

  const hiddenTotal = g.people.length - visibleIds.size;
  return { visibleIds, hiddenTotal, hiddenByNode };
}

export function toggleCollapsed(
  index: CollapseIndex,
  collapsed: ReadonlySet<string>,
  id: string,
): Set<string> {
  if (!index.branches.has(id)) return new Set(collapsed);
  const next = new Set(collapsed);
  if (next.has(id)) {
    next.delete(id);
    // If a top-level ancestor shares its side-children cut with a co-parent,
    // expanding either parent should reveal those children immediately.
    for (const partner of index.sideCouples.get(id) ?? []) {
      next.delete(partner);
    }
  } else {
    next.add(id);
  }
  return next;
}

export function collapseAllTargets(index: CollapseIndex): Set<string> {
  const targets = new Set<string>();
  for (const id of index.branches.keys()) {
    let insideOther = false;
    for (const [other, info] of index.branches) {
      if (other !== id && info.hidden.has(id)) {
        insideOther = true;
        break;
      }
    }
    if (!insideOther) targets.add(id);
  }
  return targets;
}

export function expandToReveal(
  g: Graph,
  index: CollapseIndex,
  collapsed: ReadonlySet<string>,
  targetId: string,
): Set<string> {
  if (!targetId || collapsed.size === 0) return new Set(collapsed);
  const { visibleIds } = computeVisibility(g, index, collapsed);
  if (visibleIds.has(targetId)) return new Set(collapsed);

  const next = new Set(collapsed);
  for (const u of collapsed) {
    if (index.branches.get(u)?.hidden.has(targetId)) {
      next.delete(u);
      for (const partner of index.sideCouples.get(u) ?? []) {
        next.delete(partner);
      }
    }
  }
  // Safety fallback for multi-path pedigree collapse: if still hidden, clear remaining blockers.
  if (!computeVisibility(g, index, next).visibleIds.has(targetId)) {
    next.clear();
  }
  return next;
}

export function sideParentsFor(
  index: CollapseIndex,
  focusId: string,
): { sideRootId: string; parents: string[] } | null {
  const candidates = [focusId, index.anchorId];
  for (const root of candidates) {
    if (!root) continue;
    const parents = index.parentsOf.get(root) ?? [];
    if (
      parents.length >= 2 &&
      parents.some((p) => index.branches.has(p))
    ) {
      return { sideRootId: root, parents };
    }
  }
  return null;
}

export function focusOnlySide(
  g: Graph,
  index: CollapseIndex,
  collapsed: ReadonlySet<string>,
  sideRootId: string,
  keepParentId: string,
): Set<string> {
  let next = expandToReveal(g, index, collapsed, sideRootId);
  next = expandToReveal(g, index, next, keepParentId);
  next.delete(keepParentId);
  // Expand nested collapses inside the chosen side so the whole side is visible.
  const keepBranch = index.branches.get(keepParentId);
  if (keepBranch) {
    for (const id of keepBranch.hidden) next.delete(id);
  }
  for (const p of index.parentsOf.get(sideRootId) ?? []) {
    if (p !== keepParentId && index.branches.has(p)) {
      next.add(p);
    }
  }
  return next;
}

export function filterGraph(g: Graph, visibleIds: ReadonlySet<string>): Graph {
  if (visibleIds.size === g.people.length) return g;
  return {
    ...g,
    people: g.people.filter((p) => visibleIds.has(p.id)),
    relationships: g.relationships.filter(
      (r) => visibleIds.has(r.from) && visibleIds.has(r.to),
    ),
  };
}

export function collapseStorageKey(pathname: string, title?: string): string {
  return "family.treeCollapsed:" + pathname + ":" + (title || "archive");
}

export function loadCollapsed(
  storage: Pick<Storage, "getItem"> | undefined,
  key: string,
  index: CollapseIndex,
): Set<string> {
  if (!storage) return new Set();
  try {
    const raw = storage.getItem(key);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(
      parsed.filter(
        (id): id is string => typeof id === "string" && index.branches.has(id),
      ),
    );
  } catch {
    return new Set();
  }
}

export function saveCollapsed(
  storage: Pick<Storage, "setItem" | "removeItem"> | undefined,
  key: string,
  collapsed: ReadonlySet<string>,
): void {
  if (!storage) return;
  try {
    if (collapsed.size === 0) storage.removeItem(key);
    else storage.setItem(key, JSON.stringify([...collapsed]));
  } catch {}
}

// Keep unused-import-free reference if needed by callers
export { relative };

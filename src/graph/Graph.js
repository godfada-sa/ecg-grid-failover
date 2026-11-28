// language: JavaScript (ES module), file: src/graph/Graph.js
// A minimal, inspectable WEIGHTED GRAPH stored as an ADJACENCY LIST.
//
// This is the data structure the whole project demonstrates. It is deliberately
// written without clever abstractions so a presenter can open devtools, type
// `graph.adjacency` and read the structure straight off the console.
//
//   adjacency: Map<vertexId, Array<{ to, edgeId, weight }>>
//
// An undirected edge therefore appears twice: once in each endpoint's list.
// That duplicate is the point — it is what makes traversal O(1) per neighbour.

export class WeightedGraph {
  constructor({ directed = false } = {}) {
    this.directed = directed;
    /** @type {Map<string, Array<{to: string, edgeId: string, weight: number}>>} */
    this.adjacency = new Map();
  }

  addVertex(id) {
    if (!this.adjacency.has(id)) this.adjacency.set(id, []);
    return this;
  }

  addEdge(edgeId, from, to, weight) {
    this.addVertex(from);
    this.addVertex(to);
    this.adjacency.get(from).push({ to, edgeId, weight });
    if (!this.directed) this.adjacency.get(to).push({ to: from, edgeId, weight });
    return this;
  }

  removeEdge(edgeId) {
    for (const list of this.adjacency.values()) {
      const i = list.findIndex((entry) => entry.edgeId === edgeId);
      if (i >= 0) list.splice(i, 1);
    }
    return this;
  }

  neighbors(id) {
    return this.adjacency.get(id) ?? [];
  }

  vertices() {
    return [...this.adjacency.keys()];
  }

  vertexCount() {
    return this.adjacency.size;
  }

  edgeCount() {
    let half = 0;
    for (const list of this.adjacency.values()) half += list.length;
    return this.directed ? half : half / 2;
  }

  /**
   * BREADTH-FIRST SEARCH.
   * Explores layer by layer using a FIFO queue, so the discovery order is the
   * shortest (fewest-hops) order from the source.
   *
   * @param {string} sourceId
   * @param {(entry: {to:string, edgeId:string, weight:number}, fromId: string) => boolean} isTraversable
   *        filter — only edges that are actually closed (conducting) may be walked.
   * @param {(a, b) => number} [orderFn] tie-break for neighbour expansion order.
   * @returns {{order: string[], depth: Map<string,number>, parents: Map<string,{via:string, edgeId:string}>}}
   */
  bfs(sourceId, isTraversable = () => true, orderFn = null) {
    const order = [];
    const depth = new Map();
    const parents = new Map();
    const visited = new Set();

    if (!this.adjacency.has(sourceId)) {
      return { order, depth, parents };
    }

    const queue = [sourceId];
    visited.add(sourceId);
    depth.set(sourceId, 0);
    parents.set(sourceId, null);

    while (queue.length > 0) {
      const current = queue.shift(); // FIFO — this is what makes it breadth-first
      order.push(current);

      let neighbours = this.neighbors(current).filter((entry) => isTraversable(entry, current));
      if (orderFn) neighbours = [...neighbours].sort(orderFn);

      for (const entry of neighbours) {
        if (visited.has(entry.to)) continue; // already discovered -> no cycle enqueue
        visited.add(entry.to);
        depth.set(entry.to, depth.get(current) + 1);
        parents.set(entry.to, { via: current, edgeId: entry.edgeId });
        queue.push(entry.to);
      }
    }

    return { order, depth, parents };
  }

  /**
   * DIJKSTRA — single-source shortest path on non-negative weights.
   * A linear-scan priority queue is used on purpose: 11 vertices, and the
   * scan order is readable when the presenter steps through it.
   *
   * @param {string} sourceId
   * @param {(entry) => number|null} weightOf  cost of walking this edge, or null if blocked.
   * @returns {{dist: Map<string,number>, prev: Map<string,{via:string, edgeId:string}>, trace: Array}}
   */
  dijkstra(sourceId, weightOf) {
    const dist = new Map();
    const prev = new Map();
    const settled = new Set();
    const trace = [];

    for (const v of this.vertices()) dist.set(v, Infinity);
    dist.set(sourceId, 0);

    const frontier = [sourceId];

    while (frontier.length > 0) {
      // pick the unsettled vertex with the smallest tentative distance
      frontier.sort((a, b) => dist.get(a) - dist.get(b));
      const current = frontier.shift();
      if (settled.has(current)) continue;
      settled.add(current);
      trace.push({ vertex: current, dist: dist.get(current) });

      for (const entry of this.neighbors(current)) {
        if (settled.has(entry.to)) continue;
        const cost = weightOf(entry, current);
        if (cost === null || cost === undefined || !Number.isFinite(cost)) continue;
        const candidate = dist.get(current) + cost;
        if (candidate < dist.get(entry.to)) {
          dist.set(entry.to, candidate);
          prev.set(entry.to, { via: current, edgeId: entry.edgeId });
          if (!frontier.includes(entry.to)) frontier.push(entry.to);
        }
      }
    }

    return { dist, prev, trace };
  }

  /** Rebuild the vertex path to `targetId` from a Dijkstra `prev` map. */
  pathTo(prev, targetId) {
    const path = [targetId];
    let cursor = targetId;
    let guard = 0;
    while (prev.has(cursor) && guard++ < 256) {
      const step = prev.get(cursor);
      if (!step) break;
      path.unshift(step.via);
      cursor = step.via;
    }
    return path;
  }

  /** The adjacency list, formatted for display. */
  adjacencyList() {
    const rows = [];
    for (const [vertex, list] of this.adjacency) {
      rows.push({
        vertex,
        edges: list.map((e) => ({ to: e.to, edgeId: e.edgeId, weight: e.weight })),
      });
    }
    return rows;
  }
}

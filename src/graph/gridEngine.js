// language: JavaScript (ES module), file: src/graph/gridEngine.js
// The grid simulation layer. Sits on top of WeightedGraph and owns every rule
// the UI is allowed to bend:
//
//   1. runBFS()              -> reachability / blackout detection
//   2. calculateEdgeLoads()  -> cumulative downstream demand on the spanning tree
//   3. findSafeReroute()     -> Dijkstra-ranked, capacity-checked tie-line closing
//
// Vocabulary used throughout:
//   closed  = the switch is shut, current can flow  (status active | overloaded)
//   open    = the switch is open, no current        (status standby)
//   tripped = the cable is physically broken        (status tripped)

import { WeightedGraph } from './Graph.js';
import { GRID_NODES, GRID_EDGES, SOURCE_ID } from '../data/gridData.js';

/** Statuses in which an edge physically conducts power. */
export const CLOSED_STATUSES = new Set(['active', 'overloaded']);

const isClosed = (edge) => CLOSED_STATUSES.has(edge.status);

export class GridEngine {
  constructor({ nodes = GRID_NODES, edges = GRID_EDGES, sourceId = SOURCE_ID } = {}) {
    this.sourceId = sourceId;

    // Clone the static data so runtime state never contaminates the source.
    this.nodes = new Map(nodes.map((n) => [n.id, { ...n, powered: false }]));
    this.edges = new Map(
      edges.map((e) => [
        e.id,
        { ...e, status: e.isBackup ? 'standby' : 'active', currentLoadMW: 0 },
      ]),
    );

    // Build the adjacency list once. Weights are capacities (MW).
    this.graph = new WeightedGraph();
    for (const n of nodes) this.graph.addVertex(n.id);
    for (const e of edges) this.graph.addEdge(e.id, e.source, e.target, e.capacityMW);

    this.lastBfs = null;
    this.lastLoad = null;
    this.overloads = [];

    this.recompute();
  }

  // ---------------------------------------------------------------- helpers

  nodeList() {
    return [...this.nodes.values()];
  }

  edgeList() {
    return [...this.edges.values()];
  }

  edgeBetween(a, b) {
    return this.edgeList().find(
      (e) => (e.source === a && e.target === b) || (e.source === b && e.target === a),
    );
  }

  isClosedEdge(edge) {
    return isClosed(edge);
  }

  /** Neighbour entries for a vertex, each enriched with its live edge state. */
  neighbourEntries(vertexId) {
    return this.graph.neighbors(vertexId).map((entry) => ({
      ...entry,
      edge: this.edges.get(entry.edgeId),
      node: this.nodes.get(entry.to),
    }));
  }

  /**
   * Recompute the whole derived state. Cheap enough (11 vertices) to run on
   * every interaction, which keeps the UI and the data structure from drifting.
   */
  recompute() {
    const bfs = this.runBFS(this.sourceId);
    const load = this.calculateEdgeLoads(bfs);
    this.lastBfs = bfs;
    this.lastLoad = load;
    this.overloads = this.edgeList().filter((e) => e.status === 'overloaded');
    return { bfs, load };
  }

  // ------------------------------------------------------ 1. reachability

  /**
   * BREADTH-FIRST SEARCH from the bulk supply point over closed lines only.
   * Anything the queue never reaches is a blackout vertex — that is the entire
   * definition of "islanding" in this model.
   *
   * Neighbour expansion is ordered primary-feeder-first so the resulting BFS
   * tree prefers real feeders over standby ties when both could reach a node.
   */
  runBFS(sourceId = this.sourceId) {
    const orderFn = (a, b) => {
      const ea = this.edges.get(a.edgeId);
      const eb = this.edges.get(b.edgeId);
      if (ea.isBackup !== eb.isBackup) return ea.isBackup ? 1 : -1;
      return a.to.localeCompare(b.to);
    };

    const { order, depth, parents } = this.graph.bfs(
      sourceId,
      (entry) => isClosed(this.edges.get(entry.edgeId)),
      orderFn,
    );

    const reached = new Set(order);
    const poweredNodes = [];
    const blackoutNodes = [];

    for (const node of this.nodes.values()) {
      const powered = reached.has(node.id);
      node.powered = powered;
      node.depth = powered ? depth.get(node.id) : null;
      (powered ? poweredNodes : blackoutNodes).push(node.id);
    }

    return { order, depth, parents, poweredNodes, blackoutNodes };
  }

  // -------------------------------------------------------- 2. load flow

  /**
   * LOAD FLOW over the BFS spanning tree.
   *
   * Every vertex except the source has exactly one parent edge in the tree.
   * Walking the BFS order backwards accumulates each subtree's demand upward,
   * so the load on a parent edge is the sum of everything hanging below it.
   * That single reverse pass is O(V + E) and is exactly how a radial feeder
   * actually carries load.
   *
   * Edges that are closed but redundant (a paralleled tie-line not used by the
   * tree) carry 0 MW in this model — the tree is the path the current takes.
   */
  calculateEdgeLoads(bfs = this.lastBfs ?? this.runBFS()) {
    const { order, parents } = bfs;

    // subtree demand, seeded with each vertex's own demand
    const subtree = new Map();
    for (const node of this.nodes.values()) subtree.set(node.id, node.demandMW);

    for (let i = order.length - 1; i >= 0; i -= 1) {
      const id = order[i];
      const parent = parents.get(id);
      if (!parent) continue;
      subtree.set(parent.via, subtree.get(parent.via) + subtree.get(id));
    }

    const loads = new Map();
    for (const edge of this.edges.values()) {
      let load = 0;
      if (isClosed(edge)) {
        // which endpoint is the child in the tree?
        const pA = parents.get(edge.source);
        const pB = parents.get(edge.target);
        if (pA && pA.edgeId === edge.id) load = subtree.get(edge.source);
        else if (pB && pB.edgeId === edge.id) load = subtree.get(edge.target);
        else load = 0; // closed but redundant
      }
      edge.currentLoadMW = load;
      loads.set(edge.id, load);
    }

    // Derive overload status without destroying operator intent.
    for (const edge of this.edges.values()) {
      if (!isClosed(edge)) continue;
      edge.status = edge.currentLoadMW > edge.capacityMW ? 'overloaded' : 'active';
    }

    const overloaded = this.edgeList().filter((e) => e.status === 'overloaded');
    return { loads, subtree, overloaded };
  }

  // ------------------------------------------------------- 3. rerouting

  /**
   * Group blackout vertices into islands.
   * An island is a set of unpowered vertices still wired together by closed
   * lines — i.e. one switch-close away from being energised as a block.
   */
  blackoutIslands() {
    const seen = new Set();
    const islands = [];

    for (const node of this.nodes.values()) {
      if (node.powered || seen.has(node.id)) continue;

      const members = [];
      const queue = [node.id];
      seen.add(node.id);

      while (queue.length > 0) {
        const id = queue.shift();
        members.push(id);
        for (const entry of this.graph.neighbors(id)) {
          const edge = this.edges.get(entry.edgeId);
          const next = this.nodes.get(entry.to);
          if (!next.powered && isClosed(edge) && !seen.has(entry.to)) {
            seen.add(entry.to);
            queue.push(entry.to);
          }
        }
      }

      islands.push({
        nodes: members,
        demandMW: members.reduce((sum, id) => sum + this.nodes.get(id).demandMW, 0),
      });
    }

    return islands;
  }

  /** Standby tie-lines that bridge a powered vertex to a blackout vertex. */
  rerouteCandidates(islands = this.blackoutIslands()) {
    const candidates = [];

    for (const edge of this.edges.values()) {
      if (!edge.isBackup || edge.status !== 'standby') continue;

      const a = this.nodes.get(edge.source);
      const b = this.nodes.get(edge.target);
      if (!a || !b || a.powered === b.powered) continue;

      const islandNodeId = a.powered ? b.id : a.id;
      const island = islands.find((is) => is.nodes.includes(islandNodeId));
      if (!island) continue;

      candidates.push({
        id: edge.id,
        edge,
        island,
        poweredNodeId: a.powered ? a.id : b.id,
        blackoutNodeId: islandNodeId,
        projectedLoadMW: island.demandMW,
        spareMW: edge.capacityMW - island.demandMW,
        loadRatio: island.demandMW / edge.capacityMW,
      });
    }

    return candidates;
  }

  _snapshot() {
    return {
      edges: this.edgeList().map((e) => ({
        id: e.id,
        status: e.status,
        currentLoadMW: e.currentLoadMW,
      })),
      nodes: this.nodeList().map((n) => ({ id: n.id, powered: n.powered, depth: n.depth })),
    };
  }

  _restore(snap) {
    for (const saved of snap.edges) {
      const edge = this.edges.get(saved.id);
      edge.status = saved.status;
      edge.currentLoadMW = saved.currentLoadMW;
    }
    for (const saved of snap.nodes) {
      const node = this.nodes.get(saved.id);
      node.powered = saved.powered;
      node.depth = saved.depth;
    }
  }

  /**
   * Dry-run a candidate: close it, recompute everything, record the damage,
   * then roll the grid back. This is what lets the simulator say
   * "that tie-line would overload" without actually breaking the board.
   */
  simulateClose(edgeId) {
    const snap = this._snapshot();
    const edge = this.edges.get(edgeId);
    const before = new Set(this.nodeList().filter((n) => n.powered).map((n) => n.id));

    edge.status = 'active';
    this.recompute();

    const overloaded = this.edgeList()
      .filter((e) => e.status === 'overloaded')
      .map((e) => ({ id: e.id, loadMW: e.currentLoadMW, capacityMW: e.capacityMW }));

    const newlyPowered = this.nodeList().filter((n) => n.powered && !before.has(n.id)).map((n) => n.id);

    this._restore(snap);
    return { overloaded, newlyPowered };
  }

  /**
   * Capacity-aware path search with Dijkstra.
   *
   * Edge cost = 1 + 4 * (load / capacity). Cheap hops that are lightly loaded
   * win; a hop already running at its limit costs 5x. Blocked lines return null
   * and are removed from the frontier entirely.
   *
   * @param {string} candidateEdgeId  the standby tie-line we are considering
   * @param {number} projectedLoadMW  load the tie-line would carry
   */
  stressRoute(candidateEdgeId, projectedLoadMW) {
    const weightOf = (entry) => {
      const edge = this.edges.get(entry.edgeId);
      if (!edge) return null;
      const conducting = isClosed(edge) || edge.id === candidateEdgeId;
      if (!conducting) return null;
      const load = edge.id === candidateEdgeId ? projectedLoadMW : edge.currentLoadMW;
      const ratio = load / edge.capacityMW;
      if (ratio > 1) return null; // over capacity: not a viable route at all
      return 1 + ratio * 4;
    };

    return this.graph.dijkstra(this.sourceId, weightOf);
  }

  /**
   * AUTO-REROUTE.
   *
   * For every blackout island:
   *   - collect standby ties that touch it
   *   - dry-run each one (simulateClose) to get the true cascade
   *   - rank the survivors by spare capacity, highest first
   *   - close the winner, log the reasoning for every rejected tie
   * Repeat until no island can be safely restored (or 8 passes, as a guard).
   */
  findSafeReroute() {
    const log = [];
    const activated = [];
    const rejected = [];
    let pass = 0;

    while (pass < 8) {
      pass += 1;
      const islands = this.blackoutIslands();
      if (islands.length === 0) break;

      const candidates = this.rerouteCandidates(islands);
      if (candidates.length === 0) {
        log.push({
          kind: 'bad',
          msg: 'No standby tie-line touches the blackout island. No safe reroute exists. Restore a primary feeder.',
        });
        break;
      }

      const evaluated = candidates.map((c) => ({ ...c, sim: this.simulateClose(c.id) }));

      // Log every candidate with the arithmetic that decided it.
      for (const c of evaluated) {
        const name = `${this.nodes.get(c.edge.source).short} to ${this.nodes.get(c.edge.target).short}`;
        const spare = c.spareMW;
        // A negative spare is a deficit, and the log should say so in the same
        // words the inspector uses rather than printing "spare -5 MW".
        const headroom =
          spare < 0 ? `over by ${Math.abs(spare)} MW` : `spare ${spare} MW`;
        if (c.sim.overloaded.length > 0) {
          const worst = c.sim.overloaded[0];
          const worstEdge = this.edges.get(worst.id);
          const worstName = `${this.nodes.get(worstEdge.source).short} to ${this.nodes.get(worstEdge.target).short}`;
          log.push({
            kind: 'warn',
            msg: `REJECTED ${name}: ${c.edge.capacityMW} MW max, island needs ${c.projectedLoadMW} MW (${headroom}). Would overload ${worstName} at ${worst.loadMW} MW > ${worst.capacityMW} MW.`,
          });
          rejected.push({ id: c.id, reason: 'overload', spareMW: spare });
        } else {
          log.push({
            kind: 'step',
            msg: `CANDIDATE ${name}: ${c.edge.capacityMW} MW max, island needs ${c.projectedLoadMW} MW (${headroom}). Capacity check passes.`,
          });
        }
      }

      const safe = evaluated
        .filter((c) => c.sim.overloaded.length === 0)
        .sort((a, b) => b.spareMW - a.spareMW || a.loadRatio - b.loadRatio);

      if (safe.length === 0) {
        log.push({
          kind: 'bad',
          msg: 'Every standby tie-line that touches this island would overload. Grid stays in blackout. Intervention required.',
        });
        break;
      }

      const best = safe[0];
      const bestName = `${this.nodes.get(best.edge.source).short} to ${this.nodes.get(best.edge.target).short}`;

      // Dijkstra explanation for the winning route.
      const route = this.stressRoute(best.id, best.projectedLoadMW);
      const path = this.graph.pathTo(route.prev, best.blackoutNodeId);
      if (path.length > 1) {
        const cost = route.dist.get(best.blackoutNodeId);
        log.push({
          kind: 'step',
          msg: `Dijkstra least-stressed route ${path.map((id) => this.nodes.get(id).short).join(' → ')}, cost ${Number.isFinite(cost) ? cost.toFixed(2) : '∞'}.`,
        });
      }

      best.edge.status = 'active';
      this.recompute();
      activated.push(best.id);

      // Pluralise for real rather than writing "vertex(es)" — the log is read
      // aloud during the demo, and a bracket in a count is a typo on screen.
      const restored = best.sim.newlyPowered;
      const restoredNames = restored.map((id) => this.nodes.get(id).short).join(', ');
      log.push({
        kind: 'ok',
        msg: `ACTIVATED ${bestName} (${best.edge.capacityMW} MW max, carrying ${best.projectedLoadMW} MW). Restored ${restored.length} ${restored.length === 1 ? 'vertex' : 'vertices'}: ${restoredNames}.`,
      });
    }

    const remaining = this.nodeList().filter((n) => !n.powered);
    if (remaining.length === 0 && activated.length > 0) {
      log.push({ kind: 'ok', msg: 'All vertices re-energised. Grid balanced.' });
    }

    return { activated, rejected, log, complete: remaining.length === 0 };
  }

  // ------------------------------------------------------------ operators

  tripEdge(edgeId) {
    const edge = this.edges.get(edgeId);
    if (!edge) return null;
    edge.status = 'tripped';
    this.recompute();
    return edge;
  }

  repairEdge(edgeId) {
    const edge = this.edges.get(edgeId);
    if (!edge) return null;
    edge.status = edge.isBackup ? 'standby' : 'active';
    this.recompute();
    return edge;
  }

  /** Manually close/open a standby tie-line. Closing an unsafe one is allowed —
   *  that is how the presenter demonstrates an overload on purpose. */
  toggleBackup(edgeId) {
    const edge = this.edges.get(edgeId);
    if (!edge || !edge.isBackup) return null;
    if (edge.status === 'tripped') return null;
    edge.status = edge.status === 'standby' ? 'active' : 'standby';
    this.recompute();
    return edge;
  }

  reset() {
    for (const edge of this.edges.values()) {
      edge.status = edge.isBackup ? 'standby' : 'active';
      edge.currentLoadMW = 0;
    }
    this.recompute();
  }

  /** Pick a random intact primary feeder and trip it. */
  randomFault() {
    const pool = this.edgeList().filter((e) => !e.isBackup && e.status === 'active');
    if (pool.length === 0) return null;
    const pick = pool[Math.floor(Math.random() * pool.length)];
    this.tripEdge(pick.id);
    return pick;
  }

  // ---------------------------------------------------------------- stats

  stats() {
    const nodes = this.nodeList();
    const edges = this.edgeList();
    const powered = nodes.filter((n) => n.powered);
    const totalDemand = nodes.reduce((s, n) => s + n.demandMW, 0);
    const deliveredDemand = powered.reduce((s, n) => s + n.demandMW, 0);

    let status = 'STABLE';
    if (nodes.length - powered.length > 0) status = 'BLACKOUT';
    else if (this.overloads.length > 0) status = 'OVERLOAD';

    return {
      nodeCount: nodes.length,
      edgeCount: edges.length,
      activeNodes: powered.length,
      blackoutNodes: nodes.length - powered.length,
      totalDemandMW: totalDemand,
      deliveredDemandMW: deliveredDemand,
      overloadCount: this.overloads.length,
      trippedCount: edges.filter((e) => e.status === 'tripped').length,
      closedBackups: edges.filter((e) => e.isBackup && isClosed(e)).length,
      status,
    };
  }

  /** Adjacency list shaped for the UI drawer. */
  adjacencyList() {
    const rows = [];
    for (const node of this.nodes.values()) {
      const edges = this.graph.neighbors(node.id).map((entry) => {
        const edge = this.edges.get(entry.edgeId);
        const other = this.nodes.get(entry.to);
        return {
          to: other.id,
          toShort: other.short,
          edgeId: entry.edgeId,
          capacityMW: edge.capacityMW,
          loadMW: edge.currentLoadMW,
          status: edge.status,
          isBackup: edge.isBackup,
        };
      });
      edges.sort((a, b) => a.toShort.localeCompare(b.toShort));
      rows.push({ id: node.id, short: node.short, powered: node.powered, edges });
    }
    return rows;
  }
}

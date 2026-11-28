# ECG Cape Coast Grid Control — Graph Failover Simulator

A single-page simulator that models the Electricity Company of Ghana distribution
network in Cape Coast as a **weighted graph**, and uses **BFS** and **Dijkstra**
to detect blackouts and restore power through standby tie-lines.

No backend, no API keys, no build step. Runs offline.

**Live:** https://godfada-sa.github.io/ecg-grid-failover/

---

## Run it

Two ways, depending on whether you have internet.

**Online** — open the live link above. Nothing to install, works on a phone.

**Offline** — double-click **`start.bat`**.

It serves the folder on `http://localhost:8080` and opens your browser. It uses
Python if installed, otherwise Node (`npx serve`).

> The app uses native ES modules, which browsers refuse to load over `file://`.
> Opening `index.html` directly shows a warning banner instead of a blank page.
> If you have VS Code, the **Live Server** extension works too.

Use the offline path for a presentation. It makes no network request at all —
the fonts are in `src/fonts/` — so a dead classroom connection cannot break it.

---

## File map

```
index.html                 page shell: header HUD, canvas, inspector panel
src/styles.css             dark console theme, all state colours as variables
src/fonts/                 Host Grotesk + Atkinson Hyperlegible Mono, self-hosted
src/data/gridData.js       THE GRAPH INPUT — 11 vertices, 14 weighted edges
src/graph/Graph.js         WeightedGraph: adjacency list, bfs(), dijkstra()
src/graph/gridEngine.js    BFS reachability, load flow, capacity-safe reroute
src/ui/renderer.js         SVG scene: builds once, then mutates attributes
src/ui/panel.js            inspector, trace log, adjacency drawer
src/main.js                composition root — wires engine to UI
tools/verify.mjs           47 assertions against the real engine
tools/prepare.mjs          copies modules to .mjs so Node can import them
start.bat                  local static server
explain.txt                plain-English walkthrough of the graph + every button
```

The two `.woff2` files in `src/fonts/` are the only external assets, and they are
checked in. The app makes no network request at runtime, so it runs in a room
with no wifi. Keep that folder with the rest of the project.

---

## The data structure

`Graph.js` holds a plain adjacency list:

```js
adjacency: Map<vertexId, Array<{ to, edgeId, weight }>>
```

An undirected cable appears **twice** — once in each endpoint's list. That
duplication is what makes neighbour lookup O(1), and it is the thing to point at
when someone asks why a graph is not a table.

**Vertices** — `pedu_bsp` (source), `pedu_junc`, `kotokuraba`, `ucc_science`
(substations), and seven neighbourhood transformers. Each carries `demandMW`.

**Edges** — each cable stores `capacityMW`, which *is* the edge weight. Primary
feeders start closed (`status: 'active'`); standby tie-lines start open
(`status: 'standby'`) and conduct nothing until switched.

Live state, inspectable from the devtools console:

```js
grid.engine.graph.adjacency     // the structure itself
grid.engine.edges               // Map of edge -> { status, currentLoadMW, ... }
grid.engine.lastBfs             // { order, depth, parents, blackoutNodes }
```

---

## The three algorithms

### 1. `runBFS(sourceId)` — reachability and blackout detection

Breadth-first search from Pedu BSP over **closed cables only**, using a FIFO
queue. Anything the queue never reaches is a blackout vertex. That is the whole
definition of an island in this model — no separate rule, just "not visited".

Neighbour expansion is ordered primary-feeder-first so the resulting BFS tree
prefers a real feeder over a standby tie when both could reach a node.

### 2. `calculateEdgeLoads()` — spanning-tree load flow

Every vertex except the source has exactly one **parent edge** in the BFS tree.
Walking the BFS order *backwards* accumulates each subtree's demand upward:

```
for (i = order.length - 1; i >= 0; i--)
    parent.via.demand += order[i].demand
```

One reverse pass, O(V + E). The load on a parent cable is the sum of everything
hanging below it — which is exactly how a radial feeder carries load. If
`currentLoadMW > capacityMW`, the cable flips to `overloaded`.

Closed cables that are **not** in the tree carry 0 MW: the tree is the path the
current actually takes.

### 3. `findSafeReroute()` — capacity-aware restoration

For each blackout island:

1. Collect standby tie-lines with one endpoint powered and one dark.
2. **Dry-run** each one (`simulateClose`) — close it, recompute the entire grid,
   record every overload, then roll the grid back. This is why the simulator can
   say "that tie would overload" without breaking the board.
3. Rank survivors by spare capacity, highest first.
4. Run **Dijkstra** from Pedu BSP with `cost = 1 + 4 × (load / capacity)` and log
   the least-stressed route.
5. Close the winner, recompute, repeat until no island can be restored.

The designed teaching case is cutting **Pedu Junction ↔ Abura** (18 MW):

| tie-line | capacity | island needs | spare | result |
|---|---|---|---|---|
| Kakumdo ↔ Ekon | 6 MW | 11 MW | −5 MW | rejected — would overload |
| Abura ↔ UCC Science | 16 MW | 11 MW | +5 MW | **activated** |

The weak tie is also *cascading*: forcing 11 MW the long way round
(`bsp → junc → kotokuraba → ekon → kakumdo`) pushes the 25 MW central feeder to
28 MW. The trace log names every cable that breaks.

---

## Presentation script (about four minutes)

1. **Boot** — 11/11 nodes, 55/55 MW, badge **STABLE**. Open the Adjacency List
   drawer. Say: *"this is the whole data structure — each vertex points at its
   neighbours and the weight of the cable between them."*
2. **Click Pedu BSP.** Inspector shows demand 0, BFS depth 0, fed from *source*,
   and its two incident edges. Hover a node to isolate its neighbourhood.
3. **Click Pedu Junction ↔ Abura, hit Trip / Cut Cable.** Badge turns
   **BLACKOUT**, 9/11 nodes, 44/55 MW. The trace log prints the BFS queue and
   names the two disconnected vertices. Note the Abura↔Kakumdo cable goes grey:
   it is still closed, but no current flows because the island has no supply.
4. **Click Kakumdo ↔ Ekon, Close Tie-Line.** The 6 MW cable now carries 11 MW.
   It turns amber and pulses; the central feeder overloads too. Say: *"the graph
   found a path, but the weight limit says it isn't safe."*
5. **Open the tie again, then press Auto-Reroute Power.** The log prints the
   rejection arithmetic, then the Dijkstra route, then activates the 16 MW tie.
   Back to 11/11 and **STABLE**.
6. **Reset Grid** to return to the clean state.

---

## Verify

```bash
node tools/prepare.mjs && node tools/verify.mjs
```

47 assertions over the real engine: baseline topology and load flow, blackout
detection, dry-run overload rejection, reroute selection, cascade behaviour,
repair/reset, total-blackout edge cases, and layout geometry (no overlapping
vertices, no cable passing through an unrelated vertex).

---

## Notes on the model

- **Status vs. flow.** `status` is the switch state (`active`, `standby`,
  `tripped`, `overloaded`). The canvas draws two paths per cable: a solid base
  that carries the switch state, and a dashed highlight that carries the current.
  So *flowing* moves, *closed but idle* is solid and dim at 0 MW, and *islanded*
  is grey and dashed. The adjacency drawer reports switch state; the inspector
  reports load.
- **Tree-flow approximation.** Load is computed on the BFS spanning tree, so a
  closed-but-redundant tie shows 0 MW rather than an equal split. This is the
  standard radial-feeder simplification and keeps the reverse-pass explanation
  honest.
- **Cable thickness encodes weight** — a 40 MW trunk is drawn 2.8× the width of
  a 6 MW tie. It sorts cables into size bands rather than resolving every
  megawatt, and a dashed tie reads lighter than a solid feeder of the same
  width because the gaps remove ink; click a cable for the exact figure.

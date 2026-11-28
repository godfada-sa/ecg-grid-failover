# AGENTS.md — ECG Power Grid & Load-Shedding Failover Simulator

## 1. Project Context & Purpose
Build an interactive, single-page web application that models the **Electricity Company of Ghana (ECG) power distribution network in Cape Coast, Ghana** as a **Weighted Graph Data Structure**. 

This is a university Data Structures & Algorithms project. Every visual element and user interaction must clearly and physically demonstrate **Graph Theory concepts** (Vertices, Weighted Edges, Adjacency Lists, Breadth-First Search for reachability/blackout detection, and Capacity-Constrained Shortest Path / Dijkstra's Algorithm for backup power rerouting) so a presenter can explain the system easily without abstract jargon.

---

## 2. Visual Aesthetic & Design System
- **Theme:** Dark Control-Room / SCADA Telemetry Aesthetic.
- **Color Palette:**
  - **Primary Background:** Deep Matte Black (`#090D0B`)
  - **Card / Panel Surface:** Dark Charcoal-Green (`#111916`) with subtle borders (`#1F2E28`)
  - **Active / Powered State:** Emerald / Neon Grid Green (`#10B981` and `#34D399` with soft CSS glow `0 0 12px rgba(16, 185, 129, 0.4)`)
  - **Backup / Standby Lines:** Muted Slate-Green dashed lines (`#4B6358`, `stroke-dasharray: 6,6`)
  - **Blackout / Unpowered State:** Dim Ash Gray (`#374151`) for nodes; Crimson Red (`#EF4444`) for tripped/broken fault lines
  - **Overload Warning State:** Amber/Orange (`#F59E0B`) pulsing warning when current load > cable max capacity
  - **Typography:** Clean sans-serif (`Inter` or system UI) for labels; monospace (`JetBrains Mono` or `Fira Code`) for numerical kVA/MW metrics, adjacency lists, and algorithm logs.
- **Layout Structure (Desktop-First, Clean & Uncluttered):**
  1. **Top Header Bar:** App title (*"ECG Cape Coast Grid Control — Graph Failover Simulator"*), live grid summary stats (Active Nodes, Blackout Nodes, Total Load MW, Grid Status badge), and a **"Reset Grid"** button.
  2. **Left/Center Main Canvas (65% width):** Interactive SVG/Canvas network map of Cape Coast substations and neighborhood transformers.
  3. **Right Inspector & Algorithm Panel (35% width):**
     - **Selected Node / Edge Inspector:** Displays real-time stats and action buttons (*Trip / Cut Line*, *Repair Line*, *Toggle Backup Tie-Line*).
     - **Smart Control Actions:** *"Auto-Reroute Power"* button and *"Simulate Random Fault"* button.
     - **Live Graph Algorithm Trace / Log:** Plain-English step-by-step output showing how BFS and Dijkstra evaluated the graph (e.g., *"BFS from Pedu BSP reached 8/11 nodes. 3 nodes disconnected: Abura, Kakumdo, Pedu Estate."*).
     - **Collapsible Adjacency List Drawer/Tab:** Shows the live underlying graph data structure (`Vertex -> [Connected Neighbors & Weights]`) updating dynamically as lines are cut or rerouted.

---

## 3. Graph Data Model (Cape Coast Local Network)
Implement the network using an explicit **Adjacency List** class/module (`Graph.js` or `graphEngine.ts`) so the data structure is clean, readable, and inspectable.

### Vertices (Nodes) — 11 Real Cape Coast Locations
Each vertex represents a substation or neighborhood step-down transformer with:
- `id`: string
- `name`: string
- `type`: `'source' | 'substation' | 'neighborhood'`
- `demandMW`: number (power consumed by this area)
- `x`, `y`: coordinates for clean, non-overlapping topological layout on the SVG canvas
- `powered`: boolean

**Required Nodes:**
1. `pedu_bsp` — **Pedu Bulk Supply Point (BSP)** (`type: 'source'`, `demandMW: 0` — main power origin)
2. `pedu_junc` — **Pedu Junction Substation** (`type: 'substation'`, `demandMW: 4`)
3. `abura` — **Abura Transformer** (`type: 'neighborhood'`, `demandMW: 6`)
4. `kakumdo` — **Kakumdo / Nkanfoa** (`type: 'neighborhood'`, `demandMW: 5`)
5. `kotokuraba` — **Kotokuraba Central** (`type: 'substation'`, `demandMW: 8`)
6. `tantri` — **Tantri / Commercial** (`type: 'neighborhood'`, `demandMW: 5`)
7. `ekon` — **Ekon Coastal Feeder** (`type: 'neighborhood'`, `demandMW: 4`)
8. `ucc_science` — **UCC Science Substation** (`type: 'substation'`, `demandMW: 7`)
9. `amamoma` — **Amamoma Hostel Zone** (`type: 'neighborhood'`, `demandMW: 6`)
10. `ayensu` — **Ayensu / Kwapro** (`type: 'neighborhood'`, `demandMW: 5`)
11. `apewosika` — **Apewosika / Old Site** (`type: 'neighborhood'`, `demandMW: 5`)

### Weighted Edges (Power Cables)
Each edge connects two vertices (`source`, `target`) and stores:
- `id`: string
- `capacityMW`: number (the **Edge Weight** — maximum safe power load)
- `currentLoadMW`: number (calculated dynamically based on downstream demand)
- `isBackup`: boolean (`false` for primary active lines, `true` for normally-open standby tie-lines)
- `status`: `'active' | 'tripped' | 'standby' | 'overloaded'`

**Required Edges (Design so cutting a primary line creates a clear blackout with two backup choices—one weak line that overloads, and one strong line that succeeds):**
- **Primary Feeders (`isBackup: false`, `status: 'active'`):**
  1. `pedu_bsp` <-> `pedu_junc` (`capacityMW: 40`)
  2. `pedu_bsp` <-> `ucc_science` (`capacityMW: 35`)
  3. `pedu_junc` <-> `abura` (`capacityMW: 18`)
  4. `abura` <-> `kakumdo` (`capacityMW: 10`)
  5. `pedu_junc` <-> `kotokuraba` (`capacityMW: 25`)
  6. `kotokuraba` <-> `tantri` (`capacityMW: 12`)
  7. `kotokuraba` <-> `ekon` (`capacityMW: 10`)
  8. `ucc_science` <-> `amamoma` (`capacityMW: 15`)
  9. `ucc_science` <-> `apewosika` (`capacityMW: 15`)
  10. `amamoma` <-> `ayensu` (`capacityMW: 10`)
- **Backup Tie-Lines (`isBackup: true`, `status: 'standby'`):**
  11. `kakumdo` <-> `ekon` (`capacityMW: 6`) — *Weak backup tie-line (will overload if forced to carry both Abura 6MW + Kakumdo 5MW = 11MW)*
  12. `abura` <-> `ucc_science` (`capacityMW: 16`) — *Strong backup tie-line (can safely carry Abura + Kakumdo = 11MW)*
  13. `ayensu` <-> `kotokuraba` (`capacityMW: 14`) — *Backup tie-line for UCC/Amamoma/Ayensu sector*
  14. `apewosika` <-> `tantri` (`capacityMW: 12`) — *Backup tie-line for Old Site / Tantri sector*

---

## 4. Core Graph Algorithms to Implement
Keep all graph logic in a dedicated module (`src/graph/gridGraph.js` or `graphEngine.js`) with clear comments:

1. **Reachability & Blackout Detection (`runBFS(sourceId)`):**
   - Perform **Breadth-First Search (BFS)** starting from `pedu_bsp` traversing only edges where `status === 'active'`.
   - Mark all visited vertices as `powered = true`.
   - Mark all unvisited vertices as `powered = false` (Blackout state).
   - Return `{ poweredNodes, blackoutNodes, traversalOrder }` for UI display and logging.

2. **Load Flow & Overload Calculation (`calculateEdgeLoads()`):**
   - For the active spanning tree rooted at `pedu_bsp`, compute the cumulative downstream `demandMW` flowing across each active edge.
   - If `currentLoadMW > capacityMW`, flag that edge's status as `'overloaded'` and trigger a visible warning alert in the UI explaining *which cable exceeded its kVA/MW weight limit*.

3. **Safe Backup Rerouting (`findSafeReroute()`):**
   - Identify disconnected (`powered === false`) components.
   - Evaluate candidate standby backup edges (`isBackup === true`) that bridge a powered vertex to a blackout vertex.
   - Use **Dijkstra's Algorithm / Capacity-Aware Path Search** to select the backup path where `spareCapacity = capacityMW - projectedLoadMW >= 0` (preferring highest spare capacity / lowest load ratio).
   - Activate the safe backup edge, re-run `runBFS` and `calculateEdgeLoads`, and log the exact decision in plain English (e.g., *"Skipped Kakumdo–Ekon tie-line (6 MW max, needs 11 MW). Activated Abura–UCC Science tie-line (16 MW max) — Power restored safely."*).

---

## 5. Interactive User Flows to Support
- **Click Any Edge (Cable):** Opens edge details in the right panel with a button to **"Trip / Cut Cable"** (sets `status = 'tripped'`), **"Repair Cable"**, or **"Manually Toggle Backup Line"** (allows the presenter to deliberately test a weak backup line and demonstrate an overload warning before using Auto-Reroute).
- **Click Any Node (Transformer):** Highlights the node, shows its demand (MW), power status, and its immediate neighbors from the Adjacency List.
- **"Auto-Reroute Power" Button:** Runs `findSafeReroute()` to automatically restore power to blackout neighborhoods via safe backup lines.
- **"Reset Grid" Button:** Restores all primary lines to `active`, sets all backup tie-lines to `standby`, and resets all nodes to `powered = true`.

---

## 6. Technical Stack & Execution Rules
- **Tech Stack:** Build with clean, self-contained **HTML5, CSS3, and Vanilla JavaScript (ES6 Modules)** OR **React + Vite** (no complex backend or external API keys required so it runs offline reliably during a classroom presentation).
- **Animated Power Flow:** Use subtle CSS stroke-dashoffset animation on active green SVG lines to visually show electricity flowing from `pedu_bsp` outward to neighborhoods. Stop animation immediately on cut or unpowered lines.
- **No Unnecessary Clutter:** Keep text concise, readable from a projector, and strictly focused on the Cape Coast grid and graph mechanics.
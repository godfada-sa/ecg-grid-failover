// language: JavaScript (ES module), file: src/main.js
// Composition root: builds the engine, mounts the renderer, wires the panel.
// Every user action funnels through `commit()` so the header, the SVG, the
// inspector and the adjacency drawer can never disagree with the data structure.

import { GridEngine } from './graph/gridEngine.js';
import { GridRenderer } from './ui/renderer.js';
import { renderInspector, renderAdjacency, TraceLog } from './ui/panel.js';

const engine = new GridEngine();

const els = {
  svg: document.getElementById('grid'),
  inspector: document.getElementById('inspector'),
  adjacency: document.getElementById('adjacency'),
  log: document.getElementById('log'),
  statActive: document.getElementById('stat-active'),
  statBlackout: document.getElementById('stat-blackout'),
  statLoad: document.getElementById('stat-load'),
  statusBadge: document.getElementById('status-badge'),
  statusText: document.getElementById('status-text'),
  inspHint: document.getElementById('insp-hint'),
  graphMeta: document.getElementById('graph-meta'),
  adjDrawer: document.getElementById('adj-drawer'),
  adjToggle: document.getElementById('btn-adj-toggle'),
  adjToggleLabel: document.getElementById('adj-toggle-label'),
};

const trace = new TraceLog(els.log);

let selection = { kind: 'node', id: engine.sourceId };

// ------------------------------------------------------------------ helpers

const short = (id) => engine.nodes.get(id)?.short ?? id;
const fmt = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

function select(kind, id) {
  selection = { kind, id };
  commit();
}

const actions = {
  onSelectNode: (id) => select('node', id),
  onSelectEdge: (id) => select('edge', id),
  onTrip: (id) => {
    const edge = engine.tripEdge(id);
    trace.push('bad', `TRIP ${short(edge.source)} to ${short(edge.target)}. Cable removed from the graph (status: tripped).`);
    logGridState();
    commit();
  },
  onRepair: (id) => {
    const edge = engine.repairEdge(id);
    trace.push('info', `REPAIR ${short(edge.source)} to ${short(edge.target)}. Restored to ${edge.isBackup ? 'standby' : 'active'}.`);
    logGridState();
    commit();
  },
  onToggleBackup: (id) => {
    const edge = engine.toggleBackup(id);
    if (!edge) return;
    const closed = edge.status !== 'standby';
    trace.push(
      closed ? 'step' : 'info',
      `${closed ? 'CLOSE' : 'OPEN'} tie-line ${short(edge.source)} to ${short(edge.target)}. ${closed ? 'Switch shut, tie is now part of the active graph' : 'Switch open, tie removed from traversal'}.`,
    );
    logGridState();
    commit();
  },
};

// -------------------------------------------------------------- state log

function logGridState() {
  const bfs = engine.lastBfs;
  const stats = engine.stats();
  const total = stats.nodeCount;

  trace.push(
    'step',
    `BFS(${engine.sourceId}) → queue order: ${bfs.order.map(short).join(' → ')}`,
  );
  trace.push(
    bfs.blackoutNodes.length === 0 ? 'ok' : 'bad',
    bfs.blackoutNodes.length === 0
      ? `BFS reached ${bfs.poweredNodes.length}/${total} vertices. Every neighbourhood is connected to Pedu BSP.`
      : `BFS reached ${bfs.poweredNodes.length}/${total} vertices. ${bfs.blackoutNodes.length} disconnected: ${bfs.blackoutNodes.map(short).join(', ')}.`,
  );

  const hot = engine.edgeList().filter((e) => e.currentLoadMW / e.capacityMW > 0.8);
  for (const edge of hot) {
    const ratio = (edge.currentLoadMW / edge.capacityMW) * 100;
    if (edge.status === 'overloaded') {
      trace.push(
        'bad',
        `OVERLOAD ${short(edge.source)} to ${short(edge.target)}: ${fmt(edge.currentLoadMW)} MW on a ${fmt(edge.capacityMW)} MW cable (${ratio.toFixed(0)}% of weight).`,
      );
    } else {
      trace.push(
        'warn',
        `${short(edge.source)} to ${short(edge.target)} at ${ratio.toFixed(0)}% of its ${fmt(edge.capacityMW)} MW limit.`,
      );
    }
  }
}

// ------------------------------------------------------------------- commit

function commit() {
  renderer.update(selection);
  renderInspector(els.inspector, engine, selection, actions);
  renderAdjacency(els.adjacency, engine);
  els.inspHint.textContent = selection.kind === 'edge' ? 'cable' : 'vertex';
  renderHud();
}

function renderHud() {
  const s = engine.stats();

  els.statActive.textContent = `${s.activeNodes}/${s.nodeCount}`;
  els.statBlackout.textContent = `${s.blackoutNodes}`;
  els.statBlackout.classList.toggle('is-bad', s.blackoutNodes > 0);
  els.statLoad.textContent = `${fmt(s.deliveredDemandMW)}/${fmt(s.totalDemandMW)} MW`;

  els.statusText.textContent = s.status.toLowerCase();
  els.statusBadge.className = `status status--${s.status.toLowerCase()}`;

  // Structural facts about the graph, not grid state: figure first, unit after.
  // A zero gets a dimmer figure so "0 tripped" stops competing with a real count.
  const facts = [
    [s.nodeCount, 'vertices'],
    [s.edgeCount, 'edges'],
    [s.trippedCount, 'tripped'],
    [s.closedBackups, `tie${s.closedBackups === 1 ? '' : 's'} closed`],
  ];
  els.graphMeta.innerHTML = facts
    .map(
      ([value, unit]) =>
        `<span class="readout${value === 0 ? ' readout--zero' : ''}"><b>${value}</b> ${unit}</span>`,
    )
    .join('\n');
}

// ----------------------------------------------------------------- renderer

const renderer = new GridRenderer(els.svg, engine, {
  onSelectNode: actions.onSelectNode,
  onSelectEdge: actions.onSelectEdge,
});

// ---------------------------------------------------------------- controls

document.getElementById('btn-reroute').addEventListener('click', () => {
  const before = engine.stats();
  trace.push('info', 'findSafeReroute(): scanning standby tie-lines against blackout islands.');

  if (before.blackoutNodes === 0) {
    trace.push('ok', 'Grid already fully energised. No blackout island to restore.');
    commit();
    return;
  }

  const result = engine.findSafeReroute();
  trace.write(result.log);

  if (result.activated.length === 0) {
    trace.push('bad', 'No safe reroute available. Repair a primary feeder or trip fewer cables.');
  }
  commit();
});

document.getElementById('btn-fault').addEventListener('click', () => {
  const edge = engine.randomFault();
  if (!edge) {
    trace.push('warn', 'No intact primary feeder left to fault. Reset the grid.');
    commit();
    return;
  }
  trace.push(
    'bad',
    `RANDOM FAULT: ${short(edge.source)} to ${short(edge.target)} (${fmt(edge.capacityMW)} MW) has tripped.`,
  );
  logGridState();
  commit();
});

document.getElementById('btn-reset').addEventListener('click', () => {
  engine.reset();
  selection = { kind: 'node', id: engine.sourceId };
  trace.push('info', 'RESET GRID. Primary feeders closed, tie-lines returned to standby, all vertices re-energised.');
  logGridState();
  commit();
});

document.getElementById('btn-clear-log').addEventListener('click', () => {
  trace.clear();
  trace.push('info', 'Trace cleared.');
});

els.adjToggle.addEventListener('click', () => {
  const open = els.adjDrawer.hidden;
  els.adjDrawer.hidden = !open;
  els.adjToggle.setAttribute('aria-expanded', String(open));
  els.adjToggleLabel.textContent = open ? 'hide' : 'show';
  // The drawer is the last section in a scrolling panel, so opening it can
  // leave the first row below the fold. Bring it into view for the presenter.
  if (open) {
    els.adjDrawer.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
});

// click on empty canvas clears the selection back to the source
els.svg.addEventListener('click', () => {
  selection = { kind: 'node', id: engine.sourceId };
  commit();
});

// ------------------------------------------------------------------- boot

trace.push('info', '11 vertices, 14 weighted edges. Adjacency list built: adjacency.get(vertex) → [{ to, edgeId, weight }].');
trace.push('step', 'BFS marks reachability from Pedu BSP. Reverse subtree sums give the load on each cable.');
trace.push('step', 'Try: Pedu Junction to Abura, trip it, then auto-reroute.');
logGridState();
commit();

// expose for the presenter: open devtools and inspect the live graph
window.grid = { engine, renderer };

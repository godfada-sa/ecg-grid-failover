// language: JavaScript (Node, ESM), file: tools/verify.mjs
// Verification harness for the grid engine. Run: node tools/verify.mjs
// It imports the real modules (copied to .mjs by the runner) and asserts the
// three claims the project makes: BFS reachability, spanning-tree load flow,
// and capacity-gated Dijkstra rerouting.

import { GridEngine } from '../.verify/gridEngine.mjs';

let pass = 0;
let fail = 0;

function check(label, condition, detail = '') {
  if (condition) {
    pass += 1;
    console.log(`  PASS  ${label}${detail ? ` — ${detail}` : ''}`);
  } else {
    fail += 1;
    console.log(`  FAIL  ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

const totalDemand = (e) => e.nodeList().reduce((s, n) => s + n.demandMW, 0);

// ---------------------------------------------------------------- baseline
console.log('\n[1] Baseline topology');
{
  const g = new GridEngine();
  const s = g.stats();
  check('11 vertices', s.nodeCount === 11, `${s.nodeCount}`);
  check('14 edges', s.edgeCount === 14, `${s.edgeCount}`);
  check('all powered at boot', s.blackoutNodes === 0, `${s.activeNodes}/${s.nodeCount}`);
  check('total demand = 55 MW', totalDemand(g) === 55, `${totalDemand(g)} MW`);
  check('no overloads at boot', s.overloadCount === 0, `${s.overloadCount}`);
  check('BFS visited every vertex', g.lastBfs.order.length === 11, g.lastBfs.order.length);

  const trunk = g.edges.get('bsp_junc');
  const bspUcc = g.edges.get('bsp_ucc');
  check('bsp_junc carries junc-side demand (32 MW)', trunk.currentLoadMW === 32, `${trunk.currentLoadMW}`);
  check('bsp_ucc carries ucc-side demand (23 MW)', bspUcc.currentLoadMW === 23, `${bspUcc.currentLoadMW}`);
  check('abura_kakumdo carries only Kakumdo (5 MW)', g.edges.get('abura_kakumdo').currentLoadMW === 5);
  check('standby ties carry 0 MW', g.edges.get('abura_ucc').currentLoadMW === 0);
}

// ------------------------------------------------------- blackout detection
console.log('\n[2] Trip Pedu Junction ↔ Abura (the designed fault)');
{
  const g = new GridEngine();
  g.tripEdge('junc_abura');
  const s = g.stats();
  check('Abura + Kakumdo isolated', s.blackoutNodes === 2, `${s.blackoutNodes} blackout`);
  check('island is exactly [abura, kakumdo]',
    [...g.lastBfs.blackoutNodes].sort().join(',') === 'abura,kakumdo',
    g.lastBfs.blackoutNodes.join(','));
  check('island demand = 11 MW',
    g.blackoutIslands()[0].demandMW === 11, `${g.blackoutIslands()[0].demandMW} MW`);
  check('delivered load drops to 44 MW', s.deliveredDemandMW === 44, `${s.deliveredDemandMW}`);

  const candidates = g.rerouteCandidates();
  check('2 standby ties touch the island', candidates.length === 2, candidates.map((c) => c.id).join(','));

  // dry-run the weak tie: must report an overload
  const weak = g.simulateClose('kakumdo_ekon');
  check('weak tie (6 MW) dry-run overloads', weak.overloaded.length > 0,
    weak.overloaded.map((o) => `${o.id} ${o.loadMW}>${o.capacityMW}`).join(','));
  check('weak tie overloads kakumdo_ekon itself',
    weak.overloaded.some((o) => o.id === 'kakumdo_ekon'));

  // dry-run the strong tie: must be clean
  const strong = g.simulateClose('abura_ucc');
  check('strong tie (16 MW) dry-run is clean', strong.overloaded.length === 0);
  check('strong tie restores both vertices', strong.newlyPowered.length === 2, strong.newlyPowered.join(','));
  check('simulateClose does not mutate the grid', g.stats().blackoutNodes === 2);

  const result = g.findSafeReroute();
  check('auto-reroute activates exactly abura_ucc',
    result.activated.join(',') === 'abura_ucc', result.activated.join(','));
  check('grid fully restored after reroute', g.stats().blackoutNodes === 0);
  check('reroute leaves no overloads', g.stats().overloadCount === 0);
  check('abura_ucc now carries 11 MW', g.edges.get('abura_ucc').currentLoadMW === 11,
    `${g.edges.get('abura_ucc').currentLoadMW}`);
  check('bsp_ucc absorbs the island within 35 MW',
    g.edges.get('bsp_ucc').currentLoadMW <= 35, `${g.edges.get('bsp_ucc').currentLoadMW}`);
}

// --------------------------------------------------- manual overload demo
console.log('\n[3] Manual close of the weak tie (presenter demo)');
{
  const g = new GridEngine();
  g.tripEdge('junc_abura');
  g.toggleBackup('kakumdo_ekon');
  const weak = g.edges.get('kakumdo_ekon');
  check('weak tie is now overloaded', weak.status === 'overloaded', `${weak.currentLoadMW} MW / ${weak.capacityMW} MW`);
  // Forcing the 6 MW tie makes the island's 11 MW flow the long way round
  // (bsp -> junc -> kotokuraba -> ekon -> kakumdo), so the upstream central
  // feeder overloads too. Cascade is correct behaviour, not a bug.
  const cascade = g.edgeList().filter((e) => e.status === 'overloaded').map((e) => e.id).sort();
  check('cascade overloads kotokuraba path as well',
    cascade.join(',') === 'junc_kotokuraba,kakumdo_ekon,kotokuraba_ekon',
    cascade.join(','));
  check('grid status reports OVERLOAD', g.stats().status === 'OVERLOAD', g.stats().status);
  check('vertices still energised through the overloaded cable', g.stats().blackoutNodes === 0);

  g.toggleBackup('kakumdo_ekon');
  check('opening the tie returns it to standby', g.edges.get('kakumdo_ekon').status === 'standby');
  check('island reappears', g.stats().blackoutNodes === 2);
}

// ------------------------------------------------------------- repair path
console.log('\n[4] Repair and reset');
{
  const g = new GridEngine();
  g.tripEdge('junc_abura');
  g.repairEdge('junc_abura');
  check('repair restores full power', g.stats().blackoutNodes === 0);
  check('repaired feeder is active', g.edges.get('junc_abura').status === 'active');
  check('repair restores load flow', g.edges.get('junc_abura').currentLoadMW === 11,
    `${g.edges.get('junc_abura').currentLoadMW}`);

  g.tripEdge('junc_abura');
  g.toggleBackup('kakumdo_ekon');
  g.reset();
  check('reset clears tripped lines', g.edgeList().every((e) => e.status !== 'tripped'));
  check('reset returns ties to standby',
    g.edgeList().filter((e) => e.isBackup).every((e) => e.status === 'standby'));
  check('reset restores every vertex', g.stats().blackoutNodes === 0);
  check('reset zeroes tie-line loads',
    g.edgeList().filter((e) => e.isBackup).every((e) => e.currentLoadMW === 0));
}

// -------------------------------------------------- unrecoverable blackout
console.log('\n[5] Edge cases');
{
  const g = new GridEngine();
  g.tripEdge('bsp_junc');
  g.tripEdge('bsp_ucc');
  const result = g.findSafeReroute();
  check('total blackout has no reroute', result.activated.length === 0);
  // Pedu BSP is the infeed itself — it keeps supply, the other 10 go dark.
  check('10 of 11 vertices dark', g.stats().blackoutNodes === 10, `${g.stats().blackoutNodes}`);
  check('source vertex stays energised', g.nodes.get('pedu_bsp').powered === true);
  check('status reports BLACKOUT', g.stats().status === 'BLACKOUT');

  const g2 = new GridEngine();
  check('reroute on a healthy grid is a no-op', g2.findSafeReroute().activated.length === 0);

  // every vertex must remain reachable in the healthy graph (no orphan nodes)
  const g3 = new GridEngine();
  const reachable = new Set(g3.lastBfs.order);
  const orphans = g3.nodeList().filter((n) => !reachable.has(n.id)).map((n) => n.id);
  check('no orphan vertices in the base graph', orphans.length === 0, orphans.join(','));
}

// ---------------------------------------------------------------- geometry
console.log('\n[6] Layout geometry (no overlapping nodes / cables through nodes)');
{
  const g = new GridEngine();
  const nodes = g.nodeList();
  const radius = { source: 34, substation: 28, neighborhood: 22 };

  let closestPair = Infinity;
  let closestNames = '';
  for (let i = 0; i < nodes.length; i += 1) {
    for (let j = i + 1; j < nodes.length; j += 1) {
      const d = Math.hypot(nodes[i].x - nodes[j].x, nodes[i].y - nodes[j].y);
      if (d < closestPair) {
        closestPair = d;
        closestNames = `${nodes[i].id}–${nodes[j].id}`;
      }
    }
  }
  check('closest node pair > 120 px', closestPair > 120, `${closestPair.toFixed(1)} px (${closestNames})`);

  const distToSegment = (px, py, ax, ay, bx, by) => {
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let t = len2 === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / len2;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
  };

  // bezier sampling for curved tie-lines
  const pointOnEdge = (edge, t) => {
    const a = g.nodes.get(edge.source);
    const b = g.nodes.get(edge.target);
    if (Array.isArray(edge.curve)) {
      const [cx, cy] = edge.curve;
      const u = 1 - t;
      return {
        x: u * u * a.x + 2 * u * t * cx + t * t * b.x,
        y: u * u * a.y + 2 * u * t * cy + t * t * b.y,
      };
    }
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
  };

  let worst = Infinity;
  let worstDesc = '';
  for (const edge of g.edgeList()) {
    for (const node of nodes) {
      if (node.id === edge.source || node.id === edge.target) continue;
      let min = Infinity;
      for (let s = 0; s <= 40; s += 1) {
        const p = pointOnEdge(edge, s / 40);
        min = Math.min(min, Math.hypot(p.x - node.x, p.y - node.y));
      }
      if (min < worst) {
        worst = min;
        worstDesc = `${edge.id} vs ${node.id}`;
      }
    }
  }
  check('no cable passes within 40 px of an unrelated node', worst > 40,
    `${worst.toFixed(1)} px (${worstDesc})`);

  const outOfBounds = nodes.filter((n) => n.x < 60 || n.x > 880 || n.y < 50 || n.y > 710);
  check('every node inside the 940x760 viewBox', outOfBounds.length === 0,
    outOfBounds.map((n) => n.id).join(','));
}

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail === 0 ? 0 : 1);

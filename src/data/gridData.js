// language: JavaScript (ES module), file: src/data/gridData.js
// Static description of the Cape Coast distribution network.
// This file is the *graph input*: 11 vertices + 14 weighted edges.
// The engine never mutates these objects; it clones them at construction time,
// so a Reset Grid can always rebuild from the pristine source of truth.

export const SOURCE_ID = 'pedu_bsp';

/**
 * Vertex = substation / neighbourhood step-down transformer.
 * x,y are SVG viewBox coordinates (0 0 940 760) chosen so no two nodes
 * overlap and no primary feeder passes through a node it does not serve.
 */
export const GRID_NODES = [
  {
    id: 'pedu_bsp',
    name: 'Pedu Bulk Supply Point (BSP)',
    short: 'Pedu BSP',
    type: 'source',
    demandMW: 0,
    x: 110, y: 340,
    labelBelow: true,
  },
  {
    id: 'pedu_junc',
    name: 'Pedu Junction Substation',
    short: 'Pedu Junction',
    type: 'substation',
    demandMW: 4,
    x: 300, y: 250,
    labelBelow: true,
  },
  {
    id: 'abura',
    name: 'Abura Transformer',
    short: 'Abura',
    type: 'neighborhood',
    demandMW: 6,
    x: 430, y: 120,
    labelBelow: false,
  },
  {
    id: 'kakumdo',
    name: 'Kakumdo / Nkanfoa',
    short: 'Kakumdo',
    type: 'neighborhood',
    demandMW: 5,
    x: 620, y: 120,
    labelBelow: true,
  },
  {
    id: 'kotokuraba',
    name: 'Kotokuraba Central',
    short: 'Kotokuraba',
    type: 'substation',
    demandMW: 8,
    x: 520, y: 270,
    labelBelow: false,
  },
  {
    id: 'tantri',
    name: 'Tantri / Commercial',
    short: 'Tantri',
    type: 'neighborhood',
    demandMW: 5,
    x: 720, y: 250,
    labelBelow: true,
  },
  {
    id: 'ekon',
    name: 'Ekon Coastal Feeder',
    short: 'Ekon',
    type: 'neighborhood',
    demandMW: 4,
    x: 730, y: 420,
    labelBelow: true,
  },
  {
    id: 'ucc_science',
    name: 'UCC Science Substation',
    short: 'UCC Science',
    type: 'substation',
    demandMW: 7,
    x: 280, y: 530,
    labelBelow: true,
  },
  {
    id: 'amamoma',
    name: 'Amamoma Hostel Zone',
    short: 'Amamoma',
    type: 'neighborhood',
    demandMW: 6,
    x: 490, y: 560,
    labelBelow: true,
  },
  {
    id: 'ayensu',
    name: 'Ayensu / Kwapro',
    short: 'Ayensu',
    type: 'neighborhood',
    demandMW: 5,
    x: 690, y: 590,
    labelBelow: true,
  },
  {
    id: 'apewosika',
    name: 'Apewosika / Old Site',
    short: 'Apewosika',
    type: 'neighborhood',
    demandMW: 5,
    x: 300, y: 660,
    labelBelow: true,
  },
];

/**
 * Edge = power cable.
 *   capacityMW  -> the EDGE WEIGHT (maximum safe load)
 *   isBackup    -> true  = normally-open standby tie-line (switch open)
 *                  false = primary feeder (switch closed)
 *   curve       -> optional quadratic bezier control point, used so standby
 *                  tie-lines arc around the primary tree instead of over it.
 */
export const GRID_EDGES = [
  // ---------- primary feeders ----------
  { id: 'bsp_junc',        source: 'pedu_bsp',   target: 'pedu_junc',   capacityMW: 40, isBackup: false, note: 'Main 40 MW trunk out of Pedu BSP into the junction bus.' },
  { id: 'bsp_ucc',         source: 'pedu_bsp',   target: 'ucc_science', capacityMW: 35, isBackup: false, note: 'Dedicated 35 MW feeder to UCC Science.' },
  { id: 'junc_abura',      source: 'pedu_junc',  target: 'abura',       capacityMW: 18, isBackup: false, note: '18 MW west feeder — single point of failure for Abura + Kakumdo.' },
  { id: 'abura_kakumdo',   source: 'abura',      target: 'kakumdo',     capacityMW: 10, isBackup: false, note: '10 MW spur carrying only Kakumdo demand (5 MW) in normal state.' },
  { id: 'junc_kotokuraba', source: 'pedu_junc',  target: 'kotokuraba',  capacityMW: 25, isBackup: false, note: '25 MW central feeder into Kotokuraba.' },
  { id: 'kotokuraba_tantri', source: 'kotokuraba', target: 'tantri',    capacityMW: 12, isBackup: false, note: '12 MW commercial feeder.' },
  { id: 'kotokuraba_ekon', source: 'kotokuraba', target: 'ekon',        capacityMW: 10, isBackup: false, note: '10 MW coastal feeder.' },
  { id: 'ucc_amamoma',     source: 'ucc_science', target: 'amamoma',    capacityMW: 15, isBackup: false, note: '15 MW hostel-zone feeder.' },
  { id: 'ucc_apewosika',   source: 'ucc_science', target: 'apewosika',  capacityMW: 15, isBackup: false, note: '15 MW Old Site feeder.' },
  { id: 'amamoma_ayensu',  source: 'amamoma',    target: 'ayensu',      capacityMW: 10, isBackup: false, note: '10 MW Kwapro feeder.' },

  // ---------- standby tie-lines (normally open) ----------
  {
    id: 'kakumdo_ekon', source: 'kakumdo', target: 'ekon', capacityMW: 6, isBackup: true,
    curve: [870, 195],
    note: 'WEAK tie-line. 6 MW limit — cannot carry Abura + Kakumdo (11 MW).',
  },
  {
    id: 'abura_ucc', source: 'abura', target: 'ucc_science', capacityMW: 16, isBackup: true,
    note: 'STRONG tie-line. 16 MW limit — carries the whole 11 MW west island safely.',
  },
  {
    id: 'ayensu_kotokuraba', source: 'ayensu', target: 'kotokuraba', capacityMW: 14, isBackup: true,
    note: '14 MW tie between the UCC/Amamoma/Ayensu sector and Kotokuraba.',
  },
  {
    id: 'apewosika_tantri', source: 'apewosika', target: 'tantri', capacityMW: 12, isBackup: true,
    note: '12 MW outer-ring tie for the Old Site / Tantri sector. Runs straight: the chord already clears every vertex it does not serve by 61 px, so a bow would only add noise.',
  },
];

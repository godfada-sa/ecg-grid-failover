// language: JavaScript (ES module), file: src/ui/renderer.js
// SVG renderer for the grid. Builds the scene ONCE in mount(), then only
// mutates attributes in update(). No filters: a filter region is sized from the
// element bounding box, and an axis-aligned cable has a zero-height bbox, which
// silently deletes it. Flat strokes avoid the whole class of bug.

const SVG_NS = 'http://www.w3.org/2000/svg';

function svgEl(tag, attrs = {}, parent = null) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === null || value === undefined) continue;
    el.setAttribute(key, String(value));
  }
  if (parent) parent.appendChild(el);
  return el;
}

const RADIUS = { source: 26, substation: 19, neighborhood: 13 };

export class GridRenderer {
  constructor(svg, engine, handlers = {}) {
    this.svg = svg;
    this.engine = engine;
    this.handlers = handlers;
    this.edgeEls = new Map();
    this.nodeEls = new Map();
    this.selection = { kind: null, id: null };
    this.hovered = null;
    this._mount();
    this.update();
  }

  // ------------------------------------------------------------------ mount

  _mount() {
    this.svg.innerHTML = '';

    this.edgeLayer = svgEl('g', { class: 'layer layer--edges' }, this.svg);
    this.nodeLayer = svgEl('g', { class: 'layer layer--nodes' }, this.svg);
    this.hitLayer = svgEl('g', { class: 'layer layer--hits' }, this.svg);

    for (const edge of this.engine.edges.values()) {
      const a = this.engine.nodes.get(edge.source);
      const b = this.engine.nodes.get(edge.target);
      const label = `${a.short} to ${b.short}, ${edge.capacityMW} MW, ${
        edge.isBackup ? 'standby tie-line' : 'primary feeder'
      }`;

      // The visible group is the tab stop: a transparent hit path in another
      // layer cannot carry a focus ring, and an outline on an axis-aligned
      // path collapses with its zero-height bounding box.
      const group = svgEl(
        'g',
        { class: 'edge', 'data-edge': edge.id, tabindex: '0', role: 'button', 'aria-label': label },
        this.edgeLayer,
      );
      // Two paths per cable: a solid base that carries the structure, and a
      // dashed overlay that carries the current. Dashing the cable itself made
      // the whole network read as one texture; a solid tree with a moving
      // highlight on top separates structure from flow.
      const line = svgEl('path', { class: 'edge-line' }, group);
      const flow = svgEl('path', { class: 'edge-flow', 'aria-hidden': 'true' }, group);

      const hit = svgEl('path', { class: 'edge-hit', 'data-edge': edge.id, 'aria-hidden': 'true' }, this.hitLayer);
      hit.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this.handlers.onSelectEdge?.(edge.id);
      });
      hit.addEventListener('mouseenter', () => this._setHover({ kind: 'edge', id: edge.id }));
      hit.addEventListener('mouseleave', () => this._setHover(null));

      group.addEventListener('click', () => this.handlers.onSelectEdge?.(edge.id));
      group.addEventListener('focus', () => this._setHover({ kind: 'edge', id: edge.id }));
      group.addEventListener('blur', () => this._setHover(null));
      group.addEventListener('keydown', (ev) => {
        if (ev.key !== 'Enter' && ev.key !== ' ') return;
        ev.preventDefault();
        this.handlers.onSelectEdge?.(edge.id);
      });

      this.edgeEls.set(edge.id, { group, line, flow, hit });
    }

    for (const node of this.engine.nodes.values()) {
      const r = RADIUS[node.type] ?? 13;
      const g = svgEl(
        'g',
        {
          class: 'node',
          'data-node': node.id,
          transform: `translate(${node.x} ${node.y})`,
          tabindex: '0',
          role: 'button',
          'aria-label': `${node.name}, ${node.type}, ${node.demandMW} MW demand`,
        },
        this.nodeLayer,
      );

      svgEl('circle', { class: 'node-select', r: r + 6 }, g);
      svgEl('circle', { class: 'node-ring', r }, g);
      svgEl('circle', { class: 'node-core', r: Math.max(2.5, r * 0.3) }, g);

      // Label offsets are the same distance in both directions: name 18 out,
      // sub 33 out, so a label above a vertex sits as close as one below it.
      const dir = node.labelBelow === false ? -1 : 1;
      const nameY = dir === 1 ? r + 18 : -(r + 30);
      const subY = dir === 1 ? r + 33 : -(r + 15);

      const label = svgEl('text', { class: 'node-label', y: nameY, 'text-anchor': 'middle' }, g);
      label.textContent = node.short;

      const sub = svgEl('text', { class: 'node-sub', y: subY, 'text-anchor': 'middle' }, g);
      sub.textContent = node.type === 'source' ? 'source' : `${node.demandMW} MW`;

      g.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this.handlers.onSelectNode?.(node.id);
      });
      g.addEventListener('mouseenter', () => this._setHover({ kind: 'node', id: node.id }));
      g.addEventListener('mouseleave', () => this._setHover(null));
      g.addEventListener('focus', () => this._setHover({ kind: 'node', id: node.id }));
      g.addEventListener('blur', () => this._setHover(null));
      g.addEventListener('keydown', (ev) => {
        if (ev.key !== 'Enter' && ev.key !== ' ') return;
        ev.preventDefault();
        this.handlers.onSelectNode?.(node.id);
      });

      this.nodeEls.set(node.id, { group: g });
    }
  }

  _setHover(target) {
    this.hovered = target;
    this._applyFocus();
  }

  // -------------------------------------------------------------- geometry

  _path(edge, from, to) {
    if (Array.isArray(edge.curve)) {
      const [cx, cy] = edge.curve;
      return `M ${from.x} ${from.y} Q ${cx} ${cy} ${to.x} ${to.y}`;
    }
    return `M ${from.x} ${from.y} L ${to.x} ${to.y}`;
  }

  // ---------------------------------------------------------------- update

  update(selection = this.selection) {
    this.selection = selection;
    const depth = this.engine.lastBfs?.depth ?? new Map();

    // Edges on the live BFS path. A closed cable outside this set carries no
    // current: either redundant, or its whole island is dark.
    const treeEdges = new Set();
    for (const parent of this.engine.lastBfs?.parents?.values() ?? []) {
      if (parent) treeEdges.add(parent.edgeId);
    }

    for (const edge of this.engine.edges.values()) {
      const { group, line, flow, hit } = this.edgeEls.get(edge.id);
      const a = this.engine.nodes.get(edge.source);
      const b = this.engine.nodes.get(edge.target);

      // Draw from the shallower endpoint to the deeper one so the dash
      // animation always flows outward from Pedu BSP.
      const da = depth.get(a.id) ?? Number.POSITIVE_INFINITY;
      const db = depth.get(b.id) ?? Number.POSITIVE_INFINITY;
      const reverse = da > db;
      const from = reverse ? b : a;
      const to = reverse ? a : b;

      const d = this._path(edge, from, to);
      line.setAttribute('d', d);
      flow.setAttribute('d', d);
      hit.setAttribute('d', d);

      // Cable thickness encodes the edge weight (capacity). Published as a
      // custom property so the stylesheet can thicken a selected cable
      // without fighting an inline style.
      //
      // Linear, not curved, because the claim on the page has to be one a
      // presenter can state in a sentence: width grows in step with capacity.
      // The gain is set as high as the heaviest trunk can take without
      // swamping the diagram (40 MW lands near 4.8), so the crowded 10-18 MW
      // band spreads ~0.74px instead of the ~0.44px it used to — still not
      // one visible step per megawatt, which is why explain.txt describes
      // thickness as sorting cables into bands and sends you to the
      // inspector for the exact figure.
      const width = 1.15 + edge.capacityMW * 0.092;
      group.style.setProperty('--w', `${width.toFixed(2)}px`);
      hit.style.strokeWidth = `${Math.max(16, width + 12).toFixed(2)}px`;

      const poweredEnds = (a.powered ? 1 : 0) + (b.powered ? 1 : 0);
      let variant;
      if (edge.status === 'tripped') variant = 'tripped';
      else if (edge.status === 'standby') variant = 'standby';
      else if (edge.status === 'overloaded') variant = 'overloaded';
      else if (poweredEnds === 0) variant = 'dead';
      else if (!treeEdges.has(edge.id)) variant = 'idle';
      else variant = 'active';

      group.setAttribute('class', `edge edge--${variant}`);
    }

    for (const node of this.engine.nodes.values()) {
      const { group } = this.nodeEls.get(node.id);
      group.setAttribute(
        'class',
        `node node--${node.type} ${node.powered ? 'node--powered' : 'node--dark'}`,
      );
    }

    this._applyFocus();
  }

  _applyFocus() {
    // Dimming is a hover affordance. Selection highlights without flattening
    // the rest of the network, so the default selection never reads as dead.
    const focus = this.hovered;
    const kind = focus?.kind ?? null;
    const id = focus?.id ?? null;

    let neighbourSet = null;
    if (kind === 'node' && id) {
      neighbourSet = new Set([id, ...this.engine.graph.neighbors(id).map((n) => n.to)]);
    }

    for (const edge of this.engine.edges.values()) {
      const { group } = this.edgeEls.get(edge.id);
      const isSelected = this.selection.kind === 'edge' && this.selection.id === edge.id;
      const incident = kind === 'node' && id && (edge.source === id || edge.target === id);
      const dim = kind === 'edge' ? id !== edge.id : kind === 'node' ? !incident : false;

      group.classList.toggle('is-selected', Boolean(isSelected));
      group.classList.toggle('is-dim', Boolean(dim));
    }

    for (const node of this.engine.nodes.values()) {
      const { group } = this.nodeEls.get(node.id);
      const isSelected = this.selection.kind === 'node' && this.selection.id === node.id;
      const inFocus = !neighbourSet || neighbourSet.has(node.id);
      group.classList.toggle('is-selected', Boolean(isSelected));
      group.classList.toggle('is-dim', !inFocus);
    }
  }
}

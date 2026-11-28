// language: JavaScript (ES module), file: src/ui/panel.js
// Right-hand panel: inspector, algorithm trace log, live adjacency-list drawer.
// Pure DOM builders. Every button calls back into main.js, which owns state.

const esc = (value) =>
  String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const fmt = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

const STATE_WORD = {
  active: 'energised',
  overloaded: 'overloaded',
  standby: 'standby',
  tripped: 'tripped',
};

const stateWord = (status) => STATE_WORD[status] ?? status;

function stateClass(status) {
  return status === 'overloaded' ? 'is-hot' : status === 'tripped' ? 'is-off' : '';
}

// --------------------------------------------------------------- inspector

export function renderInspector(container, engine, selection, actions = {}) {
  if (!selection || !selection.id) {
    container.innerHTML = `<div class="note">Select a vertex or a cable on the map.</div>`;
    return;
  }
  if (selection.kind === 'node') renderNode(container, engine, selection.id, actions);
  else renderEdge(container, engine, selection.id, actions);
}

function renderNode(container, engine, nodeId, actions) {
  const node = engine.nodes.get(nodeId);
  if (!node) {
    container.innerHTML = `<div class="note">Vertex not found.</div>`;
    return;
  }

  const neighbours = engine.neighbourEntries(nodeId);
  const fedBy = engine.lastBfs?.parents?.get(nodeId) ?? null;

  const rows = neighbours
    .map(
      (entry) => `
      <button class="incident" type="button" data-select-edge="${esc(entry.edge.id)}">
        <i class="incident__mark mark--${entry.edge.status}"></i>
        <span class="incident__name">${esc(entry.node.short)}</span>
        <span class="incident__mw">${fmt(entry.edge.capacityMW)} MW</span>
        <span class="incident__state ${stateClass(entry.edge.status)}">${stateWord(entry.edge.status)}</span>
      </button>`,
    )
    .join('');

  container.innerHTML = `
    <div class="insp-head">
      <h2 class="insp-title">${esc(node.name)}</h2>
      <div class="insp-id">${esc(node.id)}</div>
    </div>

    <div class="def">
      <div class="def__row"><span class="def__key">Type</span><span class="def__val">${esc(node.type)}</span></div>
      <div class="def__row"><span class="def__key">Demand</span><span class="def__val">${fmt(node.demandMW)} MW</span></div>
      <div class="def__row"><span class="def__key">Power</span><span class="def__val ${node.powered ? 'is-ok' : 'is-bad'}">${node.powered ? 'energised' : 'blackout'}</span></div>
      <div class="def__row"><span class="def__key">BFS depth</span><span class="def__val">${node.powered ? node.depth : '—'}</span></div>
      <div class="def__row"><span class="def__key">Fed from</span><span class="def__val">${fedBy ? esc(engine.nodes.get(fedBy.via).short) : 'source'}</span></div>
    </div>

    <div class="subhead"><span>Incident edges</span><span>${neighbours.length}</span></div>
    ${rows || '<div class="note">Isolated vertex.</div>'}
  `;

  container.querySelectorAll('[data-select-edge]').forEach((btn) => {
    btn.addEventListener('click', () => actions.onSelectEdge?.(btn.dataset.selectEdge));
  });
}

function renderEdge(container, engine, edgeId, actions) {
  const edge = engine.edges.get(edgeId);
  if (!edge) {
    container.innerHTML = `<div class="note">Cable not found.</div>`;
    return;
  }

  const a = engine.nodes.get(edge.source);
  const b = engine.nodes.get(edge.target);
  const ratio = edge.currentLoadMW / edge.capacityMW;
  const spare = edge.capacityMW - edge.currentLoadMW;
  // Amber is the strained state everywhere: the cable, the bar, the badge.
  // Red is reserved for a cable that is actually out of service.
  const barClass = ratio > 0.85 ? 'warn' : '';
  const spareText = spare < 0 ? `over by ${fmt(-spare)} MW` : `spare ${fmt(spare)} MW`;

  // A tie-line keeps its physical role, but once closed the role row must not
  // still read "normally open" beside a cable carrying 11 MW.
  const role = edge.isBackup
    ? edge.status === 'standby'
      ? 'normally open'
      : 'tie-line, closed'
    : 'primary feeder';

  const buttons = [];
  if (edge.status === 'tripped') {
    buttons.push(`<button class="btn" type="button" data-action="repair">Repair cable</button>`);
  } else {
    buttons.push(`<button class="btn btn--danger" type="button" data-action="trip">Trip cable</button>`);
  }
  if (edge.isBackup) {
    buttons.push(
      `<button class="btn" type="button" data-action="toggle-backup">${edge.status === 'standby' ? 'Close tie-line' : 'Open tie-line'}</button>`,
    );
  }

  const statusTone =
    edge.status === 'tripped' ? 'is-bad' : edge.status === 'overloaded' ? 'is-hot' : edge.status === 'standby' ? '' : 'is-ok';

  container.innerHTML = `
    <div class="insp-head">
      <h2 class="insp-title">${esc(a.short)} to ${esc(b.short)}</h2>
      <div class="insp-id">${esc(edge.id)}</div>
    </div>

    <div class="load">
      <div class="load__head"><span>Load</span><span><b>${fmt(edge.currentLoadMW)}</b> / ${fmt(edge.capacityMW)} MW</span></div>
      <div class="bar"><i class="${barClass}" style="transform:scaleX(${Math.min(1, ratio).toFixed(4)})"></i></div>
      <div class="load__foot">
        <span>utilisation ${(ratio * 100).toFixed(0)}%</span>
        <span>${spareText}</span>
      </div>
    </div>

    <div class="def">
      <div class="def__row"><span class="def__key">Weight</span><span class="def__val">${fmt(edge.capacityMW)} MW</span></div>
      <div class="def__row"><span class="def__key">Status</span><span class="def__val ${statusTone}">${stateWord(edge.status)}</span></div>
      <div class="def__row"><span class="def__key">Role</span><span class="def__val">${role}</span></div>
    </div>

    <p class="note">${esc(edge.note ?? '')}</p>

    <div class="btn-row">${buttons.join('')}</div>
  `;

  container.querySelector('[data-action="trip"]')?.addEventListener('click', () => actions.onTrip?.(edge.id));
  container.querySelector('[data-action="repair"]')?.addEventListener('click', () => actions.onRepair?.(edge.id));
  container.querySelector('[data-action="toggle-backup"]')?.addEventListener('click', () => actions.onToggleBackup?.(edge.id));
}

// --------------------------------------------------------- adjacency drawer

export function renderAdjacency(container, engine) {
  container.innerHTML = engine
    .adjacencyList()
    .map((row) => {
      const pairs = row.edges
        .map(
          (e) => `<span class="adj-pair${e.isBackup ? ' adj-pair--tie' : ''}">
            <i class="adj-pair__mark mark--${e.status}"></i>
            <span class="adj-pair__name">${esc(e.toShort)}</span>
            <span class="adj-pair__w">${fmt(e.capacityMW)}</span>
          </span>`,
        )
        .join('');
      return `
        <div class="adj-row ${row.powered ? '' : 'is-dark'}">
          <span class="adj-vertex">${esc(row.id)}</span>
          <span class="adj-edges">${pairs || '<span class="adj-pair__w">[]</span>'}</span>
        </div>`;
    })
    .join('');
}

// ------------------------------------------------------------------- log

const KIND_CLASS = {
  info: 'log--info',
  step: 'log--step',
  ok: 'log--ok',
  warn: 'log--warn',
  bad: 'log--bad',
};

export class TraceLog {
  constructor(container) {
    this.container = container;
    this.max = 160;
  }

  clear() {
    this.container.innerHTML = '';
  }

  stamp() {
    return new Date().toLocaleTimeString('en-GB', { hour12: false });
  }

  push(kind, message) {
    const line = document.createElement('div');
    line.className = `log-line ${KIND_CLASS[kind] ?? 'log--info'}`;
    line.innerHTML = `<span class="log-time">${this.stamp()}</span><span class="log-msg">${esc(message)}</span>`;
    this.container.appendChild(line);
    while (this.container.children.length > this.max) this.container.removeChild(this.container.firstChild);
    this.container.scrollTop = this.container.scrollHeight;
    // Once the log overflows, the top edge cuts a line of text in half. The
    // mask fades that edge so a clipped line reads as "more above" instead of
    // as a broken glyph.
    this.container.classList.toggle('log--scrolled', this.container.scrollTop > 0);
  }

  write(entries = []) {
    for (const entry of entries) this.push(entry.kind ?? 'info', entry.msg ?? entry);
  }
}

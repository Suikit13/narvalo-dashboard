/* ========================================================================
   ANALYSES : diagnostic, flux de production, simulateur énergétique,
   comparateur de sauvegardes, trains & drones.
   Toutes les analyses sont calculées à partir de window.DASHBOARD_DATA
   (et de /api/compare pour le comparateur) : rien n'est écrit dans la save.
   ======================================================================== */
window.Analysis = (function () {
  'use strict';
  const ICO_EMPTY = '<span class="ico ico-empty"></span>';
  function initials(name) { return (name || '?').replace(/[^\p{L}\p{N} ]/ug, '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join(''); }
  const ISSUE = {
    noRecipe: { label: 'Sans recette', color: '#a78bfa', hint: 'Machine de production configurée sur aucune recette.' },
    stopped: { label: 'À l\u2019arrêt', color: '#ff6b6b', hint: 'Recette configurée mais machine arrêtée (entrée manquante, sortie bloquée ou absence de puissance : la sauvegarde ne précise pas la cause).' },
    partial: { label: 'Production partielle', color: '#ffb347', hint: 'Machine active qui n\u2019a produit que pendant une partie des 5 dernières minutes mesurées.' },
    noFuel: { label: 'Générateur sans carburant', color: '#ff6b6b', hint: 'Générateur vide.' },
    genOff: { label: 'Générateur à l\u2019arrêt', color: '#ff8a5b', hint: 'Générateur qui ne produit pas.' },
    noInput: { label: 'Entrée non raccordée', color: '#ff5a4a', hint: 'Aucun tapis ni tuyau branché sur l\u2019entrée : la machine ne peut rien recevoir.' },
    noOutput: { label: 'Sortie non raccordée', color: '#ff5a4a', hint: 'Aucun tapis ni tuyau branché sur la sortie : la production ne peut pas partir.' },
    deadEnd: { label: 'Tapis sans destination', color: '#ff8a5b', hint: 'La sortie mène à un bout de tapis ou un support non relié.' },
    noDest: { label: 'Production sans débouché (estimé)', color: '#ffb347', hint: 'Aucune machine ni stockage en aval.' },
    starved: { label: 'Alimentation insuffisante (estimé)', color: '#ffb347', hint: 'Les machines amont ne peuvent fournir qu\u2019une partie des entrées nécessaires.' },
    oversupply: { label: 'Surproduction (estimé)', color: '#f6c453', hint: 'Les machines aval demandent moins que la production, sans stockage pour absorber le reste.' },
    saturated: { label: 'Stockage sans emplacement libre', color: '#f6c453', hint: 'Toutes les piles du conteneur sont occupées.' }
  };
  const GEN_FALLBACK_MW = { Build_GeneratorNuclear_C: 2500, Build_GeneratorCoal_C: 75, Build_GeneratorFuel_C: 150, Build_GeneratorBiomass_C: 30, Build_GeneratorIntegratedBiomass_C: 50, Build_AlienPowerBuilding_C: 500, Build_GeneratorGeoThermal_C: 200 };
  let D, S, E, R, M, V, L;
  let diag = null, flow = null, sim = null, cmp = null, inventory = null, poles = null, planner = { target: null };

  /* ---------------- utilitaires ---------------- */
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  function fmt(n, d = 1) {
    if (n == null || !isFinite(n)) return '—';
    const a = Math.abs(n), dd = a >= 100 ? Math.max(0, d - 1) : d;
    return n.toLocaleString('fr-FR', { minimumFractionDigits: 0, maximumFractionDigits: dd });
  }
  function fmtInt(n) { return Math.round(n).toLocaleString('fr-FR'); }
  function fmtMW(n) {
    const a = Math.abs(n);
    if (a >= 1e6) return [fmt(n / 1e6, 2), 'TW'];
    if (a >= 1000) return [fmt(n / 1000, 2), 'GW'];
    return [fmt(n, 1), 'MW'];
  }
  function fmtRate(v, unit) { return `${fmt(v, Math.abs(v) >= 100 ? 0 : 1)} ${esc(unit || 'u/min')}`; }
  function fmtDur(sec) {
    if (sec == null) return '—';
    if (sec < 3600) return `${fmt(sec / 60, 0)} min`;
    if (sec < 86400) return `${fmt(sec / 3600, 1)} h`;
    return `${fmt(sec / 86400, 1)} j`;
  }
  function icon(file, cls, name) {
    if (!file) return `<span class="ico ico-empty ${cls || ''}" data-i="${esc(initials(name))}" aria-hidden="true"></span>`;
    return `<img class="ico ${cls || ''}" src="assets/img/icons/${encodeURIComponent(file)}" alt="" loading="lazy" onerror="this.onerror=null;this.classList.add('ico-empty');this.src='data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'">`;
  }
  function delta(a, b, unit, invert) {
    if (a == null || b == null) return '—';
    const d = b - a, good = invert ? d <= 0 : d >= 0;
    const sign = d > 0 ? '+' : d < 0 ? '−' : '';
    return `<span class="delta ${d === 0 ? 'is-flat' : good ? 'is-up' : 'is-down'}">${sign}${fmt(Math.abs(d), 1)} ${unit || ''}</span>`;
  }
  function kpi(o) {
    return `<div class="kpi-card" style="--kpi-color:${o.color};--kpi-glow:${o.glow || 'rgba(255,138,31,.2)'}">` +
      `<div class="kpi-top"><span class="kpi-label">${esc(o.label)}</span></div>` +
      `<div class="kpi-value"><span class="val">${o.value}</span>${o.unit ? `<span class="unit">${esc(o.unit)}</span>` : ''}</div>` +
      `<div class="kpi-sub">${o.sub || ''}</div></div>`;
  }
  function itemOf(idx) { return (V && V.items && V.items[idx]) || { n: '?', u: 'u/min' }; }
  function qunit(item) { return item && item.f && item.f !== 'Solide' ? 'm³' : 'u'; }
  function lostOutput(info, fraction) {
    if (!info.io || !info.io[1] || !info.io[1].length) return null;
    const [i, v] = info.io[1][0];
    return { item: itemOf(i), rate: v * fraction };
  }
  function gotoMap() { if (window.App) window.App.showTab('map'); }

  /* ======================================================================
     DIAGNOSTIC
     ====================================================================== */
  function networkIssues(push) {
    if (!D.network) return { deadTotal: 0, machines: 0 };
    const { nodes, infoToNode } = buildNet();
    const infos = M.infos;
    const io = (info) => info.io || null;
    const upCache = new Map(), downCache = new Map();
    const upOf = (i) => { if (!upCache.has(i)) upCache.set(i, traceNet(i, 'up')); return upCache.get(i); };
    const downOf = (i) => { if (!downCache.has(i)) downCache.set(i, traceNet(i, 'down')); return downCache.get(i); };
    const rateOf = (info, list, i) => { const x = io(info) && io(info)[list].find((e) => e[0] === i); return x ? x[1] : 0; };
    let deadTotal = 0, deadMachines = 0, machines = 0;
    nodes.forEach((nd) => { deadTotal += nd.dead.length; });
    nodes.forEach((nd) => {
      if (nd.info < 0) return;
      const info = infos[nd.info];
      if (info.type === 'generator') {
        // un générateur qui produit n'est jamais en alerte ; ses ports de sortie (déchets) ne sont pas une production à acheminer
        return;
      }
      if (info.type !== 'machine' || info.category === 'Extraction' || !info.recipe || info.category === 'Base & divers') return;
      machines += 1;
      const p = nd.ports;
      const hasDown = downOf(nd.info) && downOf(nd.info).terms.size;
      const solidIn = io(info) ? io(info)[0].some(([i]) => { const f = itemOf(i).f; return !f || f === 'Solide'; }) : false;
      const solidOut = io(info) ? io(info)[1].some(([i]) => { const f = itemOf(i).f; return !f || f === 'Solide'; }) : false;
      // seules les machines qui ont besoin d'un tapis sont contrôlées : une entrée laissée libre est normale
      // quand la recette n'utilise pas ce port, et une sortie libre l'est quand le produit part par tuyau
      if (p[0] > 0 && p[1] === 0 && solidIn) push(nd.info, 'noInput', info, 0);
      if (p[2] > 0 && p[3] === 0 && solidOut) push(nd.info, 'noOutput', info, 0);
      else if (nd.dead.length && solidOut) { deadMachines += 1; push(nd.info, 'deadEnd', info, 0); }
      // alimentation : somme des apports possibles des machines amont (partagés entre leurs clients)
      if (p[0] > 0 && p[1] > 0 && io(info)) {
        let worst = null, externalIn = false;
        const up = upOf(nd.info);
        if (up) up.terms.forEach((_s, v) => { if (nodes[v].info < 0) externalIn = true; });
        for (const [i, need] of io(info)[0]) {
          let supply = 0;
          if (up) up.terms.forEach((_s, v) => {
            const vi = nodes[v].info;
            if (vi < 0) return;
            const r = rateOf(infos[vi], 1, i);
            if (r > 0) { const dn = downOf(vi); supply += r / Math.max(1, dn ? dn.terms.size : 1); }
          });
          if (supply < need * 0.95 && (worst == null || (need ? supply / need : 0) < worst.ratio)) worst = { item: itemOf(i), supply, need, ratio: need ? supply / need : 0 };
        }
        // un approvisionnement venant d'un conteneur, d'une gare ou d'une station n'est pas mesurable : pas d'alerte
        if (worst && !externalIn) push(nd.info, 'starved', info, 0, { detail: `${fmtRate(worst.supply, worst.item.u)} sur ${fmtRate(worst.need, worst.item.u)} de ${worst.item.n}` });
      }
      // débouchés : demande des machines aval ; un stockage en aval absorbe la production
      if (io(info) && p[2] > 0 && p[3] > 0 && !(p[2] > p[3])) {
        const dn = downOf(nd.info);
        const hasStorage = dn && [...dn.terms.keys()].some((v) => nodes[v].info < 0);
        // un générateur en aval consomme les carburants (il n'a pas de recette, il ne compte pas sinon)
        const fuelNames = new Set((R.generatorFuels || []).map((g) => g.fuelName));
        const generatorDown = dn && [...dn.terms.keys()].some((v) => nodes[v].info >= 0 && infos[nodes[v].info].type === 'generator');
        let worst = null, soldOut = 0;
        // un sous-produit sans client (eau, résine…) est courant : la machine n'est signalée que si aucun de ses produits n'est demandé
        for (const [i, rate] of io(info)[1]) {
          let demand = 0;
          if (dn) dn.terms.forEach((_s, w) => {
            const wi = nodes[w].info;
            if (wi < 0) return;
            const r = rateOf(infos[wi], 0, i);
            if (r > 0) { const up = upOf(wi); demand += r / Math.max(1, up ? up.terms.size : 1); }
          });
          if (demand >= rate * 0.95 || (generatorDown && fuelNames.has(itemOf(i).n))) soldOut += 1;
          if (demand < rate * 0.95 && (worst == null || (rate ? demand / rate : 0) < worst.ratio)) worst = { item: itemOf(i), demand, rate, ratio: rate ? demand / rate : 0 };
        }
        if (worst && !hasStorage && soldOut === 0) push(nd.info, dn && dn.terms.size ? 'oversupply' : 'noDest', info, 0, { detail: `${fmtRate(worst.demand, worst.item.u)} demandés sur ${fmtRate(worst.rate, worst.item.u)} de ${worst.item.n}` });
      }
    });
    // stockages sans emplacement libre
    const names = {}; infos.forEach((i) => { if (i.cls && i.name && !names[i.cls]) names[i.cls] = i.name; });
    (D.inventory ? D.inventory.entries : []).forEach((e) => {
      if (e[6] && e[0] !== 'machine' && e[0] !== 'generator') push(-1, 'saturated', { name: names[e[1]] || KIND_LABEL[e[0]] || e[1], cls: e[1], icon: null, type: 'storage', category: 'Stockage', _pos: [e[2], e[3]] }, 0, { detail: `${e[5].reduce((a, it) => a + it[1], 0)} unités, plus aucun emplacement libre` });
    });
    return { deadTotal, deadMachines, machines };
  }
  function computeDiag() {
    const issues = [];
    const lost = new Map();
    let machines = 0, active = 0;
    const push = (idx, kind, info, fraction, extra) => {
      const l = fraction > 0 ? lostOutput(info, fraction) : null;
      if (l) lost.set(l.item.n, (lost.get(l.item.n) || 0) + l.rate);
      issues.push({ idx, kind, info, fraction, lost: l, since: info.since != null && !info.active ? info.since : null, ...(extra || {}) });
    };
    M.infos.forEach((info, idx) => {
      if (info.type === 'machine') {
        // Les machines d'extraction (mineurs, pompes, foreuses) et les puits de ressources n'ont pas de recette.
        if (info.category === 'Base & divers' || info.category === 'Extraction' || /ResourceSink/.test(info.cls || '')) return;
        machines++;
        if (!info.recipe) { push(idx, 'noRecipe', info, 0); return; }
        if (!info.active) { push(idx, 'stopped', info, 1); return; }
        active++;
        if (info.prod != null && info.prod < 90) push(idx, 'partial', info, 1 - info.prod / 100);
      } else if (info.type === 'generator') {
        if (info.noFuel) push(idx, 'noFuel', info, 0);
        else if (!info.active) push(idx, 'genOff', info, 0);
      }
    });
    const netStats = networkIssues(push);
    const lostTop = [...lost.entries()].sort((a, b) => b[1] - a[1]).map(([name, rate]) => ({ name, rate }));
    const circuits = (E.circuitList || []).map((c) => ({ ...c, usage: c.prodMW > 0 ? 100 * c.consMW / c.prodMW : null }));
    const overloaded = circuits.filter((c) => c.prodMW > 0 && c.consMW > c.prodMW);
    const peakUsage = S.inputMaxMW && S.productionMW ? 100 * S.inputMaxMW / S.productionMW : null;
    return { issues, machines, active, lostTop, circuits, overloaded, peakUsage, netStats };
  }
  function renderDiag() {
    const keepFilter = diag && diag.filter;
    diag = computeDiag();
    diag.filter = keepFilter || null;
    const count = (k) => diag.issues.filter((i) => i.kind === k).length;
    const lostTotal = diag.lostTop.slice(0, 3);
    $('#diag-sub').innerHTML = `<strong>${fmtInt(diag.machines)}</strong> machines de production examinées, <strong>${fmtInt(diag.active)}</strong> en marche, <strong>${fmtInt(diag.issues.length)}</strong> points d'attention.`;
    const lostTxt = lostTotal.length ? lostTotal.map((l) => `${fmtRate(l.rate, 'u/min')} de ${esc(l.name)}`).join(' · ') : 'rien';
    const chipKinds = ['stopped', 'partial', 'noInput', 'noOutput', 'deadEnd', 'starved', 'oversupply', 'noDest', 'saturated', 'noRecipe', 'genOff', 'noFuel'];
    $('#diag-kpis').innerHTML = [
      kpi({ label: 'Machines à l\u2019arrêt', value: fmtInt(count('stopped')), color: '#ff6b6b', glow: 'rgba(255,107,107,.25)', sub: 'recette configurée, production nulle' }),
      kpi({ label: 'Entrées non raccordées', value: fmtInt(count('noInput')), color: '#ff5a4a', glow: 'rgba(255,90,74,.25)', sub: 'aucun tapis ni tuyau sur l\u2019entrée' }),
      kpi({ label: 'Sorties sans destination', value: fmtInt(count('noOutput') + count('deadEnd')), color: '#ff8a5b', glow: 'rgba(255,138,91,.25)', sub: `dont ${fmtInt(count('deadEnd'))} vers un bout de tapis non relié` }),
      kpi({ label: 'Alimentation insuffisante', value: fmtInt(count('starved')), color: '#ffb347', glow: 'rgba(255,179,71,.25)', sub: 'estimé d\u2019après les machines amont' }),
      kpi({ label: 'Production sans débouché', value: fmtInt(count('oversupply') + count('noDest')), color: '#f6c453', glow: 'rgba(246,196,83,.25)', sub: `estimé · ${fmtInt(count('noDest'))} sans aucune machine en aval` }),
      kpi({ label: 'Stockages saturés', value: fmtInt(count('saturated')), color: '#a78bfa', glow: 'rgba(167,139,250,.25)', sub: 'plus aucun emplacement libre' })
    ].join('') + [
      kpi({ label: 'Production partielle', value: fmtInt(count('partial')), color: '#ffb347', glow: 'rgba(255,179,71,.25)', sub: 'active, mais en dessous de 90 % de productivité' }),
      kpi({ label: 'Sans recette', value: fmtInt(count('noRecipe')), color: '#a78bfa', glow: 'rgba(167,139,250,.25)', sub: 'machines de production non configurées' }),
      kpi({ label: 'Générateurs arrêtés', value: fmtInt(count('genOff') + count('noFuel')), color: '#ff8a5b', glow: 'rgba(255,138,91,.25)', sub: `dont ${fmtInt(count('noFuel'))} sans carburant` }),
      kpi({ label: 'Production perdue', value: lostTotal.length ? fmt(lostTotal[0].rate, 0) : '0', unit: lostTotal.length ? 'u/min' : '', color: '#2ee6a6', glow: 'rgba(46,230,166,.2)', sub: lostTotal.length ? `de ${esc(lostTotal[0].name)} (estimation)` : 'aucune perte estimée' }),
      kpi({ label: 'Bouts de tapis non reliés', value: fmtInt(diag.netStats.deadTotal), color: '#8ea3b8', glow: 'rgba(142,163,184,.2)', sub: 'supports et extrémités sans suite (souvent volontaires)' }),
      kpi({ label: 'Réseau électrique', value: fmt(S.usagePct, 1), unit: '%', color: '#3fb8ff', glow: 'rgba(63,184,255,.25)', sub: diag.peakUsage != null ? `charge actuelle · pic possible si tout tourne : ${fmt(diag.peakUsage, 0)} %` : 'charge actuelle' })
    ].join('');
    $('#diag-chips').innerHTML = chipKinds.map((k) => `<button class="chip ${diag.filter === k ? 'is-on' : ''}" data-diag="${k}" type="button"><i style="background:${ISSUE[k].color}"></i>${ISSUE[k].label} <b>${fmtInt(count(k))}</b></button>`).join('') +
      `<button class="chip ${!diag.filter ? 'is-on' : ''}" data-diag="" type="button">Tout <b>${fmtInt(diag.issues.length)}</b></button>`;
    renderAdvice();
    $$('[data-diag]').forEach((b) => b.addEventListener('click', () => { diag.filter = b.getAttribute('data-diag') || null; renderDiag(); }));
    renderDiagTable();
    $('#diag-circuit-count').textContent = `${fmtInt(diag.circuits.length)} circuits · ${fmtInt(diag.overloaded.length)} en surcharge propre`;
    $('#diag-circuits').innerHTML = diag.circuits.slice(0, 40).map((c) => {
      const st = c.prodMW > 0 && c.consMW > c.prodMW ? '<b class="ko">surcharge</b>' : c.prodMW > 0 ? '<b class="ok">ok</b>' : '<span class="muted">alimenté par liaison</span>';
      const [p, pu] = fmtMW(c.prodMW), [q, qu] = fmtMW(c.consMW);
      return `<tr><td>Circuit ${esc(c.id)}</td><td class="num">${p} ${pu}</td><td class="num">${q} ${qu}</td><td class="num">${c.usage != null ? fmt(c.usage, 0) + ' %' : '—'}</td><td class="num">${fmtInt(c.gens)}</td><td class="num">${fmtInt(c.batt)}</td><td>${c.top.map((t) => `${esc(t.name)} <span class="muted">(${fmt(t.mw, 0)} MW)</span>`).join(' · ') || '—'}</td><td>${st}</td></tr>`;
    }).join('');
    $('#diag-note').innerHTML = `L'absence de puissance n'est pas enregistrée par la sauvegarde : une machine à l'arrêt peut être arrêtée faute d'entrée, sortie bloquée ou non alimentée. ` +
      `La production perdue est estimée à partir de la recette configurée et de la productivité mesurée sur les 5 dernières minutes. ${diag.peakUsage != null && diag.peakUsage > 100 ? `<b class="ko">Si tout le parc tournait en même temps, la demande (${fmt(diag.peakUsage, 0)} % de la production) dépasserait la production.</b>` : ''}`;
  }
  function renderAdvice() {
    const host = $('#diag-advice');
    if (!host) return;
    const count = (k) => diag.issues.filter((i) => i.kind === k).length;
    const topItem = (k) => {
      const c = new Map();
      diag.issues.filter((i) => i.kind === k && i.lost).forEach((i) => c.set(i.lost.item.n, (c.get(i.lost.item.n) || 0) + i.lost.rate));
      return [...c.entries()].sort((a, b) => b[1] - a[1])[0] || null;
    };
    const advice = [];
    const n = count('noInput');
    if (n) advice.push({ kind: 'noInput', text: `Raccorder l'entrée de <b>${fmtInt(n)}</b> machines : sans tapis ni tuyau, elles ne peuvent rien recevoir.` });
    const o = count('noOutput') + count('deadEnd');
    if (o) advice.push({ kind: 'deadEnd', text: `Brancher la sortie de <b>${fmtInt(o)}</b> machines sur un tapis ou un stockage : leur production reste sur place.` });
    const s = count('starved');
    if (s) advice.push({ kind: 'starved', text: `<b>${fmtInt(s)}</b> machines reçoivent moins que nécessaire (estimé) : vérifier les machines amont, ajouter des séparateurs ou augmenter la production des ressources concernées.` });
    const st = count('stopped'), lostStopped = topItem('stopped');
    if (st) advice.push({ kind: 'stopped', text: `Relancer <b>${fmtInt(st)}</b> machines à l'arrêt${lostStopped ? ` : elles représentaient ${fmtRate(lostStopped[1], 'u/min')} de ${esc(lostStopped[0])}` : ''}. Sur la carte, « Alimenté par » montre ce qui devrait les nourrir.` });
    const ov = count('oversupply');
    if (ov) advice.push({ kind: 'oversupply', text: `<b>${fmtInt(ov)}</b> machines produisent plus que leurs clients ne demandent (estimé) : ajouter un stockage en aval ou réorienter le surplus.` });
    const sa = count('saturated');
    if (sa) advice.push({ kind: 'saturated', text: `Vider ou compléter <b>${fmtInt(sa)}</b> stockages sans emplacement libre, sinon les machines en amont vont se bloquer.` });
    if (diag.overloaded.length) advice.push({ kind: '', text: `<b>${fmtInt(diag.overloaded.length)}</b> circuits électriques consomment plus que leur production propre.` });
    if (diag.peakUsage != null && diag.peakUsage > 100) advice.push({ kind: '', text: `Si tout le parc tournait en même temps, la demande atteindrait ${fmt(diag.peakUsage, 0)} % de la production : augmenter la capacité avant de relancer les machines à l'arrêt.` });
    if (!advice.length) advice.push({ kind: '', text: 'Aucune action prioritaire détectée par les règles actuelles.' });
    host.innerHTML = advice.map((a) => `<div class="an-advice">${a.kind ? `<button class="link-btn" data-advice="${a.kind}" type="button">Voir</button>` : ''}<span>${a.text}</span></div>`).join('');
    $$('[data-advice]', host).forEach((b) => b.addEventListener('click', () => { diag.filter = b.getAttribute('data-advice'); renderDiag(); }));
  }
  function renderDiagTable() {
    const q = ($('#diag-search').value || '').toLowerCase();
    let rows = diag.issues.filter((i) => !diag.filter || i.kind === diag.filter);
    if (q) rows = rows.filter((i) => (i.info.name + ' ' + (i.info.recipe || '') + ' ' + (i.info.fuel || '')).toLowerCase().includes(q));
    const total = rows.length;
    rows = rows.slice(0, 60);
    $('#diag-tbody').innerHTML = rows.map((i) => {
      const pos = i.info._pos || infoPos(i.idx);
      return `<tr data-kind="${i.kind}"><td><span class="an-dot" style="background:${ISSUE[i.kind].color}"></span>${ISSUE[i.kind].label}${i.since != null ? `<div class="muted an-small">depuis ${fmtDur(i.since)}</div>` : ''}</td>` +
        `<td>${icon(i.info.icon, '', i.info.name)} ${esc(i.info.name)}</td><td>${esc(i.info.recipe || i.info.fuel || '—')}${i.info.fuelLeft != null ? `<div class="muted an-small">${fmt(i.info.fuelLeft, 0)} de carburant</div>` : ''}</td>` +
        `<td class="num">${i.info.prod != null ? fmt(i.info.prod, 0) + ' %' : '—'}</td>` +
        `<td class="num">${i.detail ? esc(i.detail) : i.lost ? `−${fmtRate(i.lost.rate, i.lost.item.u)} ${esc(i.lost.item.n)}` : '—'}</td><td class="num">${pos ? `${esc(pos[0])}, ${esc(pos[1])}` : '—'}</td></tr>`;
    }).join('') || '<tr><td colspan="6" class="muted">Aucune machine dans cette catégorie.</td></tr>';
    const shown = $('#diag-note');
    if (total > rows.length) shown.innerHTML += ` <span class="muted">${fmtInt(total - rows.length)} autres machines non affichées (utilisez le filtre).</span>`;
    diag.visible = rows;
  }
  function infoPos(idx) {
    if (idx < 0) return null;
    for (const layer of ['machines', 'generators']) {
      const P = M.layers[layer].points;
      for (let i = 0; i < P.length; i += 3) if (P[i + 2] === idx) return [P[i], P[i + 1]];
    }
    return null;
  }
  function diagOnMap() {
    const set = new Set((diag.visible || []).map((i) => i.idx));
    if (!set.size) return;
    window.MapView.highlightInfo((_info, idx) => set.has(idx), `Diagnostic · ${diag.filter ? ISSUE[diag.filter].label : 'tous les points'}`, true);
    gotoMap();
  }
  // Contour de pastille en 3D : rouge pour un problème critique, orange pour un avertissement.
  const MARK_RED = '#ff4d4d', MARK_ORANGE = '#ffb347';
  const CRITICAL_KINDS = new Set(['stopped', 'noInput', 'noOutput', 'deadEnd', 'noFuel', 'noRecipe', 'genOff']);
  const ORANGE_KINDS = new Set(['partial', 'deadEnd']);
  let marksCache = null;
  function issueMarks() {
    if (marksCache) return marksCache;
    const m = new Map();
    try {
      for (const i of computeDiag().issues) {
        if (i.idx < 0 || m.has(i.idx)) continue;
        // rouge seulement si la machine ne produit pas ; une machine en production reste orange (avertissement)
        // seuls les faits mesurés colorent la pastille : productivité partielle, sortie finissant sur un bout de tapis.
        // Les estimations (alimentation, débouchés) restent dans l'onglet Diagnostic, sans pastille.
        const critical = CRITICAL_KINDS.has(i.kind) && !i.info.active;
        if (!critical && !ORANGE_KINDS.has(i.kind)) continue;
        m.set(i.idx, critical ? MARK_RED : MARK_ORANGE);
      }
    } catch (err) { console.warn('Marquage 3D indisponible', err); }
    marksCache = m;
    return m;
  }
  function diagIn3D() {
    const pts = (diag.visible || []).map((i) => ({ p: infoPos(i.idx), i })).filter((o) => o.p);
    if (!pts.length) return;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    pts.forEach((o) => { x0 = Math.min(x0, o.p[0]); x1 = Math.max(x1, o.p[0]); y0 = Math.min(y0, o.p[1]); y1 = Math.max(y1, o.p[1]); });
    const marks = new Map(pts.map((o) => [o.i.idx, CRITICAL_KINDS.has(o.i.kind) ? MARK_RED : MARK_ORANGE]));
    window.Factory3D.open({ name: `Diagnostic · ${diag.filter ? ISSUE[diag.filter].label : 'tous les points'}`, bbox: [x0 - 10, y0 - 10, x1 + 10, y1 + 10], margin: 8, marks });
  }

  /* ======================================================================
     FLUX DE PRODUCTION
     ====================================================================== */
  function flowIndex() {
    const producers = new Map(), consumers = new Map(), items = new Map(), produced = new Map();
    for (const r of R.recipes) {
      for (const o of r.outputs) {
        items.set(o.key, o);
        if (!producers.has(o.key)) producers.set(o.key, []);
        producers.get(o.key).push({ r, out: o });
        produced.set(o.key, (produced.get(o.key) || 0) + o.amount);
      }
      for (const i of r.inputs) {
        items.set(i.key, i);
        if (!consumers.has(i.key)) consumers.set(i.key, []);
        consumers.get(i.key).push({ r, inp: i });
      }
    }
    return { producers, consumers, items, produced };
  }
  function buildUpstream(key, need, depth, seen) {
    const it = flow.items.get(key) || { key, name: key, unit: 'u/min' };
    const node = { key, name: it.name, icon: it.icon, unit: it.unit, need, raw: false, sources: [] };
    const prods = flow.producers.get(key) || [];
    if (!prods.length || depth >= 5) { node.raw = !prods.length; node.truncated = !node.raw; return node; }
    node.raw = false;
    // répartition de la demande entre les recettes productrices, au prorata de leur production
    const totalOut = prods.reduce((a, p) => a + p.r.count * p.out.amount, 0);
    for (const p of prods) {
      const share = totalOut > 0 ? (p.r.count * p.out.amount) / totalOut : 1 / prods.length;
      const demand = need * share;
      const childSeen = new Set(seen); childSeen.add(key);
      const inputs = p.r.inputs.filter((i) => !childSeen.has(i.key)).map((i) => buildUpstream(i.key, demand * i.amount / p.out.amount, depth + 1, childSeen));
      node.sources.push({ recipe: p.r.recipeName, machine: p.r.machineName, machineIcon: p.r.machineIcon, machineCls: p.r.machineCls, count: p.r.count, amount: demand, inputs, cycles: demand / p.out.amount });
    }
    return node;
  }
  function renderFlows() {
    const sel = $('#flow-select');
    if (!sel.options.length) {
      const opts = [...flow.items.values()].sort((a, b) => a.name.localeCompare(b.name, 'fr'));
      sel.innerHTML = opts.map((o) => `<option value="${esc(o.key)}">${esc(o.name)}</option>`).join('');
      sel.addEventListener('change', () => { flow.focus = sel.value; drawFlow(); });
      document.querySelector('.head-actions #flow-map').addEventListener('click', () => {
        const cls = flow.lastRecipe ? flow.lastRecipe.machineCls : null;
        if (cls) window.MapView.applyClassFilter(cls, flow.lastRecipe.machineName);
        gotoMap();
      });
    }
    if (!flow.focus) {
      const first = R.recipes.find((r) => /Nuclear|FuelRod|Plutonium|Turbofuel|Battery|Aluminum|Aluminium/i.test(r.recipeName)) || R.recipes[0];
      flow.focus = first && first.outputs.length ? first.outputs[0].key : (sel.value || '');
    }
    if (![...sel.options].some((o) => o.value === flow.focus)) flow.focus = sel.value;
    sel.value = flow.focus;
    drawFlow();
  }
  function drawFlow() {
    const root = buildUpstream(flow.focus, 1, 0, new Set());
    const scale = flow.produced.get(flow.focus) || 0;
    const columns = [];
    const walk = (n, depth) => {
      (columns[depth] = columns[depth] || []).push(n);
      n.sources.forEach((s) => s.inputs.forEach((c) => walk(c, depth + 1)));
    };
    walk(root, 0);
    columns.reverse(); // matières premières à gauche, produit à droite
    const consumers = flow.consumers.get(flow.focus) || [];
    const mk = (n, isRoot) => `<div class="flow-node${isRoot ? ' is-root' : ''}${n.raw ? ' is-raw' : ''}" data-item="${esc(n.key)}" title="Cliquez pour suivre ce produit">` +
      `<div class="flow-node-head">${icon(n.icon, '', n.name)}<div><strong>${esc(n.name)}</strong><span>${fmtRate(isRoot ? scale : n.need * scale, n.unit)}</span></div></div>` +
      (n.raw ? '<div class="flow-tag">brut · extraction</div>' : '') +
      (n.truncated ? '<div class="flow-tag">…</div>' : '') +
      (n.sources.length ? `<ul class="flow-src">${n.sources.map((s) => `<li data-cls="${esc(s.machineCls)}" data-name="${esc(s.machineName)}" title="Voir ces machines sur la carte"><span class="flow-recipe">${esc(s.recipe)}</span><span class="muted">${esc(s.machine)} ×${esc(s.count)}</span><span class="num">${fmtRate(s.amount * scale, n.unit)}</span></li>`).join('')}</ul>` : '') +
      '</div>';
    const totalConsumed = consumers.reduce((a, c) => a + c.inp.amount, 0);
    $('#flow-summary').innerHTML = [
      `<span class="chip"><b>${fmtRate(scale, root.unit)}</b> produits par les recettes actives</span>`,
      `<span class="chip"><b>${fmtRate(totalConsumed, root.unit)}</b> consommés par ${consumers.length} recette${consumers.length > 1 ? 's' : ''}</span>`,
      `<span class="chip">${flow.producers.get(flow.focus) ? flow.producers.get(flow.focus).length + ' recette(s) productrice(s)' : '<b class="ko">aucune recette productrice : matière première</b>'}</span>`,
      `<span class="chip">${consumers.length ? `solde net <b class="${scale - totalConsumed >= 0 ? 'ok' : 'ko'}">${fmtRate(scale - totalConsumed, root.unit)}</b></span>` : 'aucun consommateur recensé</span>'}`
    ].join('');
    $('#flow-graph').innerHTML = columns.map((col, i) => `<div class="flow-col"><div class="flow-col-label">${i === columns.length - 1 ? 'Produit' : i === 0 ? 'Matières premières' : `Étape ${columns.length - 1 - i}`}</div>${col.map((n) => mk(n, i === columns.length - 1)).join('')}</div>${i < columns.length - 1 ? '<div class="flow-arrow" aria-hidden="true">→</div>' : ''}`).join('') +
      (consumers.length ? `<div class="flow-arrow" aria-hidden="true">→</div><div class="flow-col"><div class="flow-col-label">Consommateurs</div>${consumers.map((c) => `<div class="flow-node is-consumer" data-cls="${esc(c.r.machineCls)}" data-name="${esc(c.r.machineName)}" title="Voir ces machines sur la carte"><div class="flow-node-head"><span class="flow-recipe">${esc(c.r.recipeName)}</span><span class="muted">${esc(c.r.machineName)} ×${esc(c.r.count)}</span><span class="num">−${fmtRate(c.inp.amount, root.unit)}</span></div></div>`).join('')}</div>` : '');
    $$('#flow-graph .flow-node[data-item]').forEach((el) => el.addEventListener('click', () => { flow.focus = el.getAttribute('data-item'); $('#flow-select').value = flow.focus; drawFlow(); }));
    $$('#flow-graph [data-cls]').forEach((el) => el.addEventListener('click', (ev) => {
      ev.stopPropagation();
      window.MapView.applyClassFilter(el.getAttribute('data-cls'), el.getAttribute('data-name'));
      gotoMap();
    }));
    flow.lastRecipe = root.sources[0] || null;
  }

  /* ======================================================================
     SIMULATEUR ÉNERGÉTIQUE
     ====================================================================== */
  function unitMW(src) {
    if (src.active > 0 && src.avgOutputActive > 0) return src.avgOutputActive;
    if (src.count > 0 && src.avgOutputAll > 0) return src.avgOutputAll;
    return GEN_FALLBACK_MW[src.cls] || 0;
  }
  function simInit() {
    sim = { on: {}, extra: {}, load: 'now', custom: 0 };
    E.sources.forEach((s) => { sim.on[s.cls] = s.active; sim.extra[s.cls] = 0; });
  }
  function renderSim() {
    if (!sim) simInit();
    $('#sim-sources').innerHTML = E.sources.map((s, i) => {
      const u = unitMW(s);
      return `<tr><td>${icon(s.icon)} ${esc(s.name)}</td><td class="num">${fmtInt(s.count)}</td><td class="num">${fmtInt(s.active)}</td><td class="num">${u ? fmt(u, 0) : '—'}</td>` +
        `<td><div class="sim-slider"><input type="range" min="0" max="${esc(s.count)}" step="1" value="${esc(sim.on[s.cls])}" data-on="${i}" aria-label="Générateurs actifs pour ${esc(s.name)}"><span data-onv="${i}">${esc(sim.on[s.cls])}</span></div></td>` +
        `<td class="num"><input type="number" class="sim-num" min="-${esc(s.count)}" max="500" step="1" value="${sim.extra[s.cls]}" data-extra="${i}" aria-label="Générateurs ajoutés"></td>` +
        `<td class="num" data-prod="${i}"></td></tr>`;
    }).join('');
    $$('#sim-sources [data-on]').forEach((inp) => inp.addEventListener('input', () => {
      sim.on[E.sources[+inp.getAttribute('data-on')].cls] = +inp.value;
      $(`[data-onv="${inp.getAttribute('data-on')}"]`).textContent = inp.value;
      simResult();
    }));
    $$('#sim-sources [data-extra]').forEach((inp) => inp.addEventListener('input', () => { sim.extra[E.sources[+inp.getAttribute('data-extra')].cls] = +inp.value || 0; simResult(); }));
    $$('input[name="sim-load"]').forEach((r) => r.addEventListener('change', () => { sim.load = r.value; simResult(); }));
    $('#sim-custom').addEventListener('input', () => { sim.custom = +$('#sim-custom').value || 0; simResult(); });
    $('#sim-reset').addEventListener('click', () => { simInit(); $$('input[name="sim-load"]').forEach((r) => { r.checked = r.value === 'now'; }); $('#sim-custom').value = 0; renderSim(); });
    simResult();
  }
  function simResult() {
    let prod = 0, activeCount = 0;
    E.sources.forEach((s, i) => {
      const u = unitMW(s), n = Math.max(0, sim.on[s.cls] || 0) + (sim.extra[s.cls] || 0);
      prod += u * n; activeCount += n;
      $(`[data-prod="${i}"]`).textContent = u ? fmtMW(u * n).join(' ') : '—';
    });
    const demand = sim.load === 'max' ? (S.inputMaxMW || S.consumptionMW) : sim.load === 'custom' ? sim.custom : S.consumptionMW;
    const balance = prod - demand, usage = prod > 0 ? 100 * demand / prod : null;
    const deficit = Math.max(0, demand - prod);
    const autonomy = deficit > 0 && S.batteryMWh > 0 ? S.batteryMWh / deficit : null;
    const status = $('#sim-status');
    let cls, txt;
    if (prod <= 0) { cls = 'ko'; txt = 'Aucune production'; }
    else if (demand <= prod) { cls = 'ok'; txt = 'Alimenté'; }
    else if (autonomy != null) { cls = 'warn'; txt = `Déficit comblé par les batteries (${fmt(autonomy, 1)} h)`; }
    else { cls = 'ko'; txt = 'Disjonction : demande > production'; }
    status.className = 'badge an-badge-' + cls; status.textContent = txt;
    const [pp, pu] = fmtMW(prod), [dd, du] = fmtMW(demand), [bb, bu] = fmtMW(Math.abs(balance));
    $('#sim-kpis').innerHTML = [
      kpi({ label: 'Production du scénario', value: pp, unit: pu, color: '#ff8a1f', glow: 'rgba(255,138,31,.25)', sub: `${fmtInt(activeCount)} générateurs actifs (actuellement ${fmtInt(S.generatorActive)})` }),
      kpi({ label: 'Demande', value: dd, unit: du, color: '#3fb8ff', glow: 'rgba(63,184,255,.25)', sub: sim.load === 'now' ? 'charge actuelle de l\u2019usine' : sim.load === 'max' ? 'tout le parc de machines au maximum' : 'charge personnalisée' }),
      kpi({ label: 'Bilan', value: (balance >= 0 ? '+' : '−') + bb, unit: bu, color: balance >= 0 ? '#2ee6a6' : '#ff6b6b', glow: balance >= 0 ? 'rgba(46,230,166,.2)' : 'rgba(255,107,107,.25)', sub: balance >= 0 ? 'marge disponible' : 'déficit' }),
      kpi({ label: 'Taux d\u2019utilisation', value: usage != null ? fmt(usage, 1) : '—', unit: usage != null ? '%' : '', color: usage != null && usage > 100 ? '#ff6b6b' : '#ffb347', sub: 'demande / production' })
    ].join('');
    const notes = [];
    const d = prod - S.productionMW;
    notes.push(`Écart avec la production actuelle : <b class="${d >= 0 ? 'ok' : 'ko'}">${d >= 0 ? '+' : '−'}${fmtMW(Math.abs(d)).join(' ')}</b>.`);
    if (sim.load === 'max' && S.inputMaxMW > prod) notes.push(`<b class="ko">Si tout le parc tournait en même temps (${fmtMW(S.inputMaxMW).join(' ')}), la demande dépasserait la production.</b>`);
    else if (sim.load !== 'max' && S.inputMaxMW && S.inputMaxMW > prod) notes.push(`Marge avant le pic maximum de l'usine (${fmtMW(S.inputMaxMW).join(' ')}) : <b class="ko">insuffisante</b>.`);
    if (S.batteryMWh > 0) notes.push(`Batteries : ${fmt(S.batteryMWh, 0)} MWh stockés sur ${fmt(S.batteryCapacityMWh || 0, 0)} MWh.`);
    if (deficit > 0 && autonomy == null && S.batteryMWh <= 0) notes.push('Sans batterie de réserve, la demande supérieure à la production provoque une disjonction du réseau.');
    $('#sim-notes').innerHTML = notes.map((n) => `<p>${n}</p>`).join('');
  }

  /* ======================================================================
     LOGISTIQUE : trains & drones
     ====================================================================== */
  function renderLogistics() {
    L = D.logistics || { stations: [], lines: [], drones: [] };
    const paired = L.drones.filter((x) => x.b), orphan = L.drones.filter((x) => !x.b);
    $('#logi-sub').textContent = `${L.lines.length} horaires · ${L.stations.length} gares · ${paired.length} liaisons de drones.`;
    $('#logi-kpis').innerHTML = [
      kpi({ label: 'Gares', value: fmtInt(L.stations.length), color: '#b87333', glow: 'rgba(184,115,51,.25)', sub: 'stations de fret et de voyageurs' }),
      kpi({ label: 'Horaires', value: fmtInt(L.lines.length), color: '#ffb347', glow: 'rgba(255,179,71,.25)', sub: `${fmtInt(L.locomotives)} locomotives · ${fmtInt(L.wagons)} wagons` }),
      kpi({ label: 'Trains autonomes', value: fmtInt(L.selfDriving), color: '#2ee6a6', glow: 'rgba(46,230,166,.2)', sub: 'circulent sans conducteur' }),
      kpi({ label: 'Signaux', value: fmtInt(L.signals), color: '#ff6b6b', glow: 'rgba(255,107,107,.25)', sub: 'signaux de bloc ferroviaire' }),
      kpi({ label: 'Stations de drones', value: fmtInt(L.droneStations), color: '#3fb8ff', glow: 'rgba(63,184,255,.25)', sub: `${fmtInt(paired.length)} liaison(s)` }),
      kpi({ label: 'Stations non reliées', value: fmtInt(orphan.length), color: orphan.length ? '#ff8a5b' : '#2ee6a6', glow: 'rgba(255,138,91,.25)', sub: 'drones immobiles' })
    ].join('');
    $('#logi-lines').innerHTML = L.lines.map((l, i) => `<tr><td>${esc(l.name)}</td><td>${l.stops.map((sname, k) => `<span class="an-stop">${esc(sname)}</span>${k < l.stops.length - 1 ? '<span class="an-arrow">→</span>' : ''}`).join('') || '—'}</td><td class="num">${fmtInt(l.trains)}</td><td><button class="link-btn" data-line="${i}" type="button">Voir</button></td></tr>`).join('') || '<tr><td colspan="4" class="muted">Aucun horaire.</td></tr>';
    $('#logi-trains-note').textContent = `${fmtInt(L.locomotives)} locomotives et ${fmtInt(L.wagons)} wagons au total, répartis entre les horaires. Le détail des wagons par train n'est pas lu.`;
    $('#logi-drones').innerHTML = L.drones.map((x, i) => `<tr><td><b>${esc(x.a)}</b></td><td>${x.b ? `<b>${esc(x.a)}</b> ↔ <b>${esc(x.b)}</b>` : '<span class="ko">aucune liaison</span>'}</td><td class="num">${fmtInt(x.trips)}</td><td>${esc(x.fuel || '—')}</td><td>${x.pos ? `<button class="link-btn" data-drone="${i}" type="button">Voir</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">Aucune station de drones.</td></tr>';
    $$('[data-line]').forEach((b) => b.addEventListener('click', () => logisticsOnMap(+b.getAttribute('data-line'))));
    $$('[data-drone]').forEach((b) => b.addEventListener('click', () => logisticsOnMap(null, +b.getAttribute('data-drone'))));
    $('#logi-map').addEventListener('click', () => logisticsOnMap());
  }
  function logisticsOnMap(lineIdx, droneIdx) {
    const lines = [], pts = [];
    const line = (p, q, color) => { if (p && q) { lines.push([p[0], p[1], q[0], q[1], color]); pts.push(p, q); } };
    L.lines.forEach((l, i) => {
      if (lineIdx != null && i !== lineIdx) return;
      const ps = l.positions || [];
      for (let k = 0; k + 1 < ps.length; k++) line(ps[k], ps[k + 1], '#ffb347');
      ps.forEach((p) => pts.push(p));
    });
    L.drones.forEach((x, i) => {
      if (droneIdx != null && i !== droneIdx) return;
      if (x.b) line(x.pos, x.pos2, '#3fb8ff');
      else if (x.pos) pts.push(x.pos);
    });
    if (!lines.length && !pts.length) return;
    window.MapView.setOverlay({ lines, label: lineIdx != null ? 'Ligne ferroviaire' : droneIdx != null ? 'Liaison de drones' : 'Trains (orange) et drones (bleu)' });
    window.MapView.fitWorld(pts);
    gotoMap();
  }

  /* ======================================================================
     COMPARATEUR
     ====================================================================== */
  async function compareOptions() {
    if (location.protocol === 'file:') return [];
    try {
      const r = await fetch('/api/compare/options', { cache: 'no-store' });
      const j = await r.json();
      return j && j.ok ? j.saves : [];
    } catch (_) { return []; }
  }
  function compareGroups() {
    const groups = new Map();
    for (const o of cmp.options) {
      const key = o.folder ? (o.session || 'Dossier de sauvegardes') : 'Saves importées';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(o);
    }
    return groups;
  }
  function compareOptionsHtml(sel) {
    return [...compareGroups()].map(([g, list]) => `<optgroup label="${esc(g)}">${list.map((o) => `<option value="${esc(o.id)}">${esc(o.name)} · ${esc(o.saveDate || '')}</option>`).join('')}</optgroup>`).join('');
  }
  async function renderComparePresets() {
    try {
      const r = await fetch('/api/sessions', { cache: 'no-store' });
      const js = await r.json();
      const follow = js && js.ok ? js.follow : null;
      const list = cmp.options.filter((o) => o.folder && o.session === follow).sort((a, b) => (a.dateKey || a.saveDate || '').localeCompare(b.dateKey || b.saveDate || ''));
      if (!list.length) { $('#cmp-presets').innerHTML = ''; return; }
      const n = list.length;
      const pre = (label, a, b, dis) => `<button class="chip" type="button" data-preset="${esc(a)}|${esc(b)}" ${dis ? 'disabled' : ''}>${label}</button>`;
      $('#cmp-presets').innerHTML = `<span class="muted an-small">Partie ${esc(follow)} :</span>` +
        pre('Avant-dernière → dernière', list[n - 2] ? list[n - 2].id : '', list[n - 1].id, n < 2) +
        pre('Première → dernière', list[0].id, list[n - 1].id, n < 2) +
        `<span class="muted an-small">ou choisissez deux sauvegardes ci-dessous.</span>`;
      $$('[data-preset]').forEach((b) => b.addEventListener('click', () => {
        const [a, b2] = b.getAttribute('data-preset').split('|');
        $('#cmp-a').value = a; $('#cmp-b').value = b2; runCompare();
      }));
    } catch (_) { /* sans serveur */ }
  }
  function renderCompare() {
    const opts = cmp && cmp.options;
    if (!document.querySelector('#cmp-a optgroup')) {
      $('#cmp-a').innerHTML = compareOptionsHtml();
      $('#cmp-b').innerHTML = compareOptionsHtml();
    }
    if (opts.length >= 2 && !$('#cmp-a').value) {
      $('#cmp-a').value = opts[0].id; $('#cmp-b').value = opts[1].id;
    }
    renderComparePresets();
    if (cmp && cmp.result) drawCompare(cmp.result);
  }
  async function runCompare() {
    const a = $('#cmp-a').value, b = $('#cmp-b').value;
    if (!a || !b) return;
    $('#cmp-body').innerHTML = '<p class="muted an-empty">Calcul de la comparaison…</p>';
    try {
      const r = await fetch(`/api/compare?a=${encodeURIComponent(a)}&b=${encodeURIComponent(b)}`, { cache: 'no-store' });
      const j = await r.json();
      if (!j.ok) throw new Error(j.error || 'réponse invalide');
      cmp.result = j; drawCompare(j);
    } catch (err) {
      $('#cmp-body').innerHTML = `<p class="muted an-empty">Comparaison impossible : ${esc(err.message)}</p>`;
    }
  }
  function cmpKpi(label, va, vb, fmtFn, invert, unit) {
    const good = invert ? vb <= va : vb >= va;
    const d = vb - va;
    return `<div class="cmp-kpi"><span>${esc(label)}</span><div><b>${fmtFn(va)}</b><i>→</i><b>${fmtFn(vb)}</b></div>${delta(va, vb, unit, invert)}</div>`;
  }
  function drawCompare(res) {
    const { a, b, summary: sm, machines: mch, layers: ly, lines, production, consumption, clusters } = res;
    const A = sm.a, B = sm.b;
    const F = (v) => fmtMW(v).join(' ');
    const head = `<div class="cmp-head"><div><span class="eyebrow">Référence</span><strong>${esc(a.name)}</strong><span>${esc(a.saveDate || '')}</span></div><div class="cmp-arrow">→</div><div><span class="eyebrow">Comparée</span><strong>${esc(b.name)}</strong><span>${esc(b.saveDate || '')}</span></div></div>`;
    const kpis = `<div class="cmp-kpis">${[
      cmpKpi('Production électrique', A.productionMW, B.productionMW, F, false, 'MW'),
      cmpKpi('Consommation', A.consumptionMW, B.consumptionMW, F, true, 'MW'),
      cmpKpi('Bilan', A.balanceMW, B.balanceMW, F, false, 'MW'),
      cmpKpi('Taux d\u2019utilisation', A.usagePct, B.usagePct, (v) => fmt(v, 2) + ' %', true),
      cmpKpi('Machines en production', A.activeRecipeMachines, B.activeRecipeMachines, fmtInt, false),
      cmpKpi('Générateurs actifs', A.generatorActive, B.generatorActive, fmtInt, false),
      cmpKpi('Points de construction', A.mapPoints, B.mapPoints, fmtInt, false),
      cmpKpi('Ressources consommées', A.resourcesConsumed, B.resourcesConsumed, fmtInt, false)
    ].join('')}</div>`;
    const line = (g, label) => { const x = lines.a[g] || { count: 0, length: 0 }, y = lines.b[g] || { count: 0, length: 0 }; return `<tr><td>${label}</td><td class="num">${fmtInt(x.count)}</td><td class="num">${fmtInt(y.count)}</td><td class="num">${fmtInt(x.length)} m</td><td class="num">${fmtInt(y.length)} m</td><td class="num">${delta(x.length, y.length, 'm')}</td></tr>`; };
    const layerRows = [['foundations', 'Fondations'], ['walls', 'Murs & toits'], ['power', 'Poteaux & interrupteurs'], ['logistics', 'Logistique'], ['transport', 'Transport']].map(([k, label]) => {
      const x = ly[k];
      return `<tr><td>${label}</td><td class="num ok">+${fmtInt(x.added)}</td><td class="num ko">−${fmtInt(x.removed)}</td><td>${(x.rows || []).slice(0, 4).map((r) => `${esc(r.name)} <span class="muted">(+${esc(r.added)} / −${esc(r.removed)})</span>`).join(' · ') || '—'}</td><td>${(x.addedPts && x.addedPts.length) || (x.removedPts && x.removedPts.length) ? `<button class="link-btn" data-cmp-layer="${k}" type="button">Carte</button>` : ''}</td></tr>`;
    }).join('');
    const machineRow = (x, kind) => `<tr><td><b class="${kind === 'added' ? 'ok' : 'ko'}">${kind === 'added' ? '+' : '−'}</b></td><td>${esc(x.name)}</td><td>${esc(x.recipe || '—')}</td><td class="num">${esc(x.x)}, ${esc(x.y)}</td></tr>`;
    const modRow = (x) => `<tr><td><span class="an-dot" style="background:#ffb347"></span></td><td>${esc(x.name)}</td><td>${x.changes.map((c) => `${esc(c[0])} : ${esc(c[1] === true ? 'actif' : c[1] === false ? 'arrêté' : c[1] ?? '—')} → ${esc(c[2] === true ? 'actif' : c[2] === false ? 'arrêté' : c[2] ?? '—')}`).join('<br>')}</td><td class="num">${esc(x.x)}, ${esc(x.y)}</td></tr>`;
    const itemRow = (x) => `<tr><td>${icon(x.icon, '', x.name)} ${esc(x.name)}</td><td class="num">${fmtRate(x.a, x.unit)}</td><td class="num">${fmtRate(x.b, x.unit)}</td><td class="num">${delta(x.a, x.b, '', false)}</td></tr>`;
    $('#cmp-body').innerHTML = head + kpis +
      `<div class="grid-12">
        <div class="panel span-7"><div class="panel-head"><div><div class="eyebrow">Machines</div><h3>${fmtInt(mch.addedCount)} ajoutée${mch.addedCount > 1 ? 's' : ''} · ${fmtInt(mch.removedCount)} retirée${mch.removedCount > 1 ? 's' : ''} · ${fmtInt(mch.modifiedCount)} modifiée${mch.modifiedCount > 1 ? 's' : ''}</h3></div>
          <div class="an-tools">${mch.addedCount ? `<button class="btn btn-sm" data-cmp-mach="added" type="button">Ajoutées sur la carte</button>` : ''}${mch.removedCount ? `<button class="btn btn-sm" data-cmp-mach="removed" type="button">Retirées sur la carte</button>` : ''}</div></div>
          <div class="table-wrap table-scroll"><table class="data-table"><thead><tr><th></th><th>Machine</th><th>Recette / changement</th><th class="num">Position</th></tr></thead><tbody>
          ${mch.added.slice(0, 60).map((x) => machineRow(x, 'added')).join('')}${mch.removed.slice(0, 60).map((x) => machineRow(x, 'removed')).join('')}${mch.modified.slice(0, 60).map(modRow).join('')}${mch.addedCount + mch.removedCount + mch.modifiedCount ? '' : '<tr><td colspan="4" class="muted">Aucune différence.</td></tr>'}
          </tbody></table></div>
          <p class="table-note">Une machine est reconnue par sa position et son type ; une machine démontée puis rebuilt au même endroit n'apparaît donc pas comme ajoutée.</p></div>
        <div class="panel span-5"><div class="panel-head"><div><div class="eyebrow">Construction</div><h3>Autres bâtiments et réseaux</h3></div></div>
          <div class="table-wrap table-scroll"><table class="data-table"><thead><tr><th>Catégorie</th><th class="num">Ajoutés</th><th class="num">Retirés</th><th>Principaux types</th><th></th></tr></thead><tbody>${layerRows}</tbody></table></div>
          <div class="table-wrap table-scroll"><table class="data-table"><thead><tr><th>Réseau</th><th class="num">Avant</th><th class="num">Après</th><th class="num">Longueur avant</th><th class="num">Longueur après</th><th class="num">Δ longueur</th></tr></thead><tbody>
          ${line('belts', 'Tapis convoyeurs')}${line('pipes', 'Tuyaux')}${line('rails', 'Rails')}${line('hypertubes', 'Hyper-tubes')}${line('wires', 'Câbles électriques')}</tbody></table></div></div>
      </div>
      <div class="grid-12">
        <div class="panel span-6"><div class="panel-head"><div><div class="eyebrow">Production</div><h3>Production par recettes : plus fortes évolutions</h3></div></div>
          <div class="table-wrap table-scroll"><table class="data-table"><thead><tr><th>Produit</th><th class="num">Avant</th><th class="num">Après</th><th class="num">Δ</th></tr></thead><tbody>${production.slice(0, 25).map(itemRow).join('') || '<tr><td colspan="4" class="muted">Aucun changement.</td></tr>'}</tbody></table></div></div>
        <div class="panel span-6"><div class="panel-head"><div><div class="eyebrow">Consommation</div><h3>Ressources consommées : plus fortes évolutions</h3></div></div>
          <div class="table-wrap table-scroll"><table class="data-table"><thead><tr><th>Ressource</th><th class="num">Avant</th><th class="num">Après</th><th class="num">Δ</th></tr></thead><tbody>${consumption.slice(0, 25).map(itemRow).join('') || '<tr><td colspan="4" class="muted">Aucun changement.</td></tr>'}</tbody></table></div></div>
      </div>
      <div class="panel"><div class="panel-head"><div><div class="eyebrow">Pôles industriels</div><h3>${clusters.new.length} nouveaux · ${clusters.gone.length} disparus</h3></div></div>
        <div class="an-chips">${clusters.new.map((n) => `<span class="chip"><b class="ok">+</b> ${esc(n)}</span>`).join('')}${clusters.gone.map((n) => `<span class="chip"><b class="ko">−</b> ${esc(n)}</span>`).join('') || '<span class="muted">Mêmes pôles détectés.</span>'}</div></div>`;
    $$('[data-cmp-layer]').forEach((btn) => btn.addEventListener('click', () => {
      const x = ly[btn.getAttribute('data-cmp-layer')];
      window.MapView.setOverlay({ added: x.addedPts, removed: x.removedPts, label: `Ajouts (vert) et retraits (rouge) · ${btn.previousSibling ? '' : ''}` });
      window.MapView.fitWorld([...x.addedPts, ...x.removedPts]);
      gotoMap();
    }));
    $$('[data-cmp-mach]').forEach((btn) => btn.addEventListener('click', () => {
      const kind = btn.getAttribute('data-cmp-mach');
      const pts = (kind === 'added' ? mch.added : mch.removed).map((p) => [p.x, p.y]);
      window.MapView.setOverlay(kind === 'added' ? { added: pts, removed: [], label: 'Machines ajoutées' } : { added: [], removed: pts, label: 'Machines retirées' });
      window.MapView.fitWorld(pts);
      gotoMap();
    }));
  }

  /* ======================================================================
     INVENTAIRE GLOBAL
     ====================================================================== */
  const KIND_LABEL = { container: 'Conteneur', tank: 'Citerne', wagon: 'Wagon', drone: 'Station de drones', station: 'Gare / quai', vehicle: 'Véhicule', generator: 'Générateur (carburant)', machine: 'Machine (entrées/sorties)' };
  function zoneOf(x, y) {
    let best = null, bestD = Infinity;
    for (const c of (M.clusters || [])) {
      const b = c.bbox;
      if (x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3]) return c.name;
      const d = Math.hypot(x - c.x, y - c.y);
      if (d < bestD) { bestD = d; best = c.name; }
    }
    return best;
  }
  function computeInventory() {
    const inv = D.inventory || { kinds: {}, entries: [] };
    const names = {};
    M.infos.forEach((i) => { if (i.cls && i.name && !names[i.cls]) names[i.cls] = i.name; });
    const fuelNames = new Set((R.generatorFuels || []).map((g) => g.fuelName));
    const consumerNames = new Set([...flow.consumers.keys()].map((k) => (flow.items.get(k) || {}).name));
    const entries = inv.entries.map((e, i) => ({
      i, kind: e[0], cls: e[1], name: names[e[1]] || KIND_LABEL[e[0]] || e[1], x: e[2], y: e[3], z: e[4],
      items: e[5].map(([idx, n]) => ({ item: itemOf(idx), n })), zone: zoneOf(e[2], e[3])
    }));
    const totals = new Map();
    for (const e of entries) for (const it of e.items) {
      let t = totals.get(it.item.n);
      if (!t) { t = { name: it.item.n, icon: it.item.ic, unit: qunit(it.item), total: 0, places: 0, zones: new Map() }; totals.set(it.item.n, t); }
      t.total += it.n; t.places += 1; t.zones.set(e.zone, (t.zones.get(e.zone) || 0) + it.n);
    }
    const rows = [...totals.values()].map((t) => ({ ...t, fuel: fuelNames.has(t.name), unused: !consumerNames.has(t.name) })).sort((a, b) => b.total - a.total);
    return { entries, rows };
  }
  function renderInventory() {
    const inv = computeInventory();
    inventory = inv;
    const q = ($('#inv-search').value || '').trim().toLowerCase();
    const totalCount = inv.rows.reduce((a, r) => a + r.total, 0);
    const fuelCount = inv.rows.filter((r) => r.fuel).reduce((a, r) => a + r.total, 0);
    const unused = inv.rows.filter((r) => r.unused && !r.fuel);
    const nonEmpty = inv.entries.filter((e) => e.items.length).length;
    $('#inv-sub').innerHTML = `<strong>${fmtInt(inv.entries.length)}</strong> emplacements (<strong>${fmtInt(nonEmpty)}</strong> non vides), <strong>${fmtInt(inv.rows.length)}</strong> ressources différentes, <strong>${fmtInt(totalCount)}</strong> unités et m³ stockés.`;
    $('#inv-kpis').innerHTML = [
      kpi({ label: 'Emplacements de stockage', value: fmtInt(inv.entries.length), color: '#ffb347', glow: 'rgba(255,179,71,.25)', sub: `dont ${fmtInt(nonEmpty)} non vides` }),
      kpi({ label: 'Ressources différentes', value: fmtInt(inv.rows.length), color: '#3fb8ff', glow: 'rgba(63,184,255,.25)', sub: 'types d\u2019items présents dans les stocks' }),
      kpi({ label: 'Conteneurs', value: fmtInt(inv.entries.filter((e) => e.kind === 'container').length), color: '#a78bfa', glow: 'rgba(167,139,250,.25)', sub: 'conteneurs de stockage Mk1 et Mk2' }),
      kpi({ label: 'Réserves de carburant', value: fmt(fuelCount, 0), unit: 'u', color: '#ff8a1f', glow: 'rgba(255,138,31,.25)', sub: 'carburants des générateurs' }),
      kpi({ label: 'Sans consommateur', value: fmtInt(unused.length), color: unused.length ? '#ff8a5b' : '#2ee6a6', glow: 'rgba(255,138,91,.25)', sub: 'ressources stockées qu\u2019aucune recette n\u2019utilise' }),
      kpi({ label: 'Ressource la plus stockée', value: inv.rows[0] ? fmt(inv.rows[0].total, 0) : '0', unit: inv.rows[0] ? inv.rows[0].unit : '', color: '#2ee6a6', glow: 'rgba(46,230,166,.2)', sub: inv.rows[0] ? esc(inv.rows[0].name) : '—' })
    ].join('');
    $('#inv-items').innerHTML = inv.rows.map((r) => `<option value="${esc(r.name)}">`).join('');
    const kinds = [...new Set(inv.entries.map((e) => e.kind))];
    $('#inv-chips').innerHTML = kinds.map((k) => `<button class="chip ${inv.filter === k ? 'is-on' : ''}" data-inv-kind="${esc(k)}" type="button">${esc(KIND_LABEL[k] || k)} <b>${fmtInt(inv.entries.filter((e) => e.kind === k).length)}</b></button>`).join('') +
      `<button class="chip ${!inv.filter ? 'is-on' : ''}" data-inv-kind="" type="button">Tous <b>${fmtInt(inv.entries.length)}</b></button>`;
    $$('[data-inv-kind]').forEach((b) => b.addEventListener('click', () => { inventory.filter = b.getAttribute('data-inv-kind') || null; renderInventory(); }));
    let list = inv.entries.filter((e) => !inventory.filter || e.kind === inventory.filter);
    const itemRow = q ? inv.rows.find((r) => r.name.toLowerCase() === q) : null;
    if (itemRow) {
      list = list.filter((e) => e.items.some((it) => it.item.n === itemRow.name));
      $('#inv-title').textContent = `Où sont les ${itemRow.name} ? ${fmt(itemRow.total, 1)} ${itemRow.unit} dans ${itemRow.places} emplacements`;
    } else {
      $('#inv-title').textContent = itemRow ? '' : (q ? `Recherche : « ${q} »` : 'Tous les emplacements');
      if (q) list = list.filter((e) => e.name.toLowerCase().includes(q) || e.items.some((it) => it.item.n.toLowerCase().includes(q)));
    }
    const total = list.length;
    list = list.slice(0, 120);
    inventory.visible = list;
    $('#inv-tbody').innerHTML = list.map((e) => {
      const tot = e.items.reduce((a, it) => a + it.n, 0);
      const shown = e.items.slice(0, 5);
      return `<tr><td>${esc(e.name)}<div class="muted an-small">${esc(KIND_LABEL[e.kind] || e.kind)}</div></td>` +
        `<td>${shown.length ? shown.map((it) => `<span class="an-item">${icon(it.item.ic, '', it.item.n)} ${fmt(it.n, 0)} <span class="muted">${esc(it.item.n)}</span></span>`).join('') : '<span class="muted">vide</span>'}${e.items.length > 5 ? `<span class="muted"> +${e.items.length - 5}</span>` : ''}</td>` +
        `<td class="num">${fmt(tot, 0)}</td><td>${esc(e.zone || '—')}</td><td class="num">${esc(e.x)}, ${esc(e.y)}</td>` +
        `<td><button class="link-btn" data-inv-i="${e.i}" type="button">Carte</button></td></tr>`;
    }).join('') || '<tr><td colspan="6" class="muted">Aucun emplacement.</td></tr>';
    $('#inv-note').textContent = total > list.length ? `${fmtInt(total - list.length)} autres emplacements non affichés : précisez la recherche.` : '';
    $$('[data-inv-i]').forEach((b) => b.addEventListener('click', () => {
      const e = inv.entries[+b.getAttribute('data-inv-i')];
      window.MapView.setOverlay({ added: [[e.x, e.y]], removed: [], label: `${e.name}` });
      window.MapView.fitWorld([[e.x - 15, e.y - 15], [e.x + 15, e.y + 15]]);
      gotoMap();
    }));
    $('#inv-items-tbody').innerHTML = inv.rows.slice(0, 60).map((r) => `<tr><td>${icon(r.icon, '', r.name)} ${esc(r.name)} <span class="muted">${esc(r.unit)}</span></td><td class="num">${fmt(r.total, 1)}</td><td class="num">${fmtInt(r.places)}</td><td>${r.fuel ? '<span class="ok">carburant</span>' : r.unused ? '<span class="ko">sans consommateur</span>' : '<span class="muted">consommée</span>'}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">Aucun stock.</td></tr>';
    const zoneTotals = new Map();
    for (const r of inv.rows) for (const [z, v] of r.zones) { let t = zoneTotals.get(z); if (!t) { t = { total: 0, top: [] }; zoneTotals.set(z, t); } t.total += v; t.top.push([r.name, v, r.icon]); }
    $('#inv-zones').innerHTML = [...zoneTotals.entries()].sort((a, b) => b[1].total - a[1].total).map(([z, t]) =>
      `<div class="an-zone"><div><strong>${esc(z || 'Hors pôle')}</strong><span class="num">${fmt(t.total, 0)} unités</span></div><div class="an-zone-items">${t.top.sort((a, b) => b[1] - a[1]).slice(0, 4).map(([n, v, ic]) => `<span>${icon(ic, '', n)} ${fmt(v, 0)}</span>`).join('')}</div></div>`
    ).join('') || '<p class="muted">Aucun stockage.</p>';
  }

  /* ======================================================================
     ANALYSE DES PÔLES INDUSTRIELS
     ====================================================================== */
  function computePoles() {
    const P = M.layers.machines.points, G = M.layers.generators.points;
    const zones = (M.clusters || []).map((c) => ({ name: c.name, bbox: c.bbox, machines: 0, active: 0, idle: 0, power: 0, genOut: 0, in: new Map(), out: new Map(), imports: new Set() }));
    const inside = (c, x, y) => { const b = c.bbox; return x >= b[0] - 6 && x <= b[2] + 6 && y >= b[1] - 6 && y <= b[3] + 6; };
    const add = (map, key, v) => map.set(key, (map.get(key) || 0) + v);
    const visit = (P, infoIdx, x, y, isGen) => {
      const info = M.infos[infoIdx];
      for (const c of zones) {
        if (!inside(c, x, y)) continue;
        if (isGen) { c.genOut += info.outputMW || 0; continue; }
        c.machines += 1;
        if (info.category === 'Extraction') { if (info.active) c.active += 1; return; }
        if (!info.recipe) continue;
        if (info.active) c.active += 1; else c.idle += 1;
        c.power += info.powerMW || 0;
        if (info.io) { info.io[0].forEach(([i, v]) => add(c.in, i, v)); info.io[1].forEach(([i, v]) => add(c.out, i, v)); }
        break;
      }
    };
    for (let i = 0; i < P.length; i += 3) visit(P, P[i + 2], P[i], P[i + 1], false);
    for (let i = 0; i < G.length; i += 3) visit(G, G[i + 2], G[i], G[i + 1], true);
    const stock = new Map();
    for (const e of (D.inventory ? D.inventory.entries : [])) {
      const c = zones.find((z) => inside(z, e[2], e[3]));
      if (!c) continue;
      stock.set(c.name, (stock.get(c.name) || 0) + e[5].reduce((a, it) => a + it[1], 0));
    }
    return zones.filter((c) => c.machines || c.genOut).map((c) => {
      const prodRate = [...c.out.values()].reduce((a, v) => a + v, 0);
      const consRate = [...c.in.values()].reduce((a, v) => a + v, 0);
      const imports = [], surplus = [];
      for (const [i, v] of c.in) if (!c.out.has(i)) imports.push({ item: itemOf(i), rate: v });
      for (const [i, v] of c.out) { const d = v - (c.in.get(i) || 0); if (d > 0.5) surplus.push({ item: itemOf(i), rate: d }); }
      imports.sort((a, b) => b.rate - a.rate); surplus.sort((a, b) => b.rate - a.rate);
      const notes = [];
      if (c.idle) notes.push(`${fmtInt(c.idle)} machine${c.idle > 1 ? 's' : ''} à l'arrêt`);
      if (surplus.length) notes.push(`surplus de ${esc(surplus[0].item.n)} (${fmtRate(surplus[0].rate, surplus[0].item.unit)}) non consommé sur place`);
      if (imports.length > 8) notes.push(`${imports.length} ressources importées : forte dépendance`);
      if (c.power > 0 && prodRate === 0) notes.push('consomme sans produire');
      return { name: c.name, bbox: c.bbox, machines: c.machines, active: c.active, idle: c.idle, power: c.power, genOut: c.genOut, prodRate, consRate, imports, surplus, stock: stock.get(c.name) || 0, notes };
    }).sort((a, b) => b.prodRate - a.prodRate);
  }
  function renderPoles() {
    if (!poles) poles = { rows: computePoles(), sort: 'prodRate', dir: -1 };
    const th = $('#poles-table thead');
    if (!th.dataset.bound) {
      th.dataset.bound = '1';
      $$('#poles-table th.sortable').forEach((el) => el.addEventListener('click', () => {
        const k = el.getAttribute('data-sort');
        if (poles.sort === k) poles.dir *= -1; else { poles.sort = k; poles.dir = k === 'name' ? 1 : -1; }
        renderPoles();
      }));
    }
    const rows = [...poles.rows].sort((a, b) => poles.sort === 'name' ? a.name.localeCompare(b.name, 'fr') * poles.dir : ((a[poles.sort] || 0) - (b[poles.sort] || 0)) * poles.dir);
    const total = poles.rows.reduce((a, r) => a + r.prodRate, 0);
    $('#poles-sub').textContent = `${poles.rows.length} pôles classés par production (recettes actives) · ${fmtInt(poles.rows.reduce((a, r) => a + r.machines, 0))} machines au total.`;
    $('#poles-tbody').innerHTML = rows.map((r, i) => {
      const share = total ? Math.round(100 * r.prodRate / total) : 0;
      return `<tr><td><b>${esc(r.name)}</b><div class="muted an-small">${share} % de la production · ${fmt(r.genOut / 1000, 1)} GW produits</div></td>` +
        `<td class="num">${fmtInt(r.active)} / ${fmtInt(r.machines)}</td><td class="num"><b>${fmt(r.prodRate, 0)}</b><div class="muted an-small">u & m³ / min</div></td><td class="num">${fmt(r.consRate, 0)}</td>` +
        `<td class="num">${fmtMW(r.power).join(' ')}</td><td class="num ${r.idle ? 'ko' : ''}">${fmtInt(r.idle)}</td>` +
        `<td class="num" title="${esc(r.imports.slice(0, 8).map((x) => x.item.n).join(', '))}">${r.imports.length}<div class="muted an-small">${r.imports.slice(0, 3).map((x) => esc(x.item.n)).join(', ')}</div></td>` +
        `<td>${r.surplus.slice(0, 3).map((s) => `<span class="an-item">${icon(s.item.ic)} +${fmtRate(s.rate, s.item.unit)}</span>`).join('') || '<span class="muted">—</span>'}</td>` +
        `<td class="num">${fmtInt(r.stock)}</td><td>${r.notes.length ? r.notes.map((n) => `<div>${n}</div>`).join('') : '<span class="ok">rien à signaler</span>'}</td>` +
        `<td><button class="link-btn" data-pole-map="${i}" type="button">Carte</button> · <button class="link-btn" data-pole-3d="${i}" type="button">3D</button></td></tr>`;
    }).join('') || '<tr><td colspan="11" class="muted">Aucun pôle détecté.</td></tr>';
    $$('[data-pole-map]').forEach((b) => b.addEventListener('click', () => {
      const r = rows[+b.getAttribute('data-pole-map')];
      window.MapView.fitWorld([[r.bbox[0], r.bbox[1]], [r.bbox[2], r.bbox[3]]]); gotoMap();
    }));
    $$('[data-pole-3d]').forEach((b) => b.addEventListener('click', () => {
      const r = rows[+b.getAttribute('data-pole-3d')];
      window.Factory3D.open({ name: r.name, bbox: r.bbox, margin: 14 });
    }));
  }

  /* ======================================================================
     RÉSEAU PHYSIQUE : connexions réelles entre bâtiments (traçage amont / aval)
     ====================================================================== */
  const JUNCTION_RX = /Splitter|Merger|PipelineJunction|PipelinePump|Valve/i;
  let net = null;
  function buildNet() {
    if (net) return net;
    const N = D.network || { n: [], e: [], c: [], dead: [], ports: [], pipes: [] };
    const nodes = N.n.map((n, i) => ({ i, x: n[0], y: n[1], z: n[2], cls: N.c[n[3]] || '?', info: n[4], ports: N.ports[i] || [0, 0, 0, 0], junction: JUNCTION_RX.test(N.c[n[3]] || '') && n[4] < 0, dead: [] }));
    const adj = nodes.map(() => new Map());
    for (const [a, b, d] of N.e) {
      if (!nodes[a] || !nodes[b]) continue;
      const put = (u, v, dir) => { const prev = adj[u].get(v); if (prev == null || prev === 0) adj[u].set(v, dir); };
      put(a, b, d || 0); put(b, a, -(d || 0));
    }
    for (const m of (N.pipes || [])) {
      for (let i = 1; i < m.length; i++) { if (nodes[m[0]] && nodes[m[i]]) { adj[m[0]].set(m[i], adj[m[0]].get(m[i]) ?? 0); adj[m[i]].set(m[0], adj[m[i]].get(m[0]) ?? 0); } }
    }
    for (const [n, x, y, side] of (N.dead || [])) if (nodes[n] && side === 1) nodes[n].dead.push([x, y]);
    const infoToNode = new Map();
    nodes.forEach((nd) => { if (nd.info >= 0) infoToNode.set(nd.info, nd.i); });
    net = { nodes, adj, infoToNode };
    return net;
  }
  // Amont (qui alimente), aval (ce qui est alimenté) ou réseau complet, en suivant les connexions réelles.
  function traceNet(infoIdx, mode) {
    const { nodes, adj, infoToNode } = buildNet();
    const s = infoToNode.get(infoIdx);
    if (s == null) return null;
    const terms = new Map(), edges = new Set(), visited = new Set([s]), queue = [s];
    const key = (u, v) => (u < v ? u + ',' + v : v + ',' + u);
    while (queue.length) {
      const u = queue.shift();
      for (const [v, d] of adj[u]) {
        const side = d === 1 ? 'down' : d === -1 ? 'up' : 'both';
        // les liaisons sans direction connue (réseaux de tuyaux) sont suivies dans les deux sens
        if (mode === 'down' && side === 'up') continue;
        if (mode !== 'net' && side === 'both') continue;
        edges.add(key(u, v));
        if (nodes[v].junction) { if (!visited.has(v)) { visited.add(v); queue.push(v); } continue; }
        if (v !== s) terms.set(v, side === 'both' ? 'both' : side);
      }
    }
    return { terms, edges, start: s };
  }
  function traceResult(infoIdx, mode) {
    const r = traceNet(infoIdx, mode);
    if (!r) return null;
    const { nodes } = net;
    const up = new Set(), down = new Set(), lines = [];
    const names = { up: [], down: [] };
    r.terms.forEach((side, n) => {
      const nd = nodes[n];
      const info = nd.info >= 0 ? M.infos[nd.info] : null;
      const label = info ? info.name : nd.cls.replace(/^Build_/, '').replace(/_C$/, '');
      if (side !== 'down') { if (nd.info >= 0) up.add(nd.info); names.up.push(label); }
      if (side !== 'up') { if (nd.info >= 0) down.add(nd.info); names.down.push(label); }
    });
    for (const k of r.edges) { const [a, b] = k.split(',').map(Number); lines.push([nodes[a].x, nodes[a].y, nodes[b].x, nodes[b].y, nodes[a].z, nodes[b].z]); }
    for (const n of [r.start, ...r.terms.keys()]) for (const [x, y] of nodes[n].dead) lines.push([nodes[n].x, nodes[n].y, x, y, nodes[n].z, nodes[n].z]);
    return { up, down, lines, names, nodes: [r.start, ...r.terms.keys()] };
  }
  function traceLabel(mode) { return mode === 'up' ? 'Amont (ce qui alimente)' : mode === 'down' ? 'Aval (ce qui est alimenté)' : 'Réseau complet'; }
  function traceOnMap(infoIdx, mode) {
    const r = traceResult(infoIdx, mode);
    if (!r) return;
    if (!r.lines.length) { window.MapView.highlightInfo((_i, idx) => idx === infoIdx, `${traceLabel(mode)} · aucune connexion physique`, false); gotoMap(); return; }
    window.MapView.setOverlay({ lines: r.lines.map((l) => [...l, '#ffb347']), label: `${traceLabel(mode)} · ${r.names.up.length} en amont, ${r.names.down.length} en aval` });
    window.MapView.highlightInfo((_i, idx) => idx === infoIdx || r.up.has(idx) || r.down.has(idx), traceLabel(mode), true);
    gotoMap();
  }
  function traceIn3D(infoIdx, mode) {
    const r = traceResult(infoIdx, mode);
    if (!r) return;
    const { nodes } = net;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const n of r.nodes) { x0 = Math.min(x0, nodes[n].x); x1 = Math.max(x1, nodes[n].x); y0 = Math.min(y0, nodes[n].y); y1 = Math.max(y1, nodes[n].y); }
    if (!isFinite(x0)) return;
    const zOf = (n) => nodes[n].z || 0;
    window.Factory3D.open({ name: `${M.infos[infoIdx].name} · ${traceLabel(mode)}`, bbox: [x0 - 12, y0 - 12, x1 + 12, y1 + 12], margin: 8,
      net: r.lines.map((l) => [l[0], l[1], l[2], l[3], l[4], l[5]]), up: r.up, down: r.down, focus: infoIdx });
  }

  /* ======================================================================
     PLANIFICATEUR : machines, puissance et matières premières pour un débit visé
     ====================================================================== */
  function renderPlanner() {
    const R = D.allRecipes || [];
    const sel = $('#plan-recipe');
    if (!R.length) { $('#plan-tbody').innerHTML = '<tr><td colspan="7" class="muted">Recettes indisponibles (régénérez les données).</td></tr>'; return; }
    if (!sel.options.length) {
      sel.innerHTML = R.map((r, i) => `<option value="${i}">${esc(r.name)} — ${esc(r.machineName)}</option>`).join('');
      sel.addEventListener('change', drawPlan);
      $('#plan-rate').addEventListener('input', drawPlan);
      $('#plan-overclock').addEventListener('change', drawPlan);
      $('#plan-flows').addEventListener('click', () => { if (planner.target != null) { flow.focus = null; $('#flow-select').value = ''; const opt = [...document.querySelector('#flow-select').options].find((o) => o.value && (flow.items.get(o.value) || {}).name === itemOf(planner.target).n); if (opt) { flow.focus = opt.value; $('#flow-select').value = opt.value; } window.App.showTab('flows'); renderFlows(); } });
    }
    drawPlan();
  }
  function drawPlan() {
    const R = D.allRecipes;
    const rec = R[+$('#plan-recipe').value];
    const rate = Math.max(1, +$('#plan-rate').value || 1);
    const oc = $('#plan-overclock').checked;
    const mult = oc ? 2.5 : 1, powMult = oc ? Math.pow(2.5, 1.321929) : 1;
    const producers = new Map();
    R.forEach((r) => r.out.forEach(([i]) => { if (!producers.has(i)) producers.set(i, []); producers.get(i).push(r); }));
    const rows = new Map(), raw = new Map();
    const target = rec.out[0][0];
    const need = (idx, rateIn, depth, seen) => {
      const list = producers.get(idx) || [];
      if (!list.length || depth > 14) { raw.set(idx, (raw.get(idx) || 0) + rateIn); return; }
      const r = list[0];
      const outQty = r.out.find((o) => o[0] === idx)[1];
      const perMachine = outQty * 60 / r.duration * mult;
      const machines = rateIn / perMachine;
      const row = rows.get(r.key) || { r, machines: 0, level: depth, inputs: new Map(), outputs: new Map() };
      row.machines += machines; row.level = Math.min(row.level, depth);
      for (const [i, q] of r.in) row.inputs.set(i, (row.inputs.get(i) || 0) + rateIn * q / outQty);
      for (const [i, q] of r.out) row.outputs.set(i, (row.outputs.get(i) || 0) + rateIn * q / outQty);
      rows.set(r.key, row);
      if (seen.has(r.key)) return;
      for (const [i, q] of r.in) need(i, rateIn * q / outQty, depth + 1, new Set([...seen, r.key]));
    };
    need(target, rate, 0, new Set());
    planner.target = target;
    const list = [...rows.values()].sort((a, b) => a.level - b.level);
    const totalMachines = list.reduce((a, r) => a + r.machines, 0);
    const totalPower = list.reduce((a, r) => a + r.machines * r.r.powerMW * powMult, 0);
    const rawRows = [...raw.entries()].sort((a, b) => b[1] - a[1]);
    $('#plan-kpis').innerHTML = [
      kpi({ label: 'Objectif', value: fmt(rate, 0), unit: itemOf(target).u, color: '#ff8a1f', glow: 'rgba(255,138,31,.25)', sub: `${esc(rec.name)}` }),
      kpi({ label: 'Machines nécessaires', value: fmt(totalMachines, 1), color: '#3fb8ff', glow: 'rgba(63,184,255,.25)', sub: `${list.length} étage${list.length > 1 ? 's' : ''} de production${oc ? ' · surcadencées à 250 %' : ''}` }),
      kpi({ label: 'Puissance totale', value: fmtMW(totalPower)[0], unit: fmtMW(totalPower)[1], color: '#ffb347', glow: 'rgba(255,179,71,.25)', sub: `soit ${fmt(100 * totalPower / Math.max(1, S.balanceMW), 1)} % de la marge actuelle du réseau` }),
      kpi({ label: 'Matières premières', value: fmtInt(rawRows.length), color: '#2ee6a6', glow: 'rgba(46,230,166,.2)', sub: rawRows.slice(0, 3).map(([i, v]) => `${fmtRate(v, itemOf(i).u)} de ${esc(itemOf(i).n)}`).join(' · ') || 'aucune' })
    ].join('');
    const cell = (m) => [...m.entries()].sort((a, b) => b[1] - a[1]).map(([i, v]) => `<span class="an-item">${icon(itemOf(i).ic, '', itemOf(i).n)} ${fmtRate(v, itemOf(i).u)}</span>`).join('');
    $('#plan-tbody').innerHTML = list.map((r) => `<tr><td>${r.level + 1}</td><td>${esc(r.r.name)}</td><td>${icon(r.r.machineIcon, '', r.r.machineName)} ${esc(r.r.machineName)}</td><td class="num"><b>${fmt(r.machines, 2)}</b><div class="muted an-small">soit ${Math.ceil(r.machines)} entière${Math.ceil(r.machines) > 1 ? 's' : ''}</div></td><td class="num">${fmt(r.machines * r.r.powerMW * powMult, 1)} MW</td><td>${cell(r.inputs)}</td><td>${cell(r.outputs)}</td></tr>`).join('') +
      (rawRows.length ? `<tr class="is-raw"><td>—</td><td colspan="5"><b>À extraire ou pomper</b></td><td>${rawRows.map(([i, v]) => `<span class="an-item">${icon(itemOf(i).ic, '', itemOf(i).n)} ${fmtRate(v, itemOf(i).u)} ${esc(itemOf(i).n)}</span>`).join('')}</td></tr>` : '');
  }

  /* ======================================================================
     Initialisation
     ====================================================================== */
  const TABS = { diag: renderDiag, flows: renderFlows, sim: renderSim, logistics: renderLogistics, compare: renderCompare, inventory: renderInventory, poles: renderPoles, planner: renderPlanner };
  async function init() {
    D = window.DASHBOARD_DATA; if (!D) return;
    S = D.summary; E = D.electricity; R = D.resources; M = D.map; V = M.v3 || { items: [] };
    flow = { focus: null, items: new Map(), producers: new Map(), consumers: new Map(), produced: new Map() };
    Object.assign(flow, flowIndex());
    cmp = { options: [], result: null };
    $('#diag-search').addEventListener('input', () => { if (diag) renderDiagTable(); });
    $('#diag-map').addEventListener('click', diagOnMap);
    $('#diag-3d').addEventListener('click', diagIn3D);
    $('#cmp-run').addEventListener('click', runCompare);
    $('#inv-search').addEventListener('input', () => { if (inventory) renderInventory(); });
    $('#inv-map').addEventListener('click', () => {
      if (!inventory) return;
      const pts = inventory.visible.filter((e) => e.items.length).map((e) => [e.x, e.y]);
      if (!pts.length) return;
      window.MapView.setOverlay({ added: pts, removed: [], label: 'Emplacements de stockage non vides' });
      window.MapView.fitWorld(pts); gotoMap();
    });
    cmp.options = await compareOptions();
      $('#cmp-body').innerHTML = '<p class="muted an-empty">Le comparateur a besoin du serveur local : aucune sauvegarde comparable n\u2019est disponible.</p>';
    if ($('#tab-diag').classList.contains('is-active')) renderDiag();
    if ($('#tab-sim').classList.contains('is-active')) renderSim();
  }
  function render(name) { const fn = TABS[name]; if (fn) try { fn(); } catch (err) { console.error('Analyse', name, err); } }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
  return { init, render, traceOnMap, traceIn3D, issueMarks, diagIssues: () => computeDiag().issues };
})();

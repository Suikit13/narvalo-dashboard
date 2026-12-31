/* ==========================================================================
   Narvalo · Dashboard Satisfactory — logique d'affichage
   Données : window.DASHBOARD_DATA (assets/data/dashboard-data.js)
   ========================================================================== */
(function () {
  'use strict';

  const D = window.DASHBOARD_DATA;
  if (!D) {
    document.body.insertAdjacentHTML('afterbegin',
      '<div style="padding:24px;color:#ffd7d7;background:#3a1d1d;margin:20px;border-radius:12px">' +
      'Données introuvables : lancez <code>python scripts/extract_dashboard.py</code> puis rechargez la page.</div>');
    return;
  }

  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const S = D.summary;
  const E = D.electricity;
  const R = D.resources;
  const M = D.map;

  /* ------------------------------------------------------------------------
     Formatage
     ------------------------------------------------------------------------ */
  const nfCache = new Map();
  function nf(d) {
    if (!nfCache.has(d)) nfCache.set(d, new Intl.NumberFormat('fr-FR', { maximumFractionDigits: d, minimumFractionDigits: 0 }));
    return nfCache.get(d);
  }
  function fmt(n, d = 1) {
    if (n == null || !isFinite(n)) return '—';
    return nf(d == null ? 1 : d).format(n);
  }
  const fmtInt = (n) => fmt(n, 0);
  const pct = (n, d = 1) => fmt(n, d) + '\u00a0%';
  const NBSP = '\u00a0';

  function gwParts(mw) {
    if (!isFinite(mw)) return { val: '—', unit: 'MW' };
    if (Math.abs(mw) >= 1000) return { val: fmt(mw / 1000, 2), unit: 'GW' };
    return { val: fmt(mw, 1), unit: 'MW' };
  }
  function fmtGW(mw, d = 2) {
    return Math.abs(mw) >= 1000 ? fmt(mw / 1000, d) + NBSP + 'GW' : fmt(mw, 1) + NBSP + 'MW';
  }
  function fmtPower(mw, d = 1) {
    return fmt(mw, d) + NBSP + 'MW';
  }
  const signedGW = (mw) => (mw > 0 ? '+' : mw < 0 ? '−' : '') + fmtGW(Math.abs(mw));
  function fmtRate(amount, unit, d = 1) {
    if (amount == null) return '—';
    const digits = Math.abs(amount) >= 100 ? (d > 0 ? Math.min(d, 1) : 0) : (d > 0 ? Math.max(d, 1) : 0);
    return fmt(amount, digits) + NBSP + esc(unit);
  }
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const ICON_BASE = 'assets/img/icons/';
  function icon(file, cls) {
    if (!file) return `<span class="${cls || 'cell-ico'} ico-empty" aria-hidden="true"></span>`;
    return `<img class="${cls || 'cell-ico'}" src="${ICON_BASE}${encodeURIComponent(file)}" alt="" loading="lazy" onerror="this.classList.add('is-missing')">`;
  }

  const CAT_COLORS = D.categories.colors;
  const CAT_LABELS = D.categories.labels;

  /* ------------------------------------------------------------------------
     Petits composants HTML
     ------------------------------------------------------------------------ */
  function animateBars(root) {
    const scope = root || document;
    const els = $$('[data-w]', scope);
    if (!els.length) return;
    els.forEach((el) => { el.style.transition = 'none'; el.style.width = '0%'; });
    void (scope.offsetWidth || document.body.offsetWidth);
    requestAnimationFrame(() => {
      els.forEach((el, i) => {
        const delay = Math.min(420, i * 28);
        el.style.transition = `width .9s cubic-bezier(.2,.8,.2,1) ${delay}ms`;
        el.style.width = el.getAttribute('data-w');
      });
    });
  }

  function animateDonutSvg(svg) {
    if (!svg) return;
    const segs = $$('.donut-seg', svg);
    if (!segs.length) return;
    svg.classList.remove('is-drawn');
    segs.forEach((c) => {
      c.style.transition = 'none';
      c.style.strokeDasharray = `0 ${c.getAttribute('data-c')}`;
      c.style.strokeDashoffset = c.getAttribute('data-off');
    });
    void svg.getBoundingClientRect();
    requestAnimationFrame(() => {
      svg.classList.add('is-drawn');
      segs.forEach((c, i) => {
        const delay = i * 95;
        c.style.transition = `stroke-dasharray 1.05s cubic-bezier(.2,.8,.2,1) ${delay}ms, opacity .18s ease, stroke-width .18s ease`;
        c.style.strokeDasharray = c.getAttribute('data-dash');
      });
    });
  }

  function replayAnimations(root) {
    if (!root) return;
    animateBars(root);
    $$('.donut-svg', root).forEach((svg) => animateDonutSvg(svg));
  }

  function donut(container, segments, center, opts) {
    opts = opts || {};
    const size = 192, c = 96, r = 67, sw = 21;
    const C = 2 * Math.PI * r;
    const total = segments.reduce((a, s) => a + Math.max(0, s.value), 0) || 1;
    const gap = segments.filter((s) => s.value > 0).length > 1 ? 2.6 : 0;
    let off = 0;
    let circles = '';
    segments.forEach((s, i) => {
      if (!(s.value > 0)) return;
      const frac = s.value / total;
      const len = Math.max(0.6, frac * C - gap);
      const dash = `${len.toFixed(2)} ${(C - len).toFixed(2)}`;
      circles += `<circle class="donut-seg" cx="${c}" cy="${c}" r="${r}" fill="none" stroke="${esc(s.color)}" stroke-width="${sw}" ` +
        `stroke-dasharray="0 ${C.toFixed(2)}" stroke-dashoffset="${(-off).toFixed(2)}" ` +
        `data-i="${i}" data-dash="${dash}" data-off="${(-off).toFixed(2)}" data-c="${C.toFixed(2)}" ` +
        `style="color:${esc(s.color)};transition:none"><title>${esc(s.name)} : ${esc(s.legend || s.display || s.value)}</title></circle>`;
      off += frac * C;
    });
    const centerDisplay = center.display || '';
    const centerLabel = center.label || '';
    container.innerHTML =
      `<svg class="donut-svg" viewBox="0 0 192 192" role="img" aria-label="${esc(opts.aria || centerLabel)}">` +
      `<circle class="donut-track" cx="${c}" cy="${c}" r="${r}" fill="none" stroke-width="${sw}"></circle>` +
      `<g transform="rotate(-90 ${c} ${c})">${circles}</g>` +
      `<text class="donut-center-val" data-donut-val x="${c}" y="${c + 4}" text-anchor="middle" font-size="${center.fontSize || 22}">${esc(centerDisplay)}</text>` +
      `<text class="donut-center-lab" data-donut-lab x="${c}" y="${c + 23}" text-anchor="middle">${esc(centerLabel)}</text>` +
      `</svg>`;
    const valEl = $('[data-donut-val]', container);
    const labEl = $('[data-donut-lab]', container);
    $$('.donut-seg', container).forEach((el) => {
      const seg = segments[+el.getAttribute('data-i')];
      el.addEventListener('mouseenter', () => {
        valEl.textContent = seg.display || seg.legend || '';
        labEl.textContent = (seg.short || seg.name || '').toUpperCase().slice(0, 26);
      });
      el.addEventListener('mouseleave', () => {
        valEl.textContent = centerDisplay;
        labEl.textContent = centerLabel;
      });
    });
    // anime immédiatement si le camembert est visible ; sinon l'animation sera rejouée à l'ouverture de l'onglet
    if (container.offsetParent !== null) requestAnimationFrame(() => animateDonutSvg($('.donut-svg', container)));
  }

  function legendList(container, items) {
    container.innerHTML = items.map((it) =>
      `<div class="legend-item">` +
      (it.icon ? icon(it.icon, 'legend-ico') : `<span class="legend-dot" style="background:${esc(it.color)};color:${esc(it.color)}"></span>`) +
      `<span class="legend-name">${esc(it.name)}${it.sub ? `<small>${esc(it.sub)}</small>` : ''}</span>` +
      `<span class="legend-val">${it.value || ''}${it.extra ? `<em>${it.extra}</em>` : ''}</span>` +
      `</div>`
    ).join('');
  }

  function barRow(o) {
    const w = Math.max(0, Math.min(100, o.width || 0));
    return `<div class="bar-row">` +
      `<div class="bar-top">` +
      (o.rank != null ? `<span class="bar-rank">${String(o.rank + 1).padStart(2, '0')}</span>` : '') +
      (o.icon ? icon(o.icon, 'bar-ico') : '') +
      `<span class="bar-name">${esc(o.name)}${o.small ? `<small>${esc(o.small)}</small>` : ''}</span>` +
      `<span class="bar-val">${o.valueHtml || `<strong>${fmt(o.value, o.digits == null ? 0 : o.digits)}</strong>${o.unit ? ' ' + esc(o.unit) : ''}`}</span>` +
      `</div>` +
      `<div class="bar-track"><span class="bar-fill" data-w="${w.toFixed(1)}%" style="--bar-color:${esc(o.color || '#ff8a1f')}"></span></div>` +
      (o.sub ? `<div class="bar-sub">${o.sub}</div>` : '') +
      `</div>`;
  }

  function statusOf(info) {
    if (info.type === 'generator') {
      return info.active ? { label: 'En production', color: '#69e08f' } : { label: 'À l\u2019arrêt', color: '#7c8ea3' };
    }
    if (info.type === 'storage') return { label: 'Chargée', color: '#c084fc' };
    if (info.active === true) return { label: info.recipe ? 'En production' : 'En fonctionnement', color: '#69e08f' };
    if (info.active === false) return { label: info.recipe ? 'En veille' : 'À l\u2019arrêt', color: '#ffc857' };
    return { label: 'Passif / non suivi', color: '#7c8ea3' };
  }

  /* ------------------------------------------------------------------------
     En-tête / méta
     ------------------------------------------------------------------------ */
  function renderHeader() {
    const parts = [`Sauvegarde « ${D.meta.saveName} »`];
    if (D.meta.blenderProject) parts.push(D.meta.blenderProject);
    parts.push(`instantané du ${formatDate(D.meta.saveDate)}`);
    $('#save-subtitle').textContent = parts.join(' · ');
    $('#meta-version').textContent = `v${D.meta.saveVersion} · build ${D.meta.buildVersion}`;
    $('#meta-playtime').textContent = `${fmt(D.meta.playHours, 1)}${NBSP}h de jeu`;
    $('#meta-date').textContent = formatDate(D.meta.saveDate);
    $('#foot-save').textContent = D.meta.sourceFile;
    document.title = `${D.meta.sessionName || D.meta.saveName} · Dashboard d'usine — Satisfactory`;
  }
  function formatDate(s) {
    if (!s) return '—';
    const m = String(s).match(/(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
    if (!m) return s;
    const months = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
    return `${+m[3]} ${months[+m[2] - 1]} ${m[1]} à ${m[4]}h${m[5]}`;
  }

  /* ------------------------------------------------------------------------
     KPIs réutilisables
     ------------------------------------------------------------------------ */
  const ICO = {
    bolt: '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M13.2 2 4.6 13.4h6L9.6 22l9.8-12.4h-6.6L13.2 2Z" fill="currentColor"/></svg>',
    plug: '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M8 2v5H6a2 2 0 0 0-2 2v2a6 6 0 0 0 5 5.9V22h2v-5.1A6 6 0 0 0 16 11V9a2 2 0 0 0-2-2h-2V2H8Zm8 0v5h-2v2h2a0 0 0 0 0 0 0v0H8V9h2V7H8V2h8Z" fill="currentColor"/></svg>',
    scale: '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M12 3v18M5 6h14M5 6 2 13h6L5 6Zm14 0-3 7h6l-3-7ZM8 21h8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    gauge: '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M4 16a8 8 0 1 1 16 0h-2.2a5.8 5.8 0 1 0-11.6 0H4Zm7.2-5.4 4.4-2.6-2.7 4.5a1.4 1.4 0 1 1-1.7-1.9Z" fill="currentColor"/></svg>',
    battery: '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M4 8h13a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2Zm16 2h1.5v4H20v-4ZM9 9.5 6.5 13H9l-.7 3L12 11.5H9.4L9 9.5Z" fill="currentColor"/></svg>',
    cube: '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M12 2.2 21 7v10l-9 4.8L3 17V7l9-4.8Zm0 2.3L6 7.8v7.9l6 3.2 6-3.2V7.8l-6-3.3Z" fill="currentColor"/></svg>',
    solid: '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M12 3 3 8l9 5 9-5-9-5Zm-9 8 9 5 9-5v3l-9 5-9-5v-3Zm0 5 9 5 9-5v3l-9 5-9-5v-3Z" fill="currentColor"/></svg>',
    fluid: '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M12 2.5c3.2 3.8 6 7.2 6 10.8a6 6 0 0 1-12 0c0-3.6 2.8-7 6-10.8Zm-3 11.2a3 3 0 0 0 3 3v-1.8a1.2 1.2 0 0 1-1.2-1.2H9Z" fill="currentColor"/></svg>',
    gear: '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M10.3 2h3.4l.5 2.4c.6.2 1.2.5 1.7.9l2.3-.8 1.7 2.9-1.8 1.7c.1.6.1 1.2 0 1.8l1.8 1.7-1.7 2.9-2.3-.8c-.5.4-1.1.7-1.7.9l-.5 2.4h-3.4l-.5-2.4c-.6-.2-1.2-.5-1.7-.9l-2.3.8-1.7-2.9 1.8-1.7a7 7 0 0 1 0-1.8L4.1 7.4l1.7-2.9 2.3.8c.5-.4 1.1-.7 1.7-.9l.5-2.4ZM12 8.8a3.2 3.2 0 1 0 0 6.4 3.2 3.2 0 0 0 0-6.4Z" fill="currentColor"/></svg>',
    pin: '<svg viewBox="0 0 24 24" width="11" height="11" aria-hidden="true"><path d="M12 2.2c-3.9 0-7 3-7 6.8 0 5 7 12.8 7 12.8s7-7.8 7-12.8c0-3.8-3.1-6.8-7-6.8Zm0 9.4a2.7 2.7 0 1 1 0-5.4 2.7 2.7 0 0 1 0 5.4Z" fill="currentColor"/></svg>',
    clock: '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M12 2.5a9.5 9.5 0 1 0 0 19 9.5 9.5 0 0 0 0-19Zm0 2a7.5 7.5 0 1 1 0 15 7.5 7.5 0 0 1 0-15Zm-1 2.5v5.6l4.2 2.5 1-1.6-3.2-1.9V7H11Z" fill="currentColor"/></svg>',
    waste: '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M9 3h6l1 2h4v2H4V5h4l1-2Zm-3 6h12l-.8 12.1a1 1 0 0 1-1 .9H7.8a1 1 0 0 1-1-.9L6 9Zm4 2v8h2v-8h-2Zm4 0v8h2v-8h-2Z" fill="currentColor"/></svg>',
    peak: '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M12 2.5 22.5 20.5H1.5L12 2.5Zm-1.1 6.3v5.8h2.2V8.8h-2.2Zm0 7.4v2.2h2.2v-2.2h-2.2Z" fill="currentColor"/></svg>'
  };

  function kpiCard(o) {
    const meter = o.meter != null
      ? `<div class="kpi-meter"><i data-w="${Math.max(0, Math.min(100, o.meter)).toFixed(1)}%"></i></div>`
      : '';
    return `<div class="kpi-card ${o.cls || ''}" style="--kpi-color:${o.color};--kpi-glow:${o.glow || 'rgba(255,138,31,.2)'}">` +
      `<div class="kpi-top"><span class="kpi-label">${esc(o.label)}</span><span class="kpi-ico">${o.icon || ICO.bolt}</span></div>` +
      `<div class="kpi-value"><span class="val">${o.value}</span>${o.unit ? `<span class="unit">${esc(o.unit)}</span>` : ''}</div>` +
      `<div class="kpi-sub">${o.sub || ''}</div>${meter}</div>`;
  }

  /* ========================================================================
     VUE D'ENSEMBLE
     ======================================================================== */
  function renderOverview() {
    const prod = gwParts(S.productionMW);
    const cons = gwParts(S.consumptionMW);
    const bal = gwParts(Math.abs(S.balanceMW));
    const kpis = [
      {
        label: 'Production électrique', value: prod.val, unit: prod.unit, color: '#ff8a1f', glow: 'rgba(255,138,31,.25)', icon: ICO.bolt, meter: 100,
        sub: `<strong>${esc(E.sources.length)} sources</strong> · ${esc(S.generatorActive)} générateurs actifs sur ${esc(S.generatorCount)}`
      },
      {
        label: 'Consommation de l\u2019usine', value: cons.val, unit: cons.unit, color: '#3fb8ff', glow: 'rgba(63,184,255,.25)', icon: ICO.plug, meter: S.usagePct,
        sub: `<strong>${fmtInt(S.consumerActive)}</strong> consommateurs actifs sur ${fmtInt(S.consumerCount)}`
      },
      {
        label: 'Bilan de puissance', value: (S.balanceMW >= 0 ? '+' : '−') + bal.val, unit: bal.unit, color: '#2ee6a6', glow: 'rgba(46,230,166,.22)', icon: ICO.scale, meter: 100 - S.usagePct,
        sub: `Marge de <strong>${pct(100 - S.usagePct)}</strong> · taux d\u2019utilisation ${pct(S.usagePct)}`
      },
      {
        label: 'Stockage sur batteries', value: fmt(S.batteryMWh / 1000, 2), unit: 'GWh', color: '#a78bfa', glow: 'rgba(167,139,250,.25)', icon: ICO.battery, meter: S.batteryChargePct,
        sub: `<strong>${esc(S.batteryCount)} batteries</strong> · charge ${pct(S.batteryChargePct)}`
      }
    ];
    $('#ov-kpis').innerHTML = kpis.map(kpiCard).join('');

    // Mix de production
    const mixSegs = E.sources.map((s) => ({
      name: s.name, value: s.totalOutput, color: s.color,
      display: `${fmt(s.totalOutput / 1000, 2)}${NBSP}GW`,
      legend: `${fmt(s.totalOutput / 1000, 2)} GW (${pct(s.share)})`,
    }));
    donut($('#ov-mix-donut'), mixSegs, { display: `${fmt(S.productionMW / 1000, 2)}${NBSP}GW`, label: 'PRODUCTION' }, { aria: 'Mix de production électrique' });
    $('#ov-sources-count').textContent = `${E.sources.length} sources`;
    legendList($('#ov-mix-legend'), E.sources.map((s) => ({
      name: s.name, icon: s.icon, color: s.color,
      sub: `${s.active}/${s.count} actifs`,
      value: `${fmt(s.totalOutput / 1000, 2)}${NBSP}GW`, extra: pct(s.share, 1)
    })));

    // Top 10 consommateurs
    const top = E.consumers.slice(0, 10);
    const maxC = top.length ? top[0].totalInput : 1;
    $('#ov-top-consumers').innerHTML = top.map((r, i) => barRow({
      rank: i, icon: r.icon, name: r.name, small: `${r.count} mach.`,
      valueHtml: `<strong>${fmt(r.totalInput / 1000, 2)}</strong> GW <span class="muted">· ${pct(r.totalInput / E.totalConsumptionMW * 100, 1)}</span>`,
      width: r.totalInput / maxC * 100, color: CAT_COLORS[r.category] || '#ff8a1f'
    })).join('');

    // Chiffres clés
    const stats = [
      { label: 'Machines de transformation', sub: 'en production', val: `${fmtInt(S.activeRecipeMachines)} <em>/ ${fmtInt(S.transformTotal)}</em>` },
      { label: 'Ressources consommées', sub: 'débits suivis', val: `${esc(S.resourcesConsumed)} <em>ressources</em>` },
      { label: 'Recettes actives', sub: 'lignes machine × recette', val: `${esc(S.activeRecipeLines)} <em>lignes</em>` },
      { label: 'Constructions cartographiées', sub: `${fmtInt(S.fixedBuildings)} fixes + ${fmtInt(S.lifts)} ascenseurs`, val: fmtInt(S.mapPoints) },
      { label: 'Réseaux électriques', sub: 'circuits · câbles', val: `${esc(S.circuits)} <em>circuits</em> · ${fmtInt(S.wires)}` },
      { label: 'Déchets d\u2019uranium', sub: 'sous-produit des 90 centrales', val: '2 250 <em>u/min</em>' }
    ];
    $('#ov-factory-stats').innerHTML = stats.map((st) =>
      `<div class="stat-row"><span class="stat-label">${st.label}<small>${st.sub}</small></span><span class="stat-val">${st.val}</span></div>`
    ).join('');

    // Catégories
    const cats = E.consumerCategories;
    $('#ov-cat-total').textContent = `${fmtGW(E.totalConsumptionMW, 2)} au total`;
    $('#ov-cat-bar').innerHTML = cats.map((c) =>
      `<span class="stacked-seg" data-w="${Math.max(1.2, c.share).toFixed(1)}%" style="--seg-color:${esc(c.color)};background:${esc(c.color)}" title="${esc(c.label)} : ${fmtGW(c.totalMW)} (${pct(c.share)})"></span>`
    ).join('');
    $('#ov-cat-legend').innerHTML = cats.map((c) => {
      const rows = E.consumers.filter((r) => r.category === c.key).slice(0, 3);
      const top = rows.map((r) => `<span>${esc(r.name)} <b>${fmt(r.totalInput / 1000, 2)} GW</b></span>`).join('');
      return `<div class="cat-card" style="--cat-color:${esc(c.color)}">` +
        `<div class="cat-card-head"><span class="dot" style="background:${esc(c.color)};box-shadow:0 0 8px -1px ${esc(c.color)}"></span>` +
        `<span class="name">${esc(c.label)}</span>` +
        `<span class="share">${pct(c.share, 1)}</span><span class="mw">${fmt(c.totalMW / 1000, 2)} GW</span></div>` +
        `<div class="cat-card-sub">${esc(c.active)} / ${esc(c.count)} machines actives</div>` +
        `<div class="cat-card-top">${top}</div></div>`;
    }).join('');

    // Pôles
    renderOverviewClusters();
    animateBars(document);
  }

  function renderOverviewClusters() {
    const el = $('#ov-clusters');
    if (!el) return;
    if (!ZONES.length) {
      el.innerHTML = '<p class="cluster-empty">Aucun pôle industriel détecté dans cette sauvegarde.</p>';
      return;
    }
    el.innerHTML = ZONES.map((c, i) =>
      `<button class="cluster-item" data-cluster="${i}" title="Voir ce pôle sur la carte — activité dominante : ${esc(c.activity || 'industrie')}">` +
      `<span class="cluster-index">${String(i + 1).padStart(2, '0')}</span>` +
      `<span class="cluster-body"><span class="cluster-name">${esc(c.name)}</span>` +
      `<span class="cluster-meta">${c.machines} machines · ${c.generators} générateurs${c.outputMW > 0 ? ` · ${fmt(c.outputMW / 1000, 1)} GW` : ''}</span></span>` +
      `<span class="cluster-count"><strong>${fmtInt(c.count)}</strong> pts</span></button>`
    ).join('');
    $$('.cluster-item', el).forEach((btn) => btn.addEventListener('click', () => {
      goToCluster(+btn.getAttribute('data-cluster'));
    }));
  }

  /* ========================================================================
     ÉLECTRICITÉ
     ======================================================================== */
  const pwState = { search: '', cat: 'all', sortKey: null, sortDir: 1 };
  const mapRichClasses = new Set(M.infos.map((i) => i.cls));

  /* ========================================================================
     DÉTECTION AUTOMATIQUE DES PÔLES INDUSTRIELS (adaptée à chaque save)
     - regroupement spatial des machines de transformation/extraction et générateurs
       sur une grille de 100 m (resserrée si un seul gros bloc > 72 %, élargie si > 24 zones) ;
     - taille minimale proportionnelle au nombre de machines ;
     - nom généré selon le point cardinal par rapport au centre de l'usine et l'activité dominante.
     ======================================================================== */
  let ZONES = [];
  const ZONE_CLASS_LABELS = {
    Build_OilRefinery_C: 'Raffinage', Build_Blender_C: 'Mélangeurs', Build_Packager_C: 'Conditionnement',
    Build_FoundryMk1_C: 'Fonderie avancée', Build_SmelterMk1_C: 'Fonderie',
    Build_ConstructorMk1_C: 'Composants', Build_AssemblerMk1_C: 'Composants', Build_ManufacturerMk1_C: 'Fabrication',
    Build_Converter_C: 'Convertisseurs', Build_HadronCollider_C: 'Accélérateurs', Build_QuantumEncoder_C: 'Encodeurs quantiques',
    Build_WaterPump_C: 'Pompes à eau', Build_OilPump_C: 'Extraction pétrolière',
    Build_MinerMk1_C: 'Extraction', Build_MinerMk2_C: 'Extraction', Build_MinerMk3_C: 'Extraction',
    Build_FrackingExtractor_C: 'Puits de ressources', Build_FrackingSmasher_C: 'Puits de ressources',
    Build_ResourceSink_C: 'Broyage', Build_AlienPowerBuilding_C: 'Énergie'
  };

  function detectIndustrialZones() {
    try {
      const infos = M.infos;
      const pts = [];
      const add = (layerName, kind) => {
        const flat = (M.layers[layerName] && M.layers[layerName].points) || [];
        for (let k = 0; k + 2 < flat.length; k += 3) {
          const info = infos[flat[k + 2]];
          if (!info) continue;
          const ok = kind === 'machine'
            ? (info.category === 'Transformation' || info.category === 'Extraction')
            : (info.type === 'generator');
          if (ok) pts.push({ x: flat[k], y: flat[k + 1], kind, info });
        }
      };
      add('machines', 'machine');
      add('generators', 'generator');
      const N = pts.length;
      if (N < 4) return [];
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, sxAll = 0, syAll = 0;
      pts.forEach((p) => {
        if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
        sxAll += p.x; syAll += p.y;
      });
      const cxAll = sxAll / N, cyAll = syAll / N;
      const W = Math.max(1, maxX - minX), H = Math.max(1, maxY - minY);
      const minSize = Math.max(5, Math.round(N * 0.006));

      const clusterAt = (cell) => {
        const grid = new Map();
        for (let i = 0; i < N; i++) {
          const key = Math.floor(pts[i].x / cell) + ',' + Math.floor(pts[i].y / cell);
          let arr = grid.get(key);
          if (!arr) { arr = []; grid.set(key, arr); }
          arr.push(i);
        }
        const seen = new Set();
        const comps = [];
        for (const start of grid.keys()) {
          if (seen.has(start)) continue;
          const stack = [start]; seen.add(start);
          const members = [];
          while (stack.length) {
            const c = stack.pop();
            const arr = grid.get(c);
            if (arr) for (let j = 0; j < arr.length; j++) members.push(arr[j]);
            const sep = c.indexOf(',');
            const cx = +c.slice(0, sep), cy = +c.slice(sep + 1);
            for (let dx = -1; dx <= 1; dx++) {
              for (let dy = -1; dy <= 1; dy++) {
                const nk = (cx + dx) + ',' + (cy + dy);
                if (grid.has(nk) && !seen.has(nk)) { seen.add(nk); stack.push(nk); }
              }
            }
          }
          if (members.length >= minSize) comps.push(members);
        }
        comps.sort((a, b) => b.length - a.length);
        return comps;
      };

      let comps = clusterAt(100);
      if (N > 120 && comps.length && comps[0].length > N * 0.72) {
        // une seule zone géante : on resserre la grille pour révéler les sous-pôles
        for (const c of [78, 62, 48]) {
          const cc = clusterAt(c);
          if (cc.length > comps.length) comps = cc;
          if (comps.length >= 2 && comps[0].length <= N * 0.66) break;
        }
      } else if (comps.length > 24) {
        // trop de micro-zones : on élargit légèrement
        for (const c of [130, 165]) {
          const cc = clusterAt(c);
          if (cc.length && cc.length < comps.length) comps = cc;
          if (comps.length <= 20) break;
        }
      }
      if (!comps.length) return [];

      const usedNames = new Set();
      const zones = [];
      comps.slice(0, 10).forEach((members, zi) => {
        let zMinX = Infinity, zMaxX = -Infinity, zMinY = Infinity, zMaxY = -Infinity, zsx = 0, zsy = 0;
        let machines = 0, generators = 0, activeMachines = 0, activeGenerators = 0, outputMW = 0, powerMW = 0;
        const labels = new Map(), topNames = new Map();
        members.forEach((idx) => {
          const p = pts[idx];
          zsx += p.x; zsy += p.y;
          if (p.x < zMinX) zMinX = p.x; if (p.x > zMaxX) zMaxX = p.x;
          if (p.y < zMinY) zMinY = p.y; if (p.y > zMaxY) zMaxY = p.y;
          if (p.kind === 'generator') {
            generators++;
            if (p.info.active) activeGenerators++;
            outputMW += p.info.outputMW || 0;
          } else {
            machines++;
            if (p.info.active === true) activeMachines++;
            powerMW += p.info.powerMW || 0;
            const lab = ZONE_CLASS_LABELS[p.info.cls];
            if (lab) labels.set(lab, (labels.get(lab) || 0) + 1);
          }
          topNames.set(p.info.name, (topNames.get(p.info.name) || 0) + 1);
        });
        const x = zsx / members.length, y = zsy / members.length;
        let name;
        if (zi === 0) {
          name = 'Usine principale';
        } else {
          const dxn = (x - cxAll) / W, dyn = (y - cyAll) / H;
          const ns = dyn > 0.085 ? 'Nord' : (dyn < -0.085 ? 'Sud' : '');
          const ew = dxn > 0.085 ? 'Est' : (dxn < -0.085 ? 'Ouest' : '');
          const compass = [ns, ew].filter(Boolean).join('-') || 'Central';
          const sorted = Array.from(labels.entries()).sort((a, b) => (b[1] - a[1]) || a[0].localeCompare(b[0], 'fr'));
          const totalMachineKinds = sorted.reduce((a, e) => a + e[1], 0) || 1;
          const genShare = generators / Math.max(1, machines + generators);
          const energyPrimary = generators > 0 && (genShare >= 0.45 || outputMW >= 5000);
          let activity;
          if (energyPrimary) {
            if (genShare >= 0.82 || !sorted.length) activity = 'Énergie';
            else {
              const main = sorted[0][0];
              if (['Raffinage', 'Mélangeurs', 'Conditionnement'].includes(main)) activity = 'Raffinage & énergie';
              else if (['Pompes à eau', 'Extraction pétrolière', 'Extraction', 'Puits de ressources'].includes(main)) activity = 'Énergie & extraction';
              else activity = 'Énergie & composants';
            }
          } else if (sorted.length) {
            const main = sorted[0][0];
            const second = (sorted.length > 1 && sorted[1][1] >= sorted[0][1] * 0.4) ? sorted[1][0] : null;
            const lower = (s) => s.charAt(0).toLowerCase() + s.slice(1);
            activity = second ? `${main} & ${lower(second)}` : main;
            if (activity === 'Pompes à eau & extraction') activity = 'Pompes à eau';
          } else {
            activity = 'Énergie';
          }
          const base = `Pôle ${compass} · ${activity}`;
          let finalName = base, n = 2;
          while (usedNames.has(finalName)) finalName = `${base} ${n++}`;
          name = finalName;
        }
        usedNames.add(name);
        zones.push({
          name, activity: zi === 0 ? 'Usine principale' : name.split('·').slice(1).join('·').trim(),
          x: Math.round(x), y: Math.round(y), count: members.length, machines, generators,
          activeMachines, activeGenerators, outputMW: Math.round(outputMW * 10) / 10, powerMW: Math.round(powerMW * 10) / 10,
          bbox: [Math.round(zMinX), Math.round(zMinY), Math.round(zMaxX), Math.round(zMaxY)],
          top: Array.from(topNames.entries()).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([n, c]) => ({ name: n, count: c }))
        });
      });
      return zones;
    } catch (err) {
      console.warn('Détection automatique des pôles impossible :', err);
      return [];
    }
  }

  function renderPower() {
    const prod = gwParts(E.totalProductionMW);
    const cons = gwParts(E.totalConsumptionMW);
    const bal = gwParts(Math.abs(E.balanceMW));
    const minP = E.totalInputMinMW != null ? E.totalInputMinMW : E.totalConsumptionMW;
    const maxP = E.totalInputMaxMW != null ? E.totalInputMaxMW : E.totalConsumptionMW;
    const maxUsage = E.maxUsagePct != null ? E.maxUsagePct : E.usagePct;
    const maxG = gwParts(maxP);
    const kpis = [
      {
        label: 'Output total', value: prod.val, unit: prod.unit, color: '#ff8a1f', icon: ICO.bolt, meter: 100,
        sub: `<strong>${esc(S.generatorActive)}</strong> générateurs actifs sur ${esc(S.generatorCount)} · ${E.sources.filter((s) => s.totalOutput > 0).length} sources`
      },
      {
        label: 'Input actuel', value: cons.val, unit: cons.unit, color: '#3fb8ff', icon: ICO.plug, meter: E.usagePct,
        sub: `<strong>${fmtInt(S.consumerActive)}</strong> consommateurs actifs sur ${fmtInt(S.consumerCount)}`
      },
      {
        label: 'Conso max potentielle', value: maxG.val, unit: maxG.unit, color: '#ff6b6b', glow: 'rgba(255,107,107,.28)', icon: ICO.peak, meter: Math.min(100, maxUsage), cls: 'kpi-warn',
        sub: `Min <strong>${fmtGW(minP, 1)}</strong> si tout le parc tourne · ${pct(maxUsage, 1)} de l\u2019output`
      },
      {
        label: 'Bilan actuel', value: (E.balanceMW >= 0 ? '+' : '−') + bal.val, unit: bal.unit, color: '#2ee6a6', icon: ICO.scale, meter: 100 - E.usagePct,
        sub: `Marge de <strong>${pct(100 - E.usagePct)}</strong> de la capacité`
      },
      {
        label: 'Taux d\u2019utilisation', value: fmt(E.usagePct, 2), unit: '%', color: '#ffd166', icon: ICO.gauge, meter: E.usagePct,
        sub: `Input actuel / Output total`
      },
      {
        label: 'Stockage batteries', value: fmt(E.battery.storedMWh / 1000, 2), unit: 'GWh', color: '#a78bfa', icon: ICO.battery, meter: E.battery.chargePct,
        sub: `${esc(E.battery.count)} × 100 MWh · charge ${pct(E.battery.chargePct)}`
      }
    ];
    $('#pw-kpis').innerHTML = kpis.map(kpiCard).join('');

    // Mix production
    donut($('#pw-mix-donut'), E.sources.map((s) => ({
      name: s.name, value: s.totalOutput, color: s.color,
      display: `${fmt(s.totalOutput / 1000, 2)}${NBSP}GW`,
      legend: `${fmt(s.totalOutput / 1000, 2)} GW (${pct(s.share)})`,
    })), { display: `${fmt(E.totalProductionMW / 1000, 2)}${NBSP}GW`, label: 'PRODUCTION' }, { aria: 'Mix de production électrique' });
    legendList($('#pw-mix-legend'), E.sources.map((s) => ({
      name: s.name, icon: s.icon, sub: `${s.active}/${s.count} act.`,
      value: `${fmt(s.totalOutput / 1000, 2)}${NBSP}GW`, extra: pct(s.share, 1)
    })));

    // Bilan
    $('#pw-balance-badge').textContent = E.balanceMW >= 0 ? `Excédent ${signedGW(E.balanceMW)}` : `Déficit ${signedGW(E.balanceMW)}`;
    $('#pw-balance-badge').className = 'badge ' + (E.balanceMW >= 0 ? 'badge-green' : 'badge-pink');
    const usageW = Math.max(1.6, Math.min(100, E.usagePct));
    const minUsage = E.totalProductionMW ? 100 * minP / E.totalProductionMW : 0;
    const maxUsageV = E.totalProductionMW ? 100 * maxP / E.totalProductionMW : 0;
    const remainingMax = E.totalProductionMW - maxP;
    const peakCls = remainingMax >= 0 ? '' : ' is-over';
    $('#pw-balance').innerHTML =
      `<div class="balance-legend"><span><i style="background:#ff8a1f"></i>Production ${fmtGW(E.totalProductionMW, 2)}</span><span><i style="background:#3fb8ff"></i>Consommation ${fmtGW(E.totalConsumptionMW, 2)}</span></div>` +
      `<div class="balance-track">` +
      `<div class="balance-fill balance-prod" style="width:100%"></div>` +
      `<div class="balance-fill balance-cons" data-w="${usageW.toFixed(2)}%"></div>` +
      `</div>` +
      `<div class="balance-scale"><span>0</span><span>${fmtGW(E.totalProductionMW / 2, 1)}</span><span>${fmtGW(E.totalProductionMW, 1)}</span></div>` +
      `<div class="balance-figures">` +
      `<div class="balance-fig"><span class="balance-fig-label">Consommé</span><span class="balance-fig-val" style="color:#8ed4ff">${pct(E.usagePct, 2)}</span><span class="balance-fig-sub">de la production</span></div>` +
      `<div class="balance-fig"><span class="balance-fig-label">Marge</span><span class="balance-fig-val" style="color:#69e08f">${pct(100 - E.usagePct, 2)}</span><span class="balance-fig-sub">de la capacité</span></div>` +
      `<div class="balance-fig"><span class="balance-fig-label">Puissance libre</span><span class="balance-fig-val" style="color:#ffc857">${fmtGW(E.totalProductionMW - E.totalConsumptionMW, 2)}</span><span class="balance-fig-sub">disponible</span></div>` +
      `</div>` +
      `<div class="peak-box${peakCls}">` +
      `<div class="peak-top"><span>Potentiel de pointe<small>tout le parc en marche, à son réglage actuel</small></span><span class="peak-val">${fmtGW(maxP, 2)}</span></div>` +
      `<div class="peak-track"><i data-w="${Math.min(100, Math.max(2, maxUsageV)).toFixed(2)}%"></i><b style="left:${Math.min(99.4, Math.max(0.6, minUsage)).toFixed(2)}%" title="Minimum : ${fmtGW(minP, 2)}"></b></div>` +
      `<div class="peak-sub">Min <b>${fmtGW(minP, 2)}</b> · Max <b>${fmtGW(maxP, 2)}</b> · ${pct(maxUsageV, 1)} de l\u2019output${remainingMax >= 0 ? ` · marge restante <b>${fmtGW(remainingMax, 2)}</b>` : ` · <b>dépasse l\u2019output de ${fmtGW(-remainingMax, 2)}</b>`}</div>` +
      `</div>`;
    $('#pw-network-stats').innerHTML =
      `<div class="mini-stat"><span class="mini-val">${esc(E.circuits)}</span><span class="mini-lab">circuits</span></div>` +
      `<div class="mini-stat"><span class="mini-val">${fmtInt(E.wires)}</span><span class="mini-lab">câbles</span></div>` +
      `<div class="mini-stat"><span class="mini-val">${esc(E.battery.count)}</span><span class="mini-lab">batteries</span></div>` +
      `<div class="mini-stat"><span class="mini-val">${esc(S.generatorActive)}<small>/${esc(S.generatorCount)}</small></span><span class="mini-lab">gén. actifs</span></div>`;

    // Catégories
    const cats = E.consumerCategories;
    donut($('#pw-cat-donut'), cats.map((c) => ({
      name: c.label, value: c.totalMW, color: c.color,
      display: `${fmt(c.totalMW / 1000, 2)}${NBSP}GW`,
      legend: `${fmt(c.totalMW / 1000, 2)} GW (${pct(c.share)})`,
      short: c.label,
    })), { display: `${fmt(E.totalConsumptionMW / 1000, 2)}${NBSP}GW`, label: 'CONSOMMATION' }, { aria: 'Répartition de la consommation par catégorie' });
    legendList($('#pw-cat-legend'), cats.map((c) => ({
      name: c.label, color: c.color, sub: `${c.active}/${c.count} act.`,
      value: `${fmt(c.totalMW / 1000, 2)}${NBSP}GW`, extra: pct(c.share, 1)
    })));

    // Top 10 + insights
    const top = E.consumers.slice(0, 10);
    const maxC = top.length ? top[0].totalInput : 1;
    $('#pw-top-consumers').innerHTML = top.map((r, i) => barRow({
      rank: i, icon: r.icon, name: r.name,
      valueHtml: `<strong>${fmt(r.totalInput / 1000, 2)}</strong> GW <span class="muted">· ${pct(r.totalInput / E.totalConsumptionMW * 100, 1)}</span>`,
      width: r.totalInput / maxC * 100, color: CAT_COLORS[r.category] || '#ff8a1f',
      sub: `Moyenne ${fmt(r.avgInputAll, 1)} MW / machine (toutes) · ${fmt(r.avgInputActive, 1)} MW / machine active`
    })).join('');

    renderPowerInsights();
    renderPowerFilterChips();
    renderPowerTable();
    animateBars($('#tab-power'));
  }

  function renderPowerInsights() {
    const el = $('#pw-insights');
    if (!el) return;
    const nuclear = E.sources.find((s) => s.cls === 'Build_GeneratorNuclear_C');
    const fuel = E.sources.find((s) => s.cls === 'Build_GeneratorFuel_C');
    const mfr = E.consumers.find((c) => c.cls === 'Build_ManufacturerMk1_C');
    const water = E.consumers.find((c) => c.cls === 'Build_WaterPump_C');
    const converter = E.consumers.find((c) => c.cls === 'Build_Converter_C');
    const accel = E.consumers.find((c) => c.cls === 'Build_HadronCollider_C');
    const minP = E.totalInputMinMW != null ? E.totalInputMinMW : E.totalConsumptionMW;
    const maxP = E.totalInputMaxMW != null ? E.totalInputMaxMW : E.totalConsumptionMW;
    const maxUsage = E.maxUsagePct != null ? E.maxUsagePct : E.usagePct;
    const remaining = E.totalProductionMW - maxP;
    const items = [];
    if (accel && accel.totalInputMax > 0) {
      const shareMax = E.totalProductionMW ? accel.totalInputMax / E.totalProductionMW * 100 : 0;
      items.push({
        color: '#ff6b6b',
        title: `Accélérateurs de particules : ${fmtGW(accel.totalInputMin, 1)} à ${fmtGW(accel.totalInputMax, 1)} au pic`,
        text: `${esc(accel.count)} accélérateurs (dont ${esc(accel.variableCount)} avec recette configurée) ne consomment que ${fmt(accel.totalInput, 1)} MW actuellement car aucun n\u2019est en production. Au maximum, ils pèseraient ${fmtGW(accel.totalInputMax, 2)}, soit ${pct(shareMax, 1)} de l\u2019output.`
      });
    }
    items.push({
      color: remaining >= 0 ? '#ffb347' : '#ff6b6b',
      title: `Si tout le parc tournait : ${fmtGW(minP, 1)} à ${fmtGW(maxP, 1)}`,
      text: `Soit ${pct(E.totalProductionMW ? minP / E.totalProductionMW * 100 : 0, 1)} à ${pct(maxUsage, 1)} de l\u2019output, ${remaining >= 0 ? `avec une marge restante de ${fmtGW(remaining, 1)} dans le pire cas` : `soit un déficit de ${fmtGW(-remaining, 1)} si tout le parc tourne au pic`}. Les machines à puissance variable (${esc(E.variableCount || 0)} machines) pèsent ${fmtGW(E.variableInputMinMW || 0, 1)} à ${fmtGW(E.variableInputMaxMW || 0, 1)}.`
    });
    if (nuclear) items.push({ color: '#ffd166', title: `${pct(nuclear.share, 1)} de l\u2019électricité vient du nucléaire`, text: `${esc(nuclear.active)} centrales actives sur ${esc(nuclear.count)}, chacune à ${fmt(nuclear.avgOutputActive, 0)} MW (potentiel ×2,5). Les ${nuclear.count - nuclear.active} autres ne produisent pas.` });
    if (fuel) items.push({ color: '#3fb8ff', title: `${esc(fuel.count)} générateurs à carburant tournent à plein`, text: `${fmtGW(fuel.totalOutput, 1)} de sortie, soit ${fmt(fuel.avgOutputAll, 0)} MW par machine. Ils consomment 1 600 m³/min de carburant, exactement la production des raffineries.` });
    if (mfr) items.push({ color: '#ff9f1c', title: `Les fabricants sont le 1ᵉʳ poste de consommation actuel`, text: `${esc(mfr.count)} machines (dont ${esc(mfr.active)} actives) totalisent ${fmtGW(mfr.totalInput, 2)}, soit ${pct(mfr.totalInput / E.totalConsumptionMW * 100, 1)} de l\u2019input. Si tout le parc tournait : ${fmtGW(mfr.totalInputMax, 1)}.` });
    if (water) items.push({ color: '#38bdf8', title: `Les pompes à eau pèsent ${pct(water.totalInput / E.totalConsumptionMW * 100, 1)} de la consommation`, text: `${esc(water.active)} pompes actives sur ${esc(water.count)} pour ${fmtGW(water.totalInput, 2)} — principalement l\u2019eau de refroidissement des centrales.` });
    if (converter) items.push({ color: '#ff4d8d', title: `Convertisseurs : ${fmtGW(converter.totalInput, 2)} aujourd\u2019hui, jusqu\u2019à ${fmtGW(converter.totalInputMax, 1)} au pic`, text: `Sur ${esc(converter.count)} convertisseurs, ${esc(converter.active)} sont en production. Leur plage de fonctionnement au réglage actuel va de ${fmtGW(converter.totalInputMin, 2)} à ${fmtGW(converter.totalInputMax, 2)}.` });
    el.innerHTML = items.map((it) =>
      `<div class="insight"><span class="insight-bar" style="background:${it.color}"></span><div><div class="insight-title">${it.title}</div><div class="insight-text">${it.text}</div></div></div>`
    ).join('');
  }

  function renderPowerFilterChips() {
    const cats = [{ key: 'all', label: 'Tous' }];
    const order = ['generator', 'production', 'extraction', 'logistics', 'transport', 'lighting', 'other'];
    order.forEach((k) => { if (E.allRows.some((r) => r.category === k)) cats.push({ key: k, label: CAT_LABELS[k] }); });
    $('#pw-filter').innerHTML = cats.map((c) =>
      `<button class="chip ${pwState.cat === c.key ? 'is-active' : ''}" data-cat="${c.key}">${esc(c.label)}</button>`
    ).join('');
    $$('#pw-filter .chip').forEach((b) => b.addEventListener('click', () => {
      pwState.cat = b.getAttribute('data-cat');
      renderPowerFilterChips();
      renderPowerTable();
    }));
  }

  function sortRows(rows, key, dir) {
    if (!key) return rows;
    return rows.slice().sort((a, b) => {
      let va = a[key], vb = b[key];
      if (typeof va === 'string' || typeof vb === 'string') return String(va).localeCompare(String(vb), 'fr', { sensitivity: 'base' }) * dir;
      va = va == null ? 0 : va; vb = vb == null ? 0 : vb;
      return (va - vb) * dir;
    });
  }

  function inputRangeMachineCell(r) {
    if (r.isGenerator || !(r.totalInputMax > 0)) return '<span class="cell-dim">—</span>';
    const min = r.avgInputMin || 0, max = r.avgInputMax || 0;
    const spread = r.variable && Math.abs(max - min) > 0.05;
    if (!spread) return `<span class="cell-range is-single"><span class="range-max">${fmt(max, 1)}</span></span>`;
    return `<span class="cell-range" title="Minimum ${fmt(min, 1)} MW · Maximum ${fmt(max, 1)} MW par machine (si elle tourne)"><span class="range-min">${fmt(min, 1)}</span><span class="range-max">${fmt(max, 1)}</span></span>`;
  }

  function inputRangeTotalCell(r) {
    if (r.isGenerator || !(r.totalInputMax > 0)) return '<span class="cell-dim">—</span>';
    const spread = r.variable && Math.abs(r.totalInputMax - r.totalInputMin) > 0.05;
    const digits = (r.totalInputMax >= 1000 || r.totalInputMin >= 1000) ? 0 : 1;
    if (!spread) return `<span class="range-total"><span class="r-max">${fmt(r.totalInputMax, digits)}</span></span>`;
    return `<span class="range-total is-variable" title="Minimum ${fmt(r.totalInputMin, digits)} MW · Maximum ${fmt(r.totalInputMax, digits)} MW pour tout le type"><span class="r-min">${fmt(r.totalInputMin, digits)}</span><span class="r-max">${fmt(r.totalInputMax, digits)}</span></span>`;
  }

  function renderPowerTable() {
    const q = pwState.search.trim().toLowerCase();
    let rows = E.allRows.filter((r) => {
      if (pwState.cat !== 'all' && r.category !== pwState.cat) return false;
      if (q && !(r.name.toLowerCase().includes(q) || r.cls.toLowerCase().includes(q))) return false;
      return true;
    });
    rows = sortRows(rows, pwState.sortKey, pwState.sortDir);
    const tbody = $('#pw-tbody');
    if (!rows.length) {
      tbody.innerHTML = '<tr><td colspan="9" class="empty-row">Aucun type de machine ne correspond à ce filtre.</td></tr>';
      $('#pw-tfoot').innerHTML = '';
      return;
    }
    tbody.innerHTML = rows.map((r) => {
      const color = CAT_COLORS[r.category] || '#8ea3b8';
      const canMap = mapRichClasses.has(r.cls);
      const isGen = r.isGenerator;
      const actualCell = (!isGen && r.totalInput > 0)
        ? `<span class="cell-num-main">${fmt(r.totalInput, 1)}</span><span class="cell-num-sub">${fmt(r.avgInputAll, 1)} / machine</span>`
        : '<span class="cell-dim">—</span>';
      const prodCell = r.totalOutput > 0
        ? `<span class="cell-num-main cell-orange">${fmt(r.totalOutput, 1)}</span><span class="cell-num-sub">${fmt(r.avgOutputAll, 1)} / machine</span>`
        : '<span class="cell-dim">—</span>';
      return `<tr class="${r.variable ? 'row-variable' : ''}">` +
        `<td><div class="cell-main">${icon(r.icon)}<div><span class="cell-name">${esc(r.name)}${r.variable ? '<span class="var-badge" title="Puissance variable : la consommation oscille entre un minimum et un maximum pendant le cycle">min–max</span>' : ''}</span><span class="cell-sub">${esc(r.cls)}</span></div></div></td>` +
        `<td><span class="cat-badge" style="--badge-color:${esc(color)}">${esc(r.categoryLabel)}</span></td>` +
        `<td class="num">${fmtInt(r.count)}</td>` +
        `<td class="num">${fmtInt(r.active)}<span class="cell-num-sub">${pct(r.count ? r.active / r.count * 100 : 0, 0)}</span></td>` +
        `<td class="num">${inputRangeMachineCell(r)}</td>` +
        `<td class="num">${inputRangeTotalCell(r)}</td>` +
        `<td class="num">${actualCell}</td>` +
        `<td class="num">${prodCell}</td>` +
        `<td class="num">${canMap ? `<button class="map-link" data-map-cls="${esc(r.cls)}" data-map-name="${esc(r.name)}" title="Voir sur la carte">${ICO.pin} Carte</button>` : '<span class="cell-dim">—</span>'}</td>` +
        `</tr>`;
    }).join('');

    const sumCount = rows.reduce((a, r) => a + r.count, 0);
    const sumActive = rows.reduce((a, r) => a + r.active, 0);
    const sumIn = rows.reduce((a, r) => a + r.totalInput, 0);
    const sumOut = rows.reduce((a, r) => a + r.totalOutput, 0);
    const sumMin = rows.reduce((a, r) => a + (r.totalInputMin || 0), 0);
    const sumMax = rows.reduce((a, r) => a + (r.totalInputMax || 0), 0);
    const maxSpread = sumMax - sumMin > 0.5;
    const digits = (sumMax >= 1000 || sumMin >= 1000) ? 0 : 1;
    const footRange = sumMax > 0
      ? `<span class="range-total ${maxSpread ? 'is-variable' : ''}">${maxSpread ? `<span class="r-min">${fmt(sumMin, digits)}</span>` : ''}<span class="r-max">${fmt(sumMax, digits)}</span></span>`
      : '<span class="cell-dim">—</span>';
    $('#pw-tfoot').innerHTML = `<tr>` +
      `<td colspan="2">TOTAL ${q || pwState.cat !== 'all' ? 'filtré' : 'réseau'} · ${rows.length} types</td>` +
      `<td class="num">${fmtInt(sumCount)}</td>` +
      `<td class="num">${fmtInt(sumActive)}</td>` +
      `<td class="num cell-dim">—</td>` +
      `<td class="num">${footRange}</td>` +
      `<td class="num cell-orange">${fmt(sumIn, 1)}</td>` +
      `<td class="num cell-orange">${fmt(sumOut, 1)}</td>` +
      `<td></td></tr>`;

    // entêtes triables
    $$('#pw-table thead th.sortable').forEach((th) => {
      th.classList.remove('sort-asc', 'sort-desc');
      if (th.getAttribute('data-sort') === pwState.sortKey) th.classList.add(pwState.sortDir > 0 ? 'sort-asc' : 'sort-desc');
    });
    // boutons carte
    $$('#pw-tbody .map-link').forEach((b) => b.addEventListener('click', () => {
      openOnMap(b.getAttribute('data-map-cls'), b.getAttribute('data-map-name'));
    }));
  }

  /* ========================================================================
     RESSOURCES
     ======================================================================== */
  const rsState = { search: '', filter: 'all', sortKey: 'total', sortDir: -1 };
  const rcState = { search: '', machine: 'all' };
  const rsTop = { solid: [], fluid: [] };

  function drawTopBars(ns, nf) {
    const host = $('#rs-top-bars');
    if (!host) return;
    const solid = rsTop.solid.slice(0, ns);
    const fluid = rsTop.fluid.slice(0, nf);
    const maxSolid = rsTop.solid.length ? rsTop.solid[0].total : 1;
    const maxFluid = rsTop.fluid.length ? rsTop.fluid[0].total : 1;
    const col = (title, sub, rows, max, color, form) =>
      `<div class="bars-col"><h4 class="bars-title"><span class="dot" style="background:${color};box-shadow:0 0 8px ${color}"></span>${title}<em>${sub}</em></h4>` +
      `<div class="bars-list" data-form="${form}">` +
      (rows.length
        ? rows.map((r, i) => barRow({
            rank: i, icon: r.icon, name: r.name,
            valueHtml: `<strong>${fmt(r.total, 1)}</strong> ${esc(r.unit)}`,
            width: r.total / max * 100, color
          })).join('')
        : '<p class="bars-empty">Aucune ressource consommée.</p>') +
      `</div></div>`;
    host.dataset.ns = String(solid.length);
    host.dataset.nf = String(fluid.length);
    host.innerHTML =
      col('Solides', 'u/min', solid, maxSolid, '#ff9f1c', 'solid') +
      col('Liquides & gaz', 'm³/min', fluid, maxFluid, '#3fb8ff', 'fluid');
    const badge = $('#rs-top-badge');
    if (badge) badge.textContent = `Top ${solid.length} solides · ${fluid.length} fluides`;
    animateBars(host);
  }

  // Ajoute automatiquement des lignes (et les répartit sur toute la hauteur) pour remplir la box
  function refitTopBars() {
    const host = $('#rs-top-bars');
    if (!host || !host.offsetParent) return;
    const gap = 8, minH = 38;
    for (let pass = 0; pass < 4; pass++) {
      const lists = $$('.bars-list', host);
      let ns, nf;
      if (lists.length >= 2) {
        const fit = (list, total) => {
          if (!total) return 0;
          const h = list.clientHeight;
          const n = h > 0 ? Math.floor((h + gap) / (minH + gap)) : 6;
          return Math.max(1, Math.min(total, n));
        };
        ns = fit(lists[0], rsTop.solid.length);
        nf = fit(lists[1], rsTop.fluid.length);
      } else {
        ns = Math.min(rsTop.solid.length, 6);
        nf = Math.min(rsTop.fluid.length, 6);
      }
      const curNs = host.dataset.ns === undefined ? -1 : +host.dataset.ns;
      const curNf = host.dataset.nf === undefined ? -1 : +host.dataset.nf;
      if (ns === curNs && nf === curNf) return;
      drawTopBars(ns, nf);
    }
  }

  function renderResources() {
    const K = R.kpis;
    const kpis = [
      {
        label: 'Ressources consommées', value: fmtInt(K.resourceCount), unit: 'ressources', color: '#ff8a1f', icon: ICO.cube, meter: Math.min(100, K.resourceCount / 60 * 100),
        sub: `<strong>${R.consumption.filter((r) => r.total > 0 && r.form === 'RF_SOLID').length} solides</strong> · ${R.consumption.filter((r) => r.total > 0 && r.form !== 'RF_SOLID').length} liquides &amp; gaz`
      },
      {
        label: 'Débit solide total', value: fmt(K.solidTotalPerMin, 1), unit: 'u/min', color: '#ffc857', icon: ICO.solid,
        sub: `Usines <strong>${fmt(K.factoryInputsSolid, 1)}</strong> · générateurs ${fmt(K.generatorInputsSolid, 1)} u/min`
      },
      {
        label: 'Débit liquides & gaz', value: fmt(K.fluidTotalPerMin, 1), unit: 'm³/min', color: '#3fb8ff', icon: ICO.fluid,
        sub: `Usines <strong>${fmt(K.factoryInputsFluid, 1)}</strong> · générateurs ${fmt(K.generatorInputsFluid, 1)} m³/min`
      },
      {
        label: 'Machines de recette actives', value: `${fmtInt(K.activeRecipeMachines)}`, unit: `/ ${fmtInt(K.transformMachineTotal)}`, color: '#a78bfa', icon: ICO.gear, meter: K.activeRecipeMachines / K.transformMachineTotal * 100,
        sub: `<strong>${esc(K.distinctRecipes)} recettes</strong> distinctes · ${esc(K.activeRecipeLines)} lignes machine × recette`
      }
    ];
    $('#rs-kpis').innerHTML = kpis.map(kpiCard).join('');

    // Top barres (solides / fluides séparés) : listes complètes, le rendu n'affiche que ce qui remplit la box
    rsTop.solid = R.consumption.filter((r) => r.total > 0 && r.form === 'RF_SOLID').slice().sort((a, b) => b.total - a.total);
    rsTop.fluid = R.consumption.filter((r) => r.total > 0 && r.form !== 'RF_SOLID').slice().sort((a, b) => b.total - a.total);
    drawTopBars(Math.min(rsTop.solid.length, 6), Math.min(rsTop.fluid.length, 6));

    // Générateurs : carburants & eau
    const waterRow = R.consumption.find((r) => r.key === 'Desc_Water_C');
    const waterIcon = waterRow ? waterRow.icon : 'LiquidWater_Pipe_256.png';
    const genFuels = R.generatorFuels.filter((g) => g.fuelKey || g.waterPerMin > 0);
    $('#rs-gen-count').textContent = `${K.generatorFuelCount} générateurs actifs`;
    $('#rs-gen-fuels').innerHTML = genFuels.map((g) => {
      const chips = [];
      if (g.fuelKey) chips.push(`<span class="gen-chip">${icon(g.fuelIcon, '')}<span>${esc(g.fuelName)}</span><b>${fmt(g.fuelPerMin, g.fuelUnit === 'm³/min' ? 0 : 1)}</b><span>${esc(g.fuelUnit)}</span></span>`);
      if (g.waterPerMin > 0) chips.push(`<span class="gen-chip gen-water">${icon(waterIcon, '')}<span>Eau</span><b>${fmt(g.waterPerMin, 0)}</b><span>m³/min</span></span>`);
      if (g.byproductKey && g.byproductPerMin > 0) chips.push(`<span class="gen-chip gen-by">${icon(g.byproductIcon, '')}<span>${esc(g.byproductName)}</span><b>${fmt(g.byproductPerMin, 0)}</b><span>${esc(g.byproductUnit)}</span></span>`);
      return `<div class="gen-fuel-item"><div class="gen-head">${icon(g.generatorIcon)}` +
        `<div class="gen-title">${esc(g.generatorName)}<small>${esc(g.count)} actifs · ${fmt(GWorMW(g.outputMW), 2)} ${Math.abs(g.outputMW) >= 1000 ? 'GW' : 'MW'}</small></div>` +
        `<span class="gen-power">${fmt(g.outputMW, 0)} MW</span></div><div class="gen-rows">${chips.join('')}</div></div>`;
    }).join('');

    renderResourceFilterChips();
    renderResourceTable();
    renderRecipeFilterChips();
    renderRecipeTable();
    refitTopBars();
    animateBars($('#tab-resources'));
  }
  const GWorMW = (mw) => (Math.abs(mw) >= 1000 ? mw / 1000 : mw);

  function renderResourceFilterChips() {
    const opts = [
      { key: 'all', label: 'Toutes' },
      { key: 'solid', label: 'Solides' },
      { key: 'fluid', label: 'Liquides & gaz' },
      { key: 'gen', label: 'Générateurs' },
      { key: 'producedOnly', label: 'Sous-produits seuls' }
    ];
    $('#rs-filter').innerHTML = opts.map((o) =>
      `<button class="chip ${rsState.filter === o.key ? 'is-active' : ''}" data-filter="${o.key}">${o.label}</button>`
    ).join('');
    $$('#rs-filter .chip').forEach((b) => b.addEventListener('click', () => {
      rsState.filter = b.getAttribute('data-filter');
      renderResourceFilterChips();
      renderResourceTable();
    }));
  }

  function renderResourceTable() {
    const q = rsState.search.trim().toLowerCase();
    let rows = R.consumption.filter((r) => {
      if (rsState.filter === 'solid' && r.form !== 'RF_SOLID') return false;
      if (rsState.filter === 'fluid' && r.form === 'RF_SOLID') return false;
      if (rsState.filter === 'gen' && !(r.generators > 0)) return false;
      if (rsState.filter === 'producedOnly' && !(r.total <= 0 && r.produced > 0)) return false;
      if (q && !(r.name.toLowerCase().includes(q) || r.key.toLowerCase().includes(q))) return false;
      return true;
    });
    rows = sortRows(rows, rsState.sortKey, rsState.sortDir);
    const maxSolid = Math.max(1, ...R.consumption.filter((r) => r.form === 'RF_SOLID').map((r) => r.total));
    const maxFluid = Math.max(1, ...R.consumption.filter((r) => r.form !== 'RF_SOLID').map((r) => r.total));
    const tbody = $('#rs-tbody');
    if (!rows.length) {
      tbody.innerHTML = '<tr><td colspan="6" class="empty-row">Aucune ressource ne correspond à ce filtre.</td></tr>';
      $('#rs-tfoot').innerHTML = '';
      return;
    }
    tbody.innerHTML = rows.map((r) => {
      const fluid = r.form !== 'RF_SOLID';
      const color = fluid ? '#3fb8ff' : '#ff9f1c';
      const max = fluid ? maxFluid : maxSolid;
      const w = r.total > 0 ? Math.max(2, r.total / max * 100) : 0;
      const formClass = r.form === 'RF_LIQUID' ? 'LIQUID' : r.form === 'RF_GAS' ? 'GAZ' : 'SOLID';
      let prodSub = '';
      if (r.producedByGenerators > 0 && r.producedByRecipes > 0) prodSub = `<span class="cell-num-sub">dont ${fmt(r.producedByRecipes, 1)} recettes · ${fmt(r.producedByGenerators, 1)} gén.</span>`;
      else if (r.producedByGenerators > 0) prodSub = `<span class="cell-num-sub">sous-produit générateurs</span>`;
      else if (r.producedByRecipes > 0) prodSub = `<span class="cell-num-sub">recettes actives</span>`;
      return `<tr>` +
        `<td><div class="cell-main">${icon(r.icon)}<div><span class="cell-name">${esc(r.name)}</span><span class="cell-sub">${esc(r.key)}</span></div></div></td>` +
        `<td><span class="form-pill form-${formClass}">${esc(r.formLabel)}</span></td>` +
        `<td class="num">${r.total > 0
          ? `<span class="cell-num-main">${fmt(r.total, 1)}${NBSP}<small class="muted">${esc(r.unit)}</small></span><div class="res-bar"><i data-w="${w.toFixed(1)}%" style="--bar-color:${color}"></i></div>`
          : '<span class="cell-dim">—</span>'}</td>` +
        `<td class="num">${r.factories > 0 ? fmt(r.factories, 1) : '<span class="cell-dim">—</span>'}</td>` +
        `<td class="num">${r.generators > 0 ? `<span class="cell-pink">${fmt(r.generators, 1)}</span>` : '<span class="cell-dim">—</span>'}</td>` +
        `<td class="num">${r.produced > 0 ? `<span class="cell-num-main cell-green">${fmt(r.produced, 1)}</span>${prodSub}` : '<span class="cell-dim">—</span>'}</td>` +
        `</tr>`;
    }).join('');

    const sumS = rows.filter((r) => r.form === 'RF_SOLID').reduce((a, r) => a + r.total, 0);
    const sumF = rows.filter((r) => r.form !== 'RF_SOLID').reduce((a, r) => a + r.total, 0);
    $('#rs-tfoot').innerHTML = `<tr><td colspan="6" class="tfoot-summary">${rows.length} ressource${rows.length > 1 ? 's' : ''} affichée${rows.length > 1 ? 's' : ''} · total solides <strong>${fmt(sumS, 1)} u/min</strong> · total liquides &amp; gaz <strong>${fmt(sumF, 1)} m³/min</strong></td></tr>`;

    $$('#rs-table thead th.sortable').forEach((th) => {
      th.classList.remove('sort-asc', 'sort-desc');
      if (th.getAttribute('data-sort') === rsState.sortKey) th.classList.add(rsState.sortDir > 0 ? 'sort-asc' : 'sort-desc');
    });
    animateBars($('#rs-table'));
  }

  function renderRecipeFilterChips() {
    const counts = new Map();
    R.recipes.forEach((r) => counts.set(r.machineCls, (counts.get(r.machineCls) || 0) + 1));
    const machines = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
    const opts = [{ key: 'all', label: 'Toutes' }].concat(machines.map(([cls]) => {
      const r = R.recipes.find((x) => x.machineCls === cls);
      return { key: cls, label: r ? r.machineName : cls };
    }));
    $('#rc-filter').innerHTML = opts.map((o) =>
      `<button class="chip ${rcState.machine === o.key ? 'is-active' : ''}" data-machine="${esc(o.key)}">${esc(o.label)}</button>`
    ).join('');
    $$('#rc-filter .chip').forEach((b) => b.addEventListener('click', () => {
      rcState.machine = b.getAttribute('data-machine');
      renderRecipeFilterChips();
      renderRecipeTable();
    }));
  }

  function renderRecipeTable() {
    const q = rcState.search.trim().toLowerCase();
    const rows = R.recipes.filter((r) => {
      if (rcState.machine !== 'all' && r.machineCls !== rcState.machine) return false;
      if (q && !(r.recipeName.toLowerCase().includes(q) || r.machineName.toLowerCase().includes(q) || r.machineCls.toLowerCase().includes(q))) return false;
      return true;
    });
    const tbody = $('#rc-tbody');
    if (!rows.length) {
      tbody.innerHTML = '<tr><td colspan="6" class="empty-row">Aucune recette active ne correspond à ce filtre.</td></tr>';
      return;
    }
    const io = (items) => `<div class="io-list">${items.map((it) =>
      `<span class="io-chip">${icon(it.icon, '')}<span>${esc(it.name)}</span><b>${fmt(it.amount, 1)}</b><small>${esc(it.unit)}</small></span>`
    ).join('')}</div>`;
    tbody.innerHTML = rows.map((r) => {
      const recIcon = r.outputs && r.outputs.length ? r.outputs[0].icon : null;
      return `<tr>` +
        `<td><div class="cell-main">${icon(recIcon)}<div><span class="cell-name">${esc(r.recipeName)}</span><span class="cell-sub">${esc(r.recipeKey)}</span></div></div></td>` +
        `<td><div class="cell-main">${icon(r.machineIcon)}<div><span class="cell-name">${esc(r.machineName)}</span></div></div></td>` +
        `<td class="num">${esc(r.count)}</td>` +
        `<td class="num"><span class="cell-num-main">${fmt(r.cyclesPerMin, 1)}</span><span class="cell-num-sub">horloge moy. ×${fmt(r.avgPotential, 2)}${r.boostCount ? ` · ${esc(r.boostCount)} boostés` : ''}</span></td>` +
        `<td>${io(r.inputs)}</td>` +
        `<td>${io(r.outputs)}</td>` +
        `</tr>`;
    }).join('');
  }

  /* ========================================================================
     CARTE INTERACTIVE
     ======================================================================== */
  const MapView = (function () {
    const IMG_W = 2572, IMG_H = 2044;
    const EXT = M.extent; // xmin, xmax, ymin, ymax
    const [XMIN, XMAX, YMIN, YMAX] = EXT;
    const TAU = Math.PI * 2;

    const TILE_CELL = 256;
    const BUCKET_STEP = 1.28;
    const TILE_MAX_DEVICE_PX = 768;
    const MAX_TILE_BYTES = 170 * 1024 * 1024;
    const tileCache = new Map();
    let tileCacheBytes = 0;

    const COLORS = {
      foundation: '#93a7c2', walls: '#7288a5', decor: '#b6a8ff',
      logistics: '#38bdf8', power: '#ffd166', transport: '#2de2e6',
      machineActive: '#ffa42e', machineIdle: '#c77a25', generator: '#ff4d8d', storage: '#c084fc', highlight: '#ffd166'
    };
    const LINE_STYLES = {
      belts: { color: '#ffb347', alpha: 0.46, width: 1.0, label: 'Tapis convoyeurs' },
      pipes: { color: '#42b6ff', alpha: 0.55, width: 1.0, label: 'Tuyaux' },
      rails: { color: '#2ee6a6', alpha: 0.9, width: 1.2, label: 'Rails' },
      hypertubes: { color: '#ff6ad5', alpha: 0.9, width: 1.3, label: 'Hyper-tubes' },
      wires: { color: '#ffd166', alpha: 0.28, width: 0.8, label: 'Câbles électriques' }
    };
    const LAYER_DEFS = [
      { group: 'Constructions', key: 'machines', label: 'Machines', color: COLORS.machineActive, default: true },
      { group: 'Constructions', key: 'generators', label: 'Générateurs & batteries', color: COLORS.generator, default: true },
      { group: 'Constructions', key: 'power', label: 'Poteaux & interrupteurs', color: COLORS.power, default: true },
      { group: 'Constructions', key: 'logistics', label: 'Logistique', color: COLORS.logistics, default: true },
      { group: 'Constructions', key: 'transport', label: 'Transport', color: COLORS.transport, default: true },
      { group: 'Constructions', key: 'foundations', label: 'Fondations', color: COLORS.foundation, default: true },
      { group: 'Constructions', key: 'walls', label: 'Murs & toits', color: COLORS.walls, default: true },
      { group: 'Constructions', key: 'decor', label: 'Décor, panneaux & éclairage', color: COLORS.decor, default: false },
      { group: 'Réseaux (tracés)', key: 'line:belts', label: 'Tapis convoyeurs', color: LINE_STYLES.belts.color, default: false, line: true },
      { group: 'Réseaux (tracés)', key: 'line:pipes', label: 'Tuyaux', color: LINE_STYLES.pipes.color, default: false, line: true },
      { group: 'Réseaux (tracés)', key: 'line:rails', label: 'Rails', color: LINE_STYLES.rails.color, default: false, line: true },
      { group: 'Réseaux (tracés)', key: 'line:hypertubes', label: 'Hyper-tubes', color: LINE_STYLES.hypertubes.color, default: false, line: true },
      { group: 'Réseaux (tracés)', key: 'line:wires', label: 'Câbles électriques', color: LINE_STYLES.wires.color, default: false, line: true }
    ];

    let canvas, ctx, stage, tooltip, W = 0, H = 0, dpr = 1, fitScale = 1;
    let img = null, imgLoaded = false;
    let ready = false, raf = 0, viewInit = false;
    const view = { zoom: 1, cx: IMG_W / 2, cy: IMG_H / 2 };
    const visible = {};
    const layers = {};
    const lines = {};
    const infos = M.infos;
    let infoPos = [];
    let buildBounds = [0, 0, IMG_W, IMG_H];
    let richPts = [], grid = new Map(), gridCell = 36;
    const state = { hovered: null, selected: null, highlight: null, dragging: false, moved: false, lastX: 0, lastY: 0 };
    // Sélection d'une zone pour la vue 3D (rectangle tracé sur la carte)
    const sel3d = { active: false, x0: 0, y0: 0, x1: 0, y1: 0, rect: null };
    let overlayPts = null; // { added:[[x,y]...], removed:[[x,y]...], lines:[[x1,y1,x2,y2,color]...], label }
    // Trains en mouvement : chaque train suit les rails d'une gare de son horaire à la suivante.
    const trainsAnim = { on: false, graph: null, list: [], raf: 0, last: 0, speed: 28 };

    function buildRailGraph() {
      const nodes = [], adj = [], idx = new Map();
      const key = (x, y) => Math.round(x / 2) * 2 + ',' + Math.round(y / 2) * 2;
      const node = (x, y) => { const k = key(x, y); let i = idx.get(k); if (i == null) { i = nodes.length; idx.set(k, i); nodes.push([x, y]); adj.push([]); } return i; };
      for (const pl of M.lines.rails.paths) {
        for (let i = 0; i + 3 < pl.length; i += 2) {
          const a = node(pl[i], pl[i + 1]), b = node(pl[i + 2], pl[i + 3]);
          if (a === b) continue;
          const d = Math.hypot(pl[i + 2] - pl[i], pl[i + 3] - pl[i + 1]);
          adj[a].push([b, d]); adj[b].push([a, d]);
        }
      }
      // les tronçons de rail posés bout à bout peuvent laisser un petit vide : on relie les extrémités proches
      for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
          const d = Math.hypot(nodes[i][0] - nodes[j][0], nodes[i][1] - nodes[j][1]);
          if (d < 9 && !adj[i].some((e) => e[0] === j)) { adj[i].push([j, d]); adj[j].push([i, d]); }
        }
      }
      const nearest = (x, y) => { let best = 0, bd = Infinity; for (let i = 0; i < nodes.length; i++) { const d = (nodes[i][0] - x) ** 2 + (nodes[i][1] - y) ** 2; if (d < bd) { bd = d; best = i; } } return best; };
      const path = (x0, y0, x1, y1) => {
        const src = nearest(x0, y0), dst = nearest(x1, y1);
        const dist = new Float64Array(nodes.length).fill(Infinity), prev = new Int32Array(nodes.length).fill(-1), done = new Uint8Array(nodes.length);
        dist[src] = 0;
        for (;;) {
          let u = -1, best = Infinity;
          for (let i = 0; i < nodes.length; i++) if (!done[i] && dist[i] < best) { best = dist[i]; u = i; }
          if (u < 0 || u === dst) break;
          done[u] = 1;
          for (const [v, w] of adj[u]) if (dist[u] + w < dist[v]) { dist[v] = dist[u] + w; prev[v] = u; }
        }
        if (prev[dst] < 0 && src !== dst) return null;
        const out = []; let c = dst; while (c >= 0) { out.push(nodes[c]); c = prev[c]; if (c === src) { out.push(nodes[src]); break; } }
        return out.reverse();
      };
      return { nodes, nearest, path };
    }
    function trainsInit() {
      if (!trainsAnim.graph) trainsAnim.graph = buildRailGraph();
      const g = trainsAnim.graph;
      const list = [];
      ((window.DASHBOARD_DATA.logistics || {}).lines || []).forEach((l, li) => {
        const stops = (l.positions || []).filter(Boolean);
        (l.trains_pos || []).forEach((p, k) => {
          const t = { line: li, label: 'T' + (li + 1) + (k ? '.' + (k + 1) : ''), x: p[0], y: p[1], stops, si: 0, path: null, d: 0, total: 0 };
          let best = 0, bd = Infinity;
          stops.forEach((s, i) => { const dd = (s[0] - p[0]) ** 2 + (s[1] - p[1]) ** 2; if (dd < bd) { bd = dd; best = i; } });
          t.si = best;
          trainsNext(t);
          list.push(t);
        });
      });
      trainsAnim.list = list;
      return list.length;
    }
    function trainsNext(t) {
      if (!t.stops.length) { t.path = null; return; }
      const n = t.stops.length;
      t.si = (t.si + 1) % Math.max(1, n);
      const s = t.stops[t.si];
      let pts = trainsAnim.graph.path(t.x, t.y, s[0], s[1]);
      if (!pts) pts = [[t.x, t.y], [s[0], s[1]]];
      if (pts.length === 1) pts = [pts[0], pts[0]];
      t.path = pts; t.d = 0; t.total = 0;
      for (let i = 0; i + 1 < pts.length; i++) t.total += Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
    }
    function trainsPoint(t) {
      const pts = t.path; let rest = t.d;
      for (let i = 0; i + 1 < pts.length; i++) {
        const a = pts[i], b = pts[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (rest <= L || i + 2 === pts.length) { const k = L ? Math.min(1, rest / L) : 0; return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, Math.atan2(b[1] - a[1], b[0] - a[0])]; }
        rest -= L;
      }
      const e = pts[pts.length - 1]; return [e[0], e[1], 0];
    }
    function trainsTick(now) {
      trainsAnim.raf = 0;
      if (!trainsAnim.on) return;
      const dt = trainsAnim.last ? Math.min(0.1, (now - trainsAnim.last) / 1000) : 0;
      trainsAnim.last = now;
      for (const t of trainsAnim.list) {
        if (!t.path) continue;
        t.d += trainsAnim.speed * dt;
        if (t.d >= t.total) { const e = t.path[t.path.length - 1]; t.x = e[0]; t.y = e[1]; trainsNext(t); }
      }
      scheduleDraw();
      trainsAnim.raf = requestAnimationFrame(trainsTick);
    }
    function toggleTrains(on) {
      trainsAnim.on = on == null ? !trainsAnim.on : on;
      $('#map-trains').classList.toggle('is-active', trainsAnim.on);
      if (trainsAnim.on) {
        const n = trainsInit();
        setFilterInfo(`<span>Trains en mouvement : <strong>${n}</strong> train${n > 1 ? 's' : ''} sur les rails, gare après gare selon leurs horaires</span><button type="button">Effacer</button>`);
        if (!trainsAnim.raf) trainsAnim.raf = requestAnimationFrame(trainsTick);
      } else {
        if (trainsAnim.raf) cancelAnimationFrame(trainsAnim.raf);
        trainsAnim.raf = 0;
        if (overlayPts) setOverlay(overlayPts); else { state.highlight = null; clearFilter(); }
      }
      scheduleDraw(); updateStatus();
    }
    function drawTrains(s, ox, oy) {
      for (const t of trainsAnim.list) {
        if (!t.path) continue;
        const [x, y, ang] = trainsPoint(t);
        const q = project(x, y);
        const sx = q[0] * s + ox, sy = q[1] * s + oy;
        if (sx < -40 || sy < -40 || sx > W + 40 || sy > H + 40) continue;
        ctx.save();
        ctx.translate(sx, sy);
        ctx.rotate(-ang);
        const L = 22, w = 9;
        ctx.shadowColor = 'rgba(255,179,71,.9)'; ctx.shadowBlur = 10;
        ctx.fillStyle = '#2b333c'; ctx.fillRect(-L - 16, -w / 2 - 1, 18, w + 2);
        ctx.fillStyle = '#ffb347'; ctx.fillRect(-L, -w / 2, L, w);
        ctx.shadowBlur = 0;
        ctx.fillStyle = '#1a1208'; ctx.fillRect(-L + 3, -w / 2 + 2, 5, w - 4);
        ctx.restore();
        ctx.font = 'bold 10px "Segoe UI", Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillStyle = '#0b1118'; ctx.fillText(t.label, sx + 1, sy + 15);
        ctx.fillStyle = '#ffe3b3'; ctx.fillText(t.label, sx, sy + 14);
      }
    }

    function setSelect3d(on) {
      if (on && !window.Factory3D) return;
      sel3d.active = on;
      $('#map-select-3d').classList.toggle('is-active', on);
      $('#map-hint').textContent = on
        ? 'Tracez un rectangle autour de l\'usine à visualiser en 3D · Échap pour annuler'
        : 'Molette : zoom · Glisser : déplacer · Survol : détails · Clic : épingler';
      canvas.classList.toggle('is-selecting', on);
      if (!on && sel3d.rect) { sel3d.rect.remove(); sel3d.rect = null; }
    }
    function screenToWorld(mx, my) {
      const { s, ox, oy } = origin();
      return unproject((mx - ox) / s, (my - oy) / s);
    }
    function updateSelectRect(mx, my) {
      if (!sel3d.rect) {
        sel3d.rect = document.createElement('div');
        sel3d.rect.className = 'map-rect';
        stage.appendChild(sel3d.rect);
      }
      const x = Math.min(sel3d.x0, mx), y = Math.min(sel3d.y0, my);
      const w = Math.abs(mx - sel3d.x0), h = Math.abs(my - sel3d.y0);
      Object.assign(sel3d.rect.style, { left: x + 'px', top: y + 'px', width: w + 'px', height: h + 'px' });
    }
    function open3dSelection() {
      const [ax, ay] = screenToWorld(sel3d.x0, sel3d.y0);
      const [bx, by] = screenToWorld(sel3d.x1, sel3d.y1);
      const bbox = [Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by)];
      setSelect3d(false);
      if (bbox[2] - bbox[0] < 2 || bbox[3] - bbox[1] < 2) return;
      hideTooltip(); state.hovered = null;
      window.Factory3D.open({ name: 'Zone sélectionnée', bbox, margin: 6 });
    }

    function project(x, y) {
      return [((x - XMIN) / (XMAX - XMIN)) * IMG_W, ((YMAX - y) / (YMAX - YMIN)) * IMG_H];
    }
    function unproject(ix, iy) {
      return [XMIN + (ix / IMG_W) * (XMAX - XMIN), YMAX - (iy / IMG_H) * (YMAX - YMIN)];
    }

    function prepare() {
      // 1) couches de points -> coordonnées image précalculées
      ['foundations', 'walls', 'decor'].forEach((name) => {
        const src = M.layers[name].coords, n = src.length / 2;
        const xy = new Float32Array(n * 2);
        for (let i = 0; i < n; i++) {
          const x = src[i * 2], y = src[i * 2 + 1];
          xy[i * 2] = ((x - XMIN) / (XMAX - XMIN)) * IMG_W;
          xy[i * 2 + 1] = ((YMAX - y) / (YMAX - YMIN)) * IMG_H;
        }
        layers[name] = { xy, n };
      });
      ['power', 'logistics', 'transport'].forEach((name) => {
        const src = M.layers[name].points, n = src.length / 3;
        const xy = new Float32Array(n * 2), cls = new Uint16Array(n);
        for (let i = 0; i < n; i++) {
          const x = src[i * 3], y = src[i * 3 + 1];
          xy[i * 2] = ((x - XMIN) / (XMAX - XMIN)) * IMG_W;
          xy[i * 2 + 1] = ((YMAX - y) / (YMAX - YMIN)) * IMG_H;
          cls[i] = src[i * 3 + 2];
        }
        layers[name] = { xy, cls, n, classes: M.layers[name].classes || [] };
      });
      ['machines', 'generators'].forEach((name) => {
        const src = M.layers[name].points, n = src.length / 3;
        const xy = new Float32Array(n * 2), idx = new Uint32Array(n);
        for (let i = 0; i < n; i++) {
          const x = src[i * 3], y = src[i * 3 + 1], info = src[i * 3 + 2];
          const ix = ((x - XMIN) / (XMAX - XMIN)) * IMG_W, iy = ((YMAX - y) / (YMAX - YMIN)) * IMG_H;
          xy[i * 2] = ix; xy[i * 2 + 1] = iy; idx[i] = info;
          infoPos[info] = [ix, iy];
          richPts.push({ ix, iy, info, layer: name });
        }
        layers[name] = { xy, idx, n };
      });

      // 2) grille spatiale pour le survol des machines / générateurs
      richPts.forEach((p, i) => {
        const k = Math.floor(p.ix / gridCell) + ',' + Math.floor(p.iy / gridCell);
        if (!grid.has(k)) grid.set(k, []);
        grid.get(k).push(i);
      });

      // 2 bis) index spatial par cellule de 256 px d'image pour le rendu en tuiles
      Object.keys(layers).forEach((name) => {
        const L = layers[name];
        const cells = new Map();
        const xy = L.xy;
        for (let i = 0; i < L.n; i++) {
          const key = Math.floor(xy[i * 2] / TILE_CELL) + ',' + Math.floor(xy[i * 2 + 1] / TILE_CELL);
          let arr = cells.get(key);
          if (!arr) { arr = []; cells.set(key, arr); }
          arr.push(i);
        }
        L.cells = cells;
      });

      // 3) cadrage initial sur l'emprise des constructions
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      Object.keys(layers).forEach((name) => {
        const xy = layers[name].xy;
        for (let i = 0; i < xy.length; i += 2) {
          const ix = xy[i], iy = xy[i + 1];
          if (ix < x0) x0 = ix; if (ix > x1) x1 = ix;
          if (iy < y0) y0 = iy; if (iy > y1) y1 = iy;
        }
      });
      buildBounds = [x0, y0, x1, y1];

      // 4) tracés (tapis, tuyaux, rails, hyper-tubes, câbles)
      Object.keys(M.lines).forEach((name) => {
        const paths = M.lines[name].paths.map((flat) => {
          const pts = new Float32Array(flat.length);
          let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
          for (let i = 0; i < flat.length; i += 2) {
            const ix = ((flat[i] - XMIN) / (XMAX - XMIN)) * IMG_W;
            const iy = ((YMAX - flat[i + 1]) / (YMAX - YMIN)) * IMG_H;
            pts[i] = ix; pts[i + 1] = iy;
            if (ix < bx0) bx0 = ix; if (ix > bx1) bx1 = ix;
            if (iy < by0) by0 = iy; if (iy > by1) by1 = iy;
          }
          return { pts, bx0, by0, bx1, by1 };
        });
        lines[name] = { paths, count: M.lines[name].count };
      });

      LAYER_DEFS.forEach((d) => { visible[d.key] = d.default; });
    }

    function init() {
      if (ready) return;
      ready = true;
      canvas = $('#map-canvas');
      stage = $('#map-stage');
      tooltip = $('#map-tooltip');
      ctx = canvas.getContext('2d', { alpha: false });
      prepare();
      renderMapSidebar();
      renderMapClusters();
      clearSelection();
      bindEvents();

      img = new Image();
      img.onload = () => { imgLoaded = true; scheduleDraw(); };
      img.src = M.image;

      if (window.ResizeObserver) {
        new ResizeObserver(() => { if (ready) { measure(); scheduleDraw(); } }).observe(stage);
      } else {
        window.addEventListener('resize', () => { measure(); scheduleDraw(); });
      }
      measure();
      fitBuildings();
      updateMapSubtitle();
      updateStatus();
      scheduleDraw();
    }

    function measure() {
      const r = stage.getBoundingClientRect();
      W = Math.max(240, Math.round(r.width));
      H = Math.max(260, Math.round(r.height));
      const oldDpr = dpr, oldFit = fitScale;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      fitScale = Math.min(W / IMG_W, H / IMG_H) * 0.985;
      if (fitScale !== oldFit || dpr !== oldDpr) clearTileCache();
    }

    function scale() { return fitScale * view.zoom; }
    function origin() {
      const s = scale();
      return { s, ox: W / 2 - view.cx * s, oy: H / 2 - view.cy * s };
    }

    function fitImageBounds(ix0, iy0, ix1, iy1, pad, minZoom) {
      pad = pad == null ? 0.055 : pad;
      const bw = Math.max(1, ix1 - ix0), bh = Math.max(1, iy1 - iy0);
      const s = Math.min((W * (1 - 2 * pad)) / bw, (H * (1 - 2 * pad)) / bh);
      view.zoom = Math.max(minZoom == null ? 1 : minZoom, Math.min(14, s / fitScale));
      view.cx = (ix0 + ix1) / 2;
      view.cy = (iy0 + iy1) / 2;
    }
    function fitBuildings() {
      if (!buildBounds) return;
      fitImageBounds(buildBounds[0], buildBounds[1], buildBounds[2], buildBounds[3], 0.055, 1);
      viewInit = true;
    }
    function fitWorld() { view.zoom = 1; view.cx = IMG_W / 2; view.cy = IMG_H / 2; }

    function zoomAt(mx, my, newZoom) {
      newZoom = Math.max(1, Math.min(14, newZoom));
      const sOld = scale();
      const ix = (mx - W / 2) / sOld + view.cx;
      const iy = (my - H / 2) / sOld + view.cy;
      const sNew = fitScale * newZoom;
      view.zoom = newZoom;
      view.cx = ix - (mx - W / 2) / sNew;
      view.cy = iy - (my - H / 2) / sNew;
      clampCenter();
    }
    function clampCenter() {
      const s = scale();
      const halfW = W / (2 * s), halfH = H / (2 * s);
      const marginX = Math.min(IMG_W * 0.12, halfW * 0.6), marginY = Math.min(IMG_H * 0.12, halfH * 0.6);
      view.cx = Math.max(-marginX + halfW, Math.min(IMG_W + marginX - halfW, view.cx));
      view.cy = Math.max(-marginY + halfH, Math.min(IMG_H + marginY - halfH, view.cy));
    }

    function scheduleDraw() {
      if (!ready || raf) return;
      raf = requestAnimationFrame(() => { raf = 0; draw(); });
    }

    /* ---- Rendu optimisé : tuiles statiques en cache + surcouches dynamiques ---- */
    function clearTileCache() {
      tileCache.clear();
      tileCacheBytes = 0;
    }

    function bucketFor(z) {
      return Math.max(0, Math.round(Math.log(Math.max(1, z)) / Math.log(BUCKET_STEP)));
    }

    function tileSpanFor(bs) {
      // bs = pixels CSS par pixel d'image au niveau de zoom du palier
      let span = 256;
      while (span > 16 && span * bs * dpr > TILE_MAX_DEVICE_PX) span /= 2;
      return Math.max(16, span);
    }

    function forPointsInBox(L, x0, y0, x1, y1, margin, fn) {
      const c0x = Math.floor((x0 - margin) / TILE_CELL), c1x = Math.floor((x1 + margin) / TILE_CELL);
      const c0y = Math.floor((y0 - margin) / TILE_CELL), c1y = Math.floor((y1 + margin) / TILE_CELL);
      const xy = L.xy;
      for (let cy = c0y; cy <= c1y; cy++) {
        for (let cx = c0x; cx <= c1x; cx++) {
          const arr = L.cells.get(cx + ',' + cy);
          if (!arr) continue;
          for (let k = 0; k < arr.length; k++) {
            const i = arr[k], ix = xy[i * 2], iy = xy[i * 2 + 1];
            if (ix < x0 - margin || ix > x1 + margin || iy < y0 - margin || iy > y1 + margin) continue;
            fn(i, ix, iy);
          }
        }
      }
    }

    function renderTile(bucket, tx, ty) {
      const zb = Math.pow(BUCKET_STEP, bucket);
      const bs = fitScale * zb;                  // pixels CSS par pixel d'image (palier)
      const span = tileSpanFor(bs);
      const ts = Math.max(32, Math.ceil(span * bs * dpr));
      const tc = document.createElement('canvas');
      tc.width = ts; tc.height = ts;
      const t = tc.getContext('2d');
      const x0 = tx * span, y0 = ty * span, x1 = x0 + span, y1 = y0 + span;
      const k = ts / span;                       // pixels device par pixel d'image
      t.setTransform(k, 0, 0, k, -x0 * k, -y0 * k);
      t.save();
      t.beginPath(); t.rect(x0, y0, span, span); t.clip();
      const px = (css) => css / bs;              // taille écran CSS -> unité image

      const dense = (name, color, sizeCss, alpha) => {
        const L = layers[name]; if (!L || !L.n) return;
        const sz = px(sizeCss), hs = sz / 2, m = sz + 1 / bs;
        t.fillStyle = color; t.globalAlpha = alpha;
        forPointsInBox(L, x0, y0, x1, y1, m, (i, ix, iy) => { t.fillRect(ix - hs, iy - hs, sz, sz); });
        t.globalAlpha = 1;
      };
      if (visible.foundations) dense('foundations', COLORS.foundation, zb >= 3 ? 1.8 : 1.25, 0.34);
      if (visible.walls) dense('walls', COLORS.walls, zb >= 3 ? 1.8 : 1.3, 0.58);
      if (visible.decor) dense('decor', COLORS.decor, 1.2, 0.34);

      // Tracés (tapis, tuyaux, rails, hyper-tubes, câbles)
      Object.keys(LINE_STYLES).forEach((name) => {
        if (!visible['line:' + name]) return;
        const L = lines[name]; if (!L || !L.paths.length) return;
        const st = LINE_STYLES[name];
        const margin = px(4);
        t.beginPath();
        let any = false;
        for (let i = 0; i < L.paths.length; i++) {
          const p = L.paths[i];
          if (p.bx1 < x0 - margin || p.bx0 > x1 + margin || p.by1 < y0 - margin || p.by0 > y1 + margin) continue;
          const pts = p.pts;
          t.moveTo(pts[0], pts[1]);
          for (let j = 2; j < pts.length; j += 2) t.lineTo(pts[j], pts[j + 1]);
          any = true;
        }
        if (any) {
          t.strokeStyle = st.color;
          t.globalAlpha = st.alpha;
          t.lineWidth = px(st.width * Math.min(1.8, Math.max(0.8, Math.sqrt(zb) * 0.75)));
          t.lineJoin = 'round'; t.lineCap = 'round';
          t.stroke();
        }
      });
      t.globalAlpha = 1;

      const trips = (name, color, sizeCss, alpha) => {
        const L = layers[name]; if (!L || !L.n) return;
        const sz = px(sizeCss), hs = sz / 2, m = sz + 1 / bs;
        t.fillStyle = color; t.globalAlpha = alpha;
        forPointsInBox(L, x0, y0, x1, y1, m, (i, ix, iy) => { t.fillRect(ix - hs, iy - hs, sz, sz); });
        t.globalAlpha = 1;
      };
      if (visible.logistics) trips('logistics', COLORS.logistics, 1.45, 0.62);
      if (visible.power) trips('power', COLORS.power, 1.9, 0.95);
      if (visible.transport) trips('transport', COLORS.transport, 2.3, 1.0);

      const rich = (layerName) => {
        const L = layers[layerName]; if (!L || !L.n) return;
        const isGen = layerName === 'generators';
        const sf = Math.min(1.75, 0.92 + Math.sqrt(zb) * 0.16);
        const m = px(12 * sf + 2);
        forPointsInBox(L, x0, y0, x1, y1, m, (i, ix, iy) => {
          const info = infos[L.idx[i]];
          let r, alpha, color;
          if (info.type === 'storage') { r = 3.1 * sf; alpha = 0.95; color = COLORS.storage; }
          else if (isGen || info.type === 'generator') {
            if (info.active) { r = 4.1 * sf; alpha = 1; color = COLORS.generator; }
            else { r = 2.7 * sf; alpha = 0.38; color = '#b85b7e'; }
          } else {
            if (info.active === true) { r = 3.5 * sf; alpha = 1; color = COLORS.machineActive; }
            else if (info.active === false) { r = 2.5 * sf; alpha = 0.5; color = COLORS.machineIdle; }
            else { r = 2.6 * sf; alpha = 0.72; color = '#c6a15a'; }
          }
          const ri = px(r);
          if ((info.active === true || info.type === 'storage') && zb >= 1.15) {
            t.globalAlpha = 0.13; t.fillStyle = color;
            t.beginPath(); t.arc(ix, iy, ri * 2.3, 0, TAU); t.fill();
          }
          t.globalAlpha = alpha; t.fillStyle = color;
          t.beginPath(); t.arc(ix, iy, ri, 0, TAU); t.fill();
          if (alpha > 0.7 && zb >= 1.4) {
            t.globalAlpha = 0.85; t.strokeStyle = 'rgba(7, 12, 18, 0.85)'; t.lineWidth = px(1);
            t.stroke();
          }
        });
        t.globalAlpha = 1;
      };
      if (visible.generators) rich('generators');
      if (visible.machines) rich('machines');

      t.restore();
      return { canvas: tc, bytes: ts * ts * 4 };
    }

    function getTile(bucket, tx, ty) {
      const key = bucket + ':' + tx + ':' + ty;
      let tile = tileCache.get(key);
      if (tile) return tile;
      tile = renderTile(bucket, tx, ty);
      tileCache.set(key, tile);
      tileCacheBytes += tile.bytes;
      while (tileCacheBytes > MAX_TILE_BYTES && tileCache.size > 1) {
        const oldestKey = tileCache.keys().next().value;
        const old = tileCache.get(oldestKey);
        tileCache.delete(oldestKey);
        tileCacheBytes -= old.bytes;
      }
      return tile;
    }

    function draw() {
      if (!ctx || !W || !H) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = '#071019';
      ctx.fillRect(0, 0, W, H);

      const { s, ox, oy } = origin();
      if (imgLoaded && img) {
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'medium';
        ctx.globalAlpha = 0.86;
        ctx.drawImage(img, ox, oy, IMG_W * s, IMG_H * s);
        ctx.globalAlpha = 1;
        // voile sombre pour faire ressortir les constructions
        ctx.fillStyle = 'rgba(6, 11, 17, 0.20)';
        ctx.fillRect(0, 0, W, H);
      }

      const ix0 = (0 - ox) / s, ix1 = (W - ox) / s, iy0 = (0 - oy) / s, iy1 = (H - oy) / s;

      // --- assemblage des tuiles statiques (cache LRU par palier de zoom) ---
      const bucket = bucketFor(view.zoom);
      const zb = Math.pow(BUCKET_STEP, bucket);
      const bs = fitScale * zb;
      const span = tileSpanFor(bs);
      const tx0 = Math.floor(ix0 / span), tx1 = Math.floor(ix1 / span);
      const ty0 = Math.floor(iy0 / span), ty1 = Math.floor(iy1 / span);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'low';
      const dw = span * s, dh = span * s;
      for (let ty = ty0; ty <= ty1; ty++) {
        for (let tx = tx0; tx <= tx1; tx++) {
          if (tx < 0 || ty < 0 || tx * span >= IMG_W || ty * span >= IMG_H) continue;
          const tile = getTile(bucket, tx, ty);
          ctx.drawImage(tile.canvas, tx * span * s + ox, ty * span * s + oy, dw, dh);
        }
      }

      // --- surcouches dynamiques (filtre, survol, sélection) ---
      const hasHL = !!(state.highlight && state.highlight.set && state.highlight.set.size);
      const sizeFactor = Math.min(1.75, 0.92 + Math.sqrt(view.zoom) * 0.16);
      if (hasHL) drawHighlight(s, ox, oy, ix0, iy0, ix1, iy1, sizeFactor);
      if (state.hovered != null) drawRing(state.hovered, s, ox, oy, false);
      if (state.selected != null) drawRing(state.selected, s, ox, oy, true);
      if (overlayPts) drawOverlay(s, ox, oy, ix0, iy0, ix1, iy1);
      if (trainsAnim.on && !overlayPts && !(state.highlight && state.highlight.set && state.highlight.set.size)) drawTrains(s, ox, oy);
      else if (trainsAnim.on) drawTrains(s, ox, oy);
    }

    function drawOverlay(s, ox, oy, ix0, iy0, ix1, iy1) {
      const ov = overlayPts;
      ctx.save();
      ctx.setLineDash([8, 6]);
      ctx.lineWidth = 2.4;
      for (const l of (ov.lines || [])) {
        const a = project(l[0], l[1]), b = project(l[2], l[3]);
        ctx.strokeStyle = l[4] || '#ffb347'; ctx.shadowColor = l[4] || '#ffb347'; ctx.shadowBlur = 8;
        ctx.beginPath(); ctx.moveTo(a[0] * s + ox, a[1] * s + oy); ctx.lineTo(b[0] * s + ox, b[1] * s + oy); ctx.stroke();
      }
      ctx.setLineDash([]);
      const dot = (pts, fill, stroke) => {
        for (const p of pts) {
          const q = project(p[0], p[1]);
          const px = q[0] * s + ox, py = q[1] * s + oy;
          if (px < -10 || py < -10 || px > W + 10 || py > H + 10) continue;
          ctx.fillStyle = fill; ctx.strokeStyle = stroke; ctx.lineWidth = 1.2;
          ctx.beginPath(); ctx.rect(px - 3.2, py - 3.2, 6.4, 6.4); ctx.fill(); ctx.stroke();
        }
      };
      ctx.shadowBlur = 10;
      dot(ov.removed || [], '#ff5a4a', '#ffd6d0'); ctx.shadowColor = '#ff5a4a';
      dot(ov.added || [], '#3ddc84', '#d9ffe9'); ctx.shadowColor = '#3ddc84';
      ctx.restore();
    }
    function setOverlay(ov) {
      overlayPts = ov || null;
      const el = $('#map-filter-info');
      if (!ov) { el.hidden = true; el.innerHTML = ''; }
      else {
        el.hidden = false;
        el.innerHTML = `<span>${esc(ov.label)} · <i style="display:inline-block;width:9px;height:9px;background:#3ddc84;margin:0 4px 0 6px"></i>ajouté <i style="display:inline-block;width:9px;height:9px;background:#ff5a4a;margin:0 4px 0 8px"></i>retiré</span><button type="button">Effacer</button>`;
        const b = $('button', el); if (b) b.addEventListener('click', () => setOverlay(null));
      }
      scheduleDraw();
    }
    function fitWorld(pts) {
      if (!pts || !pts.length) return;
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const p of pts) { if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0]; if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1]; }
      const [a, b] = project(x0, y1), [c, d] = project(x1, y0);
      fitImageBounds(a, b, c, d, 0.2, 1);
      scheduleDraw(); updateStatus();
    }

    function drawDense(name, color, size, alpha, s, ox, oy, ix0, iy0, ix1, iy1) {
      const L = layers[name]; if (!L || !L.n) return;
      const xy = L.xy;
      ctx.fillStyle = color;
      ctx.globalAlpha = alpha;
      const hs = size / 2;
      for (let i = 0, n = L.n; i < n; i++) {
        const ix = xy[i * 2], iy = xy[i * 2 + 1];
        if (ix < ix0 - 8 || ix > ix1 + 8 || iy < iy0 - 8 || iy > iy1 + 8) continue;
        ctx.fillRect(ix * s + ox - hs, iy * s + oy - hs, size, size);
      }
      ctx.globalAlpha = 1;
    }

    function drawTriplets(name, color, size, alpha, s, ox, oy, ix0, iy0, ix1, iy1) {
      const L = layers[name]; if (!L || !L.n) return;
      const xy = L.xy;
      ctx.fillStyle = color;
      ctx.globalAlpha = alpha;
      const hs = size / 2;
      for (let i = 0, n = L.n; i < n; i++) {
        const ix = xy[i * 2], iy = xy[i * 2 + 1];
        if (ix < ix0 - 8 || ix > ix1 + 8 || iy < iy0 - 8 || iy > iy1 + 8) continue;
        ctx.fillRect(ix * s + ox - hs, iy * s + oy - hs, size, size);
      }
      ctx.globalAlpha = 1;
    }

    function drawLines(s, ox, oy, ix0, iy0, ix1, iy1, dim) {
      Object.keys(LINE_STYLES).forEach((name) => {
        if (!visible['line:' + name]) return;
        const L = lines[name]; if (!L || !L.paths.length) return;
        const st = LINE_STYLES[name];
        ctx.beginPath();
        for (let k = 0; k < L.paths.length; k++) {
          const p = L.paths[k];
          if (p.bx1 < ix0 || p.bx0 > ix1 || p.by1 < iy0 || p.by0 > iy1) continue;
          const pts = p.pts;
          ctx.moveTo(pts[0] * s + ox, pts[1] * s + oy);
          for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i] * s + ox, pts[i + 1] * s + oy);
        }
        ctx.strokeStyle = st.color;
        ctx.globalAlpha = st.alpha * (dim < 1 ? 0.45 : 1);
        ctx.lineWidth = st.width * Math.min(1.8, Math.max(0.8, Math.sqrt(view.zoom) * 0.75));
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.stroke();
      });
      ctx.globalAlpha = 1;
    }

    function drawRich(layerName, s, ox, oy, ix0, iy0, ix1, iy1, sf, dim) {
      const L = layers[layerName]; if (!L || !L.n) return;
      const xy = L.xy, idx = L.idx, isGen = layerName === 'generators';
      for (let i = 0, n = L.n; i < n; i++) {
        const ix = xy[i * 2], iy = xy[i * 2 + 1];
        if (ix < ix0 - 12 || ix > ix1 + 12 || iy < iy0 - 12 || iy > iy1 + 12) continue;
        const info = infos[idx[i]];
        const sx = ix * s + ox, sy = iy * s + oy;
        let r, alpha, color;
        if (info.type === 'storage') {
          r = 3.1 * sf; alpha = 0.95; color = COLORS.storage;
        } else if (isGen || info.type === 'generator') {
          if (info.active) { r = 4.1 * sf; alpha = 1; color = COLORS.generator; }
          else { r = 2.7 * sf; alpha = 0.38; color = '#b85b7e'; }
        } else {
          if (info.active === true) { r = 3.5 * sf; alpha = 1; color = COLORS.machineActive; }
          else if (info.active === false) { r = 2.5 * sf; alpha = 0.5; color = COLORS.machineIdle; }
          else { r = 2.6 * sf; alpha = 0.72; color = '#c6a15a'; }
        }
        if ((info.active === true || info.type === 'storage') && view.zoom >= 1.15) {
          ctx.globalAlpha = 0.13 * dim;
          ctx.fillStyle = color;
          ctx.beginPath(); ctx.arc(sx, sy, r * 2.3, 0, TAU); ctx.fill();
        }
        ctx.globalAlpha = alpha * dim;
        ctx.fillStyle = color;
        ctx.beginPath(); ctx.arc(sx, sy, r, 0, TAU); ctx.fill();
        if (alpha > 0.7 && view.zoom >= 1.4) {
          ctx.globalAlpha = 0.85 * dim;
          ctx.strokeStyle = 'rgba(7, 12, 18, 0.85)';
          ctx.lineWidth = 1;
          ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;
    }

    function drawHighlight(s, ox, oy, ix0, iy0, ix1, iy1, sf) {
      const set = state.highlight.set;
      ctx.fillStyle = 'rgba(5, 9, 14, 0.60)';
      ctx.fillRect(0, 0, W, H);
      ctx.save();
      ctx.shadowColor = 'rgba(255, 170, 60, 0.8)';
      ctx.shadowBlur = 14;
      set.forEach((infoIdx) => {
        const pos = infoPos[infoIdx]; if (!pos) return;
        const ix = pos[0], iy = pos[1];
        if (ix < ix0 - 20 || ix > ix1 + 20 || iy < iy0 - 20 || iy > iy1 + 20) return;
        const info = infos[infoIdx];
        const sx = ix * s + ox, sy = iy * s + oy;
        const isGen = info.type === 'generator' || info.type === 'storage';
        const r = (isGen ? 5.4 : 4.8) * Math.min(1.45, sf);
        ctx.fillStyle = info.type === 'storage' ? COLORS.storage : (isGen ? '#ff6aa0' : '#ffb347');
        ctx.beginPath(); ctx.arc(sx, sy, r, 0, TAU); ctx.fill();
        ctx.shadowBlur = 0;
        ctx.strokeStyle = '#fff6e6'; ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.arc(sx, sy, r + 1.4, 0, TAU); ctx.stroke();
        ctx.shadowBlur = 14;
      });
      ctx.restore();
      ctx.globalAlpha = 1;
    }

    function drawRing(infoIdx, s, ox, oy, selected) {
      const pos = infoPos[infoIdx]; if (!pos) return;
      const sx = pos[0] * s + ox, sy = pos[1] * s + oy;
      if (sx < -30 || sy < -30 || sx > W + 30 || sy > H + 30) return;
      const info = infos[infoIdx];
      const isGen = info.type === 'generator' || info.type === 'storage';
      const r = (selected ? 8.5 : 7) * Math.min(1.3, Math.max(0.9, Math.sqrt(view.zoom) * 0.85));
      ctx.save();
      ctx.strokeStyle = selected ? '#ffffff' : 'rgba(255, 255, 255, 0.9)';
      ctx.lineWidth = selected ? 2.4 : 1.8;
      if (selected) { ctx.shadowColor = '#ffb347'; ctx.shadowBlur = 12; }
      ctx.beginPath(); ctx.arc(sx, sy, r + (isGen ? 1 : 0), 0, TAU); ctx.stroke();
      if (selected) {
        ctx.globalAlpha = 0.9;
        ctx.beginPath(); ctx.arc(sx, sy, r + 4.5, 0, TAU); ctx.stroke();
      }
      ctx.restore();
    }

    function hitTest(mx, my) {
      if (!richPts.length) return null;
      const { s, ox, oy } = origin();
      const ix = (mx - ox) / s, iy = (my - oy) / s;
      const cx = Math.floor(ix / gridCell), cy = Math.floor(iy / gridCell);
      let best = null, bestD = 11.5 * 11.5;
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          const arr = grid.get((cx + dx) + ',' + (cy + dy));
          if (!arr) continue;
          for (let k = 0; k < arr.length; k++) {
            const p = richPts[arr[k]];
            // ne tester que les calques visibles
            if (!visible[p.layer]) continue;
            if (state.highlight && state.highlight.set.size) {
              // en mode filtre, priorité aux points mis en avant
            }
            const px = p.ix * s + ox, py = p.iy * s + oy;
            const d = (px - mx) * (px - mx) + (py - my) * (py - my);
            if (d < bestD) { bestD = d; best = p.info; }
          }
        }
      }
      return best;
    }

    /* ---- tooltip / sélection ---- */
    function coordsOf(infoIdx) {
      const pos = infoPos[infoIdx]; if (!pos) return '—';
      const w = unproject(pos[0], pos[1]);
      return `X ${fmt(Math.round(w[0]), 0)} · Y ${fmt(Math.round(w[1]), 0)} m`;
    }
    function infoRows(info) {
      const st = statusOf(info);
      const rows = [];
      rows.push(['Statut', `<span class="sel-status" style="--st:${st.color}">${esc(st.label)}</span>`]);
      if (info.type === 'generator') {
        rows.push(['Sortie', fmtPower(info.outputMW, 1)]);
        if (info.fuel) rows.push(['Carburant', esc(info.fuel)]);
      } else if (info.type === 'storage') {
        rows.push(['Charge', fmt(info.storageMWh, 0) + NBSP + 'MWh']);
      } else if (info.recipe) {
        rows.push(['Recette', esc(info.recipe)]);
        rows.push(['Puissance', info.active ? fmtPower(info.powerMW, 2) : `Veille ${fmtPower(info.powerMW, 2)}`]);
        if (info.active && info.potential && Math.abs(info.potential - 1) > 0.005) rows.push(['Horloge', '×' + fmt(info.potential, 2)]);
        if (info.active && info.boost && info.boost > 1.005) rows.push(['Somersloop', '×' + fmt(info.boost, 2)]);
      } else if (info.powerMW > 0) {
        rows.push(['Puissance', fmtPower(info.powerMW, 2)]);
      }
      return rows;
    }
    function buildTooltip(info, infoIdx) {
      const st = statusOf(info);
      const rows = infoRows(info);
      tooltip.innerHTML =
        `<div class="tt-head">${icon(info.icon)}<div><div class="tt-name">${esc(info.name)}</div><div class="tt-sub">${esc(info.cls)}</div></div></div>` +
        `<div class="tt-rows">` + rows.map((r) => `<div class="tt-row"><span>${r[0]}</span><span>${r[1]}</span></div>`).join('') + `</div>` +
        `<div class="tt-coords">${coordsOf(infoIdx)}</div>`;
    }
    function showTooltip(infoIdx, mx, my) {
      const info = infos[infoIdx]; if (!info) return;
      buildTooltip(info, infoIdx);
      tooltip.hidden = false;
      const tw = tooltip.offsetWidth, th = tooltip.offsetHeight;
      let lx = mx + 16, ly = my + 18;
      if (lx + tw > W - 8) lx = mx - tw - 14;
      if (ly + th > H - 8) ly = my - th - 14;
      tooltip.style.left = Math.max(8, lx) + 'px';
      tooltip.style.top = Math.max(8, ly) + 'px';
    }
    function hideTooltip() { tooltip.hidden = true; }

    function renderSelection(infoIdx) {
      const host = $('#map-selection');
      const clearBtn = $('#map-clear-selection');
      if (infoIdx == null) {
        host.innerHTML = '<p class="muted">Cliquez sur un point de la carte pour afficher la machine, sa recette et sa puissance.</p>';
        clearBtn.hidden = true;
        return;
      }
      const info = infos[infoIdx];
      const rows = infoRows(info);
      host.innerHTML =
        `<div class="sel-head">${icon(info.icon)}<div><div class="sel-name">${esc(info.name)}</div><div class="sel-cls">${esc(info.cls)}</div></div></div>` +
        `<div class="sel-rows">` + rows.map((r) => `<div class="sel-row"><span>${r[0]}</span><span>${r[1]}</span></div>`).join('') +
        `<div class="sel-row"><span>Catégorie</span><span>${esc(info.category || '—')}</span></div>` +
        `<div class="sel-row"><span>Position</span><span>${coordsOf(infoIdx)}</span></div>` +
        `</div>` +
        (window.Factory3D && M.v3 ? `<button class="btn btn-sm sel-3d" id="map-sel-3d" title="Ouvrir la vue 3D autour de cette machine (±30 m)">Voir en 3D autour</button>` : '') +
        (window.Analysis && M.network && info.type === 'machine' && info.category !== 'Base & divers' ? `<div class="sel-3d-row">` +
          `<button class="btn btn-sm" id="map-trace-up" title="Suivre les tapis et tuyaux jusqu'aux machines qui alimentent celle-ci">Alimenté par</button>` +
          `<button class="btn btn-sm" id="map-trace-down" title="Suivre les tapis et tuyaux jusqu'aux machines alimentées par celle-ci">Alimente</button>` +
          `<button class="btn btn-sm" id="map-trace-3d" title="Voir ces connexions en 3D">Réseau en 3D</button></div>` : '');
      clearBtn.hidden = false;
      const b3 = $('#map-sel-3d');
      if (b3 && infoPos[infoIdx]) {
        b3.addEventListener('click', () => {
          const p = infoPos[infoIdx];
          const [wx, wy] = unproject(p[0], p[1]);
          window.Factory3D.open({ name: `Autour de ${info.name}`, bbox: [wx - 30, wy - 30, wx + 30, wy + 30], margin: 4 });
        });
      }
      const tu = $('#map-trace-up'), td = $('#map-trace-down'), t3 = $('#map-trace-3d');
      if (tu) tu.addEventListener('click', () => window.Analysis.traceOnMap(infoIdx, 'up'));
      if (td) td.addEventListener('click', () => window.Analysis.traceOnMap(infoIdx, 'down'));
      if (t3) t3.addEventListener('click', () => window.Analysis.traceIn3D(infoIdx, 'net'));
    }
    function clearSelection() {
      state.selected = null;
      renderSelection(null);
      scheduleDraw();
    }
    function select(infoIdx) {
      state.selected = infoIdx;
      renderSelection(infoIdx);
      scheduleDraw();
    }

    /* ---- filtres / recherche ---- */
    function updateMapSubtitle() {
      const c = M.counts;
      $('#map-subtitle').innerHTML = `${fmtInt(S.mapPoints)} points de construction (${fmtInt(c.buildingsFixed)} fixes + ${fmtInt(c.lifts)} ascenseurs) · ${fmtInt(c.splines)} tracés de convoyage et ${fmtInt(c.wires)} câbles électriques, projetés sur la carte du jeu.`;
    }
    function setFilterInfo(html) {
      const el = $('#map-filter-info');
      if (!html) { el.hidden = true; el.innerHTML = ''; return; }
      el.hidden = false;
      el.innerHTML = html;
      const b = $('button', el);
      if (b) b.addEventListener('click', clearFilter);
    }
    function applyPredicate(pred, label, zoom) {
      const set = new Set();
      infos.forEach((info, i) => { if (pred(info, i)) set.add(i); });
      if (!set.size) {
        state.highlight = null;
        setFilterInfo(`<span>Aucun point pour <strong>${esc(label)}</strong>.</span>`);
        hideTooltip();
        scheduleDraw();
        return 0;
      }
      state.highlight = { set, label };
      let ix0 = Infinity, iy0 = Infinity, ix1 = -Infinity, iy1 = -Infinity;
      set.forEach((i) => {
        const p = infoPos[i]; if (!p) return;
        if (p[0] < ix0) ix0 = p[0]; if (p[0] > ix1) ix1 = p[0];
        if (p[1] < iy0) iy0 = p[1]; if (p[1] > iy1) iy1 = p[1];
      });
      if (zoom && isFinite(ix0)) fitImageBounds(ix0, iy0, ix1, iy1, 0.14, 1.15);
      setFilterInfo(`<span>Filtre : <strong>${esc(label)}</strong> · ${set.size} point${set.size > 1 ? 's' : ''}</span><button type="button">Effacer</button>`);
      state.hovered = null; hideTooltip();
      scheduleDraw();
      return set.size;
    }
    function applyClassFilter(cls, name) {
      const input = $('#map-search');
      if (input) input.value = name || cls;
      applyPredicate((info) => info.cls === cls, name || cls, true);
      updateStatus();
    }
    function applySearch(zoom) {
      const input = $('#map-search');
      const q = (input.value || '').trim().toLowerCase();
      if (!q) { clearFilter(); return; }
      const n = applyPredicate((info) => (info.name || '').toLowerCase().includes(q) || (info.cls || '').toLowerCase().includes(q) || (info.recipe || '').toLowerCase().includes(q), `« ${input.value.trim()} »`, zoom);
      if (zoom) updateStatus();
      return n;
    }
    function clearFilter() {
      const input = $('#map-search');
      if (input) input.value = '';
      state.highlight = null;
      setFilterInfo(null);
      hideTooltip();
      state.hovered = null;
      scheduleDraw();
      updateStatus();
    }
    function fitCluster(i) {
      const c = ZONES[i]; if (!c) return;
      const [a, b] = project(c.bbox[0], c.bbox[3]); // xmin, ymax
      const [d, e] = project(c.bbox[2], c.bbox[1]); // xmax, ymin
      fitImageBounds(a, b, d, e, 0.12, 1.05);
      hideTooltip(); state.hovered = null;
      scheduleDraw();
    }
    function updateStatus() {
      const el = $('#map-status');
      if (!el) return;
      const c = M.counts;
      if (state.highlight && state.highlight.set.size) {
        el.innerHTML = `<strong>${state.highlight.set.size}</strong> point${state.highlight.set.size > 1 ? 's' : ''} mis en avant · ${esc(state.highlight.label)} · zoom ×${fmt(view.zoom, 1)}`;
      } else {
        el.innerHTML = `<strong>${fmtInt(S.mapPoints)}</strong> points · <strong>${fmtInt(c.splines)}</strong> tracés · <strong>${fmtInt(c.wires)}</strong> câbles · zoom ×${fmt(view.zoom, 1)}`;
      }
    }

    /* ---- barre latérale ---- */
    function layerCount(key) {
      if (key.indexOf('line:') === 0) return M.lines[key.slice(5)].count;
      return M.layers[key].count;
    }
    function renderMapSidebar() {
      const host = $('#map-layers');
      let html = '';
      let lastGroup = '';
      LAYER_DEFS.forEach((d) => {
        if (d.group !== lastGroup) {
          if (lastGroup) html += '';
          html += `<div class="layer-group-label">${esc(d.group)}</div>`;
          lastGroup = d.group;
        }
        html += `<label class="layer-item" style="--swatch:${d.color}">` +
          `<input type="checkbox" data-layer="${d.key}" ${visible[d.key] ? 'checked' : ''}>` +
          `<span class="layer-check"></span>` +
          `<span class="layer-swatch ${d.line ? 'is-line' : ''}" style="background:${d.color}"></span>` +
          `<span class="layer-name">${esc(d.label)}</span>` +
          `<span class="layer-count">${fmtInt(layerCount(d.key))}</span></label>`;
      });
      host.innerHTML = html;
      $$('input[data-layer]', host).forEach((cb) => cb.addEventListener('change', () => {
        visible[cb.getAttribute('data-layer')] = cb.checked;
        state.hovered = null; hideTooltip();
        clearTileCache();
        scheduleDraw(); updateStatus();
      }));
    }
    function setLayers(mode) {
      const dots = ['machines', 'generators', 'power', 'logistics', 'transport', 'foundations', 'walls', 'decor'];
      const linesKeys = ['line:belts', 'line:pipes', 'line:rails', 'line:hypertubes', 'line:wires'];
      dots.forEach((k) => { visible[k] = mode === 'all'; });
      linesKeys.forEach((k) => { visible[k] = mode === 'all'; });
      if (mode === 'clean') { visible.machines = true; visible.generators = true; visible.power = false; visible.logistics = false; visible.transport = true; visible.foundations = false; visible.walls = false; visible.decor = false; }
      $$('#map-layers input[data-layer]').forEach((cb) => { cb.checked = !!visible[cb.getAttribute('data-layer')]; });
      state.hovered = null; hideTooltip();
      clearTileCache();
      scheduleDraw(); updateStatus();
    }
    function renderMapClusters() {
      const host = $('#map-clusters');
      $('#map-cluster-count').textContent = `${ZONES.length} pôle${ZONES.length > 1 ? 's' : ''} détecté${ZONES.length > 1 ? 's' : ''}`;
      if (!ZONES.length) {
        host.innerHTML = '<p class="cluster-empty">Aucun pôle industriel détecté dans cette sauvegarde.</p>';
        return;
      }
      host.innerHTML = ZONES.map((c, i) =>
        `<div class="cluster-row"><button class="cluster-btn" data-cluster="${i}" title="Zoomer sur ce pôle — activité dominante : ${esc(c.activity || 'industrie')}">` +
        `<span class="cluster-index">${String(i + 1).padStart(2, '0')}</span>` +
        `<span class="cluster-body"><span class="cluster-name">${esc(c.name)}</span>` +
        `<span class="cluster-meta">${c.machines} mach. · ${c.generators} gén.${c.outputMW > 0 ? ` · ${fmt(c.outputMW / 1000, 1)} GW` : ''}</span></span>` +
        `<span class="cluster-count"><strong>${c.count}</strong></span></button>` +
        `<button class="cluster-3d" data-3d="${i}" title="Voir ce pôle en 3D (étages, machines, câbles)">3D</button></div>`
      ).join('');
      $$('.cluster-btn', host).forEach((b) => b.addEventListener('click', () => fitCluster(+b.getAttribute('data-cluster'))));
      $$('[data-3d]', host).forEach((b) => b.addEventListener('click', () => {
        const c = ZONES[+b.getAttribute('data-3d')]; if (!c || !window.Factory3D) return;
        window.Factory3D.open({ name: c.name, bbox: c.bbox, margin: 14 });
      }));
    }

    /* ---- événements ---- */
    function localXY(e) {
      const r = canvas.getBoundingClientRect();
      return [e.clientX - r.left, e.clientY - r.top];
    }
    function onPointerDown(e) {
      if (e.button !== undefined && e.button !== 0) return;
      const [mx, my] = localXY(e);
      if (sel3d.active) {
        sel3d.x0 = mx; sel3d.y0 = my; sel3d.x1 = mx; sel3d.y1 = my;
        state.dragging = true; state.moved = false; state.lastX = mx; state.lastY = my;
        try { canvas.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
        updateSelectRect(mx, my);
        return;
      }
      state.dragging = true; state.moved = false; state.lastX = mx; state.lastY = my;
      try { canvas.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
      canvas.classList.add('is-dragging');
      hideTooltip();
    }
    function onPointerMove(e) {
      const [mx, my] = localXY(e);
      if (state.dragging && sel3d.active) {
        sel3d.x1 = mx; sel3d.y1 = my;
        state.moved = true;
        updateSelectRect(mx, my);
        return;
      }
      if (state.dragging) {
        const dx = mx - state.lastX, dy = my - state.lastY;
        if (Math.abs(dx) + Math.abs(dy) > 2) state.moved = true;
        const s = scale();
        view.cx -= dx / s; view.cy -= dy / s;
        clampCenter();
        state.lastX = mx; state.lastY = my;
        scheduleDraw();
        return;
      }
      const hit = hitTest(mx, my);
      if (hit !== state.hovered) {
        state.hovered = hit;
        canvas.classList.toggle('is-hovering', hit != null);
        scheduleDraw();
      }
      if (hit != null) showTooltip(hit, mx, my); else hideTooltip();
    }
    function onPointerUp(e) {
      if (!state.dragging) return;
      state.dragging = false;
      canvas.classList.remove('is-dragging');
      try { canvas.releasePointerCapture(e.pointerId); } catch (_) { /* ignore */ }
      if (sel3d.active) { open3dSelection(); return; }
      if (state.moved) { updateStatus(); return; }
      const [mx, my] = localXY(e);
      const hit = hitTest(mx, my);
      if (hit != null) { select(hit); showTooltip(hit, mx, my); } else { clearSelection(); hideTooltip(); }
    }
    function onPointerLeave() {
      if (state.dragging) return;
      state.hovered = null;
      canvas.classList.remove('is-hovering');
      hideTooltip();
      scheduleDraw();
    }
    function onWheel(e) {
      e.preventDefault();
      const [mx, my] = localXY(e);
      const factor = Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.04 : 0.0012));
      zoomAt(mx, my, view.zoom * factor);
      hideTooltip(); state.hovered = null; canvas.classList.remove('is-hovering');
      scheduleDraw(); updateStatus();
    }
    function onDblClick(e) {
      const [mx, my] = localXY(e);
      zoomAt(mx, my, view.zoom * 1.7);
      hideTooltip(); state.hovered = null; canvas.classList.remove('is-hovering');
      scheduleDraw(); updateStatus();
    }

    function bindEvents() {
      canvas.addEventListener('pointerdown', onPointerDown);
      canvas.addEventListener('pointermove', onPointerMove);
      canvas.addEventListener('pointerup', onPointerUp);
      canvas.addEventListener('pointercancel', onPointerUp);
      canvas.addEventListener('pointerleave', onPointerLeave);
      canvas.addEventListener('wheel', onWheel, { passive: false });
      canvas.addEventListener('dblclick', onDblClick);
      canvas.addEventListener('contextmenu', (e) => e.preventDefault());

      $('#map-zoom-in').addEventListener('click', () => { zoomAt(W / 2, H / 2, view.zoom * 1.35); scheduleDraw(); updateStatus(); });
      $('#map-zoom-out').addEventListener('click', () => { zoomAt(W / 2, H / 2, view.zoom / 1.35); scheduleDraw(); updateStatus(); });
      $('#map-fit-usine').addEventListener('click', () => { fitBuildings(); scheduleDraw(); updateStatus(); });
      $('#map-fit-monde').addEventListener('click', () => { fitWorld(); scheduleDraw(); updateStatus(); });
      $('#map-all-layers').addEventListener('click', () => setLayers('all'));
      $('#map-clean-layers').addEventListener('click', () => setLayers('clean'));
      $('#map-clear-selection').addEventListener('click', clearSelection);
      $('#map-select-3d').addEventListener('click', () => setSelect3d(!sel3d.active));
      $('#map-trains').addEventListener('click', () => toggleTrains());
      window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && sel3d.active) setSelect3d(false); });

      const searchInput = $('#map-search');
      let searchTimer = 0;
      searchInput.addEventListener('input', () => {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => { applySearch(false); }, 260);
      });
      searchInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); clearTimeout(searchTimer); applySearch(true); }
        if (e.key === 'Escape') { clearFilter(); }
      });
      $('#map-search-btn').addEventListener('click', () => { clearTimeout(searchTimer); applySearch(true); });
    }

    return {
      init,
      resize: () => { if (ready) { measure(); scheduleDraw(); } },
      applyClassFilter,
      clearFilter,
      fitCluster,
      highlightInfo: (pred, label, zoom) => { if (!ready) { init(); } applyPredicate(pred, label, zoom); updateStatus(); },
      setOverlay,
      fitWorld,
      toggleTrains,
      isReady: () => ready
    };
  })();

  /* ========================================================================
     IMPORT DE SAUVEGARDES (.sav) & GESTION DES SAVES DISPONIBLES
     ======================================================================== */
  const importState = { server: null, saves: [], active: null, busy: false, loaded: false };

  function setImportStatus(kind, html) {
    const el = $('#import-status');
    if (!el) return;
    if (!kind) { el.hidden = true; el.innerHTML = ''; el.className = 'import-status'; return; }
    el.hidden = false;
    el.className = 'import-status is-' + kind;
    el.innerHTML = html;
  }
  const importSpinner = (html) => `<span class="spinner" aria-hidden="true"></span><div>${html}</div>`;

  function setImportBusy(busy) {
    importState.busy = busy;
    const readOnly = importState.server === false || importState.server === 'public';
    const drop = $('#import-drop');
    if (drop) drop.classList.toggle('is-busy', busy);
    if (drop) drop.classList.toggle('is-disabled', !busy && readOnly);
    const file = $('#import-file');
    if (file) file.disabled = busy || readOnly;
    $$('.save-load-btn').forEach((b) => { b.disabled = busy; });
  }

  async function detectPublicMode() {
    // Accès via l'URL publique : le serveur répond { public: true } et passe en lecture seule.
    if (location.protocol === 'file:') return;
    try {
      const res = await fetch('/api/saves', { cache: 'no-store' });
      const js = await res.json();
      if (js && js.ok && js.public) {
        importState.server = 'public';
        importState.loaded = true;
        document.body.classList.add('is-public');
      }
    } catch (_) { /* serveur absent : le mode fichier prendra le relais */ }
  }

  function openImportModal() {
    const modal = $('#import-modal');
    if (!modal) return;
    modal.hidden = false;
    document.body.style.overflow = 'hidden';
    setImportStatus(null);
    loadSaves(true);
    setTimeout(() => { const b = $('#import-close'); if (b) b.focus(); }, 30);
  }
  function closeImportModal() {
    if (importState.busy) return;
    const modal = $('#import-modal');
    if (!modal) return;
    modal.hidden = true;
    document.body.style.overflow = '';
    const drop = $('#import-drop');
    if (drop) { drop.classList.remove('is-over', 'is-busy'); }
  }

  async function loadSaves(force) {
    if (importState.loaded && !force) { renderSavesList(); return; }
    const note = $('#import-note');
    try {
      if (location.protocol === 'file:') throw new Error('file');
      const res = await fetch('/api/saves', { cache: 'no-store' });
      if (!res.ok) throw new Error('http ' + res.status);
      const js = await res.json();
      if (!js || !js.ok) throw new Error((js && js.error) || 'réponse invalide');
      if (js.public) {
        importState.server = 'public';
        importState.saves = [];
        importState.active = null;
        document.body.classList.add('is-public');
        if (note) note.innerHTML = `Consultation publique en lecture seule : l'import et le changement de sauvegarde restent réservés à la machine locale du dashboard.`;
      } else {
        importState.server = true;
        importState.saves = (js.saves || []).filter((x) => !x.folder);
        importState.folder = (js.saves || []).filter((x) => x.folder);
        importState.active = js.active || null;
        document.body.classList.remove('is-public');
        if (note) note.innerHTML = `Serveur local actif : les sauvegardes importées sont conservées dans <code>data/saves/</code> et le dashboard se recalcule à chaque import.`;
      }
    } catch (err) {
      importState.server = false;
      importState.saves = [];
      importState.active = null;
      document.body.classList.remove('is-public');
      if (note) note.innerHTML = `L'import direct d'un fichier <code>.sav</code> nécessite le serveur local du dashboard : double-cliquez sur <strong>Ouvrir le dashboard.bat</strong> (ou lancez <code>python scripts/server.py</code>) puis ouvrez <code>http://localhost:8765</code>. En mode fichier simple, le dashboard reste consultable mais ne peut pas écrire de nouvelle sauvegarde.`;
    }
    importState.loaded = true;
    setImportBusy(importState.busy);
    renderSavesList();
    renderSessions();
  }

  /* Parties du dossier de sauvegardes : suivi de la plus récente et actualisation automatique */
  async function renderSessions() {
    const host = $('#sessions-list');
    if (!host) return;
    if (location.protocol === 'file:' || importState.server === false) { host.innerHTML = '<p class="muted">Disponible avec le serveur local.</p>'; return; }
    try {
      const res = await fetch('/api/sessions', { cache: 'no-store' });
      const js = await res.json();
      if (!js || !js.ok) throw new Error('réponse invalide');
      if (js.public || importState.server === 'public') {
        host.innerHTML = `<p class="muted">Partie affichée : <strong>${esc(js.follow || '—')}</strong> · sauvegarde la plus récente : ${esc(js.latest || '—')}${js.latestDate ? ` du ${esc(formatDate(js.latestDate))}` : ''}. Le dashboard se met à jour tout seul quand une nouvelle sauvegarde apparaît.</p>`;
        return;
      }
      const cnt = $('#sessions-count');
      if (cnt) cnt.textContent = `${js.sessions.length} parties`;
      host.innerHTML = `<p class="muted">Dossier : <code>${esc(js.savesDir || '')}</code>. « Suivre » affiche la sauvegarde la plus récente de la partie et l'actualise à chaque nouvelle sauvegarde.</p>` +
        js.sessions.map((g) => `<div class="session-row${g.session === js.follow ? ' is-followed' : ''}"><div class="session-body"><strong>${esc(g.session)}</strong><span>${fmtInt(g.count)} sauvegarde${g.count > 1 ? 's' : ''} · plus récente : ${esc(g.latest)} (${esc(formatDate(g.latestDate))})</span></div>` +
          `<button class="btn btn-sm ${g.session === js.follow ? '' : 'btn-primary'}" data-session="${esc(g.session)}" type="button">${g.session === js.follow ? 'Suivie' : 'Suivre'}</button></div>`).join('') +
        (js.sessions.some((g) => g.session === js.follow) ? '' : '<p class="muted">Aucune partie suivie pour l\u2019instant.</p>');
      $$('[data-session]', host).forEach((b) => b.addEventListener('click', async () => {
        setImportBusy(true);
        setImportStatus('busy', `<div>Analyse de la sauvegarde la plus récente de « ${esc(b.getAttribute('data-session'))} » (10 à 30 s)…</div>`);
        try {
          const r = await fetch('/api/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ session: b.getAttribute('data-session') }) });
          const j = await r.json();
          if (!j.ok) throw new Error(j.error || 'réponse invalide');
          location.reload();
        } catch (err) {
          setImportStatus('error', `<div><strong>Impossible de suivre cette partie.</strong> ${esc(err.message)}</div>`);
          setImportBusy(false);
        }
      }));
    } catch (_) {
      host.innerHTML = '<p class="muted">Impossible de lire le dossier de sauvegardes.</p>';
    }
  }
  /* ========================================================================
     COMPTES ET ACCÈS AUX PANNEAUX
     ======================================================================== */
  const TAB_LABELS = { overview: 'Vue d\u2019ensemble', power: 'Électricité', resources: 'Ressources', map: 'Carte des builds', diag: 'Diagnostic', flows: 'Flux de production', sim: 'Simulateur', logistics: 'Trains & drones', planner: 'Planificateur', compare: 'Comparateur', inventory: 'Inventaire', poles: 'Pôles industriels' };
  let authState = { local: false, authenticated: false, username: null, role: null, tabs: [], panelRole: null, panelOwner: null, panelOwnerName: null };
  function applyAuth() {
    const isLocal = authState.local;
    const isAppAdmin = authState.role === 'admin' || authState.role === 'app_admin';
    const allowed = new Set(isAppAdmin ? Object.keys(TAB_LABELS) : (authState.tabs || []));
    $$('.tab-btn[data-tab]').forEach((b) => {
      const ok = allowed.has(b.getAttribute('data-tab'));
      b.hidden = !ok;
      b.style.display = ok ? '' : 'none';
    });
    if (authState.authenticated) {
      const activeBtn = $('.tab-btn.is-active');
      if (activeBtn && activeBtn.style.display === 'none') {
        const first = $('.tab-btn[data-tab]');
        if (first && first.style.display !== 'none') first.click();
        else { $$('.tab-panel').forEach((p) => p.classList.remove('is-active')); }
      }
    }
    const u = $('#meta-user');
    if (authState.authenticated) {
      u.hidden = false;
      const roleTxt = isAppAdmin ? ' · admin application' : (authState.panelRole === 'admin' ? ' · admin de son panel' : authState.panelRole === 'user' ? ` · utilisateur du panel ${authState.panelOwnerName || ''}` : '');
      u.textContent = `${authState.username}${roleTxt}`;
    } else { u.hidden = true; }
    if ($('#btn-logout')) $('#btn-logout').hidden = !authState.authenticated;
    if ($('#btn-accounts')) $('#btn-accounts').hidden = !(authState.authenticated && isAppAdmin);
    if ($('#btn-share')) $('#btn-share').hidden = !authState.authenticated;
    // import / changement de sauvegarde : admin de l'application sur la machine locale
    const imp = $('#btn-import');
    if (imp) imp.style.display = (isLocal && isAppAdmin) ? '' : 'none';
  }
  async function initAuth() {
    if (location.protocol === 'file:') return;
    let me = null;
    try { me = await (await fetch('/api/auth/me', { cache: 'no-store' })).json(); } catch (_) { return; }
    if (!me || !me.ok) return;
    authState = { local: !!me.local, authenticated: !!me.authenticated, username: me.username, role: me.role, tabs: me.tabs || [], panelRole: me.panelRole || null, panelOwner: me.panelOwner || null, panelOwnerName: me.panelOwnerName || null };
    if (!authState.local && !authState.authenticated) {
      const screen = $('#login-screen');
      screen.hidden = false;
      document.body.classList.add('auth-locked');
      const form = $('#login-form');
      $('#login-user').focus();
      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const err = $('#login-error'); err.hidden = true;
        const btn = $('#login-submit'); btn.disabled = true; btn.textContent = 'Connexion…';
        try {
          const r = await fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: $('#login-user').value, password: $('#login-pass').value }) });
          const j = await r.json();
          if (!j.ok) throw new Error(j.error || 'Connexion impossible.');
          location.reload();
        } catch (e) {
          err.hidden = false; err.textContent = e.message;
          btn.disabled = false; btn.textContent = 'Se connecter';
        }
      });
      return;
    }
    document.body.classList.remove('auth-locked');
    applyAuth();
    const canAccounts = authState.authenticated && (authState.role === 'admin' || authState.role === 'app_admin');
    if (canAccounts) {
      $('#btn-accounts').addEventListener('click', openAccounts);
      $('#accounts-close').addEventListener('click', () => { $('#accounts-modal').hidden = true; });
      $('#acc-reset').addEventListener('click', () => accountForm(null));
      $('#acc-all').addEventListener('click', () => $$('#acc-tabs input').forEach((c) => { c.checked = true; }));
      $('#acc-none').addEventListener('click', () => $$('#acc-tabs input').forEach((c) => { c.checked = false; }));
      $('#account-form').addEventListener('submit', saveAccount);
      $('#acc-role').addEventListener('change', () => { const admin = $('#acc-role').value === 'app_admin'; $('#acc-tabs').classList.toggle('is-disabled', admin); $$('#acc-tabs input').forEach((c) => { c.disabled = admin; }); });
      $('#accounts-modal').addEventListener('click', (e) => { if (e.target.id === 'accounts-modal') $('#accounts-modal').hidden = true; });
    }
    if (authState.local || authState.authenticated) {
      $('#btn-share').addEventListener('click', openShare);
      $('#share-close').addEventListener('click', () => { $('#share-modal').hidden = true; });
      $('#share-modal').addEventListener('click', (e) => { if (e.target.id === 'share-modal') $('#share-modal').hidden = true; });
      $('#share-create').addEventListener('click', () => shareAction('create'));
      $('#share-revoke').addEventListener('click', () => shareAction('revoke'));
      $('#panel-join').addEventListener('click', joinPanel);
      const canReceive = authState.local && canAccounts;
      $('#share-remote-box').hidden = !canReceive;
      if (canReceive && $('#remote-preview')) {
        $('#remote-preview').addEventListener('click', remotePreview);
        $('#remote-confirm-yes').addEventListener('click', remoteConnect);
        $('#remote-confirm-no').addEventListener('click', () => { $('#remote-confirm').hidden = true; });
      }
    }
    const lo = $('#btn-logout');
    if (lo) lo.addEventListener('click', async () => { try { await fetch('/api/auth/logout', { method: 'POST' }); } catch (_) {} location.reload(); });
    // une session expirée ou un compte supprimé ramène à l'écran de connexion au prochain chargement
  }
  /* Partage par code : générer un code pour sa partie, ou recevoir les sauvegardes d'un autre dashboard */
  async function openShare() {
    $('#share-modal').hidden = false;
    await refreshShare();
  }
  async function refreshShare() {
    try {
      const st = await (await fetch('/api/share', { cache: 'no-store' })).json();
      const box = $('#share-owner-code');
      const roleEl = $('#share-panel-role');
      if (roleEl) {
        const p = st.panel || {};
        if (authState.local && (authState.role === 'admin' || authState.role === 'app_admin')) roleEl.textContent = 'Vous êtes administrateur de l\u2019application sur la machine locale.';
        else if (p.panelRole === 'admin') roleEl.innerHTML = 'Vous êtes <strong>administrateur de votre panel</strong> (et non administrateur de l\u2019application).';
        else if (p.panelRole === 'user') roleEl.innerHTML = `Vous êtes <strong>utilisateur du panel de ${esc(p.joinedPanel || p.panelOwnerName || '')}</strong>.`;
        else roleEl.textContent = 'Vous n\u2019avez pas encore de panel : générez un code pour devenir administrateur du vôtre.';
      }
      if (st.code) {
        box.innerHTML = `<div class="share-code">${esc(st.code)}</div><span class="muted an-small">Partie partagée : ${esc(st.session || '')} · donne accès à toutes les sauvegardes de la partie suivie et aux nouvelles</span>`;
        $('#share-revoke').hidden = false;
      } else { box.innerHTML = '<span class="muted">Aucun code actif.</span>'; $('#share-revoke').hidden = true; }
      const members = st.members || [];
      const host = $('#share-members');
      if (host) host.innerHTML = members.length ? `<div class="saves-head"><span>Utilisateurs de mon panel</span></div>` + members.map((m) => `<div class="account-row"><div class="account-info"><strong>${esc(m.username)}</strong><span>utilisateur du panel</span></div><button class="link-btn" type="button" data-member-del="${esc(m.id)}">Retirer</button></div>`).join('') : '';
      if (host) $$('[data-member-del]', host).forEach((b) => b.addEventListener('click', async () => { await fetch('/api/panel/member', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: b.getAttribute('data-member-del') }) }); await refreshShare(); }));
      if (authState.local) {
        const stt = await (await fetch('/api/state', { cache: 'no-store' })).json();
        $('#share-owner-url').textContent = 'Adresse publique actuelle de ce dashboard : ' + (stt.publicUrl || location.origin);
      } else {
        $('#share-owner-url').textContent = 'Les autres utilisateurs saisissent le code sur la page « Partage » de leur compte.';
      }
    } catch (_) { $('#share-owner-code').innerHTML = '<span class="muted">Partage indisponible.</span>'; }
    if (!$('#share-remote-box').hidden) await refreshRemotes();
  }
  async function joinPanel() {
    const st = $('#panel-status'); st.hidden = true;
    const code = ($('#panel-code').value || '').trim();
    if (!code) { st.hidden = false; st.className = 'import-status import-status-error'; st.textContent = "Saisissez un code d'accès."; return; }
    try {
      const r = await fetch('/api/panel/join', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) });
      const j = await r.json();
      if (!j.ok) throw new Error(j.error || 'Code refusé.');
      st.hidden = false; st.className = 'import-status import-status-ok'; st.textContent = j.message || 'Vous avez rejoint ce panel.';
      setTimeout(() => location.reload(), 1200);
    } catch (e) { st.hidden = false; st.className = 'import-status import-status-error'; st.textContent = e.message; }
  }
  async function shareAction(action) {
    try {
      const r = await fetch('/api/share', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action }) });
      const j = await r.json();
      if (!j.ok) throw new Error(j.error || 'Action impossible.');
      await refreshShare();
    } catch (e) { $('#share-owner-code').innerHTML = `<span class="ko">${esc(e.message)}</span>`; }
  }
  async function refreshRemotes() {
    const host = $('#remotes-list');
    try {
      const j = await (await fetch('/api/remotes', { cache: 'no-store' })).json();
      const list = j.remotes || [];
      host.innerHTML = list.map((r) => `<div class="account-row${r.follow ? ' is-followed' : ''}"><div class="account-info"><strong>${esc(r.owner || r.url)}</strong><span>${esc(r.url)} · ${esc(r.savesCount || 0)} sauvegarde${(r.savesCount || 0) > 1 ? 's' : ''} · dernière : ${esc(r.latest || '—')}${r.lastSync ? ' · synchro ' + esc(formatDate(r.lastSync)) : ''}</span>${r.follow ? '<span class="ok">Affiché sur ce dashboard, actualisé à chaque nouvelle sauvegarde</span>' : ''}</div><div class="account-btns">${r.follow ? '' : `<button class="link-btn" type="button" data-rem-follow="${esc(r.id)}">Suivre</button>`}<button class="link-btn" type="button" data-rem-del="${esc(r.id)}">Retirer</button></div></div>`).join('') || '<p class="muted an-small">Aucun dashboard distant relié.</p>';
      $$('[data-rem-follow]', host).forEach((b) => b.addEventListener('click', async () => { await fetch('/api/remotes', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: b.getAttribute('data-rem-follow'), action: 'follow' }) }); location.reload(); }));
      $$('[data-rem-del]', host).forEach((b) => b.addEventListener('click', async () => { await fetch('/api/remotes', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: b.getAttribute('data-rem-del'), action: 'remove' }) }); await refreshRemotes(); }));
    } catch (_) { host.innerHTML = ''; }
  }
  async function remotePreview() {
    const st = $('#remote-status'); st.hidden = true;
    $('#remote-confirm').hidden = true;
    const code = ($('#remote-code').value || '').trim();
    if (!code) { st.hidden = false; st.className = 'import-status import-status-error'; st.textContent = "Collez le code complet reçu de l'owner."; return; }
    const btn = $('#remote-preview'); btn.disabled = true; btn.textContent = 'Vérification…';
    try {
      const r = await fetch('/api/remote/preview', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) });
      const j = await r.json();
      if (!j.ok) throw new Error(j.error || 'Code refusé.');
      $('#remote-confirm-text').innerHTML = `Le dashboard de <strong>${esc(j.owner || 'cet utilisateur')}</strong> propose <strong>${esc(j.saves)} sauvegarde(s)</strong> (dernière : ${esc(j.latest || '—')}).<br>Voulez-vous recevoir ses sauvegardes ? Elles s'afficheront ici et chaque nouvelle sauvegarde arrivera automatiquement.`;
      $('#remote-confirm').hidden = false;
    } catch (e) {
      st.hidden = false; st.className = 'import-status import-status-error'; st.textContent = e.message;
    } finally { btn.disabled = false; btn.textContent = 'Continuer avec ce code'; }
  }
  async function remoteConnect() {
    const st = $('#remote-status'); st.hidden = true;
    const btn = $('#remote-confirm-yes'); btn.disabled = true; btn.textContent = 'Réception…';
    try {
      const r = await fetch('/api/remote/connect', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: $('#remote-code').value.trim() }) });
      const j = await r.json();
      if (!j.ok) throw new Error(j.error || 'Connexion impossible.');
      $('#remote-confirm').hidden = true;
      st.hidden = false; st.className = 'import-status import-status-ok'; st.textContent = `Connecté : ${j.saves} sauvegarde(s) reçue(s) du dashboard de ${j.remote.owner || j.remote.url}. Les nouvelles sauvegardes arriveront automatiquement.`;
      await refreshRemotes();
      setTimeout(() => location.reload(), 1500);
    } catch (e) {
      st.hidden = false; st.className = 'import-status import-status-error'; st.textContent = e.message;
    } finally { btn.disabled = false; btn.textContent = 'Oui, recevoir les sauvegardes'; }
  }
  let accountsCache = [];
  async function openAccounts() {
    $('#accounts-modal').hidden = false;
    await refreshAccounts();
    accountForm(null);
  }
  async function refreshAccounts() {
    try {
      const j = await (await fetch('/api/accounts', { cache: 'no-store' })).json();
      accountsCache = j.users || [];
      $('#accounts-count').textContent = `${accountsCache.length} compte${accountsCache.length > 1 ? 's' : ''}`;
      const roleLabel = (u) => u.role === 'admin' || u.role === 'app_admin' ? 'Administrateur de l\u2019application · tous les panneaux + comptes' : (u.panelRole === 'admin' ? `Admin de son panel${u.panelOwnerName ? ' (' + u.panelOwnerName + ')' : ''}` : u.panelRole === 'user' ? `Utilisateur du panel de ${u.panelOwnerName || '?'}` : 'Compte normal') + ' · ' + ((u.tabs || []).map((t) => TAB_LABELS[t] || t).join(', ') || 'aucun panneau');
      $('#accounts-list').innerHTML = accountsCache.map((u) => `<div class="account-row"><div class="account-info"><strong>${esc(u.username)}</strong><span>${esc(roleLabel(u))}</span></div><div class="account-btns"><button class="link-btn" type="button" data-acc-edit="${esc(u.id)}">Modifier</button><button class="link-btn" type="button" data-acc-del="${esc(u.id)}">Supprimer</button></div></div>`).join('') || '<p class="muted">Aucun compte. Créez-en un ou laissez les visiteurs s\u2019inscrire.</p>';
      $$('[data-acc-edit]').forEach((b) => b.addEventListener('click', () => accountForm(accountsCache.find((u) => u.id === b.getAttribute('data-acc-edit')))));
      $$('[data-acc-del]').forEach((b) => b.addEventListener('click', () => deleteAccount(b.getAttribute('data-acc-del'))));
    } catch (err) { $('#accounts-list').innerHTML = `<p class="muted">Comptes indisponibles : ${esc(err.message)}</p>`; }
  }
  function accountForm(u) {
    $('#acc-id').value = u ? u.id : '';
    $('#acc-username').value = u ? u.username : '';
    $('#acc-password').value = '';
    $('#acc-pass-hint').hidden = !u;
    $('#acc-role').value = u ? ((u.role === 'admin' || u.role === 'app_admin') ? 'app_admin' : 'user') : 'user';
    $('#acc-tabs').innerHTML = Object.entries(TAB_LABELS).map(([k, label]) => `<label class="acc-tab"><input type="checkbox" value="${k}" ${u && ((u.role === 'admin' || u.role === 'app_admin') || (u.tabs || []).includes(k)) ? 'checked' : !u ? '' : ''}> ${esc(label)}</label>`).join('');
    const admin = $('#acc-role').value === 'app_admin';
    $('#acc-tabs').classList.toggle('is-disabled', admin);
    $$('#acc-tabs input').forEach((c) => { c.disabled = admin; });
    $('#account-form-title').textContent = u ? `Modifier « ${u.username} »` : 'Nouveau compte';
    $('#account-status').hidden = true;
  }
  async function saveAccount(ev) {
    ev.preventDefault();
    const st = $('#account-status'); st.hidden = true;
    const role = $('#acc-role').value;
    const tabs = role === 'app_admin' ? 'all' : $$('#acc-tabs input:checked').map((c) => c.value);
    try {
      const r = await fetch('/api/accounts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: $('#acc-id').value || undefined, username: $('#acc-username').value, password: $('#acc-password').value, role, tabs }) });
      const j = await r.json();
      if (!j.ok) throw new Error(j.error || 'Enregistrement impossible.');
      await refreshAccounts(); accountForm(null);
      st.hidden = false; st.className = 'import-status import-status-ok'; st.textContent = 'Compte enregistré.';
    } catch (e) { st.hidden = false; st.className = 'import-status import-status-error'; st.textContent = e.message; }
  }
  async function deleteAccount(id) {
    const u = accountsCache.find((x) => x.id === id);
    if (!u || !confirm(`Supprimer le compte « ${u.username} » ?`)) return;
    try { await fetch('/api/accounts/delete', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) }); await refreshAccounts(); } catch (_) {}
  }
  async function watchState() {
    if (location.protocol === 'file:') return;
    let generation = null;
    const poll = async () => {
      try {
        const r = await fetch('/api/state', { cache: 'no-store' });
        // session expirée : index.html affiche la connexion et ne recharge pas app.js, donc pas de boucle
        if (r.status === 401) { location.reload(); return; }
        const j = await r.json();
        if (!j || !j.ok) return;
        if (generation == null) generation = j.generation;
        else if (j.generation !== generation) { location.reload(); return; }
        const pill = $('#meta-session');
        if (pill && j.active) {
          pill.hidden = false;
          pill.textContent = j.extracting ? `Analyse de ${j.extracting}…` : `${j.active.session ? j.active.session + ' · ' : ''}save du ${formatDate(j.active.saveDate)}`;
          pill.title = j.active.name || '';
        }
      } catch (_) { /* serveur absent */ }
    };
    poll();
    setInterval(poll, 15000);
  }

  function renderSavesList() {
    const list = $('#saves-list');
    const count = $('#saves-count');
    if (!list) return;
    if (importState.server !== true) {
      if (count) count.textContent = '1 sauvegarde affichée';
      const tag = importState.server === 'public' ? 'Lecture seule' : 'Affichée';
      list.innerHTML = `<div class="save-item is-active">
        <div class="save-ico"><svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><path d="M5 3h11l3 3v15H5V3Zm3 2v4h7V5H8Zm0 7v6h8v-6H8Z" fill="currentColor"/></svg></div>
        <div class="save-body"><div class="save-name"><span class="save-title">${esc(D.meta.saveName)}</span><span class="save-tag save-tag-active">${tag}</span></div>
        <div class="save-meta">${esc(formatDate(D.meta.saveDate))} · ${fmt(D.meta.playHours, 1)} h · ${fmtGW(S.productionMW, 1)} · ${esc(D.meta.sourceFile)}</div></div>
      </div>`;
      return;
    }
    const saves = importState.saves;
    if (count) count.textContent = `${saves.length} sauvegarde${saves.length > 1 ? 's' : ''}`;
    if (!saves.length) { list.innerHTML = '<p class="saves-empty">Aucune sauvegarde enregistrée pour le moment.</p>'; return; }
    list.innerHTML = saves.map((s) => {
      const isActive = s.id === importState.active;
      const meta = [formatDate(s.saveDate), `${fmt(s.playHours || 0, 1)} h`, `${fmtInt(s.resourceCount || 0)} ressources`, `${fmtGW(s.productionMW || 0, 1)} prod.`].join(' · ');
      const imported = s.importedAt ? (s.isOriginal ? ` · archivée le ${esc(formatDate(s.importedAt))}` : ` · importée le ${esc(formatDate(s.importedAt))}`) : '';
      return `<div class="save-item ${isActive ? 'is-active' : ''}">
        <div class="save-ico"><svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><path d="M5 3h11l3 3v15H5V3Zm3 2v4h7V5H8Zm0 7v6h8v-6H8Z" fill="currentColor"/></svg></div>
        <div class="save-body">
          <div class="save-name"><span class="save-title">${esc(s.name || s.sourceFile || s.id)}</span>${s.isOriginal ? '<span class="save-tag save-tag-original">Origine</span>' : ''}${isActive ? '<span class="save-tag save-tag-active">Active</span>' : ''}</div>
          <div class="save-meta">${esc(meta)}</div>
          <div class="save-meta">${esc(s.sourceFile || '')}${imported}</div>
        </div>
        ${isActive ? '' : `<button class="btn btn-sm save-load-btn" type="button" data-load-save="${esc(s.id)}" ${importState.busy ? 'disabled' : ''}>Charger</button>`}
      </div>`;
    }).join('');
    $$('.save-load-btn', list).forEach((btn) => btn.addEventListener('click', () => activateSave(btn.getAttribute('data-load-save'))));
  }

  async function activateSave(id) {
    if (importState.busy || !id) return;
    setImportBusy(true);
    setImportStatus('info', importSpinner('Chargement de la sauvegarde et bascule du dashboard…'));
    try {
      const res = await fetch('/api/activate', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id })
      });
      const js = await res.json().catch(() => null);
      if (!res.ok || !js || !js.ok) throw new Error((js && js.error) || `Erreur serveur (${res.status})`);
      setImportStatus('success', `<div>Save chargée : <strong>${esc((js.save && js.save.name) || id)}</strong>. Rechargement du dashboard…</div>`);
      setTimeout(() => { window.location.href = '/?save=' + encodeURIComponent(id) + '&t=' + Date.now(); }, 500);
    } catch (err) {
      setImportBusy(false);
      setImportStatus('error', `<div><strong>Chargement impossible.</strong> ${esc(err.message || 'Erreur réseau')}</div>`);
    }
  }

  async function handleImportFile(file) {
    if (importState.busy) return;
    if (importState.server !== true) {
      const msg = importState.server === 'public'
        ? `<div><strong>Import désactivé sur l'URL publique.</strong> Le dashboard est accessible en consultation ; l'import et le changement de sauvegarde restent réservés à la machine locale qui héberge le dashboard.</div>`
        : `<div><strong>Import indisponible en mode fichier.</strong> Double-cliquez sur <strong>Ouvrir le dashboard.bat</strong> (ou lancez <code>python scripts/server.py</code>) puis ouvrez <code>http://localhost:8765</code> pour importer une sauvegarde <code>.sav</code>.</div>`;
      setImportStatus('error', msg);
      return;
    }
    if (!file) return;
    if (!/\.sav$/i.test(file.name)) {
      setImportStatus('error', `<div>Ce fichier n'est pas une sauvegarde Satisfactory : il faut un fichier <code>.sav</code>.</div>`);
      return;
    }
    if (file.size < 1000) {
      setImportStatus('error', `<div>Ce fichier est vide ou trop petit pour être une sauvegarde Satisfactory valide.</div>`);
      return;
    }
    if (file.size > 150 * 1024 * 1024) {
      setImportStatus('error', `<div>Fichier trop volumineux (limite : 150 Mo).</div>`);
      return;
    }
    setImportBusy(true);
    setImportStatus('info', importSpinner(`Analyse de <strong>${esc(file.name)}</strong> et recalcul du dashboard… <span class="muted">(environ 10 à 30 s)</span>`));
    try {
      const res = await fetch('/api/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream', 'X-Filename': encodeURIComponent(file.name) },
        body: file,
      });
      const js = await res.json().catch(() => null);
      if (!res.ok || !js || !js.ok) {
        const msg = (js && js.error) || `Erreur serveur (${res.status})`;
        const detail = js && js.detail ? `<div class="import-detail">Détail technique : <code>${esc(js.detail)}</code></div>` : '';
        const kept = js && js.keptFile ? `<div class="import-kept">Fichier conservé pour analyse : <code>${esc(js.keptFile)}</code></div>` : '';
        const logs = js && js.log
          ? `<div class="import-log"><div class="import-log-head"><span>Journal d'analyse</span><button type="button" class="link-btn" data-copy-log>Copier le journal</button></div><pre>${esc(js.log)}</pre></div>`
          : '';
        setImportBusy(false);
        setImportStatus('error',
          `<div class="import-error-body"><strong>Import impossible.</strong> ${esc(msg)}${detail}${kept}${logs}` +
          `<div class="import-help">Vérifiez que le fichier provient bien de Satisfactory (dossier <code>AppData\\Local\\FactoryGame\\Saved\\SaveGames\\…</code>), qu'il n'est pas corrompu et qu'il n'a pas été enregistré par une version du jeu plus récente ou moddée.</div></div>`);
        const copyBtn = $('#import-status [data-copy-log]');
        if (copyBtn && js && js.log) {
          copyBtn.addEventListener('click', async () => {
            try { await navigator.clipboard.writeText(js.log); copyBtn.textContent = 'Copié ✓'; }
            catch (_) { copyBtn.textContent = 'Copie impossible'; }
          });
        }
        importState.loaded = false;
        loadSaves(true);
        return;
      }
      const name = (js.save && js.save.name) || file.name;
      setImportStatus('success', `<div>Save importée : <strong>${esc(name)}</strong>. Le dashboard se recharge avec les nouvelles données…</div>`);
      const id = js.id || (js.save && js.save.id) || 'latest';
      setTimeout(() => { window.location.href = '/?save=' + encodeURIComponent(id) + '&t=' + Date.now(); }, 650);
    } catch (err) {
      setImportBusy(false);
      setImportStatus('error', `<div><strong>Import impossible.</strong> ${esc(err.message || 'Erreur réseau avec le serveur local')}</div>`);
    }
  }

  function bindImportEvents() {
    const modal = $('#import-modal');
    const drop = $('#import-drop');
    const fileInput = $('#import-file');
    if (!modal || !drop || !fileInput) return;
    const openBtn = $('#btn-import');
    if (openBtn) openBtn.addEventListener('click', openImportModal);
    $('#import-close').addEventListener('click', closeImportModal);
    modal.addEventListener('click', (e) => { if (e.target === modal) closeImportModal(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !modal.hidden) closeImportModal(); });

    const chooseFile = () => {
      if (importState.busy) return;
      if (importState.server !== true) {
        const msg = importState.server === 'public'
          ? `<div><strong>Import désactivé sur l'URL publique.</strong> L'import et le changement de sauvegarde restent réservés à la machine locale qui héberge le dashboard.</div>`
          : `<div><strong>Import indisponible en mode fichier.</strong> Double-cliquez sur <strong>Ouvrir le dashboard.bat</strong> (ou lancez <code>python scripts/server.py</code>) puis ouvrez <code>http://localhost:8765</code>.</div>`;
        setImportStatus('error', msg);
        return;
      }
      fileInput.click();
    };
    drop.addEventListener('click', chooseFile);
    drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); chooseFile(); } });
    fileInput.addEventListener('change', () => { const f = fileInput.files && fileInput.files[0]; fileInput.value = ''; if (f) handleImportFile(f); });
    ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => {
      e.preventDefault(); e.stopPropagation();
      if (!importState.busy && importState.server !== false) drop.classList.add('is-over');
    }));
    ['dragleave', 'dragend'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('is-over'); }));
    drop.addEventListener('drop', (e) => {
      e.preventDefault(); e.stopPropagation();
      drop.classList.remove('is-over');
      const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) handleImportFile(f);
    });
    // évite que le navigateur ouvre le fichier si on le dépose à côté de la zone
    ['dragover', 'drop'].forEach((ev) => window.addEventListener(ev, (e) => {
      if (!modal.hidden) e.preventDefault();
    }));
  }

  /* ========================================================================
     Navigation entre onglets
     ======================================================================== */
  let pendingMapRequest = null;
  let currentTab = 'overview';

  function showTab(name, opts) {
    opts = opts || {};
    if (!$('#tab-' + name)) return;
    const changed = name !== currentTab;
    currentTab = name;
    $$('.tab-btn').forEach((b) => {
      const on = b.getAttribute('data-tab') === name;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    $$('.tab-panel').forEach((p) => p.classList.toggle('is-active', p.id === 'tab-' + name));
    if (changed && !opts.keepScroll) window.scrollTo({ top: 0, behavior: 'auto' });

    if (name !== 'map') {
      const panel = $('#tab-' + name);
      if (window.Analysis) window.Analysis.render(name);
      requestAnimationFrame(() => {
        if (name === 'resources') refitTopBars();
        replayAnimations(panel);
      });
    }

    if (name === 'map') {
      requestAnimationFrame(() => {
        if (!MapView.isReady()) {
          MapView.init();
        } else {
          MapView.resize();
        }
        if (pendingMapRequest) {
          const req = pendingMapRequest; pendingMapRequest = null;
          if (req.type === 'class') {
            MapView.applyClassFilter(req.cls, req.name);
          } else if (req.type === 'cluster' && req.index != null) {
            MapView.fitCluster(req.index);
          }
        }
      });
    }
  }

  window.App = { showTab };
  window.MapView = MapView;
  function openOnMap(cls, name) {
    pendingMapRequest = { type: 'class', cls, name };
    showTab('map');
  }
  function goToCluster(index) {
    pendingMapRequest = { type: 'cluster', index };
    showTab('map');
  }

  /* ========================================================================
     Initialisation générale
     ======================================================================== */
  function bindGlobalEvents() {
    $$('.tab-btn').forEach((b) => b.addEventListener('click', () => showTab(b.getAttribute('data-tab'))));
    $$('[data-goto]').forEach((b) => b.addEventListener('click', () => showTab(b.getAttribute('data-goto'))));

    // tri tableau électricité
    $$('#pw-table thead th.sortable').forEach((th) => th.addEventListener('click', () => {
      const key = th.getAttribute('data-sort');
      if (pwState.sortKey === key) pwState.sortDir *= -1;
      else { pwState.sortKey = key; pwState.sortDir = (key === 'name' ? 1 : -1); }
      renderPowerTable();
    }));
    $('#pw-search').addEventListener('input', (e) => { pwState.search = e.target.value; renderPowerTable(); });

    // tri + filtres ressources
    $$('#rs-table thead th.sortable').forEach((th) => th.addEventListener('click', () => {
      const key = th.getAttribute('data-sort');
      if (rsState.sortKey === key) rsState.sortDir *= -1;
      else { rsState.sortKey = key; rsState.sortDir = (key === 'name' ? 1 : -1); }
      renderResourceTable();
    }));
    $('#rs-search').addEventListener('input', (e) => { rsState.search = e.target.value; renderResourceTable(); });

    $('#rc-search').addEventListener('input', (e) => { rcState.search = e.target.value; renderRecipeTable(); });

    // Échap efface les filtres de recherche des tableaux
    ['pw-search', 'rs-search', 'rc-search'].forEach((id) => {
      $('#' + id).addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.target.value = ''; e.target.dispatchEvent(new Event('input')); } });
    });

    // navigation clavier entre onglets
    $('.tabs').addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      const tabs = $$('.tab-btn');
      const i = tabs.findIndex((t) => t.classList.contains('is-active'));
      const next = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
      next.focus(); showTab(next.getAttribute('data-tab'));
    });

    // le top consommation s'adapte à la hauteur disponible
    let resizeTimer = 0;
    window.addEventListener('resize', () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => { if (currentTab === 'resources') refitTopBars(); }, 130);
    });
  }

  function init() {
    renderHeader();
    ZONES = detectIndustrialZones();
    renderOverview();
    renderPower();
    renderResources();
    bindGlobalEvents();
    bindImportEvents();
    detectPublicMode();
    showTab('overview', { keepScroll: true });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
  watchState();
  initAuth();
})();

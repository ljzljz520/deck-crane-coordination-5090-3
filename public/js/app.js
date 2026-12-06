// 甲板吊装主控：把引擎状态接到舞台、占用图、独立参照与船员协作舱。
import { createState, snapshot, SCORE } from './core/state.js';
import { defaultScenario } from './core/scenarios.js';
import * as E from './core/engine.js';
import { occupancyChart, chartEntries, invariants, verdictText, slotLabel, evaluateLanding } from './core/occlusion.js';
import { renderStage, cellAt } from './ui/stage.js';
import { renderChart, miniChartHtml, chartLegendHtml, consequenceLine } from './ui/chart.js';
import { holdSampleById } from './core/hold.js';
import * as D from './core/drill.js';
import { checkDeckConventions } from './core/checker.js';

const $ = q => document.querySelector(q);
const $$ = q => [...document.querySelectorAll(q)];
const canvas = $('#stage');

const app = {
  s: createState(defaultScenario),
  initial: null,
  sampleId: 'slippage',
  projection: [...defaultScenario.projection],
  ui: { view: 'deck', selectedCargoId: null, pick: { cargoId: 'c3', rigId: 'r3', station: 2 }, hoverTarget: null },
  replay: { k: 0, steps: [] },
  lastDiff: null,
  drillHighlight: [],
};

window.__deckLift = app; // 测试探针

function boot() {
  app.initial = snapshot(app.s);
  app.replay.steps = app.s.history.slice();
  app.replay.k = 0;
  bindTabs();
  bindDeck();
  bindChart();
  bindRef();
  bindCrew();
  bindDrill();
  bindCrewOpen();
  renderAll();
}

// 从船员协作舱打开一份甲板样例（原始材料 / 损坏件）。
function loadScenario(sampleId) {
  const sample = holdSampleById(sampleId);
  if (!sample) return;
  app.sampleId = sampleId;
  app.s = createState(sample.spec);
  app.initial = snapshot(app.s);
  app.projection = [...sample.spec.projection];
  app.replay = { k: 0, steps: [] };
  app.ui.pick = { cargoId: 'c3', rigId: 'r3', station: 2 };
  app.ui.hoverTarget = null;
  app.drillHighlight = [];
  renderAll();
}

function bindTabs() {
  $$('.tab').forEach(btn => btn.addEventListener('click', () => switchView(btn.dataset.view)));
}
function switchView(v) {
  app.ui.view = v;
  $$('.tab').forEach(b => b.classList.toggle('active', b.dataset.view === v));
  $$('.view').forEach(p => p.classList.toggle('active', p.dataset.panel === v));
  if (v === 'chart') renderChartView();
  if (v === 'ref') renderRef();
  if (v === 'crew') renderCrew();
}

// —— 甲板视图 ——
function bindDeck() {
  $$('[data-step]').forEach(el => el.setAttribute('data-step-id', el.dataset.step));
  $('#chooser').addEventListener('change', e => {
    const f = e.target.dataset.field;
    if (f === 'cargo') app.ui.pick.cargoId = e.target.value;
    if (f === 'rig') app.ui.pick.rigId = e.target.value;
    if (f === 'station') app.ui.pick.station = parseInt(e.target.value, 10);
    renderChooser(); renderOutcome();
  });
  $('#actions').addEventListener('click', e => {
    const b = e.target.closest('button[data-action]');
    if (!b || b.disabled) return;
    doAction(b.dataset.action);
  });
  document.querySelector('.movecard').addEventListener('click', e => {
    const b = e.target.closest('button[data-act]');
    if (!b) return;
    const act = b.dataset.act;
    if (act === 'ship-left') doAction({ action: 'slideShip', args: [-1] });
    if (act === 'ship-right') doAction({ action: 'slideShip', args: [1] });
    if (act === 'plat-left') doAction({ action: 'slidePlatform', args: [-1] });
    if (act === 'plat-right') doAction({ action: 'slidePlatform', args: [1] });
    if (act === 'advance') doAction({ action: 'advance', args: [] });
    if (act === 'seal') { const c = app.ui.cursor; if (!c) return paintOutcome('sealCell', { ok: false, errs: ['先把光标移到一个格子'] }); doAction({ action: 'sealCell', args: [c.row, c.col, '调度封格'] }); }
    if (act === 'unseal') { const c = app.ui.cursor; if (!c) return paintOutcome('unsealCell', { ok: false, errs: ['先把光标移到一个格子'] }); doAction({ action: 'unsealCell', args: [c.row, c.col] }); }
  });
  canvas.addEventListener('click', onCanvasClick);
  canvas.addEventListener('mousemove', onCanvasMove);
  $('#proj-input').addEventListener('click', e => {
    const b = e.target.closest('button[data-pcol]');
    if (!b) return;
    const c = Number(b.dataset.pcol);
    app.projection = app.projection.includes(c) ? app.projection.filter(x => x !== c) : [...app.projection, c].sort((x, y) => x - y);
    if (!app.projection.length) app.projection = [3, 4, 6];
    renderInlineChart();
    if (app.ui.view === 'chart') renderChartView();
    renderRef();
  });
}

function onCanvasClick(ev) {
  const { row, col } = cellAt(canvas, ev);
  const s = app.s;
  if (row === 'quay' || row === 'deck') {
    // 点空白格：若临时封格开启则封/解；否则作为悬浮目标。
    const already = s.blocks.find(b => b.row === row && b.col === col);
    if (already) doAction({ action: 'unsealCell', args: [row, col] });
    else {
      const cg = s.cargos.find(c => c.state !== 'returned' && ((c.pos.row === 'deck' && row === 'deck' && (c.pos.local + 8 - s.ship.offset) === col) || (c.pos.row === 'quay' && row === 'quay' && c.pos.col === col)));
      if (cg && cg.state === 'resting' && cg.id !== s.platform.cargoId) {
        app.ui.selectedCargoId = cg.id;
        const rig = s.rigs.find(r => r.row === cg.pos.row && (cg.pos.row === 'deck' ? r.local === cg.pos.local : r.col === cg.pos.col));
        if (rig) app.ui.pick.rigId = rig.id;
        app.ui.pick.cargoId = cg.id;
        renderChooser(); renderStageView(); renderOutcome();
        return;
      }
      app.ui.hoverTarget = { row, col };
      renderOutcome();
    }
  }
}
function onCanvasMove(ev) {
  const { row, col, px, py } = cellAt(canvas, ev);
  const s = app.s;
  app.ui.cursor = (col >= 0 && col <= 14) ? { row, col } : null;
  $('#cursor-line').innerHTML = app.ui.cursor
    ? `光标格：<b>${row === 'deck' ? '甲板' : '码头'} 列 ${col}</b>`
    : '光标格：未指向';
  if (col < 0 || col > 14) { $('#stage-foot').textContent = ''; return; }
  const ev2 = evaluateLanding(s, row, col, app.projection);
  const occ = ev2.blockers.map(b => b.label).join('；') || '空闲';
  $('#stage-foot').innerHTML = `<b>${row === 'deck' ? '甲板' : '码头'} 列 ${col}</b> · ${verdictText(ev2.verdict)} · ${occ}` +
    (ev2.verdict === 'unreachable' ? ' <span class="warn">（不在当前船身范围）</span>' : '');
}

function doAction(spec) {
  const action = typeof spec === 'string' ? spec : spec.action;
  const args = typeof spec === 'string' ? argsFor(action) : spec.args;
  const res = E.perform(app.s, action, args);
  paintOutcome(action, res);
  if (action === 'sealCell' || action === 'unsealCell' || action === 'slideShip' || action === 'slidePlatform') {
    // 输入后立即显示占用图后果：同步刷新右侧「后果」与图
  }
  renderAll();
  return res;
}
function argsFor(action) {
  const s = app.s;
  switch (action) {
    case 'choosePoint': return [app.ui.pick.cargoId, app.ui.pick.rigId, app.ui.pick.station];
    case 'hook': return [app.ui.pick.cargoId];
    case 'lift': return [];
    case 'hover': {
      const t = pickHoverTarget(s);
      return [t];
    }
    case 'settle': { const t = pickHoverTarget(s); return [t]; }
    case 'retreat': return [];
    default: return [];
  }
}
function pickHoverTarget(s) {
  if (app.ui.hoverTarget) return app.ui.hoverTarget;
  const c = s.cargos.find(x => x.state === 'hovering');
  return c && c.target ? { row: c.target.row, col: c.target.col } : null;
}

function paintOutcome(action, res) {
  const box = $('#outcome');
  const ok = res && res.ok;
  box.className = 'outcome ' + (ok ? (res.conflict ? 'warn' : 'ok') : 'err');
  const label = ({ choosePoint: '选择吊点', hook: '挂钩', lift: '起吊', hover: '悬停', settle: '落货', retreat: '退回', slideShip: '船体滑移', sealCell: '封格', unsealCell: '解封', slidePlatform: '货台滑移', advance: '停稳' }[action]) || action;
  let body = '';
  if (!ok) body = `<b>${label}被拒绝</b>` + (res.errs || []).map(e => `<div>· ${e}</div>`).join('');
  else if (res.conflict) body = `<b>${label}：半空目标被占</b><div>目标 ${res.target ? slotLabel(res.target.row, res.target.col) : ''} 被 ${res.blockers.map(b => b.label).join('；')}。载荷仍悬在半空，索具/货位/船员预约未释放。</div>`;
  else if (res.boxReturned) body = `<b>落货：空箱安全退回</b><div>${res.boxReturned.id} 从 Q${res.boxReturned.from} 移至 Q${res.boxReturned.to}，起吊箱获得原位置。</div>`;
  else if (action === 'lift') body = `<b>起吊成功</b><div>占用索具；落脚区 ${(res.zones || []).map(z => slotLabel(z.row, z.col)).join(' + ')}${res.zones && res.zones.length > 1 ? '（漂移双目标区）' : ''}。</div>`;
  else body = `<b>${label}完成</b>`;
  box.innerHTML = body;
}

// —— 渲染总控 ——
function renderAll() {
  renderStageView();
  renderChooser();
  renderActions();
  renderGoal();
  renderPills();
  renderSteps();
  renderLegend();
  renderInlineChart();
  if (app.ui.view === 'chart') renderChartView();
  if (app.ui.view === 'ref') renderRef();
  if (app.ui.view === 'crew') renderCrew();
}

function renderProjectionInput() {
  const box = $('#proj-input');
  box.innerHTML = [2, 3, 4, 5, 6, 7].map(c => `<button class="projchip ${app.projection.includes(c) ? 'on' : ''}" data-pcol="${c}">Q${c}</button>`).join('');
}

function renderInlineChart() {
  const chart = occupancyChart(app.s, app.projection);
  renderChart($('#inline-chart'), chart, { highlight: app.drillHighlight });
  $('#inline-counts').textContent = `预期落点 ${app.projection.join(' / ')} · ${consequenceLine(chart.counts)}`;
  renderProjectionInput();
}

// —— 演练校验器面板（接回甲板吊装操作入口）——
function bindDrill() {
  $('#drill-validate').addEventListener('click', () => {
    const steps = app.s.history.map(h => ({ action: h.action, args: h.args }));
    const r = D.validateDrill(app.s.spec, steps, app.projection);
    app.drillHighlight = r.failedTargets.map(t => ({ row: 'quay', col: t.col }));
    const rows = r.steps.map(st => `<div>· 第${st.seq}步 ${labelOf(st.action)} ${st.ok ? '✓' : '✗ ' + st.errs.join('；')}</div>`).join('');
    const targets = r.failedTargets.length
      ? `<div class="warnline">失效的目标区域：${r.failedTargets.map(t => `Q${t.col}（${t.verdictText}${t.reasons.length ? ' · ' + t.reasons.join('；') : ''}）`).join('、')}</div>`
      : '<div class="okline">预期落点均可落</div>';
    $('#drill-result').innerHTML = `<b>校验当前演练</b>${rows || '<div>· 尚无操作</div>'}${targets}
      <div class="muted">合法落点：${r.legalLandings.length ? r.legalLandings.map(c => 'Q' + c).join('、') : '无'}</div>`;
    renderInlineChart();
  });
  $('#drill-shortest').addEventListener('click', () => {
    const r = D.findShortestNoLanding(app.s.spec, app.projection);
    if (!r.found) { $('#drill-result').innerHTML = '<b>最短无落点操作</b><div>深度上限内未找到。</div>'; return; }
    app.drillHighlight = r.failedTargets.map(t => ({ row: 'quay', col: t.col }));
    const rel = D.findReleaseForFullUnload(app.s.spec, r.steps, app.projection);
    const stepTxt = r.steps.map((st, i) => `第${i + 1}步 ${labelOf(st.action)} ${st.args.slice(0, 2).join(',')}`).join(' → ');
    const relTxt = rel.anyRelease.slice(0, 3).map(x => `<div>· 解开「${x.release}」→ 完整卸货可重演（${x.deliveries.map(d => `${d.cargoId}→Q${d.col}`).join('，')}）</div>`).join('');
    $('#drill-result').innerHTML = `<b>最短无落点操作（吊点正常）</b><div>${stepTxt}</div>
      <div class="warnline">失效的目标区域：${r.failedTargets.map(t => `Q${t.col}（${verdictText(t.verdict)}）`).join('、')}</div>
      <div class="okline">解开一项占用即可重演完整卸货：</div>${relTxt}`;
    renderInlineChart();
  });
  $('#drill-handover').addEventListener('click', () => {
    const h = D.handover(app.s);
    const landings = h.deliveredLandings.map(d => `<div>· ${d.label} → ${d.cell}</div>`).join('') || '<div>· 尚无交付</div>';
    const ropes = h.remainingRopes.map(r => `<div>· ${r.rigId}（${r.point}）${r.status}</div>`).join('');
    $('#drill-result').innerHTML = `<b>中途交接核对</b>
      <div class="okline">卸货后货物落点：</div>${landings}
      <div class="okline">留绳清单：</div>${ropes}
      <div class="muted">${h.held ? `半空载荷 ${h.held.cargoId}（吊具 ${h.held.rigId}）` : '无半空载荷'} · 待办 ${h.pendingCargos.map(c => c.cargoId).join('、') || '无'}</div>`;
  });
  $('#drill-goto-chart').addEventListener('click', () => switchView('chart'));
}

function renderPills() {
  const s = app.s;
  $('#pill-ship').textContent = '船位 ' + s.ship.offset + (s.ship.transit ? ' → ' + s.ship.transit.to : '');
  $('#pill-ship').className = 'pill' + (s.ship.transit ? ' warn' : '');
  $('#pill-plat').textContent = '货台 Q' + s.platform.index + (s.platform.transit ? ' → Q' + s.platform.transit.to : '');
  $('#pill-plat').className = 'pill' + (s.platform.transit ? ' warn' : '');
  const done = s.goal.done.unload + s.goal.done.load;
  $('#pill-goal').textContent = `交付 ${done}/${s.goal.targetDeliveries}` + (s.goal.complete ? ' ✓' : '');
  $('#pill-goal').className = 'pill' + (s.goal.complete ? ' ok' : '');
}

function renderSteps() {
  const s = app.s;
  const hasTask = !!s.toDo.find(t => t.cargoId === app.ui.pick.cargoId);
  const held = s.held;
  const cur = !hasTask ? 'choose' : held ? 'place' : 'hook';
  const order = ['choose', 'hook', 'lift', 'place'];
  $$('.step').forEach(el => {
    const k = el.dataset.step;
    el.classList.toggle('done', order.indexOf(k) < order.indexOf(cur) || (k === 'lift' && held));
    el.classList.toggle('current', k === cur);
  });
}

function renderStageView() {
  renderStage(canvas, app.s, { projection: app.projection, selectedId: app.ui.selectedCargoId });
}

function renderLegend() {
  $('#legend').innerHTML = chartLegendHtml() + '<span><i style="background:var(--rig)"></i>吊具</span><span><i style="background:var(--cargo)"></i>吊货</span>';
}

function renderChooser() {
  const s = app.s;
  const pick = app.ui.pick;
  const cargos = s.cargos.filter(c => c.state === 'resting');
  // 载具交付后，把吊点自动挪到下一件仍在台面的货，避免吊具/载荷错配。
  if (!cargos.find(c => c.id === pick.cargoId)) {
    const next = cargos[0];
    if (next) {
      pick.cargoId = next.id;
      const nr = s.rigs.find(r => !r.cargoId && r.row === next.pos.row && (next.pos.row === 'deck' ? r.local === next.pos.local : r.col === next.pos.col));
      if (nr) pick.rigId = nr.id;
    }
  }
  const cargo = s.cargos.find(c => c.id === pick.cargoId);
  const sameRowRigs = s.rigs.filter(r => cargo && r.row === cargo.pos.row && r.cargoId === null && (cargo.pos.row === 'deck' ? r.local === cargo.pos.local : r.col === cargo.pos.col));
  const rigsOptions = (sameRowRigs.length ? sameRowRigs : s.rigs.filter(r => !r.cargoId));
  if (!rigsOptions.find(r => r.id === pick.rigId) && rigsOptions.length) pick.rigId = rigsOptions[0].id;
  const rig = s.rigs.find(r => r.id === pick.rigId);
  const set = rig ? s.rigSets.find(x => x.id === rig.rigSetId) : null;
  const stationOpts = [0, 1, 2, 3, 4, 5].map(k => `<option value="${k}" ${k === pick.station ? 'selected' : ''}>站位 ${k}</option>`).join('');
  const crewChips = set ? s.crew.filter(c => set.crewIds.includes(c.id)).map(c => `<span class="chip ${c.busyWith ? 'busy' : ''}">${c.name}${c.busyWith ? '·忙' : ''}</span>`).join('') : '';
  const assess = cargo && rig ? E.assessChoice(s, cargo.id, rig.id) : { ok: false, errs: ['没有可吊载荷或吊具就位'] };
  $('#chooser').innerHTML = `
    <div class="field"><label>吊点载荷</label>
      <select data-field="cargo">${cargos.map(c => `<option value="${c.id}" ${c.id === pick.cargoId ? 'selected' : ''}>${c.label} @ ${c.pos.row === 'deck' ? '甲板L' + (c.pos.local + 1) : '码头Q' + c.pos.col}</option>`).join('') || '<option>无待吊载荷</option>'}</select></div>
    <div class="field"><label>吊具（须与载荷同格）</label>
      <select data-field="rig">${rigsOptions.map(r => `<option value="${r.id}" ${r.id === pick.rigId ? 'selected' : ''}>${r.id} · ${r.row === 'deck' ? '甲板L' + (r.local + 1) : '码头Q' + r.col}</option>`).join('') || '<option>无可用吊具</option>'}</select></div>
    <div class="field"><label>参谋站位</label>
      <select data-field="station">${stationOpts}</select></div>
    <div class="field"><label>一致预约船员</label><div class="crewchips">${crewChips || '<span class="muted">未选吊具</span>'}</div></div>
    <div class="field"><label>选点校验</label><div class="chip ${assess.ok ? '' : 'busy'}">${assess.ok ? '可一致预约' : assess.errs.join('；')}</div></div>`;
}

function renderActions() {
  const s = app.s;
  const c = s.cargos.find(x => x.id === app.ui.pick.cargoId);
  const susp = s.cargos.find(x => x.state === 'hovering');
  const btns = [];
  btns.push(`<button class="btn wide primary" data-action="choosePoint">选择吊点并指挥装卸</button>`);
  btns.push(`<button class="btn" data-action="hook" ${!s.toDo.find(t => t.cargoId === app.ui.pick.cargoId) ? 'disabled' : ''}>挂钩</button>`);
  btns.push(`<button class="btn" data-action="lift" ${!s.held ? 'disabled' : ''}>起吊</button>`);
  btns.push(`<button class="btn" data-action="hover" ${!susp ? 'disabled' : ''}>悬停至目标</button>`);
  btns.push(`<button class="btn" data-action="retreat" ${!susp ? 'disabled' : ''}>退回待办</button>`);
  btns.push(`<button class="btn wide" data-action="settle" ${!susp ? 'disabled' : ''}>落货到目标</button>`);
  $('#actions').innerHTML = btns.join('');
}

function renderGoal() {
  const s = app.s;
  const done = s.goal.done.unload + s.goal.done.load;
  const pct = Math.min(100, Math.round(done / s.goal.targetDeliveries * 100));
  $('#goal-card').innerHTML = `
    <div class="gtitle">${s.goal.label}</div>
    <div class="gbar"><i style="width:${pct}%"></i></div>
    <div class="gnum">进度 ${done}/${s.goal.targetDeliveries} · 卸船 ${s.goal.done.unload} · 上船 ${s.goal.done.load}</div>
    <div class="gnote">冲突 ${s.goal.conflictEvents} · 悬停 ${s.goal.hoverTicks} · 空箱退回 ${s.goal.safeReturns || 0}<br>
    ${s.goal.complete ? '局面达成：' : '局面释义：'}${goalExplain(s)}</div>`;
}
function goalExplain(s) {
  const done = s.goal.done.unload + s.goal.done.load;
  if (s.goal.complete) return `占位图已无冲突，三件吊货各归其位，得分 ${done * SCORE.delivery + (s.goal.safeReturns || 0) * SCORE.freeCell}。`;
  if (s.goal.conflictEvents) return `已有 ${s.goal.conflictEvents} 次半空冲突，占位图解释为「目标位被占，预约保留」，不计交付。`;
  return '落货区仍有可落格；按占用图逐格确认后再落货。';
}

// —— 占用图视图 ——
function bindChart() {
  $('#chart-ctl').innerHTML = `<div class="seg" role="group">${[1, 2, 3].map(n => `<button data-proj="${n}">预期落点 ${n}</button>`).join('')}</div><button class="btn ghost" id="proj-reset">恢复默认</button>`;
  $('#chart-ctl').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.proj) app.projection = [3, 4, 6].slice(0, parseInt(b.dataset.proj, 10));
    if (b.id === 'proj-reset') app.projection = [...defaultScenario.projection];
    renderChartView();
  });
  $('#chart-legend').innerHTML = chartLegendHtml();
}
function renderChartView() {
  const chart = occupancyChart(app.s, app.projection);
  $('#chart-ctl').querySelectorAll('[data-proj]').forEach(b => b.classList.toggle('on', parseInt(b.dataset.proj, 10) === app.projection.length));
  renderChart($('#chart-grid'), chart, {});
  const counts = consequenceLine(chart.counts);
  $('#chart-grid').prepend(el(`<div class="muted" style="margin-bottom:10px">本次输入预期落点 <b style="color:var(--gold)">${app.projection.join(' / ')}</b> · 后果：${counts}</div>`));
}

// —— 独立参照 ——
function bindRef() {
  $('#ref-copy').addEventListener('click', async () => {
    const txt = $('#ref-json').textContent;
    try { await navigator.clipboard.writeText(txt); $('#ref-copy').textContent = '已复制'; setTimeout(() => $('#ref-copy').textContent = '复制 JSON', 1200); }
    catch { $('#ref-copy').textContent = '复制失败'; }
  });
  $('#ref-reload').addEventListener('click', renderRef);
}
function referenceData() {
  const entries = chartEntries(app.s, app.projection);
  return {
    reference: '独立参照 · 落货区占用图',
    scenario: app.s.scenarioId,
    tick: app.s.tick,
    projection: app.projection,
    ship: { offset: app.s.ship.offset, transit: app.s.ship.transit },
    platform: { index: app.s.platform.index, transit: app.s.platform.transit },
    counts: entries.counts,
    cells: entries.cells,
    invariants: invariants(app.s),
  };
}
function renderRef() {
  const data = referenceData();
  $('#ref-bar').innerHTML = `<span>场景 <b>${data.scenario}</b></span><span>tick <b>${data.tick}</b></span><span>预期落点 <b>${data.projection.join('/')}</b> · 冲突 <b>${data.counts.conflicts}</b></span><span>不变量 <b>${data.invariants.length ? data.invariants.length + ' 项异常' : '全部成立'}</b></span>`;
  $('#ref-json').textContent = JSON.stringify(data, null, 2);
  // 独立断言始终以「完整重放」为参照，不受协作舱当前进度影响。
  const steps = app.s.history.slice();
  const repFull = E.replayFrom(defaultScenario, app.initial, steps, steps.length);
  const liveChart = occupancyChart(app.s, app.projection);
  const repChart = occupancyChart(repFull, app.projection);
  const items = assertionSet(app.s, liveChart, repChart, { steps, k: steps.length, initialOffset: app.initial.ship.offset });
  $('#ref-assert').innerHTML = items.map(it => `<div class="assertrow ${it.pass ? 'pass' : 'fail'}"><span class="mark">${it.pass ? '✓' : '✕'}</span><span class="body">${it.name}<div class="detail">${it.detail}</div></span></div>`).join('');
}

// —— 船员协作舱 ——
function bindCrew() {
  $('#crew-reset').addEventListener('click', () => { app.replay.k = 0; app.replay.steps = app.s.history.slice(); renderCrew(); });
  $('#crew-step').addEventListener('click', () => { if (app.replay.k < app.replay.steps.length) app.replay.k++; renderCrew(); });
  $('#crew-play').addEventListener('click', () => { app.replay.k = app.replay.steps.length; renderCrew(); });
  $('#crew-play-orig').addEventListener('click', () => { app.replay.steps = app.s.history.slice(); app.replay.k = app.replay.steps.length; renderCrew(); });
}

// 从协作舱打开有滑移货台的甲板（原始材料 / 损坏件）。
function bindCrewOpen() {
  $('#open-orig').addEventListener('click', () => loadScenario('slippage'));
  $('#open-damaged').addEventListener('click', () => loadScenario('slippage-damaged'));
}

// 损坏件：读取检验器修正结果（文件位置 + 具体修正项）。
function renderCrewFixes() {
  const sample = holdSampleById(app.sampleId);
  $('#crew-scenario').textContent = sample ? `当前：${sample.title}` : '';
  const panel = $('#crew-fixes');
  if (!sample || sample.origin !== 'damaged') { panel.hidden = true; return; }
  const report = checkDeckConventions(sample.spec, { file: sample.file });
  panel.hidden = false;
  $('#crew-fixes-body').innerHTML = report.findings.map(f => f.ok
    ? `<div class="assertrow pass"><span class="mark">✓</span><span class="body">${f.id}<div class="detail">${f.detail}</div></span></div>`
    : `<div class="assertrow fail"><span class="mark">✕</span><span class="body">${f.id} — ${f.detail}<div class="detail">文件位置 ${f.file} · ${f.where}<br>修正项：${f.fix}</div></span></div>`).join('') +
    `<div class="muted" style="margin-top:6px">${report.pass} 项通过 / ${report.fail} 项待修正 · 修复对照：${sample.repairRef}（原始材料保留于 ${holdSampleById(sample.repairRef).file}）</div>`;
}
function replayState() {
  const steps = app.replay.steps || [];
  return E.replayFrom(defaultScenario, app.initial, steps, app.replay.k);
}
function renderCrew() {
  const steps = app.replay.steps || app.s.history.slice();
  app.replay.steps = steps;
  const liveChart = occupancyChart(app.s, app.projection);
  const rep = replayState();
  const repChart = occupancyChart(rep, app.projection);
  $('#replay-progress').textContent = `（第 ${app.replay.k}/${steps.length} 步）`;
  $('#log-live').innerHTML = liveLog();
  $('#log-replay').innerHTML = steps.map((st, i) => `<li class="${i < app.replay.k ? 'now' : ''} ${st.ok ? '' : 'err'}"><span class="k">${i + 1}</span>${labelOf(st.action)}${st.ok ? '' : ' · 拒绝'}</li>`).join('') || '<li>尚无操作</li>';
  $('#chart-live').innerHTML = miniChartHtml(liveChart) + `<div class="muted" style="font-size:11px;margin-top:6px">冲突 ${liveChart.counts.conflicts} · 封格 ${liveChart.counts.blocked}</div>`;
  $('#chart-replay').innerHTML = miniChartHtml(repChart) + `<div class="muted" style="font-size:11px;margin-top:6px">冲突 ${repChart.counts.conflicts} · 封格 ${repChart.counts.blocked}</div>`;
  const diff = compareCharts(liveChart, repChart);
  const same = diff.rows.every(r => r.same);
  // 差异回查：把占用图标记的差异回查到产生影响的输入步骤
  const traces = D.traceDiffToInputs(liveChart, repChart, steps);
  const traceOf = key => traces.find(t => t.key === key);
  $('#diff-verdict').innerHTML = same ? ' <span style="color:#7fe0b0">逐项一致</span>' : ` <span style="color:#ff9a9a">${diff.rows.filter(r => !r.same).length} 项不一致</span>`;
  $('#diff-body').innerHTML = `<table class="difftable"><thead><tr><th>落货格</th><th>本次</th><th>重做</th><th>一致</th><th>回查输入</th></tr></thead><tbody>${diff.rows.map(r => {
    const tr = r.same ? null : traceOf(r.key);
    const src = tr && tr.sources.length ? tr.sources.map(x => `第${x.seq}步 ${labelOf(x.action)}（${x.why}）`).join('；') : (r.same ? '' : '—');
    return `<tr><td>${r.key}</td><td>${r.live}</td><td>${r.rep}</td><td class="${r.same ? 'ok' : 'bad'}">${r.same ? '✓' : '✕'}</td><td class="src">${src}</td></tr>`;
  }).join('')}</tbody></table>`;
  renderAssertions(liveChart, repChart, rep);
  renderCrewFixes();
}

function liveLog() {
  return app.s.history.map((st, i) => `<li class="${st.ok ? '' : 'err'}"><span class="k">${i + 1}</span>${labelOf(st.action)}${st.ok ? '' : ' · ' + st.errs.join('；')}</li>`).join('') || '<li>尚无操作</li>';
}
function labelOf(a) {
  return { choosePoint: '选吊点', hook: '挂钩', lift: '起吊', hover: '悬停', settle: '落货', retreat: '退回', slideShip: '船体滑移', sealCell: '封格', unsealCell: '解封', slidePlatform: '货台滑移', advance: '停稳' }[a] || a;
}

function compareCharts(a, b) {
  const keys = new Set();
  const map = {};
  for (const r of a.rows) for (const c of r.cells) { map[c.key + ':live'] = c.verdict; keys.add(c.key); }
  for (const r of b.rows) for (const c of r.cells) map[c.key + ':rep'] = c.verdict;
  const rows = [...keys].sort((a, b) => {
    const [ra, ca] = a.split(':'); const [rb, cb] = b.split(':');
    if (ra !== rb) return ra === 'deck' ? -1 : 1;
    return Number(ca) - Number(cb);
  }).map(key => {
    const live = map[key + ':live'] || '不可达';
    const rep = map[key + ':rep'] || '不可达';
    return { key, live: verdictText(live), rep: verdictText(rep), same: live === rep };
  });
  return { rows };
}

function assertionSet(s, liveChart, repChart, rep) {
  const inv = invariants(s);
  const conflictLogs = (s.actionLog || []).filter(l => l.kind === 'conflict').length;
  const boxCargoOverlap = s.boxes.some(b => b.row === 'quay' && s.cargos.some(c => c.pos.row === 'quay' && c.pos.col === b.col && c.state !== 'returned'));
  const deliveredOnBlock = s.cargos.some(c => c.state === 'delivered' && s.blocks.some(b => b.row === 'quay' && b.col === c.pos.col));
  const safeReturnedBox = s.boxes.find(b => b.safeReturned);
  const safeReturnOk = !safeReturnedBox || !s.cargos.some(c => c.state === 'delivered' && c.pos.row === 'quay' && c.pos.col === safeReturnedBox.col);
  const slideSteps = (rep.steps || []).filter(st => st.action === 'slideShip').length;
  const driftOk = !slideSteps || (s.ship.offset !== rep.initialOffset);
  const same = compareCharts(liveChart, repChart).rows.every(r => r.same);
  return [
    { name: '悬吊载荷只属一套吊具', pass: inv.every(x => !/吊具/.test(x)), detail: inv.filter(x => /吊具/.test(x)).join('；') || '每件半空载荷有唯一吊具与索具组' },
    { name: '载荷半空时目标位被占 → 记冲突且不落件', pass: conflictLogs === s.goal.conflictEvents && !boxCargoOverlap, detail: `冲突日志 ${conflictLogs} / 计数 ${s.goal.conflictEvents}；空箱与载荷不并存：${boxCargoOverlap ? '否' : '是'}` },
    { name: '船体漂移改变可落区域', pass: driftOk, detail: slideSteps ? `本局 ${slideSteps} 次滑移，船位 ${rep.initialOffset} → ${s.ship.offset}，甲板可落列随之平移` : '本局未滑移船体' },
    { name: '解除/保留封格时下一件仍取正确位置', pass: !deliveredOnBlock, detail: deliveredOnBlock ? '有载荷落在封格上' : `封格 ${s.blocks.length} 个，已交付载荷均不在封格上` },
    { name: '落点空箱可安全退回让位', pass: safeReturnOk, detail: safeReturnedBox ? `${safeReturnedBox.label} 退至 Q${safeReturnedBox.col}，原列已让给吊货` : '本局未触发空箱退回' },
    { name: '本次与重做占用图逐项一致', pass: same, detail: `${rep.k ?? 0} 步重做` },
    { name: '不变量全部成立', pass: inv.length === 0, detail: inv.join('；') || '无异常' },
  ];
}

function renderAssertions(liveChart, repChart, rep) {
  rep = { ...rep, k: app.replay.k, steps: app.replay.steps, initialOffset: app.initial.ship.offset };
  const items = assertionSet(app.s, liveChart, repChart, rep);
  $('#assert-body').innerHTML = items.map(it => `<div class="assertrow ${it.pass ? 'pass' : 'fail'}"><span class="mark">${it.pass ? '✓' : '✕'}</span><span class="body">${it.name}<div class="detail">${it.detail}</div></span></div>`).join('');
}

function el(html) { const d = document.createElement('div'); d.innerHTML = html; return d.firstElementChild; }

boot();

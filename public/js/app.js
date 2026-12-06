// 甲板吊装主控：把引擎状态接到舞台、占用图、独立参照与船员协作舱。
import { createState, snapshot, SCORE } from './core/state.js';
import { defaultScenario, SCENARIOS, scenarioForPlan } from './core/scenarios.js';
import * as E from './core/engine.js';
import { occupancyChart, chartEntries, invariants, verdictText, slotLabel, evaluateLanding } from './core/occlusion.js';
import { RIGGING_PLANS, riggingPlanList, planWithoutLiftPoint, cellText, CARGO_SAMPLES } from './core/riggingPlans.js';
import { drillValidator, planOrchestration, planConflicts } from './core/drill.js';
import { deckContractReport, originalMaterial, traceDiffToInputs } from './core/contract.js';
import { handoverReport } from './core/handover.js';
import { renderStage, cellAt } from './ui/stage.js';
import { renderChart, miniChartHtml, chartLegendHtml, consequenceLine } from './ui/chart.js';

const $ = q => document.querySelector(q);
const $$ = q => [...document.querySelectorAll(q)];
const canvas = $('#stage');

const app = {
  s: createState(defaultScenario),
  initial: null,
  projection: [...defaultScenario.projection],
  ui: { view: 'deck', selectedCargoId: null, pick: { cargoId: 'c3', rigId: 'r3', station: 2 }, hoverTarget: null },
  replay: { k: 0, steps: [] },
  lastDiff: null,
  planId: 'independent',
  plan: RIGGING_PLANS.independent,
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
  bindRig();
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
  if (v === 'rig') renderRig();
}

function selectPlan(id) {
  app.planId = id;
  app.plan = RIGGING_PLANS[id] || RIGGING_PLANS.independent;
  // 把吊装图接回甲板操作入口：重建引擎状态并注入该图的吊耳约束。
  app.s = createState(scenarioForPlan(app.plan));
  app.initial = snapshot(app.s);
  app.replay.steps = [];
  app.replay.k = 0;
  app.ui.selectedCargoId = null;
  app.ui.hoverTarget = null;
  resyncPickToPlan();
  renderAll();
}

// 选图后把甲板操作入口对齐到该吊装图：默认吊点取图内第一件静止货物与同格吊具。
function resyncPickToPlan() {
  const s = app.s;
  const line = app.plan.lines.find(l => {
    const c = s.cargos.find(x => x.id === l.cargoId);
    return c && c.state === 'resting';
  });
  if (line) {
    app.ui.pick.cargoId = line.cargoId;
    const c = s.cargos.find(x => x.id === line.cargoId);
    const rig = s.rigs.find(r => !r.cargoId && r.row === c.pos.row && (c.pos.row === 'deck' ? r.local === c.pos.local : r.col === c.pos.col));
    if (rig) app.ui.pick.rigId = rig.id;
    if (line.liftPointId) {
      const lp = app.plan.liftPoints.find(p => p.id === line.liftPointId);
      if (lp && lp.station != null) app.ui.pick.station = lp.station;
    }
  }
}

function bindDeck() {
  $$('[data-step]').forEach(el => el.setAttribute('data-step-id', el.dataset.step));
  $('#plan-picker').addEventListener('change', e => { selectPlan(e.target.value); });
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
  $$('.movecard').forEach(mc => mc.addEventListener('click', e => {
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
  }));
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
  renderPlanPicker();
  renderInlineChart();
  if (app.ui.view === 'chart') renderChartView();
  if (app.ui.view === 'ref') renderRef();
  if (app.ui.view === 'crew') renderCrew();
  if (app.ui.view === 'rig') renderRig();
}

function renderPlanPicker() {
  const sel = $('#plan-picker');
  if (!sel) return;
  sel.innerHTML = riggingPlanList.map(p =>
    `<option value="${p.id}" ${p.id === app.planId ? 'selected' : ''}>${p.name}</option>`).join('');
  $('#plan-note').innerHTML = app.plan.convention || '';
}


function renderProjectionInput() {
  const box = $('#proj-input');
  box.innerHTML = [2, 3, 4, 5, 6, 7].map(c => `<button class="projchip ${app.projection.includes(c) ? 'on' : ''}" data-pcol="${c}">Q${c}</button>`).join('');
}

function renderInlineChart() {
  const chart = occupancyChart(app.s, app.projection);
  renderChart($('#inline-chart'), chart, {});
  $('#inline-counts').textContent = `预期落点 ${app.projection.join(' / ')} · ${consequenceLine(chart.counts)}`;
  renderProjectionInput();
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
  $('#crew-open-deck').addEventListener('click', () => switchView('deck'));
  $('#crew-open-chart').addEventListener('click', () => switchView('chart'));
  $('#crew-reset').addEventListener('click', () => { app.replay.k = 0; app.replay.steps = app.s.history.slice(); renderCrew(); });
  $('#crew-step').addEventListener('click', () => { if (app.replay.k < app.replay.steps.length) app.replay.k++; renderCrew(); });
  $('#crew-play').addEventListener('click', () => { app.replay.k = app.replay.steps.length; renderCrew(); });
  $('#crew-play-orig').addEventListener('click', () => { app.replay.steps = app.s.history.slice(); app.replay.k = app.replay.steps.length; renderCrew(); });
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
  $('#diff-verdict').innerHTML = same ? ' <span style="color:#7fe0b0">逐项一致</span>' : ` <span style="color:#ff9a9a">${diff.rows.filter(r => !r.same).length} 项不一致</span>`;
  $('#diff-body').innerHTML = `<table class="difftable"><thead><tr><th>落货格</th><th>本次</th><th>重做</th><th>一致</th></tr></thead><tbody>${diff.rows.map(r => `<tr><td>${r.key}</td><td>${r.live}</td><td>${r.rep}</td><td class="${r.same ? 'ok' : 'bad'}">${r.same ? '✓' : '✕'}</td></tr>`).join('')}</tbody></table>`;
  renderDiffTrace(diff, app.s.history);
  renderCrewRemedy();
  renderCrewOriginal();
  renderAssertions(liveChart, repChart, rep);
}

// 从落货区占用图差异回查甲板吊装输入：只列不一致的格。
function renderDiffTrace(diff, history) {
  const box = $('#diff-trace');
  if (!box) return;
  const bad = diff.rows.filter(r => !r.same);
  if (!bad.length) { box.innerHTML = '<div class="muted">本次与重做逐格一致，无可回查的差异。</div>'; return; }
  const traces = traceDiffToInputs(app.s, bad, history);
  box.innerHTML = traces.map(t => `<div class="assertrow fail"><span class="mark">✕</span><span class="body">${t.key}：本次 ${t.live} / 重做 ${t.rep}
    <div class="detail">${t.reasons.length ? t.reasons.map(r => r.via + '（' + r.action + '）· ' + r.note).join('；') : '无对应输入记录'}</div></span></div>`).join('');
}

// 损坏滑移货台甲板的修正结果：用约定检验器给出文件位置与具体修正项。
function renderCrewRemedy() {
  const box = $('#crew-remedy');
  if (!box) return;
  const report = deckContractReport(defaultScenario, [app.plan]);
  const rows = report.rows.map(row =>
    `<div class="assertrow ${row.pass ? 'pass' : 'fail'}"><span class="mark">${row.pass ? '✓' : '✕'}</span><span class="body">${row.title}<div class="detail">${row.pass ? (row.detail || '') : '<b>' + row.file + '</b> — ' + row.fix}</div></span></div>`).join('');
  box.innerHTML = `<div class="muted" style="margin-bottom:8px">针对有滑移货台的甲板：${report.pass ? '约定全部满足' : report.fixes.length + ' 项待修'}${report.fixes.length ? '（修正项：' + report.fixes.map(f => f.file).join('、') + '）' : ''}</div>` + rows;
}

// 原始材料：保留未经修改的滑移货台甲板。
function renderCrewOriginal() {
  const box = $('#crew-original');
  if (!box) return;
  const mat = originalMaterial(defaultScenario);
  box.innerHTML = `<div class="muted" style="margin-bottom:8px">${mat.note}来源 <b>${mat.source}</b></div>
    <table class="difftable"><thead><tr><th>货物</th><th>起始位</th><th>货台</th><th>预期落点</th><th>船位</th></tr></thead><tbody>
    ${mat.spec.cargos.map(c => `<tr><td>${c.label}</td><td>${c.pos.row === 'deck' ? '甲板L' + (c.pos.local + 1) : '码头Q' + c.pos.col}</td><td>Q${mat.spec.platform.index}</td><td>${mat.spec.projection.join(' / ')}</td><td>${mat.spec.ship.offset}</td></tr>`).join('')}
    </tbody></table>`;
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

// —— 吊装图 · 演练校验 ——
function bindRig() {
  $('#plan-switch').innerHTML = riggingPlanList.map(p =>
    `<button data-plan="${p.id}" class="${p.id === app.planId ? 'on' : ''}">${p.name}</button>`).join('');
  $('#plan-switch').addEventListener('click', e => {
    const b = e.target.closest('button[data-plan]');
    if (!b) return;
    selectPlan(b.dataset.plan);
  });
  $('#rig-broken').addEventListener('click', () => {
    app.planId = 'broken';
    app.plan = { ...planWithoutLiftPoint(RIGGING_PLANS.independent), id: 'broken', name: '损坏教学图 · 移走 P-D2' };
    app.s = createState(scenarioForPlan(app.plan));
    app.initial = snapshot(app.s);
    app.replay.steps = []; app.replay.k = 0;
    renderRig();
  });
  $('#rig-reload').addEventListener('click', () => renderRig());
}

function renderRig() {
  const plan = app.plan;
  const v = drillValidator(plan);
  const orch = planOrchestration(plan);
  const contract = deckContractReport(defaultScenario, [plan]);
  $('#rig-plan-name').textContent = plan.name;

  $('#plan-switch').innerHTML = riggingPlanList.map(p =>
    `<button data-plan="${p.id}" class="${p.id === app.planId ? 'on' : ''}">${p.name}</button>`).join('');
  $('#plan-switch').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.plan === app.planId));

  // 吊装图正文：吊点 → 吊耳/绳 → 目标。
  $('#rig-plan-body').innerHTML = plan.lines.map(line => {
    const lp = plan.liftPoints.find(p => p.id === line.liftPointId);
    const lug = plan.lugs.find(l => l.id === line.lugId);
    const rope = plan.ropes.find(r => r.id === line.ropeId);
    const cargo = CARGO_SAMPLES[line.cargoId];
    const bad = !lp || !lug || lug.occupiedBy || (plan.lines.filter(l => l.lugId === line.lugId).length > lug.capacity);
    return `<div class="planrow ${bad ? 'bad' : ''}">
      <span class="prname">${cargo ? cargo.label : line.cargoId}</span>
      <span class="prflow">${lp ? lp.name : '无吊点'} → ${rope ? rope.name : '无绳'} → ${lug ? lug.name : '无吊耳'}${lug && lug.occupiedBy ? '（' + lug.occupiedBy + '）' : ''} → ${cellText(line.target)}</span>
      <span class="prstate">${bad ? '失效' : '正常'}</span>
    </div>`;
  }).join('') + (plan.teachingBroken ? `<div class="planwarn">教学图已移走吊点 ${plan.teachingBroken}，对应动作将被校验器点出。</div>` : '');

  // 编排器正文。
  $('#rig-orch-body').innerHTML = (orch.actions.length
    ? orch.actions.map(a => `<div class="planrow ${a.kind === 'repoint' ? 'bad' : ''}"><span class="prname">${a.cargoId}</span><span class="prflow">${a.detail}</span><span class="prstate">${a.kind === 'rehook' ? '重新挂钩' : '改期'}</span></div>`).join('')
    : '<div class="muted">两套图均无需重新挂钩：每件货都在独立承重点上。</div>')
    + `<div class="planwarn ${orch.feasible ? 'ok' : 'bad'}">编排可行：${orch.feasible ? '是' : '否' + (orch.residual.length ? '（' + orch.residual.map(x => x.detail).join('；') + '）' : '')}</div>`;

  // 失效目标区域 + 最短操作。
  $('#rig-verdict').innerHTML = v.failingTargets.length
    ? ` <span style="color:#ff9a9a">${v.failingTargets.length} 处失效</span>`
    : ' <span style="color:#7fe0b0">目标区域全部可落</span>';
  const targetRows = v.targetAreas.map(a => {
    const bad = a.verdict !== 'free' && a.verdict !== 'safeReturn';
    return `<div class="assertrow ${bad ? 'fail' : 'pass'}"><span class="mark">${bad ? '✕' : '✓'}</span>
      <span class="body">${a.cargoLabel} · 吊点 ${a.liftPoint} → ${a.targetText} · ${verdictText(a.verdict)}
      <div class="detail">${bad ? (a.blockers.map(b => b.label).join('；') || '不可达') : '可落'}</div></span></div>`;
  }).join('');
  const shortLine = v.shortest.ok
    ? `<div class="assertrow pass"><span class="mark">✓</span><span class="body">完整卸货的最短操作 ${v.shortest.ops.length} 步<div class="detail">全部落货成功</div></span></div>`
    : v.shortest.failStep === 'settle'
      ? `<div class="assertrow fail"><span class="mark">✕</span><span class="body">最短操作在第 ${v.shortest.ops.length} 步（${labelOf(v.shortest.failStep)}）停在 ${v.shortest.target ? slotLabel(v.shortest.target.row, v.shortest.target.col) : ''}<div class="detail">吊点 ${v.shortest.liftPoint || '-'} 正常，却无合法落点：${(v.shortest.errs || []).join('；')}</div></span></div>`
      : `<div class="assertrow fail"><span class="mark">✕</span><span class="body">最短操作在第 ${v.shortest.ops.length} 步（${labelOf(v.shortest.failStep)}）失效<div class="detail">${(v.shortest.errs || []).join('；')}</div></span></div>`;
  const extraRows = v.failingTargets.filter(a =>
    a.verdict === 'unreachable' && !v.targetAreas.some(t => t.lineId === a.lineId && t.verdict !== 'free' && t.verdict !== 'safeReturn'));
  $('#rig-targets').innerHTML = targetRows + shortLine
    + extraRows.map(a =>
      `<div class="assertrow fail"><span class="mark">✕</span><span class="body">${a.cargoLabel} · ${a.targetText} · 图面失效
      <div class="detail">${a.reason}</div></span></div>`).join('');

  // 解一项占用 → 重演完整卸货。
  $('#rig-releases').innerHTML = v.releases.map(r => {
    const ok = r.result.ok && r.result.complete;
    return `<div class="assertrow ${ok ? 'pass' : 'fail'}"><span class="mark">${ok ? '✓' : '✕'}</span>
      <span class="body">${r.label}
      <div class="detail">${ok ? '解开这一项即完整重演卸货（' + r.result.executed + ' 步落货）' : '仅解开此项仍不能完整卸货' + (r.result.failure ? '：' + (r.result.failure.failStep || '') : '')}</div></span></div>`;
  }).join('') + (v.unlock
    ? `<div class="planwarn ok">最小修复：${v.unlock.label} —— 解开这一项占用就能重演完整卸货。</div>`
    : '<div class="planwarn bad">当前候选修复都不足以完成卸货。</div>');

  // 约定检验器：文件位置 + 修正项。
  $('#rig-contract-verdict').innerHTML = contract.pass
    ? ' <span style="color:#7fe0b0">约定全部满足</span>'
    : ` <span style="color:#ff9a9a">${contract.fixes.length} 项待修</span>`;
  $('#rig-contract').innerHTML = contract.rows.map(row =>
    `<div class="assertrow ${row.pass ? 'pass' : 'fail'}"><span class="mark">${row.pass ? '✓' : '✕'}</span>
      <span class="body">${row.title}<div class="detail">${row.pass ? (row.detail || '') : '<b>' + row.file + '</b> — ' + row.fix}</div></span></div>`
  ).join('');

  // 中途交接：卸货后落点与留绳清单。
  const hand = handoverPrep(plan);
  $('#rig-handover').innerHTML = hand ? renderHandover(hand) : '<div class="muted">卸货演练未完成，暂无交接单。</div>';

  renderHalfAir(plan);
  renderUsage(plan);
}

// 载荷半空时目标位被占：用落货区占用图复核「悬挂物只属一套吊具」。
function renderHalfAir(plan) {
  const s = createState(scenarioForPlan(plan));
  // 起吊第一件货，再去悬停到已被占用的目标区。
  const line = plan.lines.find(l => {
    const c = s.cargos.find(x => x.id === l.cargoId);
    return c && c.state === 'resting';
  });
  if (!line) { $('#rig-halfair').innerHTML = '<div class="muted">无可起吊载荷。</div>'; return; }
  const c = s.cargos.find(x => x.id === line.cargoId);
  const rig = s.rigs.find(r => !r.cargoId && r.row === c.pos.row && (c.pos.row === 'deck' ? r.local === c.pos.local : r.col === c.pos.col));
  if (!rig || !E.choosePoint(s, line.cargoId, rig.id, 2).ok || !E.hook(s, line.cargoId).ok || !E.lift(s).ok) {
    $('#rig-halfair').innerHTML = '<div class="muted">该图当前无法起吊（吊耳/索具不满足），复核跳过。</div>'; return;
  }
  const occ = plan.lines.find(l => l.cargoId !== line.cargoId);
  const target = occ ? occ.target : s.cargos.find(x => x.id !== line.cargoId).pos;
  const r = E.hover(s, target);
  const inv = invariants(s);
  const rigOwners = s.rigs.filter(x => x.cargoId);
  const oneRig = rigOwners.length === 1 && rigOwners[0].cargoId === c.id;
  $('#rig-halfair-verdict').innerHTML = (r.conflict && oneRig)
    ? ' <span style="color:#7fe0b0">满足：悬空不落件，仅一套吊具</span>'
    : ' <span style="color:#ff9a9a">不满足</span>';
  $('#rig-halfair').innerHTML = `
    <div class="assertrow ${r.conflict ? 'pass' : 'fail'}"><span class="mark">${r.conflict ? '✓' : '✕'}</span><span class="body">
    ${c.label} 半空，悬停目标 ${slotLabel(target.row, target.col)} · ${r.conflict ? '被占' : '未被占'}
    <div class="detail">${r.conflict ? '目标被 ' + (r.blockers || []).map(x => x.label).join('；') + ' 占用；载荷仍悬空，预约保留，不落件' : '目标为空，无冲突可复核'}</div></span></div>
    <div class="assertrow ${oneRig ? 'pass' : 'fail'}"><span class="mark">${oneRig ? '✓' : '✕'}</span><span class="body">悬挂物只属一套吊具
    <div class="detail">占用吊具 ${rigOwners.map(x => x.id + '→' + x.cargoId).join('、') || '无'}；索具组 ${s.rigSets.filter(x => x.crewCargoId).map(x => x.id + '→' + x.crewCargoId).join('、') || '无'}；不变量 ${inv.length ? inv.length + ' 项异常' : '全部成立'}</div></span></div>`;
}

// 使用示例：从校验结论到甲板操作的固定演示路径。
function renderUsage(plan) {
  const v = drillValidator(plan);
  const steps = [
    '在「吊装图 · 演练校验」选图，读失效目标区域：' + (v.failingTargets.length ? v.failingTargets.map(a => a.cargoLabel + '→' + a.targetText).join('；') : '无'),
    '看最短操作：' + (v.shortest.ok ? v.shortest.ops.length + ' 步完整卸货' : '停在 ' + labelOf(v.shortest.failStep) + '（吊点正常但无合法落点）'),
    '读「解一项占用」：' + (v.unlock ? v.unlock.label + ' → 重演完整卸货' : '无最小修复'),
    '到「甲板吊装」用当前吊装图操作；选点受图约束拦截，落点受占用图判定',
    '在「船员协作舱」逐项比对占用图，并从差异回查输入',
  ];
  $('#rig-usage').innerHTML = steps.map((t, i) => `<div class="assertrow pass"><span class="mark">${i + 1}</span><span class="body">${t}</span></div>`).join('');
}

// 交接演练：在原始甲板上按计划的最短操作跑完卸货（必要时先解开一项占用）。
function handoverPrep(plan) {
  const v = drillValidator(plan);
  if (!v.shortest.ok) {
    const unlock = v.releases.find(r => r.result.ok && r.result.complete);
    if (!unlock) return null;
    const finalS = createState(defaultScenario);
    for (const o of (unlock.result.prefix || [])) E.dispatch(finalS, o.action, o.args);
    runSequence(finalS, plan);
    return handoverReport(plan, finalS);
  }
  const s = createState(defaultScenario);
  runSequence(s, plan);
  return handoverReport(plan, s);
}

function runSequence(s, plan) {
  for (const line of plan.lines) {
    const c = s.cargos.find(x => x.id === line.cargoId);
    if (!c || c.state !== 'resting') continue;
    const rig = s.rigs.find(r => !r.cargoId && r.row === c.pos.row && (c.pos.row === 'deck' ? r.local === c.pos.local : r.col === c.pos.col));
    if (!rig) continue;
    if (!E.choosePoint(s, line.cargoId, rig.id, 2).ok) continue;
    if (!E.hook(s, line.cargoId).ok) continue;
    if (!E.lift(s).ok) continue;
    E.settle(s, line.target);
  }
}

function renderHandover(h) {
  const landings = h.landings.map(l =>
    `<tr><td>${l.cargoLabel}</td><td>${l.state}</td><td>${l.at ? slotLabel(l.at.row, l.at.col) : '-'}</td><td>${slotLabel(l.target.row, l.target.col)}</td><td class="${l.landed && l.onTarget ? 'ok' : 'bad'}">${l.landed && l.onTarget ? '✓' : '✕'}</td></tr>`).join('');
  const ropes = h.ropes.rows.map(r =>
    `<tr><td>${r.ropeName}</td><td>${r.cargoLabel}</td><td>${r.lugName}${r.lugOccupiedBy ? '（' + r.lugOccupiedBy + '）' : ''}</td><td class="${r.hungOnRig ? 'bad' : 'ok'}">${r.status}</td></tr>`).join('');
  return `<div class="muted" style="margin-bottom:8px">交货 ${h.delivered} / 上船 ${h.loaded} · 船位 ${h.shipOffset}${h.shipSettled ? ' 已停稳' : ' 漂移中'} · 落点全对：${h.onTargetAll ? '是' : '否'}</div>
    <table class="difftable"><thead><tr><th>货物</th><th>状态</th><th>落点</th><th>目标</th><th>一致</th></tr></thead><tbody>${landings}</tbody></table>
    <table class="difftable" style="margin-top:10px"><thead><tr><th>留绳</th><th>货物</th><th>吊耳</th><th>状态</th></tr></thead><tbody>${ropes}</tbody></table>
    <div class="planwarn ${h.outstanding.length ? 'bad' : 'ok'}">留绳清单：${h.outstanding.length ? h.outstanding.length + ' 条仍挂' : '全部已松（无悬挂绳）'}</div>`;
}

boot();

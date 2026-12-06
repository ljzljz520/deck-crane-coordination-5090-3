// 演练校验器：校验一段演练（操作序列），指出失效的目标区域；
// 并能搜出「吊点正常却没有合法落点」的最短操作，以及「解开哪一项占用即可重演完整卸货」。
// 合法落点取两个视阈的交集：落货区占用图判定可落（free/safeReturn），且引擎模拟落货成功。
import { createState, QUAY_COLS } from './state.js';
import * as E from './engine.js';
import { evaluateLanding, verdictText } from './occlusion.js';
import { nameLiftingPoint } from './hold.js';

const clone = s => structuredClone(s);

// 当前状态下，对预期落点逐格判定：占用图可落 且 引擎能落，才算合法落点。
export function legalLandingCells(s, projection) {
  const proj = projection || s.spec.projection;
  const out = [];
  for (const col of proj) {
    const ev = evaluateLanding(s, 'quay', col, [col]);
    if (ev.verdict !== 'free' && ev.verdict !== 'safeReturn') continue;
    if (!E.suspendedCargo(s)) { out.push(col); continue; }
    const probe = clone(s);
    if (E.settle(probe, { row: 'quay', col }).ok) out.push(col);
  }
  return out;
}

// 校验一段演练：逐步重做，最后指出失效的目标区域（预期落点里不可落的格子与原因）。
export function validateDrill(spec, steps, projection) {
  const s = createState(spec);
  const proj = projection || spec.projection;
  const log = [];
  let failedStep = null;
  steps.forEach((st, i) => {
    const r = E.dispatch(s, st.action, st.args || []);
    log.push({ seq: i + 1, action: st.action, ok: !!(r && r.ok), errs: (r && r.errs) || [] });
    if (!(r && r.ok) && failedStep === null) failedStep = i + 1;
  });
  const legal = legalLandingCells(s, proj);
  const failedTargets = proj.filter(col => !legal.includes(col)).map(col => {
    const ev = evaluateLanding(s, 'quay', col, [col]);
    return { col, verdict: ev.verdict, verdictText: verdictText(ev.verdict), reasons: ev.blockers.map(b => b.label) };
  });
  return { ok: failedStep === null && failedTargets.length === 0, steps: log, failedStep, failedTargets, legalLandings: legal };
}

// 探针：在某状态的副本上尝试「选吊点→挂钩→起吊」。任一静止货物走通即算吊点正常。
export function probeLift(s) {
  for (const c of s.cargos) {
    if (c.state !== 'resting') continue;
    const p = clone(s);
    const rig = p.rigs.find(r => !r.cargoId && r.row === c.pos.row &&
      (c.pos.row === 'deck' ? r.local === c.pos.local : r.col === c.pos.col));
    if (!rig) continue;
    if (!E.choosePoint(p, c.id, rig.id, 0).ok) continue;
    if (!E.hook(p, c.id).ok) continue;
    if (!E.lift(p).ok) continue;
    return p;
  }
  return null;
}

const drillStateKey = s =>
  s.blocks.filter(b => b.row === 'quay').map(b => b.col).sort((a, b) => a - b).join(',') +
  '|P' + s.platform.index + (s.platform.transit ? '>' + s.platform.transit.to : '') +
  '|S' + s.ship.offset + (s.ship.transit ? '>' + s.ship.transit.to : '');

// 搜索「吊点正常却没有合法落点」的最短操作序列（BFS，封格/货台/船体/推进为动作空间）。
export function findShortestNoLanding(spec, projection, maxDepth = 5) {
  const proj = projection || spec.projection;
  const isGoal = s => {
    const probe = probeLift(s);
    return !!probe && legalLandingCells(probe, proj).length === 0;
  };
  const gen = s => {
    const acts = [];
    for (const col of QUAY_COLS) {
      if (!s.blocks.some(b => b.row === 'quay' && b.col === col)) acts.push(['sealCell', ['quay', col, '演练封格']]);
    }
    acts.push(['slidePlatform', [-1]], ['slidePlatform', [1]], ['slideShip', [-1]], ['slideShip', [1]], ['advance', []]);
    return acts;
  };
  const root = createState(spec);
  if (isGoal(root)) return { found: true, steps: [], failedTargets: failedTargetsOf(root, proj) };
  const visited = new Set([drillStateKey(root)]);
  let frontier = [{ s: root, steps: [] }];
  for (let depth = 1; depth <= maxDepth; depth++) {
    const next = [];
    for (const node of frontier) {
      for (const [action, args] of gen(node.s)) {
        const s2 = clone(node.s);
        const r = E.dispatch(s2, action, args);
        if (!(r && r.ok)) continue;
        const key = drillStateKey(s2);
        if (visited.has(key)) continue;
        visited.add(key);
        const steps = [...node.steps, { action, args }];
        if (isGoal(s2)) return { found: true, steps, failedTargets: failedTargetsOf(s2, proj) };
        next.push({ s: s2, steps });
      }
    }
    frontier = next;
  }
  return { found: false, steps: [], failedTargets: [] };
}

function failedTargetsOf(s, proj) {
  const legal = legalLandingCells(s, proj);
  return proj.filter(c => !legal.includes(c)).map(col => {
    const ev = evaluateLanding(s, 'quay', col, [col]);
    return { col, verdict: ev.verdict, reasons: ev.blockers.map(b => b.label) };
  });
}

// 完整卸货重演：从给定状态出发，逐件选点→挂钩→起吊→落货（先预期落点、后全码头扫描）。
export function fullUnloadReplay(state) {
  const s = clone(state);
  const deliveries = [];
  const allCols = [...QUAY_COLS];
  let guard = 0;
  while (guard++ < 12) {
    const c = s.cargos.find(x => x.state === 'resting');
    if (!c) break;
    const rig = s.rigs.find(r => !r.cargoId && r.row === c.pos.row &&
      (c.pos.row === 'deck' ? r.local === c.pos.local : r.col === c.pos.col));
    if (!rig) return { ok: false, stuckAt: c.id, reason: '缺少同格吊具', deliveries };
    if (!E.choosePoint(s, c.id, rig.id, 0).ok) return { ok: false, stuckAt: c.id, reason: '选吊点失败', deliveries };
    if (!E.hook(s, c.id).ok) return { ok: false, stuckAt: c.id, reason: '挂钩失败', deliveries };
    if (!E.lift(s).ok) return { ok: false, stuckAt: c.id, reason: '起吊失败', deliveries };
    const legalProj = legalLandingCells(s, s.spec.projection);
    const legalAll = allCols.filter(col => {
      const ev = evaluateLanding(s, 'quay', col, [col]);
      if (ev.verdict !== 'free' && ev.verdict !== 'safeReturn') return false;
      const p = clone(s);
      return E.settle(p, { row: 'quay', col }).ok;
    });
    const col = legalProj[0] ?? legalAll[0];
    if (col == null) return { ok: false, stuckAt: c.id, reason: '没有合法落点', deliveries };
    const r = E.settle(s, { row: 'quay', col });
    if (!r.ok) return { ok: false, stuckAt: c.id, reason: '落货失败：' + r.errs.join('；'), deliveries };
    deliveries.push({ cargoId: c.id, col });
  }
  const left = s.cargos.filter(c => c.state !== 'delivered');
  return { ok: left.length === 0, deliveries, left: left.map(c => c.id) };
}

// 候选的「解开一项占用」：解除每个封格、移走每个空箱、货台驶往每一列。
export function releaseCandidates(s) {
  const cands = [];
  for (const b of s.blocks) {
    cands.push({
      kind: 'unseal', label: `解除封格 ${b.row === 'quay' ? 'Q' : 'D'}${b.col}`,
      apply: st => { st.blocks = st.blocks.filter(x => x.id !== b.id); },
    });
  }
  for (const bx of s.boxes) {
    cands.push({
      kind: 'removeBox', label: `移走${bx.label}（Q${bx.col}）`,
      apply: st => { st.boxes = st.boxes.filter(x => x.id !== bx.id); },
    });
  }
  for (const col of QUAY_COLS) {
    if (col === s.platform.index) continue;
    cands.push({
      kind: 'platform', label: `货台驶离 Q${s.platform.index} → Q${col}`,
      apply: st => { st.platform.index = col; st.platform.transit = null; },
    });
  }
  return cands;
}

// 从「没有合法落点」的状态出发，逐项解开占用，看哪一项能让完整卸货重新重演。
export function findReleaseForFullUnload(spec, steps, projection) {
  const proj = projection || spec.projection;
  const s1 = createState(spec);
  for (const st of steps) E.dispatch(s1, st.action, st.args || []);
  const results = [];
  for (const cand of releaseCandidates(s1)) {
    const s2 = clone(s1);
    cand.apply(s2);
    const probe = probeLift(s2);
    const landingRestored = !!probe && legalLandingCells(probe, proj).length > 0;
    const replay = fullUnloadReplay(s2);
    results.push({ release: cand.label, kind: cand.kind, landingRestored, fullUnloadOk: replay.ok, deliveries: replay.deliveries || [] });
  }
  return { steps, results, anyRelease: results.filter(r => r.landingRestored && r.fullUnloadOk) };
}

// 中途交接：卸货后货物落点 + 留绳清单 + 仍挂着的载荷与预约。
export function handover(s) {
  return {
    tick: s.tick,
    deliveredLandings: s.cargos.filter(c => c.state === 'delivered')
      .map(c => ({ cargoId: c.id, label: c.label, row: c.pos.row, col: c.pos.col, cell: (c.pos.row === 'quay' ? 'Q' : 'D') + c.pos.col })),
    remainingRopes: s.rigs.map(r => ({
      rigId: r.id,
      rigSetId: r.rigSetId,
      point: nameLiftingPoint(r),
      status: r.cargoId ? `悬挂 ${r.cargoId}` : (s.reservations.some(res => res.rigId === r.id) ? '已预约' : '空闲'),
      cargoId: r.cargoId,
    })),
    held: s.held ? { cargoId: s.held.cargoId, rigId: s.held.rigId, rigSetId: s.held.rigSetId } : null,
    reservations: s.reservations.map(r => ({ cargoId: r.cargoId, rigId: r.rigId, rigSetId: r.rigSetId })),
    pendingCargos: s.cargos.filter(c => c.state !== 'delivered').map(c => ({ cargoId: c.id, state: c.state })),
  };
}

// 差异回查：把两张落货区占用图的差异格，回查到产生影响的输入步骤，便于解释实际结果。
export function traceDiffToInputs(liveChart, repChart, steps) {
  const map = {};
  for (const r of liveChart.rows) for (const c of r.cells) map[c.key + ':live'] = c.verdict;
  for (const r of repChart.rows) for (const c of r.cells) map[c.key + ':rep'] = c.verdict;
  const keys = new Set(Object.keys(map).map(k => k.split(':').slice(0, 2).join(':')));
  const diffs = [];
  for (const key of keys) {
    const live = map[key + ':live'] || 'unreachable';
    const rep = map[key + ':rep'] || 'unreachable';
    if (live === rep) continue;
    const [row, colS] = key.split(':');
    diffs.push({ key, row, col: Number(colS), live, replay: rep, sources: sourcesForCell(row, Number(colS), steps) });
  }
  return diffs.sort((a, b) => (a.row === b.row ? a.col - b.col : a.row === 'deck' ? -1 : 1));
}

function sourcesForCell(row, col, steps) {
  const out = [];
  (steps || []).forEach((st, i) => {
    const a = st.action, g = st.args || [];
    let why = null;
    if ((a === 'sealCell' || a === 'unsealCell') && g[0] === row && g[1] === col) why = a === 'sealCell' ? '封格此格' : '解封此格';
    else if ((a === 'hover' || a === 'settle') && g[0] && g[0].row === row && g[0].col === col) why = a === 'hover' ? '悬停目标此格' : '落货此格';
    else if (a === 'slidePlatform' && row === 'quay') why = '货台滑移改变码头占用';
    else if (a === 'slideShip' && row === 'deck') why = '船体滑移改变甲板列';
    if (why) out.push({ seq: i + 1, action: a, why });
  });
  return out;
}

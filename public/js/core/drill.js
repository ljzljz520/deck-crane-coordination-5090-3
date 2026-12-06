// 演练校验器：在真实引擎状态上校验吊装图，指出失效的目标区域与最短操作，
// 并给出「解开一项占用即可重演完整卸货」的最小修复。
import { createState } from './state.js';
import { SCENARIOS, scenarioForPlan } from './scenarios.js';
import * as E from './engine.js';
import { occupancyChart, evaluateLanding } from './occlusion.js';
import {
  liftPointOf, lugOf, ropeOf, linesToLug, freeLugsAt, cellText,
} from './riggingPlans.js';

const clone = x => structuredClone(x);
// 图约束随之注入：共用/被占吊耳成为引擎侧真实约束。
const freshState = (plan) => createState(scenarioForPlan(plan));

function rigForCargo(s, cargoId) {
  const c = s.cargos.find(x => x.id === cargoId);
  if (!c || c.state !== 'resting') return null;
  return s.rigs.find(r => !r.cargoId && r.row === c.pos.row &&
    (c.pos.row === 'deck' ? r.local === c.pos.local : r.col === c.pos.col)) || null;
}

// —— 吊装图本身的失效（不跑引擎也能发现）——
// 每个吊耳只报一次共用 / 占用，避免同一吊耳被多绳重复计入。
export function planConflicts(plan) {
  const out = [];
  // 吊点/吊耳/绳缺失按线报。
  for (const line of plan.lines) {
    const lp = liftPointOf(plan, line);
    if (!lp) { out.push({ kind: 'missingPoint', line, cargoId: line.cargoId, detail: '吊点 ' + line.liftPointId + ' 不存在' }); }
    if (!lugOf(plan, line)) out.push({ kind: 'missingLug', line, cargoId: line.cargoId, detail: '吊耳 ' + line.lugId + ' 不存在' });
    if (!ropeOf(plan, line)) out.push({ kind: 'missingRope', line, cargoId: line.cargoId, detail: '绳 ' + line.ropeId + ' 不存在' });
  }
  // 每个吊耳按容量报；已被结构占用但已无绳则不构成吊装冲突。
  for (const lug of plan.lugs) {
    const sharers = linesToLug(plan, lug.id);
    if (lug.occupiedBy && sharers.length) out.push({ kind: 'lugOccupied', lugId: lug.id, cargoIds: sharers.map(l => l.cargoId), detail: '吊耳 ' + lug.name + ' 已被' + lug.occupiedBy + '占用，仍挂 ' + sharers.map(l => l.ropeId).join(' / ') });
    if (sharers.length > lug.capacity) out.push({ kind: 'sharedLug', lugId: lug.id, cargoIds: sharers.map(l => l.cargoId), detail: '吊耳 ' + lug.name + ' 被 ' + sharers.map(l => l.ropeId).join(' / ') + ' 共用（容量 ' + lug.capacity + '）' });
  }
  return out;
}

// 重新挂钩建议：把共用/占用吊耳上的一条绳改挂到同格空闲吊耳。
export function rehookProposal(plan, line) {
  const lp = liftPointOf(plan, line);
  if (!lp) return null;
  const free = freeLugsAt(plan, lp.cell);
  if (free.length) return { kind: 'rehook', cargoId: line.cargoId, ropeId: line.ropeId, fromLugId: line.lugId, toLugId: free[0].id, detail: '把 ' + line.ropeId + ' 改挂同格空闲吊耳 ' + free[0].name };
  return { kind: 'repoint', cargoId: line.cargoId, ropeId: line.ropeId, detail: line.ropeId + ' 同格无空闲吊耳，须换吊点或改期' };
}

// 编排器：按实际约束决定「分摊」或「重新挂钩」。
// 被占吊耳上的绳全部改挂；仅超容量的吊耳保留 capacity 条、其余改挂，并分配到各自不同的空闲吊耳。
export function planOrchestration(plan) {
  const conflicts = planConflicts(plan);
  const actions = [];
  const used = new Set();
  const badLugs = [...new Set(conflicts.filter(c => c.kind === 'sharedLug' || c.kind === 'lugOccupied').map(c => c.lugId))];
  for (const lugId of badLugs) {
    const lug = plan.lugs.find(l => l.id === lugId);
    const lines = linesToLug(plan, lugId);
    const keep = lug.occupiedBy ? 0 : Math.max(0, lug.capacity);
    for (const line of lines.slice(keep)) {
      const lp = liftPointOf(plan, line);
      if (!lp) continue;
      const free = freeLugsAt(plan, lp.cell).filter(l => !used.has(l.id) && linesToLug(plan, l.id).length === 0);
      if (free.length) {
        used.add(free[0].id);
        actions.push({ kind: 'rehook', cargoId: line.cargoId, ropeId: line.ropeId, fromLugId: line.lugId, toLugId: free[0].id, detail: '把 ' + line.ropeId + ' 改挂同格空闲吊耳 ' + free[0].name });
      } else {
        actions.push({ kind: 'repoint', cargoId: line.cargoId, ropeId: line.ropeId, detail: line.ropeId + ' 同格无空闲吊耳，须换吊点或改期' });
      }
    }
  }
  const resolved = applyRehooks(plan, actions);
  const residual = planConflicts(resolved);
  return { conflicts, actions, resolvedPlan: resolved, residual, feasible: residual.length === 0 };
}

function applyRehooks(plan, actions) {
  const p = clone(plan);
  for (const a of actions) {
    if (a.kind !== 'rehook') continue;
    const line = p.lines.find(l => l.ropeId === a.ropeId);
    if (line) line.lugId = a.toLugId;
    const rope = p.ropes.find(r => r.id === a.ropeId);
    if (rope) rope.lugId = a.toLugId;
  }
  return p;
}

// —— 引擎侧的落点可达性（针对实际有滑移货台的甲板）——
export function targetAreasForPlan(plan, fallbackProjection) {
  const s = freshState(plan);
  const projection = fallbackProjection || s.spec.projection;
  return plan.lines.map(line => {
    const cargo = s.cargos.find(c => c.id === line.cargoId);
    const lp = liftPointOf(plan, line);
    const ev = evaluateLanding(s, line.target.row, line.target.col, projection);
    // 吊点缺失是图本身的失效，优先级高于落点占用。
    const missing = !lp;
    const verdict = missing ? 'unreachable' : ev.verdict;
    const blockers = missing
      ? [{ type: 'missingPoint', label: '吊点 ' + line.liftPointId + ' 不存在（对应起吊动作失效）' }]
      : ev.blockers;
    return {
      lineId: line.id, cargoId: line.cargoId, cargoLabel: cargo && cargo.label,
      target: line.target, targetText: cellText(line.target),
      liftPoint: lp ? lp.name : null,
      missingPoint: missing, verdict, blockers,
    };
  });
}

// 全部货物的最短操作；某一吊点正常、却没有合法落点时会停在 settle。
// 所有线共用一个状态，模拟真实的一件接一件卸货（避免把前件已交付误判为共用冲突）。
export function shortestRun(plan, scenarioId, mutator) {
  const s = freshState(plan);
  if (mutator) mutator(s);
  const steps = [];
  for (const line of plan.lines) {
    const attempt = shortestLandingIn(s, plan, line);
    if (!attempt.ok) {
      return { ok: false, target: attempt.target, liftPoint: liftPointOf(plan, line) ? liftPointOf(plan, line).name : null, lineId: line.id, cargoId: line.cargoId, failStep: attempt.failStep, errs: attempt.errs, ops: steps.concat(attempt.ops), failure: attempt };
    }
    steps.push(...attempt.ops);
  }
  return { ok: true, ops: steps };
}

// 在给定状态上执行一条线的四步；失败即停，返回失败步与错误。
export function shortestLandingIn(s, plan, line) {
  const ops = [];
  const fail = (step, errs) => ({ ok: false, lineId: line.id, target: line.target, ops, failStep: step, errs });
  if (!liftPointOf(plan, line)) return fail('lift', ['吊点 ' + line.liftPointId + ' 不存在，起吊动作失效']);
  const rig = rigForCargo(s, line.cargoId);
  if (!rig) return fail('choosePoint', ['' + line.cargoId + ' 所在格没有空闲吊具']);
  const r1 = E.choosePoint(s, line.cargoId, rig.id, 0);
  ops.push({ action: 'choosePoint', args: [line.cargoId, rig.id, 0], ok: !!(r1 && r1.ok), errs: (r1 && r1.errs) || [] });
  if (!r1.ok) return fail('choosePoint', r1.errs);
  const r2 = E.hook(s, line.cargoId);
  ops.push({ action: 'hook', args: [line.cargoId], ok: !!(r2 && r2.ok), errs: (r2 && r2.errs) || [] });
  if (!r2.ok) return fail('hook', r2.errs);
  const r3 = E.lift(s);
  ops.push({ action: 'lift', args: [], ok: !!(r3 && r3.ok), errs: (r3 && r3.errs) || [] });
  if (!r3.ok) return fail('lift', r3.errs);
  const r4 = E.settle(s, line.target);
  ops.push({ action: 'settle', args: [line.target], ok: !!(r4 && r4.ok), errs: (r4 && r4.errs) || [] });
  if (!r4.ok) return fail('settle', r4.errs);
  return { ok: true, lineId: line.id, target: line.target, ops };
}

// 单条线独立起跑（保持对外接口）。
export function shortestLanding(plan, line, scenarioId, mutator) {
  const s = freshState(plan);
  if (mutator) mutator(s);
  return shortestLandingIn(s, plan, line);
}

// 「解开一项占用」枚举：移走货台 / 退回空箱 / 解开吊耳占用。每项附可执行的引擎操作。
export function releaseOptions(plan, scenarioId) {
  const options = [];
  const s0 = freshState(plan);
  const platCols = plan.lines.map(l => l.target).filter(t => t.row === 'quay').map(t => t.col);
  // 1) 若某目标列停着货台，滑走一格并停稳（两步都是真实操作）。
  for (const col of platCols) {
    if (s0.platform.index === col) {
      options.push({ id: 'move-platform', label: '把滑移货台从 Q' + col + ' 滑走一格', ops: [{ action: 'slidePlatform', args: [col >= 6 ? -1 : 1] }, { action: 'advance', args: [] }] });
    }
  }
  // 2) 目标列有空箱：落货时由引擎安全退回，属自然让位，列为观察项。
  for (const b of s0.boxes) if (platCols.includes(b.col)) options.push({ id: 'return-box-' + b.col, label: '空箱 ' + b.label + ' 在落货时安全退回 Q' + b.col, ops: [], autoBoxReturn: true });
  // 3) 吊装图层面的吊耳占用：改挂空闲吊耳（重新挂钩），计划级修复。
  const orch = planOrchestration(plan);
  if (orch.actions.some(a => a.kind === 'rehook')) options.push({ id: 'rehook-lug', label: '把暗中共用的绳改挂空闲吊耳（重新挂钩）', ops: [], planLevel: true });
  return options;
}

// 解一项占用后，能否完整重演卸货？
export function replayAfterRelease(plan, releaseId, scenarioId) {
  const orch = planOrchestration(plan);
  const effective = releaseId === 'rehook-lug' ? orch.resolvedPlan : plan;
  const opt = releaseOptions(plan, scenarioId).find(o => o.id === releaseId);
  const prefix = opt ? opt.ops : [];
  // 先用修复操作把状态准备好，再在其上求最短吊装序列。
  const run = shortestRun(effective, scenarioId, prefix.length ? (st => prefix.forEach(o => { E.dispatch(st, o.action, o.args); })) : undefined);
  if (!run.ok) return { ok: false, releaseId, failure: run };
  const s2 = freshState(effective);
  for (const o of prefix) E.dispatch(s2, o.action, o.args);
  let executed = 0;
  for (const op of run.ops) {
    const r = E.dispatch(s2, op.action, op.args);
    if (!r || !r.ok) return { ok: false, releaseId, failedAt: executed, errs: r && r.errs };
    executed++;
  }
  return { ok: true, releaseId, executed, prefix, complete: !!s2.goal.complete, goal: s2.goal, chart: occupancyChart(s2, s2.spec.projection) };
}

// 完整校验报告：失效目标区、最短操作、最小解占修复。
export function drillValidator(plan, opts = {}) {
  const scenarioId = opts.scenarioId || plan.baseScenario;
  const projection = opts.projection;
  const conflicts = planConflicts(plan);
  const targetAreas = targetAreasForPlan(plan, projection);
  // 落点不可落的目标区（引擎侧：货台/占用/漂移等）。
  const areaFails = targetAreas.filter(a => a.verdict !== 'free' && a.verdict !== 'safeReturn');
  const brokenAreas = areaFails.map(a => ({ ...a, reason: a.blockers.map(b => b.label).join('；') }));
  // 图面失效：吊点/吊耳/绳缺失按线报；吊耳共用/被占按受影响的线报。
  for (const c of conflicts) {
    if (c.line) {
      if (areaFails.some(a => a.lineId === c.line.id)) continue;
      const line = c.line; const ta = targetAreas.find(t => t.lineId === line.id);
      brokenAreas.push({ lineId: line.id, cargoId: c.cargoId, cargoLabel: ta && ta.cargoLabel, target: line.target, targetText: cellText(line.target), liftPoint: liftPointOf(plan, line) ? liftPointOf(plan, line).name : null, verdict: 'unreachable', blockers: [{ type: c.kind, label: c.detail }], reason: c.detail });
    } else if (c.cargoIds) {
      for (const cid of c.cargoIds) {
        const line = plan.lines.find(l => l.cargoId === cid); if (!line) continue;
        if (areaFails.some(a => a.lineId === line.id)) continue;
        const ta = targetAreas.find(t => t.lineId === line.id);
        brokenAreas.push({ lineId: line.id, cargoId: cid, cargoLabel: ta && ta.cargoLabel, target: line.target, targetText: cellText(line.target), liftPoint: liftPointOf(plan, line) ? liftPointOf(plan, line).name : null, verdict: 'unreachable', blockers: [{ type: c.kind, label: c.detail }], reason: c.detail });
      }
    }
  }
  const seen = new Map();
  const failingTargets = [];
  for (const a of brokenAreas) {
    if (seen.has(a.lineId)) {
      const prev = seen.get(a.lineId);
      if (!prev.reason.includes(a.reason)) { prev.reason += '；' + a.reason; prev.blockers.push(...a.blockers); }
      continue;
    }
    seen.set(a.lineId, a);
    failingTargets.push(a);
  }
  for (const a of failingTargets) a.reason = a.reason.length > 140 ? a.reason.slice(0, 140) + '…' : a.reason;
  const run = shortestRun(plan, scenarioId);
  const releases = releaseOptions(plan, scenarioId).map(o => ({ ...o, result: replayAfterRelease(plan, o.id, scenarioId) }));
  const unlock = releases.find(r => r.result.ok && r.result.complete) || null;
  return {
    planId: plan.id, planName: plan.name, scenarioId,
    conflicts, targetAreas, failingTargets,
    shortest: run, releases, unlock,
  };
}

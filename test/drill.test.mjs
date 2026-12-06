// 演练校验器 / 吊装图编排器 / 检验器 / 教学图 的行为测试（node --input-type=module）。
import assert from 'node:assert/strict';
import { createState, snapshot } from '../public/js/core/state.js';
import { SCENARIOS, defaultScenario } from '../public/js/core/scenarios.js';
import * as E from '../public/js/core/engine.js';
import { invariants, occupancyChart } from '../public/js/core/occlusion.js';
import { nameLiftingPoint, parseLiftingPoint, liftingPointsOf, HOLD_SAMPLES, holdSampleById } from '../public/js/core/hold.js';
import { DAMAGED_SCENARIOS } from '../public/js/core/scenarios.damaged.js';
import { renderTeachingDiagram, removeLiftingPoint, TEACHING_ACTIONS } from '../public/js/core/teachingDiagram.js';
import * as D from '../public/js/core/drill.js';
import { RIGGING_PLANS, LUGS, orchestrate, orchestrateForState } from '../public/js/core/riggingPlans.js';
import { checkDeckConventions, teachingFailures } from '../public/js/core/checker.js';

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); pass++; console.log('  ✓ ' + name); }
  catch (e) { fail++; console.log('  ✗ ' + name + '\n      ' + (e && e.stack ? e.stack.split('\n').slice(0, 3).join('\n      ') : e)); }
};
const fresh = () => { E.resetIds(); return createState(defaultScenario); };

console.log('\n== 货舱样例及吊点命名 ==');
t('吊点命名规范：甲板 D-L<n>，码头 Q-<列>，可解析回行列', () => {
  assert.equal(nameLiftingPoint({ row: 'deck', local: 0 }), 'D-L1');
  assert.equal(nameLiftingPoint({ row: 'deck', local: 2 }), 'D-L3');
  assert.equal(nameLiftingPoint({ row: 'quay', col: 5 }), 'Q-5');
  assert.deepEqual(parseLiftingPoint('D-L1'), { row: 'deck', local: 0 });
  assert.deepEqual(parseLiftingPoint('Q-5'), { row: 'quay', col: 5 });
  assert.equal(parseLiftingPoint('X-9'), null);
});
t('样例登记：原始材料与损坏件分列，吊点命名唯一', () => {
  assert.equal(HOLD_SAMPLES.length, 2);
  assert.equal(holdSampleById('slippage').origin, 'original');
  assert.equal(holdSampleById('slippage-damaged').repairRef, 'slippage');
  const pts = liftingPointsOf(defaultScenario);
  assert.deepEqual(pts.map(p => p.name).sort(), ['D-L1', 'D-L3', 'Q-5', 'Q-6']);
  assert.equal(new Set(pts.map(p => p.name)).size, pts.length);
});

console.log('\n== 演练校验器：指出失效的目标区域 ==');
t('校验一段演练并指出失效目标区域', () => {
  const r = D.validateDrill(defaultScenario, [
    { action: 'choosePoint', args: ['c3', 'r3', 2] },
    { action: 'hook', args: ['c3'] },
    { action: 'lift', args: [] },
  ]);
  assert.equal(r.failedStep, null);
  // 预期落点 [3,4,6]：Q6 被货台占用 → 失效目标区域应含 Q6 且给出原因
  const q6 = r.failedTargets.find(x => x.col === 6);
  assert.ok(q6, 'Q6 应列入失效目标区域');
  assert.ok(q6.reasons.some(x => x.includes('货台')));
  assert.ok(r.legalLandings.includes(3));
});
t('演练中被拒绝的动作会标记失败步', () => {
  const r = D.validateDrill(defaultScenario, [
    { action: 'choosePoint', args: ['c3', 'r1', 2] }, // r1 在甲板，c3 在码头 → 拒绝
  ]);
  assert.equal(r.failedStep, 1);
  assert.equal(r.ok, false);
});

console.log('\n== 两套吊装图与编排器 ==');
t('图一（独立承重点）→ 直接起吊', () => {
  const r = orchestrate(RIGGING_PLANS.independent);
  assert.equal(r.ok, true);
  assert.equal(r.decision, 'direct');
  assert.deepEqual(r.assignments.map(a => a.lugId), ['lug-A', 'lug-B']);
});
t('图二（两绳暗中共用已占用吊耳）→ 重新挂钩', () => {
  const r = orchestrate(RIGGING_PLANS.sharedLug);
  assert.equal(r.ok, true);
  assert.equal(r.decision, 'rehook');
  assert.ok(r.problems.some(p => p.kind === 'occupied' && p.lugId === 'lug-C'));
  assert.ok(r.problems.some(p => p.kind === 'shared'));
  // 两绳被重新挂到两只空闲吊耳
  const lugs = r.assignments.map(a => a.lugId).sort();
  assert.deepEqual(lugs, ['lug-A', 'lug-B']);
});
t('实际约束变化（单耳容量不足）→ 编排器改为分摊', () => {
  // 空闲吊耳一强一弱（10t / 4t）：14t 载荷每绳分摊 7t，弱耳装不下 → 重新挂钩无解 → 分摊
  const lugs = [
    { id: 'lug-A', label: '前主吊耳', capacity: 10, occupant: null },
    { id: 'lug-B', label: '后主吊耳', capacity: 4, occupant: null },
    { id: 'lug-C', label: '副吊耳', capacity: 20, occupant: '维保占用' },
  ];
  const r = orchestrate(RIGGING_PLANS.sharedLug, { weight: 14, lugs });
  assert.equal(r.decision, 'split');
  const total = r.assignments.reduce((s, a) => s + a.load, 0);
  assert.ok(total >= 14, '分摊总量覆盖重量');
  const capOf = id => lugs.find(l => l.id === id).capacity;
  assert.ok(r.assignments.every(a => a.load <= capOf(a.lugId)), '单耳不超容量');
  assert.ok(r.assignments.every(a => a.lugId !== 'lug-C'), '被占用吊耳不参与分摊');
});
t('相同货物在起升前均静止：半空中编排被拒绝', () => {
  const s = fresh();
  E.choosePoint(s, 'c3', 'r3', 2); E.hook(s, 'c3'); E.lift(s);
  const r = orchestrateForState(RIGGING_PLANS.independent, s);
  assert.equal(r.ok, false);
  assert.equal(r.decision, 'refuse');
  assert.ok(r.errs[0].includes('未静止'));
  // 静止时同一吊装图可编排
  const s2 = fresh();
  assert.equal(orchestrateForState(RIGGING_PLANS.independent, s2).ok, true);
});

console.log('\n== 中途交接：卸货后货物落点 + 留绳清单 ==');
t('交付一件、吊起一件后交接，落点与留绳清单可核对', () => {
  const s = fresh();
  // C箱落 Q4（空箱安全退回），随后 A箱吊起悬在半空
  E.choosePoint(s, 'c3', 'r3', 2); E.hook(s, 'c3'); E.lift(s);
  E.settle(s, { row: 'quay', col: 4 });
  E.choosePoint(s, 'c1', 'r2', 2); E.hook(s, 'c1'); E.lift(s);
  const h = D.handover(s);
  // 卸货后货物落点
  assert.deepEqual(h.deliveredLandings, [{ cargoId: 'c3', label: 'C箱', row: 'quay', col: 4, cell: 'Q4' }]);
  // 留绳清单：r2 悬挂 c1；r3 已随落货释放到 Q4 且空闲
  const r2 = h.remainingRopes.find(x => x.rigId === 'r2');
  const r3 = h.remainingRopes.find(x => x.rigId === 'r3');
  assert.equal(r2.status, '悬挂 c1');
  assert.equal(r2.point, 'D-L1');
  assert.equal(r3.status, '空闲');
  assert.equal(r3.point, 'Q-4');
  // 仍挂着的载荷与待办
  assert.deepEqual(h.held, { cargoId: 'c1', rigId: 'r2', rigSetId: 's2' });
  assert.ok(h.pendingCargos.some(c => c.cargoId === 'c1' && c.state === 'hovering'));
  assert.ok(h.pendingCargos.some(c => c.cargoId === 'c2'));
});

console.log('\n== 最短无落点操作 + 解开一项占用重演完整卸货 ==');
t('演练校验器寻出吊点正常却没有合法落点的最短操作', () => {
  const r = D.findShortestNoLanding(defaultScenario);
  assert.equal(r.found, true);
  assert.equal(r.steps.length, 2, JSON.stringify(r.steps));
  // 重放该操作：吊点仍正常（可起吊），但预期落点无一合法
  const s = createState(defaultScenario);
  for (const st of r.steps) E.dispatch(s, st.action, st.args);
  const probe = D.probeLift(s);
  assert.ok(probe, '吊点正常：选点/挂钩/起吊均通过');
  assert.equal(D.legalLandingCells(probe, s.spec.projection).length, 0);
  // 失效目标区域覆盖全部预期落点
  assert.deepEqual(r.failedTargets.map(x => x.col).sort(), [3, 4, 6]);
});
t('解开一项占用便能重演完整卸货', () => {
  const shortest = D.findShortestNoLanding(defaultScenario);
  const rel = D.findReleaseForFullUnload(defaultScenario, shortest.steps);
  assert.ok(rel.anyRelease.length >= 1, '至少存在一项可解开的占用');
  const unseal3 = rel.results.find(x => x.release === '解除封格 Q3');
  assert.ok(unseal3 && unseal3.landingRestored && unseal3.fullUnloadOk);
  assert.equal(unseal3.deliveries.length, 3);
});

console.log('\n== 可运行的检验器：约定 + 文件位置 + 具体修正项 ==');
t('原始材料全部通过', () => {
  const r = checkDeckConventions(SCENARIOS.slippage);
  assert.equal(r.fail, 0, JSON.stringify(r.findings.filter(f => !f.ok), null, 1));
});
t('损坏件逐项给出文件位置与修正项', () => {
  const r = checkDeckConventions(DAMAGED_SCENARIOS.slippageDamaged);
  assert.ok(r.fail >= 5);
  for (const f of r.findings.filter(x => !x.ok)) {
    assert.equal(f.file, 'public/js/core/scenarios.damaged.js');
    assert.ok(f.where && f.fix, '每项发现都有位置与修正项');
  }
  const ids = r.findings.filter(x => !x.ok).map(x => x.id);
  for (const expect of ['cargo-has-lifting-point', 'rigset-crew-exists', 'projection-in-range', 'platform-in-range', 'teaching-points-present', 'full-unload-replayable']) {
    assert.ok(ids.includes(expect), '缺少检验项 ' + expect);
  }
});

console.log('\n== 教学图：移走一处吊点 → 点出失效动作 ==');
t('移走 D-L1 后，检验器点出 ta-5/6/7 失效', () => {
  const { spec: damaged, removed } = removeLiftingPoint(defaultScenario, 'D-L1');
  assert.equal(removed.rigId, 'r2');
  // 原样例不受影响
  assert.ok(liftingPointsOf(defaultScenario).some(p => p.name === 'D-L1'));
  const fails = teachingFailures(damaged);
  assert.deepEqual(fails.map(f => f.actionId), ['ta-5', 'ta-6', 'ta-7']);
  const report = checkDeckConventions(damaged);
  const teach = report.findings.find(f => f.id === 'teaching-points-present');
  assert.equal(teach.ok, false);
  assert.ok(teach.detail.includes('ta-5'));
});
t('教学图可渲染且包含吊点清单', () => {
  const txt = renderTeachingDiagram(defaultScenario);
  assert.ok(txt.includes('D-L1') && txt.includes('Q-5') && txt.includes('货台'));
  assert.equal(TEACHING_ACTIONS.length, 12);
});

console.log('\n== 半空目标被占：落货区占用图复核「悬挂物只属一套吊具」 ==');
t('载荷半空时目标位被占，占用图复核既有要求仍成立', () => {
  const s = fresh();
  E.choosePoint(s, 'c3', 'r3', 2); E.hook(s, 'c3'); E.lift(s);
  const r = E.hover(s, { row: 'quay', col: 4 }); // Q4 空箱 → 半空目标被占
  assert.equal(r.conflict, true);
  // 落货区占用图复核：Q4 仍为空箱占位（可安全退回），载荷悬在半空
  const chart = occupancyChart(s, s.spec.projection);
  const q4 = chart.rows.find(x => x.row === 'quay').cells.find(c => c.col === 4);
  assert.equal(q4.verdict, 'safeReturn');
  // 既有要求：悬挂物只属一套吊具
  assert.deepEqual(invariants(s), []);
  const c3 = s.cargos.find(c => c.id === 'c3');
  const holders = s.rigs.filter(x => x.cargoId === 'c3');
  assert.equal(holders.length, 1, '悬挂物只属一套吊具');
  assert.equal(c3.rigSetId, holders[0].rigSetId);
  assert.equal(s.cargos.filter(o => o.rigSetId === c3.rigSetId).length, 1);
});

console.log('\n== 原始材料保留 ==');
t('滑移货台甲板原始材料保持原样', () => {
  const o = SCENARIOS.slippage;
  assert.equal(o.id, 'slippage');
  assert.deepEqual(o.projection, [3, 4, 6]);
  assert.deepEqual(o.rigs.map(r => r.id), ['r1', 'r2', 'r3', 'r4']);
  assert.deepEqual(o.cargos.map(c => c.id), ['c3', 'c1', 'c2']);
  assert.equal(o.platform.index, 6);
  assert.equal(o.ship.offset, 0);
  assert.deepEqual(o.rigSets.map(x => x.id), ['s1', 's2', 's3', 's4']);
});

console.log('\n== 差异回查：从占用图差异回查输入 ==');
t('占用图标记的差异可回查到产生影响的输入步骤', () => {
  const s0 = fresh();
  const init = snapshot(s0);
  const s = fresh();
  E.perform(s, 'choosePoint', ['c3', 'r3', 2]);
  E.perform(s, 'hook', ['c3']);
  E.perform(s, 'lift', []);
  E.perform(s, 'sealCell', ['quay', 3, '演练封格']);
  // 重放到第 3 步（未封格）与本次（已封格）比对
  const rep = E.replayFrom(defaultScenario, init, s.history, 3);
  const liveChart = occupancyChart(s, s.spec.projection);
  const repChart = occupancyChart(rep, s.spec.projection);
  const diffs = D.traceDiffToInputs(liveChart, repChart, s.history);
  const q3 = diffs.find(d => d.key === 'quay:3');
  assert.ok(q3, 'quay:3 应出现差异');
  assert.equal(q3.live, 'blocked');
  assert.equal(q3.replay, 'free');
  assert.ok(q3.sources.some(x => x.seq === 4 && x.action === 'sealCell'), '差异回查到第 4 步封格输入');
});

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);

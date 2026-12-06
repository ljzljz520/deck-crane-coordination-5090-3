// 新能力测试：两套吊装图、演练校验器、约定检验器、交接与差异回查。
import assert from 'node:assert/strict';
import { createState } from '../public/js/core/state.js';
import { defaultScenario, scenarioForPlan } from '../public/js/core/scenarios.js';
import { RIGGING_PLANS, riggingPlanList, planWithoutLiftPoint } from '../public/js/core/riggingPlans.js';
import { drillValidator, planOrchestration, planConflicts } from '../public/js/core/drill.js';
import { deckContractReport, originalMaterial, traceDiffToInputs } from '../public/js/core/contract.js';
import { handoverReport } from '../public/js/core/handover.js';
import * as E from '../public/js/core/engine.js';
import { invariants } from '../public/js/core/occlusion.js';

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); pass++; console.log('  ✓ ' + name); }
  catch (e) { fail++; console.log('  ✗ ' + name + '\n      ' + (e && e.stack ? e.stack.split('\n').slice(0, 3).join('\n      ') : e)); }
};

const independent = RIGGING_PLANS.independent;
const sharedLug = RIGGING_PLANS.sharedLug;

console.log('\n== 两套吊装图对齐 ==');
t('两套图共用同一批货与同一张滑移甲板', () => {
  assert.equal(independent.baseScenario, sharedLug.baseScenario);
  assert.deepEqual(independent.lines.map(l => l.cargoId).sort(), ['c1', 'c2', 'c3']);
  assert.deepEqual(sharedLug.lines.map(l => l.cargoId).sort(), ['c1', 'c2', 'c3']);
});
t('第二套两条绳暗中共用一个已占用的吊耳', () => {
  const lug = sharedLug.lugs.find(l => l.id === 'lug-d2');
  assert.ok(lug && lug.occupiedBy, 'L-D2 应已被占用');
  const sharers = sharedLug.lines.filter(l => l.lugId === 'lug-d2');
  assert.equal(sharers.length, 2);
  assert.ok(sharers.some(l => l.ropeId === 'rope-c1') && sharers.some(l => l.ropeId === 'rope-c2'));
});
t('第一套每件货各有独立吊耳', () => {
  for (const line of independent.lines) {
    const sharers = independent.lines.filter(l => l.lugId === line.lugId);
    assert.equal(sharers.length, 1, line.lugId + ' 不应被共用');
  }
});

console.log('\n== 演练校验器指失效目标区 ==');
t('第一套：吊点 P-D2 正常但 Q6 无合法落点', () => {
  const v = drillValidator(independent);
  assert.ok(v.failingTargets.some(a => a.target.col === 6 && a.verdict === 'conflict'));
  assert.equal(v.shortest.ok, false);
  assert.equal(v.shortest.failStep, 'settle');
  assert.equal(v.shortest.liftPoint, 'P-D2');
});
t('第二套：共享吊耳成为起吊入口的失败点', () => {
  const v = drillValidator(sharedLug);
  assert.ok(v.failingTargets.some(a => /L-D2/.test(a.reason)));
  assert.equal(v.shortest.ok, false);
  assert.equal(v.shortest.failStep, 'choosePoint');
  assert.ok(v.shortest.errs.some(e => e.includes('占用')));
});
t('教学图移走 P-D2 → 起吊动作失效', () => {
  const broken = { ...planWithoutLiftPoint(independent), id: 'broken', name: '损坏' };
  const v = drillValidator(broken);
  assert.ok(v.failingTargets.some(a => a.verdict === 'unreachable' && /lp-d2/.test(a.reason)));
  assert.equal(v.shortest.failStep, 'lift');
});
t('最短操作与「正常吊点但无落点」语义一致', () => {
  const v = drillValidator(independent);
  // 前 8 步是两件货各四步；第三步 c2 停在 settle（第 12 步）。
  assert.equal(v.shortest.ops.length, 12);
  assert.equal(v.shortest.ops.at(-1).action, 'settle');
});

console.log('\n== 解一项占用可重演完整卸货 ==');
t('第一套：移走货台一项即可完整卸货', () => {
  const v = drillValidator(independent);
  const unlock = v.releases.find(r => r.result.ok && r.result.complete);
  assert.ok(unlock);
  assert.equal(unlock.id, 'move-platform');
});
t('第二套：改挂暗中共用绳即可完整卸货', () => {
  const v = drillValidator(sharedLug);
  const unlock = v.releases.find(r => r.id === 'rehook-lug');
  assert.ok(unlock && unlock.result.ok && unlock.result.complete, JSON.stringify(unlock && unlock.result));
});
t('编排器按实际约束分摊/重新挂钩且可行', () => {
  const o = planOrchestration(sharedLug);
  assert.ok(o.feasible);
  assert.ok(o.actions.some(a => a.kind === 'rehook'));
  assert.equal(planConflicts(o.resolvedPlan).length, 0);
});
t('第一套编排器无需重新挂钩', () => {
  const o = planOrchestration(independent);
  assert.equal(o.actions.length, 0);
  assert.ok(o.feasible);
});

console.log('\n== 甲板约定检验器 ==');
t('针对滑移甲板给出文件位置与修正项', () => {
  const report = deckContractReport(defaultScenario, riggingPlanList);
  assert.equal(report.pass, false);
  const platformFix = report.fixes.find(f => f.id === 'platform-vs-projection');
  assert.ok(platformFix);
  assert.ok(/scenarios\.js/.test(platformFix.file));
});
t('装卸前的静止约定成立', () => {
  const report = deckContractReport(defaultScenario, riggingPlanList);
  const resting = report.rows.find(r => r.id === 'resting-before-lift');
  assert.ok(resting.pass);
});
t('原始材料保留未经修改的滑移甲板', () => {
  const mat = originalMaterial(defaultScenario);
  assert.equal(mat.source, 'public/js/core/scenarios.js');
  assert.equal(mat.spec.platform.index, 6);
  assert.equal(mat.spec.cargos.length, 3);
});

console.log('\n== 中途交接：落点与留绳 ==');
function deliverAll(plan, preOps = []) {
  const s = createState(scenarioForPlan(plan));
  for (const op of preOps) E.dispatch(s, op.action, op.args);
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
  return s;
}
t('中途交接核对卸货后落点', () => {
  const s = deliverAll(independent, [{ action: 'slidePlatform', args: [-1] }, { action: 'advance', args: [] }]);
  const h = handoverReport(independent, s);
  assert.equal(h.delivered, 3);
  assert.ok(h.onTargetAll);
  assert.ok(h.shipSettled);
});
t('留绳清单在落货后无悬挂绳', () => {
  const s = deliverAll(independent, [{ action: 'slidePlatform', args: [-1] }, { action: 'advance', args: [] }]);
  const h = handoverReport(independent, s);
  assert.equal(h.outstanding.length, 0);
  assert.ok(h.ropes.rows.every(r => r.status === '已卸下'));
});
t('交接单逐格落点与目标一致', () => {
  const s = deliverAll(independent, [{ action: 'slidePlatform', args: [-1] }, { action: 'advance', args: [] }]);
  const h = handoverReport(independent, s);
  for (const l of h.landings) {
    assert.ok(l.landed && l.onTarget, l.cargoLabel + ' 未达目标');
  }
});

console.log('\n== 差异回查输入 ==');
t('占用图差异能回查到落货/预约输入', () => {
  const s = deliverAll(independent, [{ action: 'slidePlatform', args: [-1] }, { action: 'advance', args: [] }]);
  const diffs = [{ key: 'quay:3', live: '可落', rep: '可落', same: false }];
  const traces = traceDiffToInputs(s, diffs, s.history);
  assert.equal(traces.length, 1);
  assert.ok(traces[0].reasons.length >= 1);
});

console.log('\n== 半空目标被占 → 只属一套吊具 ==');
t('悬停冲突时载荷仍悬空且只属一套吊具', () => {
  const s = createState(scenarioForPlan(independent));
  const rig = s.rigs.find(r => r.row === 'quay' && r.col === 5);
  E.choosePoint(s, 'c3', rig.id, 2); E.hook(s, 'c3'); E.lift(s);
  const r = E.hover(s, { row: 'quay', col: 4 }); // 空箱 Q4
  assert.ok(r.conflict);
  assert.deepEqual(invariants(s), []);
  const owners = s.rigs.filter(x => x.cargoId);
  assert.equal(owners.length, 1);
});

console.log('\n== 图约束接回甲板入口 ==');
t('第二套选点被吊耳占用拦下', () => {
  const s = createState(scenarioForPlan(sharedLug));
  const r = E.choosePoint(s, 'c1', 'r2', 2);
  assert.equal(r.ok, false);
  assert.ok(r.errs.some(e => e.includes('占用') || e.includes('共用')));
});
t('第一套同一点位可选', () => {
  const s = createState(scenarioForPlan(independent));
  const r = E.choosePoint(s, 'c1', 'r2', 2);
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(invariants(s), []);
});

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);

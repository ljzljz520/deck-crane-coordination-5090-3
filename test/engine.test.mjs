// 甲板吊装引擎的行为测试（node --input-type=module）。
import assert from 'node:assert/strict';
import { createState, snapshot, deckCol } from '../public/js/core/state.js';
import { defaultScenario } from '../public/js/core/scenarios.js';
import * as E from '../public/js/core/engine.js';
import { invariants, occupancyChart, evaluateLanding, consequenceOf } from '../public/js/core/occlusion.js';

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); pass++; console.log('  ✓ ' + name); }
  catch (e) { fail++; console.log('  ✗ ' + name + '\n      ' + (e && e.stack ? e.stack.split('\n').slice(0, 3).join('\n      ') : e)); }
};
const fresh = () => { E.resetIds(); return createState(defaultScenario); };

console.log('\n== 独立断言 / 不变量 ==');
t('初始状态满足不变量', () => assert.deepEqual(invariants(fresh()), []));

console.log('\n== 选吊点 · 指挥装卸 ==');
t('吊具不在同格时拒绝选点', () => {
  const s = fresh();
  const r = E.choosePoint(s, 'c3', 'r1', 0); // r1 在甲板，c3 在码头
  assert.equal(r.ok, false);
  assert.ok(r.errs.some(e => e.includes('不在')));
});
t('选点后三者一致预约', () => {
  const s = fresh();
  const r = E.choosePoint(s, 'c3', 'r3', 2);
  assert.ok(r.ok, JSON.stringify(r));
  const set = s.rigSets.find(x => x.id === 's3');
  assert.equal(set.crewCargoId, 'c3');
  assert.equal(s.crew.find(c => c.id === 'crew-d').busyWith, 'c3');
  const res = s.reservations.find(x => x.cargoId === 'c3');
  assert.ok(res);
  assert.deepEqual(res.kinds, ['rig', 'slot', 'crew', 'station']);
});

console.log('\n== 起吊：占用索具与落脚区 ==');
t('起吊占用吊具和落脚区', () => {
  const s = fresh();
  assert.ok(E.choosePoint(s, 'c3', 'r3', 2).ok);
  assert.ok(E.hook(s, 'c3').ok);
  const r = E.lift(s);
  assert.ok(r.ok, JSON.stringify(r));
  const c = s.cargos.find(c => c.id === 'c3');
  assert.equal(c.state, 'hovering');
  const rig = s.rigs.find(x => x.id === 'r3');
  assert.equal(rig.cargoId, 'c3');
  assert.deepEqual(invariants(s), []);
});
t('悬挂物只属一套吊具（第二件不能复用）', () => {
  const s = fresh();
  E.choosePoint(s, 'c3', 'r3', 2); E.hook(s, 'c3'); E.lift(s);
  const r = E.choosePoint(s, 'c1', 'r3', 2);
  assert.equal(r.ok, false);
  assert.ok(r.errs.some(e => e.includes('预约')));
});

console.log('\n== 载荷半空时目标位被占 ==');
t('半空中目标被占 → hover 冲突并保留悬空', () => {
  const s = fresh();
  E.choosePoint(s, 'c3', 'r3', 2); E.hook(s, 'c3'); E.lift(s);
  // 把 c3 悬到 Q4（空箱所在），落货前先 hover 就能看到冲突。
  const r = E.hover(s, { row: 'quay', col: 4 });
  assert.equal(r.ok, true);
  assert.equal(r.conflict, true);
  assert.equal(s.cargos.find(c => c.id === 'c3').state, 'hovering');
  assert.equal(s.goal.conflictEvents, 1);
});
t('占用图能预先给出这次输入的后果', () => {
  const s = fresh();
  const cons = consequenceOf(s, [3, 4, 6]);
  assert.ok(cons.counts.conflicts >= 1, JSON.stringify(cons.counts));
  const at6 = cons.entries.find(e => e.row === 'quay' && e.col === 6);
  assert.equal(at6.verdict, 'conflict');
  const at3 = cons.entries.find(e => e.row === 'quay' && e.col === 3);
  assert.equal(at3.verdict, 'free');
});

console.log('\n== 故意在预约落点放空箱 ==');
t('空箱在落点，起吊箱安全退回并让出位置', () => {
  const s = fresh();
  // 空箱在 Q4；把 c3 悬停到 Q4，再落货。
  E.choosePoint(s, 'c3', 'r3', 2); E.hook(s, 'c3'); E.lift(s);
  const r = E.settle(s, { row: 'quay', col: 4 });
  assert.ok(r.ok, JSON.stringify(r));
  assert.ok(r.boxReturned, 'should report box returned');
  assert.equal(s.cargos.find(c => c.id === 'c3').state, 'delivered');
  assert.equal(s.cargos.find(c => c.id === 'c3').pos.col, 4);
  assert.deepEqual(invariants(s), []);
  const box = s.boxes.find(b => b.id === r.boxReturned.id);
  assert.equal(box.col, r.boxReturned.to);
  assert.ok(box.col !== 4);
});
t('空箱退回后占用图在 Q4 显示载荷', () => {
  const s = fresh();
  E.choosePoint(s, 'c3', 'r3', 2); E.hook(s, 'c3'); E.lift(s); E.settle(s, { row: 'quay', col: 4 });
  const chart = occupancyChart(s, s.spec.projection);
  const cells = chart.rows.find(r => r.row === 'quay').cells;
  const q4 = cells.find(c => c.col === 4);
  assert.equal(q4.cargo.id, 'c3');
  assert.equal(q4.box, null);
});

console.log('\n== 船体滑移 · 漂移占两目标区 ==');
t('漂移中船体同时占据两个目标区', () => {
  const s = fresh();
  // 把两件甲板货先卸下，否则滑移会被 held 检查挡住？没有 held 即可滑。
  const r = E.slideShip(s, 1);
  assert.ok(r.ok, JSON.stringify(r));
  // 漂移中：evaluateLanding 甲板格候选应含 from 与 to 两个。
  const ev = evaluateLanding(s, 'deck', deckCol(1, 0), [3]);
  assert.equal(ev.candidates.length, 2, 'ship transit exposes two candidate windows');
});
t('滑移停稳后甲板格按新偏移换算', () => {
  const s = fresh();
  E.slideShip(s, 1); E.advanceTransits(s);
  assert.equal(s.ship.offset, 1);
  const c1 = s.cargos.find(c => c.id === 'c1');
  const col = deckCol(s.ship.offset, c1.pos.local);
  assert.equal(col, 7);
});

console.log('\n== 临时封格 · 解除后下一件取得正确位置 ==');
t('封格让船体跨格；解除后下一件仍取正确落点', () => {
  const s = fresh();
  // 封码头 Q3，阻止船体靠泊该格。
  assert.ok(E.sealCell(s, 'quay', 3).ok);
  const ev = evaluateLanding(s, 'quay', 3, [3]);
  assert.equal(ev.verdict, 'blocked');
  assert.ok(E.unsealCell(s, 'quay', 3).ok);
  // 解除后：c3 落到 Q3 应成功。
  E.choosePoint(s, 'c3', 'r3', 2); E.hook(s, 'c3'); E.lift(s);
  const r = E.settle(s, { row: 'quay', col: 3 });
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal(s.cargos.find(c => c.id === 'c3').pos.col, 3);
});
t('封格占用时拒绝落在该格', () => {
  const s = fresh();
  E.choosePoint(s, 'c3', 'r3', 2); E.hook(s, 'c3'); E.lift(s);
  E.sealCell(s, 'quay', 3);
  const r = E.settle(s, { row: 'quay', col: 3 });
  assert.equal(r.ok, false);
});

console.log('\n== 局内目标 · 进度 · 占用图解释 ==');
t('三件交付后目标完成', () => {
  const s = fresh();
  const deliver = (cid, rig, col) => { assert.ok(E.choosePoint(s, cid, rig, 2).ok, 'choose ' + cid); assert.ok(E.hook(s, cid).ok, 'hook ' + cid); assert.ok(E.lift(s).ok, 'lift ' + cid); assert.ok(E.settle(s, { row: 'quay', col }).ok, 'settle ' + cid); };
  deliver('c3', 'r3', 3);
  // c1 吊具在甲板，需先把它挪位；直接选 c1 的吊具 r2。
  deliver('c1', 'r2', 2);
  deliver('c2', 'r1', 1);
  assert.equal(s.goal.complete, true, JSON.stringify(s.goal));
  assert.equal(s.goal.done.unload + s.goal.done.load, 3);
});

console.log('\n== 重放 · 逐步比对 ==');
t('perform 记录动作且可从快照逐步重做', () => {
  const s0 = fresh();
  const init = snapshot(s0);
  const s = fresh();
  E.perform(s, 'choosePoint', ['c3', 'r3', 2]);
  E.perform(s, 'hook', ['c3']);
  E.perform(s, 'lift', ['c3']);
  E.perform(s, 'hover', [{ row: 'quay', col: 6 }]);
  const last = E.replayFrom(defaultScenario, init, s.history, s.history.length);
  assert.deepEqual(invariants(last), []);
  const chart0 = occupancyChart(s, s.spec.projection);
  const chartR = occupancyChart(last, last.spec.projection);
  assert.deepEqual(chartR.counts, chart0.counts);
  assert.equal(s.history.length, 4);
});
t('逐步比对可返回 k=0..N 的占用图', () => {
  const s0 = fresh(); const init = snapshot(s0); const s = fresh();
  E.perform(s, 'slideShip', [1]);
  E.perform(s, 'advance', []);
  const rows = E.replayCompare(defaultScenario, init, s.history, occupancyChart);
  assert.equal(rows.length, 3);
  assert.ok(rows.every(r => r.chart && r.chart.rows.length === 2));
});

console.log('\n== 独立参照 ==');
t('占用图 entry 是纯数据、可比较', () => {
  const s = fresh();
  const a = occupancyChart(s, [3]);
  const b = occupancyChart(s, [3]);
  assert.deepEqual(a.counts, b.counts);
  assert.equal(a.rows.length, 2);
  assert.ok(a.cols.length >= 8);
});

console.log('\n== 滑移后重定位 + 一致预约 ==');
t('船体滑移后仍能把吊具选到新格并完成吊运', () => {
  const s = fresh();
  E.choosePoint(s, 'c1', 'r2', 2); E.hook(s, 'c1'); E.lift(s);
  E.settle(s, { row: 'quay', col: 2 });
  assert.ok(E.slideShip(s, 1).ok); E.advanceTransits(s);
  assert.equal(deckCol(s.ship.offset, 2), 9);
  const r = E.choosePoint(s, 'c2', 'r1', 2);
  assert.ok(r.ok, JSON.stringify(r));
  assert.ok(E.hook(s, 'c2').ok);
  assert.ok(E.lift(s).ok);
  assert.deepEqual(invariants(s), []);
});

console.log('\n== 落货后释放一致预约 ==');
t('交付后吊具/索具组/船员/货位预约全部释放', () => {
  const s = fresh();
  E.choosePoint(s, 'c3', 'r3', 2); E.hook(s, 'c3'); E.lift(s);
  E.settle(s, { row: 'quay', col: 7 });
  assert.equal(s.reservations.filter(r => r.cargoId === 'c3').length, 0, 'stale reservation left');
  assert.equal(s.rigSets.find(x => x.id === 's3').crewCargoId, null);
  assert.equal(s.crew.find(c => c.id === 'crew-d').busyWith, null);
  assert.equal(s.rigs.find(r => r.id === 'r3').cargoId, null);
  assert.deepEqual(invariants(s), []);
  const chart = occupancyChart(s, s.spec.projection);
  const q5 = chart.rows.find(r => r.row === 'quay').cells.find(c => c.col === 5);
  assert.ok(!q5.reserved, 'rig never returned to Q5? (rig moved to delivered cell)');
});

console.log('\n== 全交付后不变量仍成立 ==');
t('三件交付后无残留预约且不变量为零', () => {
  const s = fresh();
  const deliver = (cid, rig, col) => {
    assert.ok(E.choosePoint(s, cid, rig, 2).ok, cid); assert.ok(E.hook(s, cid).ok, cid);
    assert.ok(E.lift(s).ok, cid); assert.ok(E.settle(s, { row: 'quay', col }).ok, cid);
  };
  deliver('c3', 'r3', 7); deliver('c1', 'r2', 1); deliver('c2', 'r1', 2);
  assert.equal(s.reservations.length, 0, JSON.stringify(s.reservations));
  assert.ok(s.crew.every(c => !c.busyWith), 'crew still busy');
  assert.deepEqual(invariants(s), []);
  assert.equal(s.goal.complete, true);
});

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);

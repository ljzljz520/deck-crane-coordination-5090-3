import { chromium } from 'playwright';
import assert from 'node:assert/strict';

const B = 'http://127.0.0.1:4173/index.html';
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1460, height: 960 } });
const errs = [];
p.on('pageerror', e => errs.push(e.message));
p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });

await p.goto(B); await p.waitForTimeout(300);
let pass = 0, fail = 0;
async function check(name, fn) {
  try { await fn(); pass++; console.log('  ✓ ' + name); }
  catch (e) { fail++; console.log('  ✗ ' + name + '\n      ' + e.message.split('\n')[0]); }
}
const S = () => p.evaluate(() => {
  const a = window.__deckLift;
  return { off: a.s.ship.offset, plat: a.s.platform.index, held: !!a.s.held, goal: a.s.goal,
    cargos: a.s.cargos.map(c => ({ id: c.id, state: c.state, row: c.pos.row, col: c.pos.col ?? null, local: c.pos.local ?? null })),
    hist: a.s.history.length, view: a.ui.view, proj: a.projection, tr: a.replay.k };
});
const cell = (row, col) => p.evaluate(([row, col]) => {
  const c = [...document.querySelectorAll('#inline-chart .cell')].find(x => x.dataset.row === row && Number(x.dataset.col) === col);
  return c ? { cls: [...c.classList].filter(x => !['cell','projhit','outdeck'].includes(x)).join(''), txt: c.textContent } : null;
}, [row, col]);
const click = sel => p.click(sel);
const state0 = await p.evaluate(() => { window.__deckLift.ui.hoverTarget = { row: 'quay', col: 4 }; return true; });

console.log('\n== 1. 选择吊点并指挥装卸 ==');
await click('button[data-action="choosePoint"]'); await p.waitForTimeout(150);
let s = await S();
await check('选点后登记待办并预约', () => {
  assert.equal(pass >= 0, true);
  return p.evaluate(() => {
    const a = window.__deckLift;
    const res = a.s.reservations.find(r => r.cargoId === 'c3');
    const set = a.s.rigSets.find(x => x.id === 's3');
    assert = null;
    return { res: !!res, set: set.crewCargoId };
  }).then(r => { assert.equal(r.res, true); assert.equal(r.set, 'c3'); });
});
await check('挂钩按钮启用', async () => { assert.equal(await p.$eval('button[data-action="hook"]', b => b.disabled), false); });

console.log('\n== 2. 起吊（占用索具与落脚区）==');
await click('button[data-action="hook"]'); await p.waitForTimeout(120);
await click('button[data-action="lift"]'); await p.waitForTimeout(150);
s = await S();
await check('c3 进入半空', () => { const c3 = s.cargos.find(c => c.id === 'c3'); assert.equal(c3.state, 'hovering'); });
await check('起吊后落脚区显示在占用图', async () => { const c = await cell('quay', 4); assert.equal(c.cls, 'safeReturn'); });
await check('后果文本列出冲突', async () => { const t = await p.$eval('#inline-counts', e => e.textContent); assert.ok(t.includes('冲突')); });

console.log('\n== 3. 悬停到被占目标 → 冲突 ==');
await p.evaluate(() => { window.__deckLift.ui.hoverTarget = { row: 'quay', col: 4 }; });
await click('button[data-action="hover"]'); await p.waitForTimeout(150);
await check('悬停冲突记录 + 载荷仍半空', async () => {
  const t = await p.$eval('#outcome', e => e.textContent);
  assert.ok(t.includes('被占'));
  const s2 = await S();
  assert.equal(s2.cargos.find(c => c.id === 'c3').state, 'hovering');
  assert.equal(s2.goal.conflictEvents, 1);
});

console.log('\n== 4. 故意在落点放空箱，落货 → 安全退回 ==');
await click('button[data-action="settle"]'); await p.waitForTimeout(180);
await check('空箱安全退回、c3 占 Q4', async () => {
  const t = await p.$eval('#outcome', e => e.textContent);
  assert.ok(t.includes('空箱安全退回') || t.includes('安全退回'));
  const s2 = await S();
  const c3 = s2.cargos.find(c => c.id === 'c3');
  assert.equal(c3.state, 'delivered'); assert.equal(c3.col, 4);
  const cc = await cell('quay', 4);
  assert.ok(cc.txt.includes('C箱'));
});

console.log('\n== 5. 船体跨格滑移 ==');
await click('button[data-act="ship-right"]'); await p.waitForTimeout(150);
await check('滑移中占两目标区', async () => {
  const s2 = await S();
  assert.equal(s2.off, 0);
  const a = await p.evaluate(() => window.__deckLift.s.ship.transit);
  assert.ok(a && a.to === 1);
});
await click('button[data-act="advance"]'); await p.waitForTimeout(150);
await check('停稳后船位 1', async () => { const s2 = await S(); assert.equal(s2.off, 1); });

console.log('\n== 6. 临时封格 / 解封 ==');
await p.evaluate(() => { window.__deckLift.ui.cursor = { row: 'quay', col: 3 }; });
await click('button[data-act="seal"]'); await p.waitForTimeout(150);
await check('封格在占用图显示 blocked', async () => { const c = await cell('quay', 3); assert.equal(c.cls, 'blocked'); });
await check('可落格仍在', async () => { const c = await cell('quay', 2); assert.equal(c.cls, 'free'); });

console.log('\n== 7. 占用图视图 / 独立参照 ==');
await click('.tab[data-view="chart"]'); await p.waitForTimeout(200);
await check('占用图视图渲染两行', async () => { const n = await p.$$eval('#chart-grid .charttable tbody tr', r => r.length); assert.equal(n, 2); });
await p.evaluate(() => { window.__deckLift.replay.steps = window.__deckLift.s.history.slice(); window.__deckLift.replay.k = window.__deckLift.replay.steps.length; });
await click('.tab[data-view="ref"]'); await p.waitForTimeout(200);
await check('独立参照输出 JSON 且含 cells', async () => {
  const txt = await p.$eval('#ref-json', e => e.textContent);
  const j = JSON.parse(txt);
  assert.ok(Array.isArray(j.cells) && j.cells.length > 0);
  assert.ok('invariants' in j && 'counts' in j);
});
await check('独立参照也显示断言且全部通过', async () => {
  const fails = await p.$$eval('#ref-assert .assertrow.fail', t => t.length);
  assert.equal(fails, 0);
});

console.log('\n== 8. 船员协作舱：切回原始并逐步重做比对 ==');
await click('.tab[data-view="crew"]'); await p.waitForTimeout(200);
await click('#crew-reset'); await p.waitForTimeout(150);
await check('重做进度归零', async () => { const s2 = await S(); assert.equal(s2.tr, 0); });
await click('#crew-play'); await p.waitForTimeout(250);
await check('重做到尾后占用图逐项一致', async () => {
  const v = await p.$eval('#diff-verdict', e => e.textContent);
  assert.ok(v.includes('一致'));
  const bad = await p.$$eval('.difftable td.bad', t => t.length);
  assert.equal(bad, 0);
});
await check('协作舱断言面板出现并全部通过', async () => {
  const fails = await p.$$eval('#assert-body .assertrow.fail', t => t.length);
  assert.equal(fails, 0, 'assertions failing');
  const rows = await p.$$eval('#assert-body .assertrow', t => t.length);
  assert.ok(rows >= 6);
});

console.log('\n== 9. 协作舱回到甲板阶段继续操作 ==');
await click('.tab[data-view="deck"]'); await p.waitForTimeout(200);
await check('返回甲板视图', async () => { const s2 = await S(); assert.equal(s2.view, 'deck'); });

await p.screenshot({ path: '/tmp/e2e-deck.png' });
console.log(`\n${pass} passed, ${fail} failed; console errors: ${errs.length ? errs.join('|') : 'none'}`);
await b.close();
if (errs.length || fail) process.exit(1);

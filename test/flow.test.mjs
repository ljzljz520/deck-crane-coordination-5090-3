import { chromium } from 'playwright';
import assert from 'node:assert/strict';

const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1500, height: 1000 } });
const errs = [];
p.on('pageerror', e => errs.push('PE: ' + e.message));
p.on('console', m => { if (m.type() === 'error') errs.push('CE: ' + m.text()); });
await p.goto('http://127.0.0.1:4173/index.html'); await p.waitForTimeout(250);

let pass = 0, fail = 0;
async function check(n, f) { try { await f(); pass++; console.log('  ✓ ' + n); } catch (e) { fail++; console.log('  ✗ ' + n + ' :: ' + e.message.split('\n')[0]); } }
const goal = () => p.evaluate(() => ({ complete: window.__deckLift.s.goal.complete, unload: window.__deckLift.s.goal.done.unload, load: window.__deckLift.s.goal.done.load, conflicts: window.__deckLift.s.goal.conflictEvents }));
const pickOf = () => p.evaluate(() => window.__deckLift.ui.pick);

console.log('\n== 冷启动即可开始 ==');
await check('新开甲板默认就有可落格与可操作控件', async () => {
  const free = await p.evaluate(() => document.querySelectorAll('#inline-chart .cell.free').length);
  assert.ok(free >= 1, 'no free cell at boot');
  assert.equal(await p.$eval('button[data-action="choosePoint"]', b => b.disabled), false);
});

console.log('\n== 三件全交付 → 局内目标达成 ==');
// 1) c3 码头 → Q7
await p.click('button[data-action="choosePoint"]'); await p.waitForTimeout(80);
await p.click('button[data-action="hook"]'); await p.waitForTimeout(80);
await p.click('button[data-action="lift"]'); await p.waitForTimeout(80);
await p.evaluate(() => { window.__deckLift.ui.hoverTarget = { row: 'quay', col: 7 }; });
await p.click('button[data-action="hover"]'); await p.waitForTimeout(80);
await p.click('button[data-action="settle"]'); await p.waitForTimeout(120);
await check('第一件交付', async () => { const g = await goal(); assert.equal(g.unload, 1); });

// 2) 自动切到甲板 L1 的 A 箱 → 交付
let pick = await pickOf();
await check('选点自动跟随到下一件在台载荷', () => { assert.ok(['c1', 'c2'].includes(pick.cargoId)); });
await p.click('button[data-action="choosePoint"]'); await p.waitForTimeout(80);
await p.click('button[data-action="hook"]'); await p.waitForTimeout(80);
await p.click('button[data-action="lift"]'); await p.waitForTimeout(80);
await p.evaluate(() => { window.__deckLift.ui.hoverTarget = { row: 'quay', col: 1 }; });
await p.click('button[data-action="hover"]'); await p.waitForTimeout(80);
await p.click('button[data-action="settle"]'); await p.waitForTimeout(120);
await check('第二件交付', async () => { const g = await goal(); assert.equal(g.unload + g.load, 2); });

// 3) 最后一件
pick = await pickOf();
await p.click('button[data-action="choosePoint"]'); await p.waitForTimeout(80);
await p.click('button[data-action="hook"]'); await p.waitForTimeout(80);
await p.click('button[data-action="lift"]'); await p.waitForTimeout(80);
await p.evaluate(() => { window.__deckLift.ui.hoverTarget = { row: 'quay', col: 2 }; });
await p.click('button[data-action="hover"]'); await p.waitForTimeout(80);
await p.click('button[data-action="settle"]'); await p.waitForTimeout(140);
await check('第三件后目标达成', async () => { const g = await goal(); assert.equal(g.complete, true); assert.equal(g.unload + g.load, 3); });
await check('进度胶囊显示 ✓', async () => { const t = await p.$eval('#pill-goal', e => e.textContent); assert.ok(t.includes('✓')); });
await check('局面说明给出得分解释', async () => { const t = await p.$eval('#goal-card', e => e.textContent); assert.ok(t.includes('局面达成') || t.includes('得分')); });

console.log('\n== 达成画面 ==');
await p.screenshot({ path: '/tmp/shot-complete.png' });
console.log(`\n${pass} passed, ${fail} failed; errors: ${errs.length ? errs.join(' | ') : 'none'}`);
await b.close();
if (fail || errs.length) process.exit(1);

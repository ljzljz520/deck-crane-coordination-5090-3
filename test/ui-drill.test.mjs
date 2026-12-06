// 演练校验器面板 / 协作舱开舱与修正结果 / 差异回查列 的界面测试。
import { chromium } from 'playwright';
import assert from 'node:assert/strict';

const B = 'http://127.0.0.1:4173/index.html';
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1500, height: 1000 } });
const errs = [];
p.on('pageerror', e => errs.push(e.message));
p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });

await p.goto(B); await p.waitForTimeout(300);
let pass = 0, fail = 0;
async function check(name, fn) {
  try { await fn(); pass++; console.log('  ✓ ' + name); }
  catch (e) { fail++; console.log('  ✗ ' + name + '\n      ' + e.message.split('\n')[0]); }
}

console.log('\n== 1. 甲板操作入口：演练校验器 ==');
await check('演练校验器面板在指挥台下方', async () => {
  assert.ok(await p.$('#drill-validate'));
  assert.ok(await p.$('#drill-shortest'));
  assert.ok(await p.$('#drill-handover'));
});
await p.click('#drill-shortest'); await p.waitForTimeout(200);
await check('寻出最短无落点操作并指出失效目标区域', async () => {
  const t = await p.$eval('#drill-result', e => e.textContent);
  assert.ok(t.includes('最短无落点操作'), t);
  assert.ok(t.includes('失效的目标区域'), t);
  assert.ok(t.includes('Q3') && t.includes('Q6'), t);
});
await check('解开一项占用即可重演完整卸货', async () => {
  const t = await p.$eval('#drill-result', e => e.textContent);
  assert.ok(t.includes('解开') && t.includes('完整卸货可重演'), t);
});
await check('失效目标区域在落货区占用图上可直接查看', async () => {
  const n = await p.$$eval('#inline-chart .cell.projhit', els => els.length);
  assert.ok(n >= 2, '占用图应高亮失效目标区域');
});

console.log('\n== 2. 校验当前演练 + 中途交接 ==');
await p.click('button[data-action="choosePoint"]'); await p.waitForTimeout(100);
await p.click('button[data-action="hook"]'); await p.waitForTimeout(100);
await p.click('button[data-action="lift"]'); await p.waitForTimeout(100);
await p.evaluate(() => { window.__deckLift.ui.hoverTarget = { row: 'quay', col: 4 }; });
await p.click('button[data-action="settle"]'); await p.waitForTimeout(150);
await p.click('#drill-validate'); await p.waitForTimeout(150);
await check('校验当前演练给出逐步结果', async () => {
  const t = await p.$eval('#drill-result', e => e.textContent);
  assert.ok(t.includes('校验当前演练') && t.includes('第1步'), t);
});
await p.click('#drill-handover'); await p.waitForTimeout(150);
await check('中途交接列出卸货落点与留绳清单', async () => {
  const t = await p.$eval('#drill-result', e => e.textContent);
  assert.ok(t.includes('卸货后货物落点') && t.includes('C箱 → Q4'), t);
  assert.ok(t.includes('留绳清单') && t.includes('r3'), t);
});
await p.click('#drill-goto-chart'); await p.waitForTimeout(200);
await check('一键查看落货区占用图', async () => {
  const v = await p.evaluate(() => window.__deckLift.ui.view);
  assert.equal(v, 'chart');
});

console.log('\n== 3. 船员协作舱：打开损坏件并读取修正结果 ==');
await p.click('.tab[data-view="crew"]'); await p.waitForTimeout(200);
await p.click('#open-damaged'); await p.waitForTimeout(300);
await check('从协作舱打开损坏的滑移货台甲板', async () => {
  const t = await p.$eval('#crew-scenario', e => e.textContent);
  assert.ok(t.includes('损坏件'), t);
  const sid = await p.evaluate(() => window.__deckLift.s.scenarioId);
  assert.equal(sid, 'slippage-damaged');
});
await check('修正结果面板给出文件位置与具体修正项', async () => {
  assert.equal(await p.$eval('#crew-fixes', e => e.hidden), false);
  const t = await p.$eval('#crew-fixes-body', e => e.textContent);
  assert.ok(t.includes('public/js/core/scenarios.damaged.js'), t);
  assert.ok(t.includes('修正项'), t);
  assert.ok(t.includes('platform.index'), t);
  assert.ok(t.includes('projection'), t);
});
await check('损坏件的失效动作被点出（教学图吊点缺失）', async () => {
  const t = await p.$eval('#crew-fixes-body', e => e.textContent);
  assert.ok(t.includes('ta-5'), t);
});

console.log('\n== 4. 协作舱打开原始材料 + 差异回查列 ==');
await p.click('#open-orig'); await p.waitForTimeout(300);
await check('切回原始材料，修正结果面板收起', async () => {
  assert.equal(await p.$eval('#crew-fixes', e => e.hidden), true);
  const sid = await p.evaluate(() => window.__deckLift.s.scenarioId);
  assert.equal(sid, 'slippage');
});
// 制造一次差异：封格 Q3，然后让重做停在封格之前
await p.click('.tab[data-view="deck"]'); await p.waitForTimeout(150);
await p.evaluate(() => { window.__deckLift.ui.cursor = { row: 'quay', col: 3 }; });
await p.click('button[data-act="seal"]'); await p.waitForTimeout(150);
await p.click('.tab[data-view="crew"]'); await p.waitForTimeout(150);
await p.click('#crew-play-orig'); await p.waitForTimeout(150);
await check('重做到尾时逐项一致', async () => {
  const v = await p.$eval('#diff-verdict', e => e.textContent);
  assert.ok(v.includes('一致'), v);
});
await check('差异表带「回查输入」列', async () => {
  const head = await p.$eval('.difftable thead', e => e.textContent);
  assert.ok(head.includes('回查输入'), head);
});
await p.evaluate(() => { const a = window.__deckLift; a.replay.k = a.replay.steps.length - 1; });
await p.click('.tab[data-view="deck"]'); await p.waitForTimeout(120);
await p.click('.tab[data-view="crew"]'); await p.waitForTimeout(200);
await check('占用图差异回查到封格输入步骤', async () => {
  const t = await p.$eval('#diff-body', e => e.textContent);
  assert.ok(t.includes('quay:3'), t);
  assert.ok(t.includes('封格此格'), t);
  const v = await p.$eval('#diff-verdict', e => e.textContent);
  assert.ok(v.includes('不一致'), v);
});

await p.screenshot({ path: '/tmp/ui-drill.png' });
console.log(`\n${pass} passed, ${fail} failed; console errors: ${errs.length ? errs.join('|') : 'none'}`);
await b.close();
if (errs.length || fail) process.exit(1);

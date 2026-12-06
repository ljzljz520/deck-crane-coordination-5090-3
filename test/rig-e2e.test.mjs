// e2e：吊装图 · 演练校验 视图与选图接回甲板入口。
import { chromium } from 'playwright';
import assert from 'node:assert/strict';

const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1500, height: 1100 } });
const errs = [];
p.on('pageerror', e => errs.push('PE: ' + e.message));
p.on('console', m => { if (m.type() === 'error') errs.push('CE: ' + m.text()); });
await p.goto('http://127.0.0.1:4173/index.html'); await p.waitForTimeout(300);

let pass = 0, fail = 0;
async function check(n, f) { try { await f(); pass++; console.log('  ✓ ' + n); } catch (e) { fail++; console.log('  ✗ ' + n + ' :: ' + e.message.split('\n')[0]); } }

await p.click('.tab[data-view="rig"]'); await p.waitForTimeout(300);

await check('校验页渲染两套吊装图切换', async () => {
  const n = await p.$$eval('#plan-switch button', x => x.length);
  assert.equal(n, 2);
});
await check('第一套指出 Q6 失效目标区与最短操作落点', async () => {
  const t = await p.$eval('#rig-targets', e => e.textContent);
  assert.ok(t.includes('码头Q6'), 'missing target Q6');
  assert.ok(t.includes('落点'), 'missing settle failure');
});
await check('第一套解一项占用即可重演完整卸货', async () => {
  const t = await p.$eval('#rig-releases', e => e.textContent);
  assert.ok(t.includes('滑移货台') && t.includes('重演完整卸货'));
});
await check('约定检验器给出文件位置与修正项', async () => {
  const t = await p.$eval('#rig-contract', e => e.textContent);
  assert.ok(t.includes('scenarios.js'));
});
await check('中途交接留绳清单在落货后清空', async () => {
  const t = await p.$eval('#rig-handover', e => e.textContent);
  assert.ok(t.includes('全部已松'), 'ropes still hanging');
});
await check('半空目标被占复核满足唯一吊具', async () => {
  const t = await p.$eval('#rig-halfair', e => e.textContent);
  assert.ok(t.includes('只属一套吊具') && t.includes('全部成立'));
});

await check('切到第二套：共享吊耳被点出', async () => {
  await p.click('#plan-switch button[data-plan="sharedLug"]'); await p.waitForTimeout(250);
  const t = await p.$eval('#rig-targets', e => e.textContent);
  assert.ok(t.includes('L-D2'), 'shared lug not surfaced');
  const orch = await p.$eval('#rig-orch-body', e => e.textContent);
  assert.ok(orch.includes('重新挂钩'), 'orchestrator did not rehook');
});
await check('切到第二套后重新挂钩可完整卸货', async () => {
  const t = await p.$eval('#rig-releases', e => e.textContent);
  assert.ok(t.includes('重新挂钩') && t.includes('重演完整卸货'));
});

await check('损坏教学图点出起吊动作失效', async () => {
  await p.click('#rig-broken'); await p.waitForTimeout(250);
  const t = await p.$eval('#rig-plan-body', e => e.textContent);
  assert.ok(t.includes('教学图已移走吊点'), t.slice(0, 80));
  const v = await p.$eval('#rig-targets', e => e.textContent);
  assert.ok(v.includes('不存在') || v.includes('失效'));
});

await check('选图接回甲板操作入口：第二套拒绝 A箱', async () => {
  await p.click('.tab[data-view="deck"]'); await p.waitForTimeout(200);
  await p.selectOption('#plan-picker', 'sharedLug'); await p.waitForTimeout(250);
  const c1 = await p.evaluate(() => {
    const a = window.__deckLift;
    a.ui.pick.cargoId = 'c1'; a.ui.pick.rigId = 'r2';
    return true;
  });
  await p.click('button[data-action="choosePoint"]'); await p.waitForTimeout(150);
  const out = await p.$eval('#outcome', e => e.textContent);
  assert.ok(out.includes('占用') || out.includes('共用'), out);
});
await check('第一套同一点位可选', async () => {
  await p.selectOption('#plan-picker', 'independent'); await p.waitForTimeout(250);
  await p.evaluate(() => { const a = window.__deckLift; a.ui.pick.cargoId = 'c1'; a.ui.pick.rigId = 'r2'; });
  await p.click('button[data-action="choosePoint"]'); await p.waitForTimeout(150);
  const out = await p.$eval('#outcome', e => e.textContent);
  assert.ok(!out.includes('被拒绝'), out);
});

await check('协作舱可从甲板入口打开滑移甲板', async () => {
  await p.click('.tab[data-view="crew"]'); await p.waitForTimeout(200);
  await p.click('#crew-open-deck'); await p.waitForTimeout(150);
  assert.equal(await p.evaluate(() => window.__deckLift.ui.view), 'deck');
});

await p.screenshot({ path: '/tmp/e2e-rig.png' });
console.log(`\n${pass} passed, ${fail} failed; errors: ${errs.length ? errs.join(' | ') : 'none'}`);
await b.close();
if (fail || errs.length) process.exit(1);

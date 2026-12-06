// 可运行的检验器：把甲板吊装的约定对货舱样例逐项检查，并给出文件位置与具体修正项。
//
// 使用示例：
//   node scripts/check-deck.mjs                      # 校验全部样例（原始材料 + 损坏件）
//   node scripts/check-deck.mjs --sample slippage    # 只校验原始材料
//   node scripts/check-deck.mjs --sample slippage-damaged
//   node scripts/check-deck.mjs --drill              # 追加演练校验：最短无落点操作 + 解开占用重演
//   node scripts/check-deck.mjs --teach              # 打印教学图，并演示移走一处吊点后的失效动作
//   npm run check                                    # 等同于第一行
import { HOLD_SAMPLES, holdSampleById } from '../public/js/core/hold.js';
import { checkDeckConventions } from '../public/js/core/checker.js';
import { findShortestNoLanding, findReleaseForFullUnload } from '../public/js/core/drill.js';
import { renderTeachingDiagram, removeLiftingPoint, TEACHING_ACTIONS } from '../public/js/core/teachingDiagram.js';
import { SCENARIOS } from '../public/js/core/scenarios.js';

const args = process.argv.slice(2);
const has = f => args.includes(f);
const optVal = f => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : null; };

function usage() {
  console.log(`甲板吊装 · 可运行的检验器

使用示例：
  node scripts/check-deck.mjs                      校验全部样例（原始材料 + 损坏件）
  node scripts/check-deck.mjs --sample <id>        只校验指定样例（${HOLD_SAMPLES.map(s => s.id).join(' | ')}）
  node scripts/check-deck.mjs --drill              追加演练校验（最短无落点操作 / 解开占用重演完整卸货）
  node scripts/check-deck.mjs --teach              打印教学图 + 移走一处吊点后的失效动作
  node scripts/check-deck.mjs --help               显示本说明

退出码：0 = 原始材料通过且损坏件如预期给出修正项；1 = 原始材料未通过。`);
}

function printReport(sample, report) {
  console.log(`\n== ${sample.title} ==`);
  console.log(`样例 ${sample.id} · 文件 ${sample.file}${sample.repairRef ? ` · 修复对照 ${sample.repairRef}` : ''}`);
  for (const f of report.findings) {
    if (f.ok) { console.log(`  ✓ ${f.id} — ${f.detail}`); continue; }
    console.log(`  ✗ ${f.id} — ${f.detail}`);
    console.log(`      文件位置 ${f.file} · ${f.where}`);
    console.log(`      修正项：${f.fix}`);
  }
  console.log(`  → ${report.pass} 项通过 / ${report.fail} 项待修正`);
}

function runDrill() {
  const spec = SCENARIOS.slippage;
  console.log('\n== 演练校验 · 最短无落点操作 ==');
  const shortest = findShortestNoLanding(spec);
  if (!shortest.found) { console.log('  未找到（深度上限内）'); return; }
  console.log(`  最短操作 ${shortest.steps.length} 步：${shortest.steps.map(s => s.action + '(' + s.args.slice(0, 2).join(',') + ')').join(' → ')}`);
  console.log(`  失效的目标区域：${shortest.failedTargets.map(t => `Q${t.col}(${t.verdict})`).join('、')}`);
  const rel = findReleaseForFullUnload(spec, shortest.steps);
  console.log('\n== 演练校验 · 解开一项占用即可重演完整卸货 ==');
  for (const r of rel.anyRelease) {
    console.log(`  ✓ ${r.release} → 落点恢复，完整卸货可重演（${r.deliveries.map(d => `${d.cargoId}→Q${d.col}`).join('，')}）`);
  }
  const no = rel.results.filter(r => !r.landingRestored || !r.fullUnloadOk);
  for (const r of no) console.log(`  ✗ ${r.release} → 落点${r.landingRestored ? '恢复' : '仍无'}，完整卸货${r.fullUnloadOk ? '可重演' : '不可重演'}`);
}

function runTeach() {
  const spec = SCENARIOS.slippage;
  console.log('\n== 教学图 · 滑移货台甲板 ==');
  console.log(renderTeachingDiagram(spec));
  console.log(`\n教学动作 ${TEACHING_ACTIONS.length} 步：${TEACHING_ACTIONS.map(a => a.id).join(' → ')}`);
  const point = 'D-L1';
  const { spec: damaged, removed } = removeLiftingPoint(spec, point);
  console.log(`\n== 移走一处吊点：${point}（吊具 ${removed.rigId}）==`);
  const report = checkDeckConventions(damaged, { file: '教学图（内存副本）' });
  const teach = report.findings.find(f => f.id === 'teaching-points-present');
  console.log(`  ${teach.ok ? '✓' : '✗'} ${teach.detail}`);
  const cargo = report.findings.find(f => f.id === 'cargo-has-lifting-point' && !f.ok);
  if (cargo) console.log(`  ✗ ${cargo.detail}`);
}

async function main() {
  if (has('--help') || has('-h')) { usage(); return; }
  const sampleId = optVal('--sample');
  const samples = sampleId ? [holdSampleById(sampleId)].filter(Boolean) : HOLD_SAMPLES;
  if (!samples.length) { console.error(`未知样例 ${sampleId}`); usage(); process.exit(2); }

  let originalOk = true;
  for (const sample of samples) {
    const report = checkDeckConventions(sample.spec, { file: sample.file });
    printReport(sample, report);
    if (sample.origin === 'original' && report.fail > 0) originalOk = false;
  }
  if (has('--drill')) runDrill();
  if (has('--teach')) runTeach();

  console.log(`\n${originalOk ? '原始材料通过检验；损坏件的修正项见上。' : '原始材料未通过检验，请先修复！'}`);
  process.exit(originalOk ? 0 : 1);
}

main();

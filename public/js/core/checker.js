// 可运行的检验器核心：把甲板吊装的约定落成逐项检查。
// 每项发现都带文件位置与具体修正项；损坏件以原始材料（scenarios.js）为修复对照。
import { createState, QUAY_COLS, DECK_LOCAL } from './state.js';
import { invariants } from './occlusion.js';
import { liftingPointsOf, HOLD_SAMPLES } from './hold.js';
import { TEACHING_ACTIONS } from './teachingDiagram.js';
import { fullUnloadReplay } from './drill.js';

export const SAMPLE_FILES = Object.fromEntries(HOLD_SAMPLES.map(s => [s.id, s.file]));

// 教学图引用的吊点缺失时，对应的失效动作清单。
export function teachingFailures(spec) {
  const points = new Set(liftingPointsOf(spec).map(p => p.name));
  return TEACHING_ACTIONS.filter(a => a.point && !points.has(a.point))
    .map(a => ({ actionId: a.id, action: a.action, args: a.args, point: a.point, note: a.note || '' }));
}

export function checkDeckConventions(spec, opts = {}) {
  const file = opts.file || SAMPLE_FILES[spec.id] || 'public/js/core/scenarios.js';
  const findings = [];
  const add = (id, ok, detail, fix, where) =>
    findings.push({ id, ok, detail, file: ok ? null : file, where: ok ? null : where, fix: ok ? null : fix });

  // 1. 每件货物都有同格吊点
  const pts = liftingPointsOf(spec);
  for (const c of spec.cargos) {
    const has = pts.some(p => p.row === c.pos.row && (c.pos.row === 'deck' ? p.local === c.pos.local : p.col === c.pos.col));
    const where = c.pos.row === 'deck' ? `甲板 L${c.pos.local + 1}` : `码头 Q${c.pos.col}`;
    add('cargo-has-lifting-point', has,
      has ? `${c.label} 在 ${where} 有同格吊点` : `${c.label} 在 ${where} 没有同格吊点`,
      `rigs 数组补回同格吊具（对照原始材料：{ id: 'r2', row: 'deck', local: ${c.pos.local}, rigSetId: 's2' }）`,
      'rigs');
  }
  // 2. 吊具必须挂在存在的索具组上
  for (const r of spec.rigs) {
    const ok = spec.rigSets.some(x => x.id === r.rigSetId);
    add('rig-set-exists', ok,
      ok ? `吊具 ${r.id} 属索具组 ${r.rigSetId}` : `吊具 ${r.id} 指向不存在的索具组 ${r.rigSetId}`,
      `把 ${r.id}.rigSetId 改为已登记的索具组 id`, `rigs.${r.id}.rigSetId`);
  }
  // 3. 索具组引用的船员必须存在
  for (const set of spec.rigSets) {
    for (const cid of set.crewIds) {
      const ok = spec.crew.some(c => c.id === cid);
      add('rigset-crew-exists', ok,
        ok ? `索具组 ${set.id} 船员 ${cid} 在位` : `索具组 ${set.id} 引用不存在的船员 ${cid}`,
        `把 ${set.id}.crewIds 改回已登记船员（对照原始材料：s4 → ['crew-a']）`, `rigSets.${set.id}.crewIds`);
    }
  }
  // 4. 吊点命名唯一
  const names = pts.map(p => p.name);
  const dup = names.filter((n, i) => names.indexOf(n) !== i);
  add('lifting-point-names-unique', dup.length === 0,
    dup.length === 0 ? `${names.length} 处吊点命名唯一（${names.join(' ')}）` : `吊点命名重复：${[...new Set(dup)].join(' ')}`,
    '调整吊具位置使命名唯一（D-L<n> / Q-<列>）', 'rigs');
  // 5. 预期落点在码头列范围内
  const badProj = spec.projection.filter(c => !QUAY_COLS.includes(c));
  add('projection-in-range', badProj.length === 0,
    badProj.length === 0 ? `预期落点 ${spec.projection.join('/')} 均在 Q0..Q7` : `预期落点越界：${badProj.join('/')}`,
    `projection 改回码头列内（对照原始材料：[3, 4, 6]）`, 'projection');
  // 6. 货台停在滑轨范围内
  const platOk = spec.platform.index >= QUAY_COLS[0] && spec.platform.index <= QUAY_COLS.at(-1);
  add('platform-in-range', platOk,
    platOk ? `货台停在 Q${spec.platform.index}` : `货台停在 Q${spec.platform.index}，超出滑轨 Q0..Q7`,
    `platform.index 改回 0..7（对照原始材料：6）`, 'platform.index');
  // 7. 甲板货物本地列在范围内
  for (const c of spec.cargos.filter(c => c.pos.row === 'deck')) {
    const ok = DECK_LOCAL.includes(c.pos.local);
    add('deck-local-in-range', ok,
      ok ? `${c.label} 在甲板 L${c.pos.local + 1}` : `${c.label} 的甲板本地列 ${c.pos.local} 越界`,
      `把 ${c.id}.pos.local 改回 0..5`, `cargos.${c.id}.pos.local`);
  }
  // 8. 同格不叠货
  const seen = new Map();
  let overlap = null;
  for (const c of spec.cargos) {
    const key = c.pos.row === 'deck' ? `deck:${c.pos.local}` : `quay:${c.pos.col}`;
    if (seen.has(key)) { overlap = `${seen.get(key)} 与 ${c.id} 同处 ${key}`; break; }
    seen.set(key, c.id);
  }
  add('no-stacked-cargo', !overlap, overlap || '没有两件货物同格', '把其中一件移到空格', 'cargos');
  // 9. 教学图吊点齐全：缺失时列出失效动作
  const tFails = teachingFailures(spec);
  add('teaching-points-present', tFails.length === 0,
    tFails.length === 0
      ? `教学图 ${TEACHING_ACTIONS.length} 个动作引用的吊点全部在位`
      : `教学图缺失吊点，失效动作：${tFails.map(f => `${f.actionId}(${f.action}@${f.point})`).join('、')}`,
    `补回吊点 ${[...new Set(tFails.map(f => f.point))].join('、')}（对照原始材料的 rigs）`, 'rigs');
  // 10. 初始状态不变量
  let inv = [];
  try { inv = invariants(createState(spec)); } catch (e) { inv = ['构造状态异常：' + e.message]; }
  add('initial-invariants', inv.length === 0,
    inv.length === 0 ? '初始状态不变量全部成立' : `初始状态不变量异常：${inv.join('；')}`,
    '按不变量提示修正样例数据', 'state');
  // 11. 完整卸货可重演
  let replay = { ok: false, reason: '未运行' };
  try { replay = fullUnloadReplay(createState(spec)); } catch (e) { replay = { ok: false, reason: e.message }; }
  add('full-unload-replayable', replay.ok,
    replay.ok
      ? `完整卸货可重演（${(replay.deliveries || []).map(d => `${d.cargoId}→Q${d.col}`).join('，')}）`
      : `完整卸货卡在 ${replay.stuckAt || '?'}：${replay.reason || '有货物未交付'}`,
    '先修复前面的吊点/货台/落点项，再重跑本检查', 'replay');

  return { spec: spec.id, file, findings, pass: findings.filter(f => f.ok).length, fail: findings.filter(f => !f.ok).length };
}

// 对登记的全部样例跑检验；损坏件的失败是预期内的（用于演练提示）。
export function checkAllSamples() {
  return HOLD_SAMPLES.map(sample => ({ sample, report: checkDeckConventions(sample.spec, { file: sample.file }) }));
}

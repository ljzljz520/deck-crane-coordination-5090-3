// 货舱样例登记与吊点命名规范。
// 吊点命名：甲板 D-L<n>（本地列 1 起），码头 Q-<列>。命名可解析回行列，供教学图与检验器对照。
import { SCENARIOS } from './scenarios.js';
import { DAMAGED_SCENARIOS } from './scenarios.damaged.js';

export const nameLiftingPoint = rig => (rig.row === 'deck' ? `D-L${(rig.local ?? 0) + 1}` : `Q-${rig.col}`);

export function parseLiftingPoint(name) {
  const d = /^D-L(\d+)$/.exec(name);
  if (d) return { row: 'deck', local: parseInt(d[1], 10) - 1 };
  const q = /^Q-(\d+)$/.exec(name);
  if (q) return { row: 'quay', col: parseInt(q[1], 10) };
  return null;
}

// 一份样例的全部吊点：命名、所在格、索具组与（若知）占用。
export function liftingPointsOf(spec) {
  return spec.rigs.map(rig => ({
    name: nameLiftingPoint(rig),
    rigId: rig.id,
    row: rig.row,
    local: rig.row === 'deck' ? rig.local : null,
    col: rig.row === 'quay' ? rig.col : null,
    rigSetId: rig.rigSetId,
  }));
}

export const findLiftingPoint = (spec, name) => liftingPointsOf(spec).find(p => p.name === name) || null;

// 货舱样例登记表：原始材料与损坏件分列，损坏件注明修复对照。
export const HOLD_SAMPLES = [
  {
    id: 'slippage',
    title: '滑移货台甲板 · 原始材料',
    origin: 'original',
    file: 'public/js/core/scenarios.js',
    spec: SCENARIOS.slippage,
  },
  {
    id: 'slippage-damaged',
    title: '滑移货台甲板 · 损坏件',
    origin: 'damaged',
    file: 'public/js/core/scenarios.damaged.js',
    spec: DAMAGED_SCENARIOS.slippageDamaged,
    repairRef: 'slippage',
  },
];

export const holdSampleById = id => HOLD_SAMPLES.find(s => s.id === id) || null;

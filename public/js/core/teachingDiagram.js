// 教学图：滑移货台甲板的吊点布局图 + 教学动作脚本。
// 图由样例数据生成；脚本里的每个动作都标注了所用吊点命名（见 hold.js）。
// 从图里移走一处吊点（removeLiftingPoint）后，检验器应点出对应的失效动作。
import { liftingPointsOf, nameLiftingPoint } from './hold.js';
import { QUAY_COLS, DECK_LOCAL, deckCol } from './state.js';

// 教学动作脚本：一次完整卸货（C箱→A箱→B箱）。
// point = 该动作所用的吊点命名（仅选点/挂钩/起吊）；target = 落货目标格（不是吊点）。
export const TEACHING_ACTIONS = [
  { id: 'ta-1', action: 'choosePoint', args: ['c3', 'r3', 2], point: 'Q-5', note: 'C箱在码头 Q5，吊具 r3 同格' },
  { id: 'ta-2', action: 'hook', args: ['c3'], point: 'Q-5', note: '一件载荷只归一套吊具' },
  { id: 'ta-3', action: 'lift', args: [], point: 'Q-5', note: '起吊占用索具与落脚区' },
  { id: 'ta-4', action: 'settle', args: [{ row: 'quay', col: 4 }], target: 'Q-4', note: '落点空箱安全退回，C箱落 Q4' },
  { id: 'ta-5', action: 'choosePoint', args: ['c1', 'r2', 2], point: 'D-L1', note: 'A箱在甲板 L1，吊具 r2' },
  { id: 'ta-6', action: 'hook', args: ['c1'], point: 'D-L1', note: '' },
  { id: 'ta-7', action: 'lift', args: [], point: 'D-L1', note: '' },
  { id: 'ta-8', action: 'settle', args: [{ row: 'quay', col: 2 }], target: 'Q-2', note: 'A箱落 Q2' },
  { id: 'ta-9', action: 'choosePoint', args: ['c2', 'r1', 2], point: 'D-L3', note: 'B箱在甲板 L3，吊具 r1' },
  { id: 'ta-10', action: 'hook', args: ['c2'], point: 'D-L3', note: '' },
  { id: 'ta-11', action: 'lift', args: [], point: 'D-L3', note: '' },
  { id: 'ta-12', action: 'settle', args: [{ row: 'quay', col: 1 }], target: 'Q-1', note: 'B箱落 Q1，卸货完成' },
];

// 生成教学图的 ASCII 布局：甲板行（随船位换算）、码头行、吊点清单。
export function renderTeachingDiagram(spec) {
  const pts = liftingPointsOf(spec);
  const offset = spec.ship.offset | 0;
  const head = [`教学图 · ${spec.name}`, `船位 ${offset} · 货台 Q${spec.platform.index} · 预期落点 ${spec.projection.join('/')}`, ''];
  const deckCells = DECK_LOCAL.map(l => {
    const col = deckCol(offset, l);
    const cg = spec.cargos.find(c => c.pos.row === 'deck' && c.pos.local === l);
    const pt = pts.find(p => p.row === 'deck' && p.local === l);
    return `D${col}[L${l + 1}${cg ? ' ' + cg.label : ''}${pt ? ' ' + pt.name : ''}]`;
  }).join(' ');
  const quayCells = QUAY_COLS.map(col => {
    const cg = spec.cargos.find(c => c.pos.row === 'quay' && c.pos.col === col);
    const bx = (spec.boxes || []).find(b => b.col === col);
    const pt = pts.find(p => p.row === 'quay' && p.col === col);
    const plat = spec.platform.index === col ? ' 货台' : '';
    return `Q${col}[${[cg && cg.label, bx && bx.label, pt && pt.name, plat.trim()].filter(Boolean).join(' ')}]`;
  }).join(' ');
  const pointList = pts.map(p => `${p.name}→${p.rigId}(${p.rigSetId})`).join('  ');
  return [...head, `甲板  ${deckCells}`, `码头  ${quayCells}`, `吊点  ${pointList}`].join('\n');
}

// 从教学图里移走一处吊点：返回删掉对应吊具的样例副本（原样例不变）。
export function removeLiftingPoint(spec, pointName) {
  const pts = liftingPointsOf(spec);
  const target = pts.find(p => p.name === pointName);
  if (!target) return { spec, removed: null };
  const copy = structuredClone(spec);
  copy.rigs = copy.rigs.filter(r => r.id !== target.rigId);
  return { spec: copy, removed: target };
}

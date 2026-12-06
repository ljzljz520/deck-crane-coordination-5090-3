// 两套吊装图与货舱样例。吊点按所在格命名：P-Q5=码头Q5，P-D0=甲板局部0。
// 每件货物在起升前必须静止（resting=true）；吊点/吊耳/绳三者登记成一条吊装线 line。
// 两套图共用同一批货与同一张有滑移货台的甲板；落点均对齐占用图默认投影 [3,4,6]。

export const CARGO_SAMPLES = {
  c3: { id: 'c3', label: 'C箱', kind: '冷藏箱', weight: 28, cell: { row: 'quay', col: 5 }, hero: 'P-Q5' },
  c1: { id: 'c1', label: 'A箱', kind: '干货箱', weight: 22, cell: { row: 'deck', local: 0 }, hero: 'P-D0' },
  c2: { id: 'c2', label: 'B箱', kind: '干货箱', weight: 24, cell: { row: 'deck', local: 2 }, hero: 'P-D2' },
};

export const cellText = cell => (cell.row === 'deck' ? '甲板L' + (cell.local + 1) : '码头Q' + cell.col);

// 第一套：独立承重点。每件货一条绳、一个独立吊耳，吊点在货格正上方，互不共用。
const independent = {
  id: 'independent',
  name: '第一套 · 独立承重点',
  convention: '每件货物一条绳对应一个独立吊耳，吊点在货格正上方；吊耳容量 1，互不共用。',
  baseScenario: 'slippage',
  liftPoints: [
    { id: 'lp-q5', name: 'P-Q5', cell: { row: 'quay', col: 5 }, cargoId: 'c3', station: 2 },
    { id: 'lp-d0', name: 'P-D0', cell: { row: 'deck', local: 0 }, cargoId: 'c1', station: 2 },
    { id: 'lp-d2', name: 'P-D2', cell: { row: 'deck', local: 2 }, cargoId: 'c2', station: 2 },
  ],
  lugs: [
    { id: 'lug-q5', name: 'L-Q5', cell: { row: 'quay', col: 5 }, capacity: 1, occupiedBy: null },
    { id: 'lug-d0', name: 'L-D0', cell: { row: 'deck', local: 0 }, capacity: 1, occupiedBy: null },
    { id: 'lug-d2', name: 'L-D2', cell: { row: 'deck', local: 2 }, capacity: 1, occupiedBy: null },
  ],
  ropes: [
    { id: 'rope-c3', name: 'R-C3', liftPointId: 'lp-q5', lugId: 'lug-q5' },
    { id: 'rope-c1', name: 'R-A', liftPointId: 'lp-d0', lugId: 'lug-d0' },
    { id: 'rope-c2', name: 'R-B', liftPointId: 'lp-d2', lugId: 'lug-d2' },
  ],
  lines: [
    { id: 'line-c3', cargoId: 'c3', liftPointId: 'lp-q5', ropeId: 'rope-c3', lugId: 'lug-q5', target: { row: 'quay', col: 3 } },
    { id: 'line-c1', cargoId: 'c1', liftPointId: 'lp-d0', ropeId: 'rope-c1', lugId: 'lug-d0', target: { row: 'quay', col: 4 } },
    { id: 'line-c2', cargoId: 'c2', liftPointId: 'lp-d2', ropeId: 'rope-c2', lugId: 'lug-d2', target: { row: 'quay', col: 6 } },
  ],
};

// 第二套：A/B 两绳暗中共用吊耳 L-D2，而 L-D2 已被船体结构占用；承重点并不独立。
// 另备一个空闲吊耳 L-D0，供编排器「重新挂钩」备选。
const sharedLug = {
  id: 'sharedLug',
  name: '第二套 · 共享吊耳的暗绳',
  convention: 'A/B 两绳暗中共用吊耳 L-D2，且 L-D2 已被船体结构占用；承重点不独立。',
  baseScenario: 'slippage',
  liftPoints: [
    { id: 'lp-q5', name: 'P-Q5', cell: { row: 'quay', col: 5 }, cargoId: 'c3', station: 2 },
    { id: 'lp-d0', name: 'P-D0', cell: { row: 'deck', local: 0 }, cargoId: 'c1', station: 2 },
    { id: 'lp-d2', name: 'P-D2', cell: { row: 'deck', local: 2 }, cargoId: 'c2', station: 2 },
  ],
  lugs: [
    { id: 'lug-q5', name: 'L-Q5', cell: { row: 'quay', col: 5 }, capacity: 1, occupiedBy: null },
    { id: 'lug-d0', name: 'L-D0', cell: { row: 'deck', local: 0 }, capacity: 1, occupiedBy: null },
    { id: 'lug-d2', name: 'L-D2', cell: { row: 'deck', local: 2 }, capacity: 1, occupiedBy: '船体结构' },
    { id: 'lug-d2b', name: 'L-D2b', cell: { row: 'deck', local: 2 }, capacity: 1, occupiedBy: null },
  ],
  ropes: [
    { id: 'rope-c3', name: 'R-C3', liftPointId: 'lp-q5', lugId: 'lug-q5' },
    { id: 'rope-c1', name: 'R-A', liftPointId: 'lp-d0', lugId: 'lug-d2' },
    { id: 'rope-c2', name: 'R-B', liftPointId: 'lp-d2', lugId: 'lug-d2' },
  ],
  lines: [
    { id: 'line-c3', cargoId: 'c3', liftPointId: 'lp-q5', ropeId: 'rope-c3', lugId: 'lug-q5', target: { row: 'quay', col: 3 } },
    { id: 'line-c1', cargoId: 'c1', liftPointId: 'lp-d0', ropeId: 'rope-c1', lugId: 'lug-d2', target: { row: 'quay', col: 4 } },
    { id: 'line-c2', cargoId: 'c2', liftPointId: 'lp-d2', ropeId: 'rope-c2', lugId: 'lug-d2', target: { row: 'quay', col: 7 } },
  ],
};

export const RIGGING_PLANS = { independent, sharedLug };
export const riggingPlanList = Object.values(RIGGING_PLANS);

// 教学图损坏变体：移走一处吊点（默认 P-D2），对应货物线保留但吊点缺失。
export function planWithoutLiftPoint(plan, liftPointId = 'lp-d2') {
  return {
    ...plan,
    teachingBroken: liftPointId,
    liftPoints: plan.liftPoints.filter(p => p.id !== liftPointId),
  };
}

export const cargoOfLine = (plan, line) => CARGO_SAMPLES[line.cargoId];
export const liftPointOf = (plan, line) => plan.liftPoints.find(p => p.id === line.liftPointId) || null;
export const lugOf = (plan, line) => plan.lugs.find(l => l.id === line.lugId) || null;
export const ropeOf = (plan, line) => plan.ropes.find(r => r.id === line.ropeId) || null;
export const linesToLug = (plan, lugId) => plan.lines.filter(l => l.lugId === lugId);
export const freeLugsAt = (plan, cell) => plan.lugs.filter(l =>
  !l.occupiedBy && l.cell.row === cell.row &&
  (cell.row === 'deck' ? l.cell.local === cell.local : l.cell.col === cell.col));

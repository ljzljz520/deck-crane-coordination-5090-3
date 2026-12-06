// 局内场景：带滑移货台的甲板。C 箱在码头，A/B 箱在甲板；货台停在码头列 6。
// 预期落点投影 [3,4,6]：3/4 可落，6 被货台占用 —— 输入后从占用图即可看到后果。
export const SCENARIOS = {
  slippage: {
    id: 'slippage',
    name: '甲板吊装 · 滑移货台',
    blurb: '船体可跨格滑移，货台在码头列间滑动；吊点、船位与落点三者要一致。',
    ship: { offset: 0 },
    platform: { index: 6, cargoId: null },
    cargos: [
      { id: 'c3', label: 'C箱', kind: 'container', pos: { row: 'quay', col: 5 } },
      { id: 'c1', label: 'A箱', kind: 'container', pos: { row: 'deck', local: 0 } },
      { id: 'c2', label: 'B箱', kind: 'container', pos: { row: 'deck', local: 2 } },
    ],
    rigs: [
      { id: 'r1', row: 'deck', local: 2, rigSetId: 's1' },
      { id: 'r2', row: 'deck', local: 0, rigSetId: 's2' },
      { id: 'r3', row: 'quay', col: 5, rigSetId: 's3' },
      { id: 'r4', row: 'quay', col: 6, rigSetId: 's4' },
    ],
    rigSets: [
      { id: 's1', crewIds: ['crew-a', 'crew-b'], crewRole: 'rigger', crewCargoId: null },
      { id: 's2', crewIds: ['crew-c'], crewRole: 'rigger', crewCargoId: null },
      { id: 's3', crewIds: ['crew-d'], crewRole: 'rigger', crewCargoId: null },
      { id: 's4', crewIds: ['crew-a'], crewRole: 'rigger', crewCargoId: null },
    ],
    crew: [
      { id: 'crew-a', name: '绞车手', role: 'rigger' },
      { id: 'crew-b', name: '挂钩手', role: 'rigger' },
      { id: 'crew-c', name: '信号员', role: 'rigger' },
      { id: 'crew-d', name: '定位手', role: 'rigger' },
    ],
    boxes: [{ col: 4, label: '空箱' }],
    projection: [3, 4, 6],
    goal: {
      type: 'delivery',
      label: '局内目标：把 3 件吊货稳妥送进落货区，且不因半空占位被判冲突',
      targetDeliveries: 3,
      bonusFreeCell: 1,
    },
  },
};

export const scenarioList = Object.values(SCENARIOS);
export const defaultScenario = SCENARIOS.slippage;

// 吊装图约束注入场景：把图内的吊点 / 吊耳占用登记进引擎状态，选点时即校验。
// 第二套的暗中共用吊耳、被占吊耳由此成为真实约束，而不只是图面标注。
export function scenarioForPlan(plan) {
  const base = structuredClone(SCENARIOS[plan.baseScenario || 'slippage']);
  base.id = 'slippage:' + plan.id;
  base.planId = plan.id;
  base.lugConstraints = {};
  for (const line of plan.lines || []) {
    base.lugConstraints[line.cargoId] = {
      lugId: line.lugId,
      occupiedBy: (plan.lugs.find(l => l.id === line.lugId) || {}).occupiedBy || null,
      sharedWith: (plan.lines || []).filter(l => l.lugId === line.lugId && l.cargoId !== line.cargoId).map(l => l.cargoId),
    };
  }
  return base;
}

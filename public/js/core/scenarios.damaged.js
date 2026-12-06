// 损坏的滑移货台甲板：检验器演练用的损坏副本。
// 原始材料保留在 scenarios.js（SCENARIOS.slippage），本文件只做损坏件，修复时以原始材料为对照。
// 损坏点：
//  1. 吊点 r2 被移走 —— A箱（甲板 L1）失去同格吊具；
//  2. 货台停在 Q9 —— 超出滑轨 0..7；
//  3. 预期落点含 Q9 —— 超出码头列范围；
//  4. 索具组 s4 挂了不存在的船员 crew-z。
export const DAMAGED_SCENARIOS = {
  slippageDamaged: {
    id: 'slippage-damaged',
    name: '甲板吊装 · 滑移货台（损坏件）',
    blurb: '损坏副本：吊点缺失、货台越界、落点越界、船员悬空引用。检验器应逐项指出。',
    ship: { offset: 0 },
    platform: { index: 9, cargoId: null },
    cargos: [
      { id: 'c3', label: 'C箱', kind: 'container', pos: { row: 'quay', col: 5 } },
      { id: 'c1', label: 'A箱', kind: 'container', pos: { row: 'deck', local: 0 } },
      { id: 'c2', label: 'B箱', kind: 'container', pos: { row: 'deck', local: 2 } },
    ],
    rigs: [
      { id: 'r1', row: 'deck', local: 2, rigSetId: 's1' },
      { id: 'r3', row: 'quay', col: 5, rigSetId: 's3' },
      { id: 'r4', row: 'quay', col: 6, rigSetId: 's4' },
    ],
    rigSets: [
      { id: 's1', crewIds: ['crew-a', 'crew-b'], crewRole: 'rigger', crewCargoId: null },
      { id: 's2', crewIds: ['crew-c'], crewRole: 'rigger', crewCargoId: null },
      { id: 's3', crewIds: ['crew-d'], crewRole: 'rigger', crewCargoId: null },
      { id: 's4', crewIds: ['crew-z'], crewRole: 'rigger', crewCargoId: null },
    ],
    crew: [
      { id: 'crew-a', name: '绞车手', role: 'rigger' },
      { id: 'crew-b', name: '挂钩手', role: 'rigger' },
      { id: 'crew-c', name: '信号员', role: 'rigger' },
      { id: 'crew-d', name: '定位手', role: 'rigger' },
    ],
    boxes: [{ col: 4, label: '空箱' }],
    projection: [3, 4, 9],
    goal: {
      type: 'delivery',
      label: '局内目标：把 3 件吊货稳妥送进落货区，且不因半空占位被判冲突',
      targetDeliveries: 3,
      bonusFreeCell: 1,
    },
  },
};

// 两套吊装图与编排器。
// 吊装图 = 一批绳索把载荷挂到吊耳（承重点）。吊耳有容量与占用。
// 图一：独立承重点；图二：两条绳暗中共用一个已经占用的吊耳。
// 编排器在起升前核对：货物须静止；随后按实际约束决定 直接起吊 / 重新挂钩 / 分摊。

// 吊耳登记表：lug-C 已被维保占用，正是图二暗中共用的那只。
export const LUGS = [
  { id: 'lug-A', label: '前主吊耳', capacity: 8, occupant: null },
  { id: 'lug-B', label: '后主吊耳', capacity: 8, occupant: null },
  { id: 'lug-C', label: '副吊耳', capacity: 20, occupant: '维保占用' },
];

export const RIGGING_PLANS = {
  independent: {
    id: 'plan-independent',
    name: '吊装图一 · 独立承重点',
    cargoId: 'c3',
    weight: 12,
    ropes: [
      { id: 'rope-1', lugId: 'lug-A' },
      { id: 'rope-2', lugId: 'lug-B' },
    ],
  },
  sharedLug: {
    id: 'plan-shared-lug',
    name: '吊装图二 · 两绳暗中共用已占用吊耳',
    cargoId: 'c3',
    weight: 12,
    ropes: [
      { id: 'rope-1', lugId: 'lug-C' },
      { id: 'rope-2', lugId: 'lug-C' },
    ],
  },
};

export const riggingPlanById = id => Object.values(RIGGING_PLANS).find(p => p.id === id) || null;

// 编排器：按实际约束（吊耳占用/共用/容量、货物是否静止）决定 分摊 或 重新挂钩。
// opts: { lugs, cargoState, weight } —— cargoState 默认 resting；起升前货物必须静止。
export function orchestrate(plan, opts = {}) {
  const lugs = (opts.lugs || LUGS).map(l => ({ ...l }));
  const cargoState = opts.cargoState || 'resting';
  const weight = opts.weight ?? plan.weight;
  if (cargoState !== 'resting') {
    return { ok: false, decision: 'refuse', errs: [`载荷 ${plan.cargoId} 起升前未静止（当前 ${cargoState}），编排中止`], problems: [] };
  }
  // 1) 逐绳核对吊耳：存在性、占用、两绳共用。
  const problems = [];
  const lugUse = new Map();
  for (const rope of plan.ropes) {
    const lug = lugs.find(l => l.id === rope.lugId);
    if (!lug) { problems.push({ ropeId: rope.id, lugId: rope.lugId, kind: 'missing', detail: `吊耳 ${rope.lugId} 不存在` }); continue; }
    if (lug.occupant) problems.push({ ropeId: rope.id, lugId: lug.id, kind: 'occupied', detail: `吊耳 ${lug.id}（${lug.label}）已被「${lug.occupant}」占用` });
    if (lugUse.has(lug.id)) problems.push({ ropeId: rope.id, lugId: lug.id, kind: 'shared', detail: `${rope.id} 与 ${lugUse.get(lug.id)} 暗中共用吊耳 ${lug.id}` });
    else lugUse.set(lug.id, rope.id);
  }
  const share = weight / plan.ropes.length;
  if (!problems.length) {
    const over = plan.ropes.filter(r => {
      const lug = lugs.find(l => l.id === r.lugId);
      return lug && lug.capacity < share;
    });
    if (!over.length) {
      return {
        ok: true, decision: 'direct', problems: [],
        assignments: plan.ropes.map(r => ({ ropeId: r.id, lugId: r.lugId, load: share })),
        reasons: ['各绳吊耳独立且空闲，单耳分摊容量足够'],
      };
    }
    problems.push(...over.map(r => ({ ropeId: r.id, lugId: r.lugId, kind: 'capacity', detail: `吊耳 ${r.lugId} 容量不足（需 ${share}t）` })));
  }
  // 2) 有冲突：先尝试「重新挂钩」——给每根问题绳换一只空闲且容量够的吊耳。
  const badRopes = new Set(problems.map(p => p.ropeId));
  const keptLugs = new Set(plan.ropes.filter(r => !badRopes.has(r.id)).map(r => r.lugId));
  const freeLugs = lugs.filter(l => !l.occupant && !keptLugs.has(l.id));
  const rehookAssign = [];
  const pool = [...freeLugs];
  let rehookOk = true;
  for (const rope of plan.ropes.filter(r => badRopes.has(r.id))) {
    const idx = pool.findIndex(l => l.capacity >= share);
    if (idx < 0) { rehookOk = false; break; }
    const lug = pool.splice(idx, 1)[0];
    rehookAssign.push({ ropeId: rope.id, lugId: lug.id, load: share });
  }
  if (rehookOk) {
    const kept = plan.ropes.filter(r => !badRopes.has(r.id)).map(r => ({ ropeId: r.id, lugId: r.lugId, load: share }));
    return {
      ok: true, decision: 'rehook', problems,
      assignments: [...kept, ...rehookAssign],
      reasons: problems.map(p => p.detail).concat(['空闲吊耳单耳容量足够 → 重新挂钩，不必分摊']),
    };
  }
  // 3) 单耳容量不够 → 「分摊」：把载荷拆到多只空闲吊耳，总量覆盖重量。
  // 注意：基于全部空闲吊耳（重新挂钩的尝试可能已临时占走其中几只）。
  const totalFree = freeLugs.reduce((sum, l) => sum + l.capacity, 0);
  if (totalFree >= weight && freeLugs.length) {
    const assignments = [];
    let rest = weight;
    let n = 0;
    for (const lug of freeLugs) {
      if (rest <= 0) break;
      const load = Math.min(lug.capacity, rest);
      assignments.push({ ropeId: `rope-x${++n}`, lugId: lug.id, load });
      rest -= load;
    }
    return {
      ok: true, decision: 'split', problems,
      assignments,
      reasons: problems.map(p => p.detail).concat([`单耳容量不足 → 分摊到 ${assignments.length} 只吊耳（合计 ${totalFree}t ≥ ${weight}t）`]),
    };
  }
  return {
    ok: false, decision: 'stuck', problems,
    assignments: [],
    reasons: problems.map(p => p.detail).concat([`空闲吊耳合计 ${totalFree}t < ${weight}t，无法分摊`]),
    errs: ['实际约束下既无法重新挂钩也无法分摊'],
  };
}

// 接到引擎状态：读出载荷是否静止，再交给编排器（相同货物在起升前均静止才允许编排）。
export function orchestrateForState(plan, s, opts = {}) {
  const cargo = s.cargos.find(c => c.id === plan.cargoId);
  const cargoState = cargo ? cargo.state : 'missing';
  return orchestrate(plan, { ...opts, cargoState });
}

// 甲板吊装约定检验器：把「有滑移货台的甲板」的约定落成可运行断言，
// 逐条给出文件位置与具体修正项。约定来源见 riggingPlans / engine / occlusion。
import {
  SCENARIOS, defaultScenario,
} from './scenarios.js';
import { QUAY_COLS, DECK_LOCAL, deckCol } from './state.js';
import { planConflicts } from './drill.js';

const SRC = {
  scenarios: 'public/js/core/scenarios.js',
  engine: 'public/js/core/engine.js',
  occlusion: 'public/js/core/occlusion.js',
  state: 'public/js/core/state.js',
  plans: 'public/js/core/riggingPlans.js',
};

// 每条约定：id / 说明 / 文件位置 / 检查函数 → 通过或给出修正项。
export function deckConventions(spec = defaultScenario) {
  const checks = [];

  // C1 起升前静止：初始货物都必须 resting。
  checks.push({
    id: 'resting-before-lift',
    title: '相同货物在起升前均静止',
    file: SRC.scenarios,
    check() {
      const bad = spec.cargos.filter(c => c.state && c.state !== 'resting');
      return bad.length
        ? { pass: false, fix: '把 ' + bad.map(c => c.label).join('、') + ' 的 state 置为 resting（移除非静止初值）' }
        : { pass: true, detail: `${spec.cargos.length} 件货物初值均为 resting` };
    },
  });

  // C2 段位一致：吊具须与载荷同格。
  checks.push({
    id: 'rig-same-cell',
    title: '每件待吊货物的同格至少有一具吊具',
    file: SRC.scenarios,
    check() {
      const missing = spec.cargos.filter(c => !spec.rigs.some(r =>
        r.row === c.pos.row && (c.pos.row === 'deck' ? r.local === c.pos.local : r.col === c.pos.col)));
      return missing.length
        ? { pass: false, fix: '在 ' + missing.map(c => c.label).join('、') + ' 所在格各补一具吊具（rigs 中新增 row/local 或 col 匹配项）' }
        : { pass: true, detail: '全部载荷都有同格吊具' };
    },
  });

  // C3 吊耳唯一：任一套图里一个吊耳不得超容量、不得挂着已占用的吊耳。
  checks.push({
    id: 'lug-unique',
    title: '悬挂物只属一套吊具（吊耳容量足够且未被占用）',
    file: SRC.plans,
    check() {
      const plans = spec.__plans;
      if (!plans) return { pass: true, detail: '未挂接图，跳过' };
      const bad = plans.map(p => ({ p, c: planConflicts(p) })).filter(x => x.c.length);
      return bad.length
        ? { pass: false, fix: bad.map(x => x.p.name + '：' + x.c.map(y => y.detail).join('；')).join(' / ') }
        : { pass: true, detail: '两套图吊耳占用均满足容量 1' };
    },
  });

  // C4 货台与投影：预期落点不得落在货台停靠列，否则占用图即冲突。
  checks.push({
    id: 'platform-vs-projection',
    title: '预期落点与滑移货台停靠列不重叠',
    file: SRC.scenarios,
    check() {
      const hit = (spec.projection || []).filter(c => c === spec.platform.index);
      return hit.length
        ? { pass: false, fix: '把货台从 Q' + hit.join('/Q') + ' 滑走，或改预期落点；否则落货必被货台占用' }
        : { pass: true, detail: `货台在 Q${spec.platform.index}，预期落点 ${(spec.projection || []).join('/')}` };
    },
  });

  // C5 落点范围：预期落点须全是码头列。
  checks.push({
    id: 'projection-in-quay',
    title: '预期落点均落在码头落货区',
    file: SRC.scenarios,
    check() {
      const out = (spec.projection || []).filter(c => !QUAY_COLS.includes(c));
      return out.length ? { pass: false, fix: '把预期落点中的 ' + out.join('、') + ' 改为 0..7 的码头列' } : { pass: true, detail: '预期落点全部在码头' };
    },
  });

  // C6 船位可达：甲板载荷局部格在当前船位下必须映射到合法全局列。
  checks.push({
    id: 'deck-reachable',
    title: '甲板载荷在初始船位下可落到当前船身范围',
    file: SRC.state,
    check() {
      const off = spec.ship.offset | 0;
      const cols = DECK_LOCAL.map(l => deckCol(off, l));
      const out = spec.cargos.filter(c => c.pos.row === 'deck' && !cols.includes(deckCol(off, c.pos.local)));
      return out.length ? { pass: false, fix: '调整初始 ship.offset 或甲板载荷 local，使其落在 D' + cols.join('/D') } : { pass: true, detail: `船位 ${off}，甲板覆盖 D${cols[0]}..D${cols.at(-1)}` };
    },
  });

  return checks.map(c => {
    let r;
    try { r = c.check(); } catch (e) { r = { pass: false, fix: '校验异常：' + e.message }; }
    return { ...c, ...r };
  });
}

// 针对有滑移货台的甲板给出「文件位置 + 具体修正项」的可运行报告。
export function deckContractReport(spec = defaultScenario, plans) {
  const withPlans = plans ? { ...spec, __plans: plans } : spec;
  const rows = deckConventions(withPlans);
  return {
    scenarioId: spec.id,
    files: SRC,
    rows,
    pass: rows.every(r => r.pass),
    fixes: rows.filter(r => !r.pass).map(r => ({ id: r.id, file: r.file, fix: r.fix })),
  };
}

// 原始材料：有滑移货台甲板不做任何加工的快照，供回查与对照。
export function originalMaterial(spec = defaultScenario) {
  return {
    source: SRC.scenarios,
    note: '原始材料保留：未经校验器或演练修改的滑移货台甲板场景。',
    spec: structuredClone(spec),
  };
}

// 落货区占用图差异 → 回查甲板吊装输入：把差异格对应到最近的落货/预约/滑移输入。
export function traceDiffToInputs(s, diffs, history) {
  const out = [];
  for (const d of diffs) {
    const [row, colStr] = String(d.key).split(':');
    const col = Number(colStr);
    const reasons = [];
    const cargo = s.cargos.find(c => c.state === 'delivered' && c.pos.row === row && c.pos.col === col);
    if (cargo) reasons.push({ via: '落货输入', action: 'settle', note: cargo.label + ' 落在 ' + d.key });
    const resv = s.reservations.find(r => r.cargoId !== null && r.row === row && (row === 'deck' ? r.local === col : r.col === col));
    if (resv) reasons.push({ via: '选点预约', action: 'choosePoint', note: '货位预约 ' + resv.cargoId + ' @ ' + d.key });
    if (row === 'quay' && s.platform.index === col) reasons.push({ via: '货台输入', action: 'slidePlatform', note: '货台停在 Q' + col });
    if (row === 'deck') reasons.push({ via: '船位/滑移输入', action: 'slideShip', note: '甲板列随船位偏移换算' });
    const steps = (history || []).filter(st => st.action === (reasons[0] && reasons[0].action));
    out.push({ key: d.key, live: d.live, rep: d.rep, same: d.same, reasons, steps });
  }
  return out;
}

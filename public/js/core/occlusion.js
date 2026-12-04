// 落货区占用图：合并船体滑移、货台滑移、箱子、封格、吊具与船员的占用视阈；
// 并给出「这次输入的后果」——每个可达槽位的候选投影（可落/半空占位/封格/可安全退回）。
import {
  QUAY_COLS, DECK_LOCAL, deckCol, isShipMoving, isPlatMoving,
} from './state.js';

export const slotKey = (row, col) => row + ':' + col;
export const slotLabel = (row, col) => (row === 'quay' ? '码头Q' : '甲板D') + col;
export const verdictText = v => ({
  free: '可落', conflict: '占位', blocked: '封格', reserved: '已预约', unreachable: '不可达', unstable: '漂移中', safeReturn: '可安全退回',
}[v] || v);

export function findLocalForGlobal(shipOffset, col) {
  for (const local of DECK_LOCAL) if (deckCol(shipOffset, local) === col) return local;
  return null;
}

// 某格当前处于重力位置的载荷（甲板按船位偏移换算，悬吊载荷随船漂移）。已交付仍占格。
export function cargoAtCell(s, row, col) {
  for (const c of s.cargos) {
    if (c.state === 'returned') continue;
    if (c.pos.row === 'deck' && row === 'deck' && deckCol(s.ship.offset, c.pos.local) === col) return c;
    if (c.pos.row === 'quay' && row === 'quay' && c.pos.col === col) return c;
  }
  return null;
}
export const boxAtCell = (s, row, col) => s.boxes.find(b => b.row === row && b.col === col) || null;
export const blockAtCell = (s, row, col) => s.blocks.find(b => b.row === row && b.col === col) || null;
// 甲板预约以局部格保存，随船位漂移换算为全局格。
export const reservationAtCell = (s, row, col) => s.reservations.find(r => {
  if (r.row !== row) return false;
  if (row === 'deck') return typeof r.local === 'number' && deckCol(s.ship.offset, r.local) === col;
  return r.col === col;
}) || null;
export const rigsAtCell = (s, row, col) => s.rigs.filter(r =>
  r.row === row && (row === 'deck' ? deckCol(s.ship.offset, r.local) === col : r.col === col));

export function compactCols(s) {
  const set = new Set([...QUAY_COLS, ...DECK_LOCAL.map(l => deckCol(s.ship.offset, l))]);
  for (const arr of [s.boxes, s.blocks, s.reservations].filter(Boolean)) {
    for (const x of arr) if (x.row === 'quay' && typeof x.col === 'number') set.add(x.col);
  }
  // 把连续的可落码头列也纳入，使占用图左侧呈现完整落货区（不因中间被封/被占而截断）。
  const free = [];
  for (const col of QUAY_COLS) {
    if (!blockAtCell(s, 'quay', col) && !reservationAtCell(s, 'quay', col) && !boxAtCell(s, 'quay', col) && !cargoAtCell(s, 'quay', col) && s.platform.index !== col) free.push(col);
  }
  if (free.length) { const lo = Math.min(...free), hi = Math.max(...free); for (let c = lo; c <= hi; c++) set.add(c); }
  return [...set].sort((a, b) => a - b);
}

// 在「漂移中」的语义下，落到某一格有多个候选稳定位（船位、货台二者可能同时移动）。
export function landingCandidates(s, projection) {
  const situations = [];
  const shipM = isShipMoving(s);
  const platM = isPlatMoving(s);
  const preview = [];
  // 船体一次只跨一格：切换时同时占据“出发格”与“到达格”的视阈。
  const shipFrom = s.ship.transit ? s.ship.transit.from : s.ship.offset;
  const shipTo = s.ship.transit ? s.ship.transit.to : s.ship.offset;
  const platFrom = s.platform.transit ? s.platform.transit.from : s.platform.index;
  const platTo = s.platform.transit ? s.platform.transit.to : s.platform.index;
  if (shipM) situations.push({ ship: shipFrom, platform: platFrom, phase: 'from' }, { ship: shipTo, platform: platFrom, phase: 'to' });
  if (platM) situations.push({ ship: shipFrom, platform: platFrom, phase: 'from' }, { ship: shipFrom, platform: platTo, phase: 'to' });
  if (!shipM && !platM) situations.push({ ship: shipFrom, platform: platFrom, phase: 'stable' });
  return { situations, projection: projection || s.spec.projection };
}

// 单次的落点判定；projection 给出一次输入的预期落点数组。
export function evaluateLanding(s, row, col, projection) {
  const { situations } = landingCandidates(s, projection);
  const unstable = isShipMoving(s) || isPlatMoving(s);
  const stableAll = situations.length === 1 && !unstable;
  const stable = stableAll ? situations[0] : null;
  const proj = projection || s.spec.projection;

  // 落点本身是否在船身/货台范围
  let inRange;
  if (row === 'quay') inRange = QUAY_COLS.includes(col) || !!s.platform.transit;
  else inRange = findLocalForGlobal(s.ship.offset, col) !== null || (unstable && situations.some(x => findLocalForGlobal(x.ship, col) !== null));

  const block = blockAtCell(s, row, col);
  const box = boxAtCell(s, row, col);
  const cargo = cargoAtCell(s, row, col);
  const resv = reservationAtCell(s, row, col);
  const platform = row === 'quay' && s.platform.index === col;
  const hereRigs = rigsAtCell(s, row, col);
  const rigOccupied = hereRigs.some(r => r.cargoId);

  const blockers = [];

  if (!inRange) blockers.push({ type: 'range', label: '不在当前船身范围' });
  if (block) blockers.push({ type: 'blocked', label: '封格 ' + slotLabel(row, col) });
  if (resv) blockers.push({ type: 'reserved', label: '已预约 ' + slotLabel(row, col) });
  if (platform) blockers.push({ type: 'platform', label: '滑移货台停在此列' });
  if (cargo) blockers.push({ type: 'cargo', label: cargo.label + ' 正停在此格' });
  if (rigOccupied) blockers.push({ type: 'rig', label: '吊具正占此格' });
  if (box) blockers.push({ type: 'box', label: box.label + '：可安全退回' });

  // 半空状态：有悬吊载荷把此格当作目标位。
  const hoveringCargo = s.cargos.find(c => (c.state === 'hovering' || c.state === 'held') && targetCellOf(s, c).row === row && targetCellOf(s, c).col === col);
  const hoveringHere = !!hoveringCargo || (row === 'deck' && !!(s.held && s.held.zone === 'deck' && !s.held.lowered));

  let verdict = 'free';
  if (!inRange) verdict = 'unreachable';
  else if (block) verdict = 'blocked';
  else if (resv) verdict = 'reserved';
  else if (platform || cargo || rigOccupied) verdict = 'conflict';
  else if (box) verdict = 'safeReturn';
  else if (hoveringHere) verdict = 'free';

  const candidatesFree = situations.filter(x => {
    if (row === 'deck') return findLocalForGlobal(x.ship, col) !== null;
    return true;
  });

  return {
    row, col, projection: proj, verdict, stable,
    reachable: inRange && candidatesFree.length === situations.length,
    hovering: hoveringHere,
    hoveringCargoId: hoveringCargo ? hoveringCargo.id : null,
    safeReturn: !!box,
    blockers,
    candidates: situations.map(x => ({
      ship: x.ship, platform: x.platform, free: row === 'deck' ? findLocalForGlobal(x.ship, col) !== null : true,
    })),
  };
}

export function targetCellOf(s, c) {
  if (!c) return { row: null, col: null };
  if (c.state === 'hovering' && c.target) return c.target;
  if (c.pos.row === 'deck') return { row: 'deck', col: deckCol(s.ship.offset, c.pos.local) };
  return { row: 'quay', col: c.pos.col };
}

// 一次输入的完整后果：只对「预期落点」在落货区（码头）上的格子判定。
export function consequenceOf(s, projection) {
  const proj = projection || s.spec.projection;
  const entries = proj.map(p => evaluateLanding(s, 'quay', p, [p]));
  const conflicts = entries.filter(e => e.verdict === 'conflict').length;
  const blocked = entries.filter(e => e.verdict === 'blocked').length;
  const reserved = entries.filter(e => e.verdict === 'reserved').length;
  const safeReturn = entries.filter(e => e.verdict === 'safeReturn').length;
  const free = entries.filter(e => e.verdict === 'free').length;
  return { projection: proj, entries, counts: { conflicts, blocked, reserved, safeReturn, free } };
}

export function occupancyChart(s, projection) {
  const cols = compactCols(s);
  const proj = projection || s.spec.projection;
  const rows = ['deck', 'quay'];
  const entries = consequenceOf(s, proj);
  const projected = new Set(proj);
  return {
    projection: proj,
    cols,
    rows: rows.map(row => ({
      row,
      cells: cols.map(col => {
        const ev = evaluateLanding(s, row, col, proj);
        const local = row === 'deck' ? findLocalForGlobal(s.ship.offset, col) : null;
        return {
          ...ev,
          key: slotKey(row, col),
          inDeck: row === 'deck' && local !== null,
          inQuay: row === 'quay' && QUAY_COLS.includes(col),
          local,
          projected: row === 'quay' && projected.has(col),
          box: boxAtCell(s, row, col),
          cargo: cargoAtCell(s, row, col),
          reserved: reservationAtCell(s, row, col),
          block: blockAtCell(s, row, col),
          rigs: rigsAtCell(s, row, col),
          platform: row === 'quay' && s.platform.index === col,
        };
      }),
    })),
    entries,
    counts: entries.counts,
  };
}

export function chartEntries(s, projection) {
  const chart = occupancyChart(s, projection);
  return {
    descriptor: { scenarioId: s.scenarioId, tick: s.tick, projection, ship: s.ship, platform: s.platform },
    cells: chart.rows.flatMap(r => r.cells.map(c => ({
      key: c.key, verdict: c.verdict, inDeck: c.inDeck, inQuay: c.inQuay,
      local: c.local, block: c.block ? c.block.id : null, box: c.box ? c.box.id : null,
      cargo: c.cargo ? c.cargo.id : null, reserved: c.reserved ? c.reserved.id || null : null,
      rigs: c.rigs.map(x => x.id), platform: c.platform,
    }))),
    counts: chart.counts,
  };
}

// 不变量：任何状态下都必须成立。用于界面断言与「独立断言」。
export function invariants(s) {
  const out = [];
  const suspended = s.cargos.filter(c => c.state === 'hovering' || c.state === 'held');
  for (const c of suspended) {
    const rig = s.rigs.find(r => r.cargoId === c.id);
    if (!rig) out.push('悬挂载荷 ' + c.id + ' 缺少唯一吊具');
    else {
      const sameRig = s.cargos.filter(o => o.id !== c.id && o.rigSetId === rig.rigSetId);
      if (sameRig.length) out.push('一套吊具悬挂多件载荷：' + rig.rigSetId);
    }
  }
  if (s.held) {
    const rig = s.rigs.find(r => r.id === s.held.rigId);
    if (!rig || rig.cargoId !== s.held.cargoId) out.push('吊具占用与吊点不一致');
    const set = s.rigSets.find(x => x.id === s.held.rigSetId);
    if (set && set.crewCargoId !== s.held.cargoId) out.push('索具组与吊点未一致预约');
  }
  for (const c of s.cargos) {
    if (c.rigSetId) {
      const set = s.rigSets.find(x => x.id === c.rigSetId);
      if (!set || set.crewCargoId !== c.id) out.push('载荷 ' + c.id + ' 的索具预约不一致');
    }
  }
  for (const b of s.boxes) {
    const cg = s.cargos.find(c => c.state === 'resting' && c.pos.row === 'quay' && c.pos.col === b.col && b.row === 'quay');
    if (cg) out.push('同一落点空箱与载荷并存：Q' + b.col);
  }
  for (const t of s.toDo) {
    if (t.rigSetId) {
      const set = s.rigSets.find(x => x.id === t.rigSetId);
      if (!set) out.push('待办 ' + t.cargoId + ' 指向不存在的索具组');
      else if (set.crewCargoId !== t.cargoId) out.push('索具组 ' + set.id + ' 与待办载荷不一致');
    }
  }
  const rigOwners = new Map();
  for (const r of s.rigs) if (r.cargoId) rigOwners.set(r.cargoId, (rigOwners.get(r.cargoId) || 0) + 1);
  for (const [cid, n] of rigOwners) if (n > 1) out.push('载荷 ' + cid + ' 被多套吊具占用');
  return out;
}

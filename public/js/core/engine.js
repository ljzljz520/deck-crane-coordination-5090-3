// 甲板吊装引擎：选择吊点 → 挂钩 → 起吊（占用索具与落脚区）→ 悬停 / 退回 / 落货。
// 支持船体跨格滑移（漂移中同时占据两个目标区）、临时封格、货台滑移与逐步重放。
import { cargoById, deckCol, clampStation, isShipMoving } from './state.js';
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));


const ids = { n: 0 };
export const resetIds = () => { ids.n = 0; };
const nid = p => p + '-' + (++ids.n);

export const cellOf = (s, c) => (c.pos.row === 'deck'
  ? { row: 'deck', col: deckCol(s.ship.offset, c.pos.local), local: c.pos.local }
  : { row: c.pos.row, col: c.pos.col });

export function rigCell(s, rig) {
  return rig.row === 'deck' ? { row: 'deck', col: deckCol(s.ship.offset, rig.local), local: rig.local } : { row: 'quay', col: rig.col };
}
export function taskOf(s, id) { return s.toDo.find(t => t.cargoId === id) || null; }
export function setOf(s, id) { return s.rigSets.find(x => x.id === id) || null; }

export function addLog(s, text, kind = 'info') {
  s.actionLog = s.actionLog || [];
  s.actionLog.push({ id: ++s.logSeq, tick: s.tick, text, kind });
  if (s.actionLog.length > 240) s.actionLog.splice(0, s.actionLog.length - 240);
}

export function stockOccupant(s, row, col, ignoreCargoId) {
  const box = s.boxes.find(b => b.row === row && b.col === col);
  if (box) return { type: 'box', id: box.id, label: box.label };
  const blk = s.blocks.find(b => b.row === row && b.col === col);
  if (blk) return { type: 'block', id: blk.id, label: '临时封格' };
  const cg = s.cargos.find(c => c.state === 'resting' && c.id !== ignoreCargoId && cellOf(s, c).row === row && cellOf(s, c).col === col);
  if (cg) return { type: 'cargo', id: cg.id, label: cg.label };
  return null;
}

// 选吊点前的校验：吊具须同格、索具组与船员须可一致预约。
export function assessChoice(s, cargoId, rigId) {
  const errs = [];
  const c = cargoById(s, cargoId);
  if (!c) return { ok: false, errs: ['找不到载荷 ' + cargoId] };
  if (c.state !== 'resting') errs.push(c.label + ' 不在台面，无法作为吊点');
  const rig = s.rigs.find(r => r.id === rigId);
  if (!rig) return { ok: false, errs: ['没有吊具 ' + rigId] };
  if (c.state === 'resting') {
    const cc = cellOf(s, c); const rc = rigCell(s, rig);
    if (cc.row !== rc.row || cc.col !== rc.col) errs.push('吊具 ' + rig.id + ' 不在 ' + c.label + ' 所在格');
  }
  if (rig.cargoId && rig.cargoId !== cargoId) errs.push('吊具 ' + rig.id + ' 已挂另一载荷');
  const set = setOf(s, rig.rigSetId);
  if (!set) errs.push('吊具 ' + rig.id + ' 缺少索具组');
  else {
    for (const cid of set.crewIds) {
      const crew = s.crew.find(x => x.id === cid);
      if (!crew) errs.push('缺少船员 ' + cid);
      else if (crew.busyWith && crew.busyWith !== cargoId) errs.push(crew.name + ' 正忙于 ' + crew.busyWith);
    }
    if (set.crewCargoId && set.crewCargoId !== cargoId) errs.push('索具组 ' + set.id + ' 已与 ' + set.crewCargoId + ' 一致预约');
  }
  for (const t of s.toDo) if (t.rigSetId === (set && set.id) && t.cargoId !== cargoId) errs.push('索具组 ' + set.id + ' 已预约 ' + t.cargoId);
  // 吊装图约束：目标吊耳被占用或与其它载荷共用 → 不能选点起吊（须重新挂钩）。
  const lc = s.lugConstraints && s.lugConstraints[cargoId];
  if (lc) {
    if (lc.occupiedBy) errs.push('吊耳 ' + lc.lugId + ' 已被' + lc.occupiedBy + '占用，无法起吊');
    const busy = (lc.sharedWith || []).filter(cid => {
      const o = s.cargos.find(x => x.id === cid);
      return o && (o.state === 'held' || o.state === 'hovering' || o.rigSetId);
    });
    if (busy.length) errs.push('吊耳 ' + lc.lugId + ' 与 ' + busy.join('/') + ' 共用，须重新挂钩');
  }
  return { ok: errs.length === 0, errs, rig, set };
}

// 操作者先选择吊点并指挥装卸：登记待办，并把索具、货位、船员三者一起预约。
export function choosePoint(s, cargoId, rigId, station) {
  const a = assessChoice(s, cargoId, rigId);
  if (!a.ok) return { ok: false, errs: a.errs };
  const c = cargoById(s, cargoId); const { rig, set } = a;
  const from = cellOf(s, c);
  const st = clampStation(station);
  const task = taskOf(s, cargoId) || { id: nid('todo'), cargoId, origin: from, status: 'active', slot: null, station: st, rigSetId: null, rigId: null };
  if (!s.toDo.includes(task)) s.toDo.push(task);
  task.station = st; task.rigId = rig.id; task.rigSetId = set.id;
  task.origin = from;
  // 一致预约
  set.crewCargoId = cargoId;
  for (const cid of set.crewIds) { const cr = s.crew.find(x => x.id === cid); if (cr) cr.busyWith = cargoId; }
  s.reservations = s.reservations.filter(r => r.cargoId !== cargoId);
  s.reservations.push({
    id: nid('res'), cargoId, rigId: rig.id, rigSetId: set.id, holder: set.id,
    row: from.row, col: from.col,
    local: from.row === 'deck' ? from.local : undefined,
    station: st, crewIds: [...set.crewIds], crewRole: set.crewRole,
    kinds: ['rig', 'slot', 'crew', 'station'],
  });
  s.lastOutcome = { type: 'choose', ok: true, cargoId, rigId, station: st };
  addLog(s, `选定吊点 ${c.label}@${from.row === 'deck' ? 'D' + from.col : 'Q' + from.col} · 吊具 ${rig.id} · 站位 ${st}`, 'choose');
  return { ok: true, task };
}

// 挂钩：一件载荷只属一套吊具。
export function hook(s, cargoId) {
  const c = cargoById(s, cargoId); const task = taskOf(s, cargoId);
  const errs = [];
  if (!c) return { ok: false, errs: ['找不到载荷'] };
  if (c.state !== 'resting') errs.push('载荷不在待挂状态');
  if (!task || !task.rigSetId) errs.push('还没有选吊点');
  const rig = s.rigs.find(r => r.rigSetId === (task && task.rigSetId));
  if (!rig) errs.push('吊具缺失');
  else if (rig.cargoId && rig.cargoId !== cargoId) errs.push('吊具已被占用');
  const set = task && setOf(s, task.rigSetId);
  if (set && set.crewCargoId && set.crewCargoId !== cargoId) errs.push('索具组被第二件载荷占用');
  for (const o of s.cargos) if (o.id !== cargoId && o.rigSetId === (task && task.rigSetId)) errs.push('一套吊具悬挂多件载荷');
  if (errs.length) return { ok: false, errs };
  const from = cellOf(s, c);
  c.state = 'held'; c.rigSetId = set.id; c.target = from;
  rig.cargoId = cargoId; set.crewCargoId = cargoId;
  s.held = { cargoId, rigId: rig.id, rigSetId: set.id, from, lowered: false, target: from };
  s.lastOutcome = { type: 'hook', ok: true, cargoId };
  addLog(s, `挂钩 ${c.label} → 吊具 ${rig.id} / 索具组 ${set.id}（唯一占用）`, 'hook');
  return { ok: true };
}

// 起吊：占用索具和落脚区；船位漂移中会同时占据出发与到达两个目标区。
export function lift(s, opts = {}) {
  const c = s.held ? cargoById(s, s.held.cargoId) : null;
  if (!s.held || !c) return { ok: false, errs: ['先选择吊点并挂钩'] };
  const errs = [];
  if (c.state !== 'held') errs.push('载荷不在已挂钩状态');
  const zones = [s.held.from];
  if (isShipMoving(s) && s.held.from.row === 'deck') {
    const to = s.ship.transit.to;
    const local = s.held.from.local;
    const toCol = deckCol(to, local);
    if (toCol !== s.held.from.col) zones.push({ row: 'deck', col: toCol, local });
  }
  for (const z of zones) {
    const occ = stockOccupant(s, z.row, z.col, c.id);
    if (occ) errs.push('起吊落脚区 ' + z.row + ':' + z.col + ' 被 ' + occ.label + ' 占用');
  }
  const rig = s.rigs.find(r => r.id === s.held.rigId);
  if (!rig || rig.cargoId !== c.id) errs.push('索具占用不一致');
  if (errs.length) return { ok: false, errs };
  c.state = 'hovering';
  c.target = { ...s.held.from };
  c.zones = zones;
  rig.row = 'deck'; rig.local = null; rig.col = null;
  s.held.lowered = false;
  s.held.zones = zones;
  s.platform.transit = null;
  s.lastOutcome = { type: 'lift', ok: true, cargoId: c.id, zones };
  addLog(s, `起吊 ${c.label}：占用吊具 ${rig.id}；落脚区 ${zones.map(z => z.row + ':' + z.col).join(' + ')}${zones.length > 1 ? '（漂移中，双目标区）' : ''}`, 'lift');
  return { ok: true, zones };
}

export function suspendedCargo(s) { return s.cargos.find(c => c.state === 'hovering') || null; }

// 悬停或落货前，目标格的占用视阈。半空时目标位被占 = 冲突，不落件。
export function targetBlockers(s, t, cargoId) {
  const out = [];
  const occ = stockOccupant(s, t.row, t.col, cargoId);
  if (occ) out.push(occ);
  if (t.row === 'quay' && s.platform.index === t.col) out.push({ type: 'platform', id: 'platform', label: '滑移货台' });
  const resv = s.reservations.find(r => r.cargoId !== cargoId && (r.row === t.row) &&
    (t.row === 'deck' ? r.local === (cellLocal(s, t.col)) : r.col === t.col));
  if (resv) out.push({ type: 'reservation', id: resv.id, label: '已预约' });
  return out;
}
export function cellLocal(s, col) {
  for (let l = 0; l < 6; l++) if (deckCol(s.ship.offset, l) === col) return l;
  return null;
}

// 悬停：保留索具、货位、船员的一致预约。目标被占只记冲突。
export function hover(s, target) {
  const c = suspendedCargo(s);
  if (!c) return { ok: false, errs: ['没有半空载荷'] };
  const t = target || c.target;
  if (!t) return { ok: false, errs: ['没有目标落点'] };
  const blk = targetBlockers(s, t, c.id);
  c.state = 'hovering';
  c.target = t;
  if (blk.length) {
    s.goal.conflictEvents += 1;
    addLog(s, `悬停冲突：目标 ${t.row}:${t.col} 被 ${blk[0].label} 占用；载荷仍悬空，预约保留`, 'conflict');
    s.lastOutcome = { type: 'hover', ok: true, conflict: true, target: t, blockers: blk };
    return { ok: true, conflict: true, blockers: blk };
  }
  s.goal.hoverTicks += 1;
  addLog(s, `悬停于 ${t.row}:${t.col} 上空；索具/货位/船员预约保持`, 'hover');
  s.lastOutcome = { type: 'hover', ok: true, conflict: false, target: t };
  return { ok: true, conflict: false };
}

// 落货。若目标为空箱，先把它安全退回待办（移至码头空列），再落箱；否则拒绝。
export function settle(s, target) {
  const c = suspendedCargo(s);
  if (!c) return { ok: false, errs: ['没有半空载荷'] };
  const t = target || c.target;
  if (!t) return { ok: false, errs: ['没有落点'] };
  if (t.row === 'quay' && s.platform.index === t.col) return { ok: false, errs: ['落点 Q' + t.col + ' 停着滑移货台'] };
  const occ = stockOccupant(s, t.row, t.col, c.id);
  if (occ && occ.type === 'box') {
    const safeCol = firstFreeQuayCol(s, t.col);
    if (safeCol === null) return { ok: false, errs: ['空箱无处安全退回'] };
    const box = s.boxes.find(b => b.id === occ.id);
    box.row = 'quay'; box.col = safeCol; box.safeReturned = true;
    s.goal.safeReturns = (s.goal.safeReturns || 0) + 1;
    addLog(s, `空箱安全退回：${box.label} 从 Q${t.col} → Q${safeCol}，起吊箱获得位置`, 'safeReturn');
    s.lastOutcome = { type: 'settle', ok: true, boxReturned: { id: box.id, from: t.col, to: safeCol }, cargoId: c.id, target: t };
  }
  if (occ && occ.type !== 'box') return { ok: false, errs: ['落点被 ' + occ.label + ' 占用'] };
  const resv = s.reservations.find(r => r.cargoId !== c.id && r.row === t.row && (t.row === 'deck' ? r.local === cellLocal(s, t.col) : r.col === t.col));
  if (resv) return { ok: false, errs: ['落点已预约'] };
  c.pos = t.row === 'deck' ? { row: 'deck', local: cellLocal(s, t.col) } : { row: 'quay', col: t.col };
  c.state = t.row === 'quay' ? 'delivered' : 'resting';
  c.target = null;
  const rig = s.rigs.find(r => r.id === s.held.rigId);
  if (rig) { rig.row = t.row; if (t.row === 'deck') rig.local = c.pos.local; else rig.col = t.col; rig.cargoId = null; }
  c.rigSetId = null;
  s.held = null;
  const task = taskOf(s, c.id);
  if (task) { task.status = t.row === 'quay' ? 'delivered' : 'placed'; task.slot = t; }
  // 落货完成后释放吊具 / 索具组 / 船员的一致预约，避免占位图留下已预约残影。
  releaseReservations(s, c.id, c.rigSetId || (task && task.rigSetId));
  c.rigSetId = null;
  if (task) task.rigSetId = null;
  if (t.row === 'quay') { s.goal.done.unload += 1; addLog(s, `落货交付 ${c.label} → 码头 Q${t.col}`, 'deliver'); }
  else { s.goal.done.load += 1; addLog(s, `落货上船 ${c.label} → 甲板 D${t.col}`, 'deliver'); }
  maybeComplete(s);
  s.lastOutcome = s.lastOutcome && s.lastOutcome.type === 'settle' ? s.lastOutcome : { type: 'settle', ok: true, cargoId: c.id, target: t };
  return { ok: true, cargoId: c.id, target: t, boxReturned: s.lastOutcome.boxReturned || null };
}

export function releaseReservations(s, cargoId, setId) {
  s.reservations = s.reservations.filter(r => r.cargoId !== cargoId);
  const set = setId ? setOf(s, setId) : s.rigSets.find(x => x.crewCargoId === cargoId);
  if (set) {
    for (const cid of set.crewIds) {
      const cr = s.crew.find(x => x.id === cid);
      if (cr && cr.busyWith === cargoId) cr.busyWith = null;
    }
    if (set.crewCargoId === cargoId) set.crewCargoId = null;
  }
}

function firstFreeQuayCol(s, avoid) {
  for (let col = 0; col <= 7; col++) {
    if (col === avoid) continue;
    const busy = s.boxes.some(b => b.row === 'quay' && b.col === col) ||
      s.blocks.some(b => b.row === 'quay' && b.col === col) ||
      s.cargos.some(c => c.state === 'resting' && cellOf(s, c).row === 'quay' && cellOf(s, c).col === col) ||
      s.platform.index === col;
    if (!busy) return col;
  }
  return null;
}

// 退回待办：半空载荷回到原列，索具/货位/船员预约保留。
export function retreat(s) {
  const c = suspendedCargo(s);
  if (!c || !s.held) return { ok: false, errs: ['没有可退回的半空载荷'] };
  const held = s.held;
  c.state = 'resting';
  c.pos = held.from.row === 'deck' ? { row: 'deck', local: held.from.local } : { row: 'quay', col: held.from.col };
  c.target = null;
  const rig = s.rigs.find(r => r.id === held.rigId);
  if (rig) { rig.row = held.from.row; if (held.from.row === 'deck') rig.local = held.from.local; else rig.col = held.from.col; rig.cargoId = null; }
  c.rigSetId = null;
  s.held = null;
  const task = taskOf(s, c.id); if (task) task.status = 'active';
  s.lastOutcome = { type: 'retreat', ok: true, cargoId: c.id, to: held.from };
  addLog(s, `退回待办 ${c.label} → ${held.from.row}:${held.from.col}；预约与货位保留`, 'retreat');
  return { ok: true, cargoId: c.id };
}

// 船体跨格滑移：漂移中同时占据出发格与到达格。
export function slideShip(s, dir) {
  if (isShipMoving(s)) return { ok: false, errs: ['船体正在滑移，等它停稳'] };
  const from = s.ship.offset;
  const to = clamp(from + dir, 0, 2);
  if (to === from) return { ok: false, errs: ['已到滑移边界'] };
  if (s.held) return { ok: false, errs: ['吊着载荷时不能滑移船体'] };
  s.ship.transit = { from, to };
  s.flags.shipUntouched = false;
  addLog(s, `船体滑移：${from}格 → ${to}格（漂移中占两格目标区）`, 'move');
  s.lastOutcome = { type: 'slide', ok: true, from, to };
  return { ok: true, from, to };
}

// 临时封一格：让船体跨格移动；解除占用后下一件吊货仍可取得正确位置。
export function sealCell(s, row, col, reason = '调度封格') {
  if (s.blocks.find(b => b.row === row && b.col === col)) return { ok: false, errs: ['该格已封'] };
  s.blocks.push({ id: nid('blk'), row, col, reason });
  addLog(s, `临时封格 ${row}:${col}（${reason}）`, 'seal');
  s.lastOutcome = { type: 'seal', ok: true, row, col };
  return { ok: true };
}
export function unsealCell(s, row, col) {
  const idx = s.blocks.findIndex(b => b.row === row && b.col === col);
  if (idx < 0) return { ok: false, errs: ['该格未封'] };
  const blk = s.blocks[idx];
  s.blocks.splice(idx, 1);
  addLog(s, `解除封格 ${row}:${col}`, 'unseal');
  s.lastOutcome = { type: 'unseal', ok: true, row, col };
  return { ok: true, blk };
}

// 货台滑移：只在码头列 0..7 之间滑动。
export function slidePlatform(s, dir) {
  if (s.platform.transit) return { ok: false, errs: ['货台正在滑移'] };
  const from = s.platform.index;
  const to = clamp(from + dir, 0, 7);
  if (to === from) return { ok: false, errs: ['已到货台滑移边界'] };
  s.platform.transit = { from, to };
  s.flags.platformUntouched = false;
  addLog(s, `货台滑移：Q${from} → Q${to}`, 'move');
  s.lastOutcome = { type: 'platform', ok: true, from, to };
  return { ok: true, from, to };
}

export function advanceTransits(s) {
  let changed = false;
  if (s.ship.transit) { s.ship.offset = s.ship.transit.to; s.ship.transit = null; changed = true; addLog(s, `船体停稳于 ${s.ship.offset} 格`, 'move'); }
  if (s.platform.transit) { s.platform.index = s.platform.transit.to; s.platform.transit = null; changed = true; addLog(s, `货台停稳于 Q${s.platform.index}`, 'move'); }
  return changed;
}

export function maybeComplete(s) {
  const g = s.goal;
  if (!g.complete && g.done.unload + g.done.load >= g.targetDeliveries) {
    g.complete = true;
    addLog(s, `局内目标达成：${g.done.unload} 卸船 / ${g.done.load} 上船，零冲突或已记录`, 'goal');
  }
}

// —— 调度与重放 ——
// 每次 dispatch 都记录动作本身（不含结果），这样重放只跑同一动作序列。
export const ACTIONS = ['choosePoint', 'hook', 'lift', 'hover', 'settle', 'retreat', 'slideShip', 'sealCell', 'unsealCell', 'slidePlatform', 'advance'];

export const dispatch = (s, action, args = []) => {
  switch (action) {
    case 'choosePoint': return choosePoint(s, ...args);
    case 'hook': return hook(s, ...args);
    case 'lift': return lift(s, ...args);
    case 'hover': return hover(s, ...args);
    case 'settle': return settle(s, ...args);
    case 'retreat': return retreat(s, ...args);
    case 'slideShip': return slideShip(s, ...args);
    case 'sealCell': return sealCell(s, ...args);
    case 'unsealCell': return unsealCell(s, ...args);
    case 'slidePlatform': return slidePlatform(s, ...args);
    case 'advance': return { ok: advanceTransits(s) };
    default: return { ok: false, errs: ['未知动作 ' + action] };
  }
};

// 记录一次操作：如实写下动作与结果，供船员协作舱逐步重做。
export function perform(s, action, args = []) {
  s.tick = (s.tick || 0) + 1;
  const result = dispatch(s, action, args);
  const step = { seq: ++s.stepCounter, action, args, ok: !!(result && result.ok), errs: (result && result.errs) || [] };
  s.history.push(step);
  return result;
}

// 从原始状态重做前 k 步，得到状态 S_k（与逐步比对占用图用）。
export function replayFrom(spec, initialSnapshot, steps, k) {
  const s = structuredClone(initialSnapshot);
  for (let i = 0; i < Math.min(k, steps.length); i++) {
    dispatch(s, steps[i].action, steps[i].args);
  }
  return s;
}

// 逐步重做并逐项比对两次的落货区占用图。
export function replayCompare(spec, initialSnapshot, steps, chartFn) {
  const rows = [];
  for (let k = 0; k <= steps.length; k++) {
    const s = replayFrom(spec, initialSnapshot, steps, k);
    const chart = chartFn(s, s.spec.projection);
    rows.push({ k, step: steps[k - 1] || null, chart });
  }
  return rows;
}

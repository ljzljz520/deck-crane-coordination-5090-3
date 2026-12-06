// 中途交接：在卸货完成后，核对货物落点与「留绳清单」。
// 留绳 = 仍挂在吊耳或吊具上的绳；交接单把落点图和留绳两者并排列出。
import { deckCol, isShipMoving } from './state.js';
import { cargoAtCell, boxAtCell, occupancyChart } from './occlusion.js';

export function cellKeyOf(s, c) {
  if (!c) return null;
  if (c.pos.row === 'deck') return { row: 'deck', col: deckCol(s.ship.offset, c.pos.local), local: c.pos.local };
  return { row: 'quay', col: c.pos.col };
}

// 留绳清单：每条绳是否仍系在货物 / 吊耳 / 吊具上。
export function ropeChecklist(plan, s) {
  const rows = plan.ropes.map(rope => {
    const line = plan.lines.find(l => l.ropeId === rope.id);
    const cargo = line ? s.cargos.find(c => c.id === line.cargoId) : null;
    const rig = line ? s.rigs.find(r => r.cargoId === line.cargoId) : null;
    const lug = plan.lugs.find(l => l.id === rope.lugId);
    const stillOnCargo = !!(cargo && (cargo.state === 'held' || cargo.state === 'hovering' || cargo.state === 'resting'));
    const hungOnRig = !!rig;
    return {
      ropeId: rope.id, ropeName: rope.name, cargoId: line ? line.cargoId : null,
      cargoLabel: cargo ? cargo.label : '(无)',
      lugId: rope.lugId, lugName: lug ? lug.name : rope.lugId,
      lugOccupiedBy: lug ? lug.occupiedBy : null,
      hungOnRig, stillOnCargo,
      status: cargo && cargo.state === 'delivered' ? '已卸下' : hungOnRig ? '仍挂（起吊未落）' : stillOnCargo ? '待挂' : '已松',
    };
  });
  return { rows, remaining: rows.filter(r => r.hungOnRig || r.status === '待挂') };
}

// 卸货后货物落点核对：每件货在占用图上的落点与目标是否一致。
export function landingCheck(plan, s) {
  return plan.lines.map(line => {
    const cargo = s.cargos.find(c => c.id === line.cargoId);
    const at = cargo ? cellKeyOf(s, cargo) : null;
    const landed = cargo && (cargo.state === 'delivered' || cargo.state === 'resting');
    const onTarget = !!(at && line.target && at.row === line.target.row && at.col === line.target.col);
    const occ = at ? cargoAtCell(s, at.row, at.col) : null;
    return {
      lineId: line.id, cargoId: line.cargoId, cargoLabel: cargo ? cargo.label : '-',
      state: cargo ? cargo.state : '缺失', at, target: line.target,
      landed, onTarget, occupiedByCargo: occ ? occ.id : null,
    };
  });
}

// 中途交接单：算一次「卸货完成后」的快照核对。
export function handoverReport(plan, s) {
  const chart = occupancyChart(s, s.spec.projection);
  const landings = landingCheck(plan, s);
  const ropes = ropeChecklist(plan, s);
  const shipSettled = !isShipMoving(s);
  return {
    planId: plan.id, planName: plan.name, tick: s.tick,
    shipOffset: s.ship.offset, shipSettled,
    delivered: s.goal.done.unload, loaded: s.goal.done.load,
    landings, ropes,
    chart,
    outstanding: ropes.remaining,
    onTargetAll: landings.every(l => l.landed && l.onTarget),
  };
}

// 在引擎上执行一段既定操作序列（用于交接演练）。
export function runOps(E, s, ops) {
  const done = [];
  for (const op of ops) {
    const r = E.dispatch(s, op.action, op.args);
    done.push({ ...op, ok: !!(r && r.ok), errs: (r && r.errs) || [] });
    if (!r || !r.ok) break;
  }
  return done;
}

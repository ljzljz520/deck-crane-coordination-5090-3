// 甲板吊装 — 常量、几何与状态构造。
export const MAX_COL = 14;
export const QUAY_COLS = [0, 1, 2, 3, 4, 5, 6, 7];
export const DECK_LOCAL = [0, 1, 2, 3, 4, 5];
export const DECK_START = 8;
export const OFFSETS = [0, 1, 2];
export const STATIONS = [0, 1, 2, 3, 4, 5];
export const SCORE = { delivery: 10, freeCell: 1, conflict: -8, hover: -1, complete: 10 };

export const deckCol = (offset, local) => DECK_START + local - offset;
export const clampOffset = v => Math.max(OFFSETS[0], Math.min(OFFSETS.at(-1), v | 0));
export const clampStation = v => Math.max(STATIONS[0], Math.min(STATIONS.at(-1), v | 0));
export const isShipMoving = s => !!(s.ship && s.ship.transit);
export const isPlatMoving = s => !!(s.platform && s.platform.transit);

export function createState(spec) {
  return {
    scenarioId: spec.id,
    name: spec.name,
    blurb: spec.blurb,
    spec,
    lugConstraints: spec.lugConstraints ? structuredClone(spec.lugConstraints) : {},
    tick: 0,
    ship: { offset: spec.ship.offset | 0, transit: null },
    platform: { index: spec.platform.index | 0, transit: null, cargoId: spec.platform.cargoId || null },
    cargos: spec.cargos.map(c => ({
      id: c.id, label: c.label, kind: c.kind || 'container', pos: { ...c.pos }, state: 'resting', rigSetId: null,
    })),
    rigs: spec.rigs.map(r => ({ ...r, cargoId: null })),
    rigSets: spec.rigSets.map(r => ({ ...r })),
    crew: spec.crew.map(c => ({ ...c, busyWith: null })),
    boxes: (spec.boxes || []).map((b, i) => ({ id: 'box-' + (i + 1), label: b.label || '空箱', row: 'quay', col: b.col })),
    blocks: [],
    reservations: [],
    held: null,
    toDo: [],
    pool: [],
    selected: null,
    goal: { ...spec.goal, done: { load: 0, unload: 0 }, complete: false, conflictEvents: 0, hoverTicks: 0, claimedScore: 0 },
    history: [],
    stepCounter: 0,
    actionLog: [],
    logSeq: 0,
    taskSeq: 0,
    lastOutcome: null,
    flags: { shipUntouched: true, platformUntouched: true },
  };
}

export function snapshot(s) {
  return structuredClone({
    scenarioId: s.scenarioId, name: s.name, blurb: s.blurb, spec: s.spec, tick: s.tick,
    ship: s.ship, platform: s.platform, cargos: s.cargos, rigs: s.rigs, rigSets: s.rigSets,
    crew: s.crew, boxes: s.boxes, blocks: s.blocks, reservations: s.reservations, held: s.held,
    toDo: s.toDo, pool: s.pool, goal: s.goal, stepCounter: s.stepCounter,
    lastOutcome: s.lastOutcome, flags: s.flags,
  });
}

export const cargoById = (s, id) => s.cargos.find(c => c.id === id) || null;
export const taskByCargo = (s, id) => s.toDo.find(t => t.cargoId === id) || null;


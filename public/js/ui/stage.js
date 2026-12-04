// 甲板舞台渲染：船体、滑移货台、吊点、箱子与半空载荷。纯绘制，不含业务判定。
import { deckCol } from '../core/state.js';
import { QUAY_COLS, DECK_LOCAL } from '../core/state.js';
import { blockAtCell, boxAtCell, cargoAtCell, reservationAtCell } from '../core/occlusion.js';

const QW = 64, X0 = 34;
export const xOf = col => X0 + col * QW + QW / 2;
export const DECK_Y = 150;
export const QUAY_Y = 388;
const CRANE_Y = 64;

export function cellAt(canvas, ev) {
  const r = canvas.getBoundingClientRect();
  const scale = canvas.width / r.width;
  const px = (ev.clientX - r.left) * scale;
  const py = (ev.clientY - r.top) * scale;
  const col = Math.floor((px - X0) / QW);
  const row = py < 280 ? 'deck' : 'quay';
  return { col, row, px, py };
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawCell(ctx, x, y, col, row, s, ui) {
  const size = 52;
  const box = { x: x - size / 2, y: y - size / 2, w: size, h: size };
  const inDeck = row === 'deck' && DECK_LOCAL.some(l => deckCol(s.ship.offset, l) === col);
  const inQuay = row === 'quay' && QUAY_COLS.includes(col);
  const blk = blockAtCell(s, row, col);
  const resv = reservationAtCell(s, row, col);
  let fill = '#131e2c';
  if (!inDeck && row === 'deck') fill = '#0c141e';
  if (!inQuay && row === 'quay') fill = '#0c141e';
  if (ui.projection && ui.projection.includes(col)) fill = 'rgba(255,212,121,0.10)';
  ctx.fillStyle = fill;
  roundRect(ctx, box.x, box.y, box.w, box.h, 7); ctx.fill();
  ctx.strokeStyle = (inDeck || inQuay) ? '#2b3d55' : '#16222f';
  ctx.setLineDash((inDeck || inQuay) ? [] : [3, 4]);
  ctx.lineWidth = 1;
  roundRect(ctx, box.x, box.y, box.w, box.h, 7); ctx.stroke();
  ctx.setLineDash([]);

  if (blk) {
    ctx.fillStyle = 'rgba(240,166,60,0.16)';
    roundRect(ctx, box.x, box.y, box.w, box.h, 7); ctx.fill();
    ctx.strokeStyle = '#f0a63c';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    for (let i = -size; i < size; i += 9) {
      ctx.moveTo(x + i, y - size / 2); ctx.lineTo(x + i + size, y + size / 2);
    }
    ctx.stroke();
    ctx.fillStyle = '#f0a63c'; ctx.font = '10px system-ui'; ctx.textAlign = 'center';
    ctx.fillText('封格', x, y + 3);
  }
  if (resv) {
    ctx.fillStyle = 'rgba(127,178,255,0.12)';
    roundRect(ctx, box.x + 3, box.y + 3, box.w - 6, box.h - 6, 5); ctx.fill();
    ctx.strokeStyle = 'rgba(127,178,255,0.8)'; ctx.setLineDash([4, 3]); ctx.lineWidth = 1;
    roundRect(ctx, box.x + 3, box.y + 3, box.w - 6, box.h - 6, 5); ctx.stroke();
    ctx.setLineDash([]);
  }
}

function drawShip(ctx, s) {
  const hull = (offset, alpha, dashed) => {
    const c0 = deckCol(offset, 0), c1 = deckCol(offset, 5);
    const x0 = xOf(c0) - 32, x1 = xOf(c1) + 32;
    const y = DECK_Y, h = 78;
    ctx.globalAlpha = alpha;
    ctx.fillStyle = '#23384f';
    ctx.beginPath();
    ctx.moveTo(x0 + 16, y - h / 2);
    ctx.lineTo(x1 - 10, y - h / 2);
    ctx.lineTo(x1, y - h / 2 + 18);
    ctx.lineTo(x1, y + h / 2 - 18);
    ctx.lineTo(x1 - 10, y + h / 2);
    ctx.lineTo(x0 + 16, y + h / 2);
    ctx.lineTo(x0, y + h / 2 - 18);
    ctx.lineTo(x0, y - h / 2 + 18);
    ctx.closePath();
    if (dashed) {
      ctx.strokeStyle = 'rgba(255,212,121,0.9)'; ctx.setLineDash([7, 5]); ctx.lineWidth = 2; ctx.stroke();
    } else {
      ctx.fill(); ctx.strokeStyle = '#3a5876'; ctx.lineWidth = 2; ctx.stroke();
    }
    // 桥楼
    ctx.fillStyle = dashed ? 'rgba(255,212,121,.25)' : '#1a2a3d';
    roundRect(ctx, x0 + 44, y - h / 2 - 22, 66, 24, 3); ctx.fill();
    ctx.strokeStyle = '#3a5876'; ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.fillStyle = dashed ? '#ffd479' : '#8fa9c4';
    ctx.font = '10px system-ui'; ctx.textAlign = 'center';
    ctx.fillText('桥楼', x0 + 77, y - h / 2 - 6);
    for (let l = 0; l < 6; l++) {
      const col = deckCol(offset, l);
      ctx.fillStyle = dashed ? '#c79a3a' : '#67809b';
      ctx.font = '9px system-ui';
      ctx.fillText('L' + l, xOf(col), y - h / 2 + 11);
    }
  };
  if (s.ship.transit) {
    ctx.fillStyle = 'rgba(255,212,121,.10)'; roundRect(ctx, 8, DECK_Y - 64, 1064, 128, 10); ctx.fill();
    hull(s.ship.transit.from, 0.45, true);
    hull(s.ship.transit.to, 0.95, true);
    ctx.fillStyle = '#ffd479'; ctx.font = '11px system-ui'; ctx.textAlign = 'left';
    ctx.fillText('漂移中：占两格目标区', xOf(deckCol(s.ship.transit.from, 0)) - 30, DECK_Y - 60);
  } else hull(s.ship.offset, 1, false);
}

function drawQuay(ctx, s) {
  ctx.fillStyle = '#101a28'; ctx.fillRect(0, QUAY_Y + 30, 1080, 96);
  ctx.strokeStyle = '#2a3d55'; ctx.beginPath(); ctx.moveTo(0, QUAY_Y + 30); ctx.lineTo(1080, QUAY_Y + 30); ctx.stroke();
  for (const col of QUAY_COLS) {
    drawCell(ctx, xOf(col), QUAY_Y, col, 'quay', s, {});
  }
  // 货台滑轨
  ctx.strokeStyle = 'rgba(120,150,185,.35)'; ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(xOf(0) - 26, QUAY_Y + 62); ctx.lineTo(xOf(7) + 26, QUAY_Y + 62); ctx.stroke();
}

function drawPlatform(ctx, s) {
  const draw = (col, alpha, ghost) => {
    const x = xOf(col), y = QUAY_Y + 44, w = 58, h = 30;
    ctx.globalAlpha = alpha;
    ctx.fillStyle = ghost ? '#3a3320' : '#33506b';
    roundRect(ctx, x - w / 2, y - h / 2, w, h, 6); ctx.fill();
    ctx.strokeStyle = ghost ? '#ffd479' : '#6b96bd'; ctx.lineWidth = 1.5; ctx.stroke();
    ctx.fillStyle = ghost ? '#ffd479' : '#cfe3f5'; ctx.font = '10px system-ui'; ctx.textAlign = 'center';
    ctx.fillText('滑移货台', x, y - 1);
    ctx.font = '9px system-ui'; ctx.fillStyle = '#9fb6cc';
    ctx.fillText(col === s.platform.index ? 'Q' + col : '目标 Q' + col, x, y + 11);
    // 小轮
    ctx.fillStyle = '#22364b';
    ctx.beginPath(); ctx.arc(x - 18, y + h / 2 + 3, 4, 0, 6.3); ctx.arc(x + 18, y + h / 2 + 3, 4, 0, 6.3); ctx.fill();
    ctx.globalAlpha = 1;
  };
  if (s.platform.transit) { draw(s.platform.transit.from, 0.5, true); draw(s.platform.transit.to, 1, true); }
  else draw(s.platform.index, 1, false);
}

function drawCargo(ctx, s, c, ui) {
  if (c.state === 'delivered' || c.state === 'returned') return;
  const cell = c.pos.row === 'deck' ? { col: deckCol(s.ship.offset, c.pos.local), row: 'deck' } : { row: 'quay', col: c.pos.col };
  if (c.state === 'hovering' && c.target) return drawSuspended(ctx, s, c, ui);
  const x = xOf(cell.col), y = cell.row === 'deck' ? DECK_Y : QUAY_Y;
  drawCrate(ctx, x, y, c.label, '#57b9e6', ui.selectedId === c.id, c.id);
}
function drawSuspended(ctx, s, c, ui) {
  const t = c.target;
  if (!t) return;
  const tx = xOf(t.col);
  const ty = 252;
  ctx.strokeStyle = '#c88bff'; ctx.lineWidth = 2; ctx.setLineDash([]);
  ctx.beginPath(); ctx.moveTo(tx, CRANE_Y + 14); ctx.lineTo(tx, ty - 24); ctx.stroke();
  ctx.fillStyle = '#2a2036'; ctx.strokeStyle = '#c88bff'; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.arc(tx, CRANE_Y + 10, 7, 0, 6.3); ctx.fill(); ctx.stroke();
  drawCrate(ctx, tx, ty, c.label, '#8f6bd0', true, c.id, '半空');
  ctx.fillStyle = '#c88bff'; ctx.font = '10px system-ui'; ctx.textAlign = 'center';
  ctx.fillText('目标 ' + (t.row === 'deck' ? 'D' : 'Q') + t.col, tx, ty + 38);
}
function drawCrate(ctx, x, y, label, color, selected, id, tag) {
  ctx.fillStyle = selected ? '#1f4560' : '#16293a';
  ctx.strokeStyle = selected ? '#ffd479' : color; ctx.lineWidth = selected ? 2.4 : 1.4;
  roundRect(ctx, x - 24, y - 24, 48, 48, 6); ctx.fill(); ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,.18)'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(x - 24, y - 6); ctx.lineTo(x + 24, y - 6); ctx.moveTo(x - 24, y + 10); ctx.lineTo(x + 24, y + 10); ctx.stroke();
  ctx.fillStyle = '#dce9f6'; ctx.font = 'bold 12px system-ui'; ctx.textAlign = 'center';
  ctx.fillText(label, x, y - 11);
  ctx.fillStyle = '#7fa3c4'; ctx.font = '9px system-ui';
  ctx.fillText(tag || id, x, y + 21);
}

function drawBox(ctx, s, box, ui) {
  if (box.row !== 'quay') return;
  const x = xOf(box.col), y = QUAY_Y;
  ctx.fillStyle = '#332a16'; ctx.strokeStyle = '#d6b16b'; ctx.lineWidth = 1.4;
  roundRect(ctx, x - 22, y - 22, 44, 44, 5); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#d6b16b'; ctx.font = 'bold 11px system-ui'; ctx.textAlign = 'center';
  ctx.fillText(box.label, x, y - 3);
  ctx.font = '9px system-ui'; ctx.fillStyle = '#b09660';
  ctx.fillText('可退回', x, y + 11);
}

function drawRig(ctx, s, rig) {
  const cell = rig.row === 'deck' ? { row: 'deck', col: deckCol(s.ship.offset, rig.local) } : { row: 'quay', col: rig.col };
  if (cell.col == null || cell.col < 0) return;
  const x = xOf(cell.col), y = cell.row === 'deck' ? DECK_Y : QUAY_Y;
  ctx.strokeStyle = rig.cargoId ? '#c88bff' : '#7a6a9a';
  ctx.lineWidth = 1.6; ctx.setLineDash([5, 4]);
  roundRect(ctx, x - 28, y - 28, 56, 56, 8); ctx.stroke(); ctx.setLineDash([]);
  ctx.fillStyle = rig.cargoId ? '#c88bff' : '#9a8ab8'; ctx.font = '10px system-ui'; ctx.textAlign = 'center';
  ctx.fillText(rig.id, x + 20, y + 24);
}

function drawReservationBadge(ctx, s) {
  for (const r of s.reservations) {
    const col = r.row === 'deck' ? deckCol(s.ship.offset, r.local) : r.col;
    if (col == null) continue;
    const x = xOf(col), y = (r.row === 'deck' ? DECK_Y : QUAY_Y) - 34;
    ctx.fillStyle = '#7fb2ff'; ctx.beginPath(); ctx.arc(x + 16, y, 6, 0, 6.3); ctx.fill();
    ctx.fillStyle = '#cfe0f6'; ctx.font = '9px system-ui'; ctx.textAlign = 'left';
    ctx.fillText('预约', x + 4, y - 8);
  }
}

function drawCrew(ctx, s, ui) {
  let i = 0;
  for (const c of s.crew) {
    const x = 900 - (i % 2) * 0, y = 240 + i * 0;
    i++;
  }
  // 船员图例画在右下
  ctx.textAlign = 'left';
  s.crew.forEach((c, idx) => {
    const x = 690 + (idx % 2) * 90, y = 430 + Math.floor(idx / 2) * 20;
    ctx.fillStyle = c.busyWith ? '#ffd479' : '#6f819b';
    ctx.font = '10px system-ui';
    ctx.fillText((c.busyWith ? '● ' : '○ ') + c.name, x, y);
  });
}

export function renderStage(canvas, s, ui = {}) {
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  // 夜空/水面
  const g = ctx.createLinearGradient(0, 0, 0, canvas.height);
  g.addColorStop(0, '#0a121c'); g.addColorStop(1, '#0d1a26');
  ctx.fillStyle = g; ctx.fillRect(0, 0, canvas.width, canvas.height);
  // 水面波纹
  ctx.strokeStyle = 'rgba(60,90,120,.18)';
  for (let y = 210; y < 300; y += 14) {
    ctx.beginPath(); ctx.moveTo(0, y);
    for (let x = 0; x < canvas.width; x += 40) ctx.lineTo(x, y + ((x / 40) % 2 ? 3 : -3));
    ctx.stroke();
  }
  // 列号
  for (let col = 0; col <= 14; col++) {
    ctx.fillStyle = '#4c6178'; ctx.font = '10px system-ui'; ctx.textAlign = 'center';
    ctx.fillText(String(col), xOf(col), 26);
  }
  ctx.fillStyle = '#5d7ea0'; ctx.font = '11px system-ui'; ctx.textAlign = 'left';
  ctx.fillText('落货区列号（全局）', 10, 44);

  drawQuay(ctx, s);
  drawShip(ctx, s);
  // 甲板格
  for (const l of DECK_LOCAL) drawCell(ctx, xOf(deckCol(s.ship.offset, l)), DECK_Y, deckCol(s.ship.offset, l), 'deck', s, ui);

  drawPlatform(ctx, s);
  for (const b of s.boxes) drawBox(ctx, s, b, ui);
  for (const r of s.rigs) drawRig(ctx, s, r);
  for (const c of s.cargos) drawCargo(ctx, s, c, ui);
  drawReservationBadge(ctx, s);
  drawCrew(ctx, s, ui);

  // 结论角标
  if (s.ship.transit || s.platform.transit || s.cargos.some(c => c.state === 'hovering')) {
    ctx.fillStyle = 'rgba(255,212,121,.14)';
    roundRect(ctx, 12, 58, 210, 26, 8); ctx.fill();
    ctx.fillStyle = '#ffd479'; ctx.font = '12px system-ui'; ctx.textAlign = 'left';
    ctx.fillText('提示：船/货台/载荷未停稳，占用图按漂移语义判定', 20, 75);
  }
  if (ui.projection && ui.projection.length) {
    ctx.fillStyle = 'rgba(255,212,121,.85)'; ctx.font = '11px system-ui'; ctx.textAlign = 'right';
    ctx.fillText('本次输入预期落点：' + ui.projection.join(' / '), 1068, 44);
  }
}

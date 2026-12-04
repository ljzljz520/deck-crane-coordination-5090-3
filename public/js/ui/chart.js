// 落货区占用图渲染：把 occupancyChart 的纯数据画成表格；同一函数用于主视图与协作舱迷你图。
import { verdictText } from '../core/occlusion.js';

const GLYPH = { free: '○', conflict: '✕', blocked: '▩', reserved: '◇', safeReturn: '▣', unreachable: '·' };
const CLASS = { free: 'free', conflict: 'conflict', blocked: 'blocked', reserved: 'reserved', safeReturn: 'safeReturn', unreachable: 'unreachable' };

export function chartLegendHtml() {
  return [
    ['free', '可落'], ['conflict', '半空/货台占位'], ['blocked', '封格'], ['reserved', '已预约'], ['safeReturn', '空箱可退回'],
  ].map(([k, t]) => `<span><i style="background:var(--${k === 'safeReturn' ? 'box' : k})"></i>${t}</span>`).join('');
}

export function renderChart(el, chart, opts = {}) {
  const highlight = opts.highlight || [];
  const rows = chart.rows;
  const head = [];
  head.push('<tr><th class="rowhead">落货区</th>');
  for (const c of chart.cols) head.push(`<th>Q/D ${c}</th>`);
  head.push('</tr>');

  const body = rows.map(r => {
    const cells = r.cells.map(c => {
      const cls = CLASS[c.verdict] || 'unreachable';
      const hit = c.projected || highlight.some(h => h.row === c.row && h.col === c.col) ? ' projhit' : '';
      const deckOut = c.row === 'deck' && !c.inDeck ? ' outdeck' : '';
      const glyph = GLYPH[c.verdict] || '·';
      const label = c.cargo ? c.cargo.label : c.box ? c.box.label : c.block ? '封' : c.reserved ? '约' : c.platform ? '台' : '';
      return `<div class="cell ${cls}${hit}${deckOut}" data-row="${c.row}" data-col="${c.col}" title="${titleOf(c)}">` +
        `<span class="glyph">${glyph}</span>` +
        `<span class="verdict">${verdictText(c.verdict)}</span>` +
        (label ? `<b>${label}</b>` : '') +
        `</div>`;
    });
    return `<tr><th class="rowhead">${r.row === 'deck' ? '甲板（随船）' : '码头'}</th>${cells.map(c => `<td>${c}</td>`).join('')}</tr>`;
  }).join('');

  el.innerHTML = `<table class="charttable"><thead>${head.join('')}</thead><tbody>${body}</tbody></table>`;
}

function titleOf(c) {
  const parts = [`${c.row === 'deck' ? '甲板' : '码头'} 列 ${c.col} · ${verdictText(c.verdict)}`];
  if (!c.inDeck && c.row === 'deck') parts.push('不在当前船身');
  if (!c.inQuay && c.row === 'quay') parts.push('超出码头范围');
  if (c.cargo) parts.push('载荷 ' + c.cargo.label);
  if (c.box) parts.push('空箱（可安全退回）');
  if (c.block) parts.push('临时封格');
  if (c.reserved) parts.push('已预约');
  if (c.platform) parts.push('滑移货台');
  return parts.join(' · ');
}

// 协作舱用：把占用图压成纯色小方块（不依赖文案，便于逐项对齐）。
export function miniChartHtml(chart) {
  // 用 9 列网格自适应包裹，避免每行格数过多把色块压成细缝。
  const cells = chart.rows.flatMap(r => r.cells.map(c => `<span class="m ${CLASS[c.verdict] || 'unreachable'}" title="${c.key} ${verdictText(c.verdict)}"></span>`));
  return `<div class="mini" style="grid-template-columns:repeat(${Math.min(9, Math.max(1, Math.ceil(Math.sqrt(cells.length))) + 3)},18px)">${cells.join('')}</div>`;
}


export function consequenceLine(counts) {
  const bits = [];
  if (counts.conflicts) bits.push(`冲突 ${counts.conflicts}`);
  if (counts.blocked) bits.push(`封格 ${counts.blocked}`);
  if (counts.reserved) bits.push(`已预约 ${counts.reserved}`);
  if (counts.safeReturn) bits.push(`空箱可退回 ${counts.safeReturn}`);
  return bits.length ? bits.join(' · ') : '预期落点均可落';
}

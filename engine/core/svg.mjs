/** 把裁片渲染成一张 SVG 纸样图。1 单位 = 1 cm（规格书第 8 章）。 */

const FONT = '"PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif';

function textWidth(str, fontSize) {
  let w = 0;
  for (const ch of str) w += /[\u4e00-\u9fa5]/u.test(ch) ? fontSize : fontSize * 0.56;
  return w;
}

function bboxOf(piece) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const take = (x, y) => {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  };
  for (const c of piece.cmds) {
    if (c.t === 'Q') take(c.cx, c.cy);
    if (c.x !== undefined) take(c.x, c.y);
  }
  for (const l of piece.lines ?? []) {
    take(l.x1, l.y1);
    take(l.x2, l.y2);
  }
  for (const l of piece.labels ?? []) {
    const w = textWidth(l.text, 2.6);
    const x0 = l.anchor === 'end' ? l.x - w : l.anchor === 'middle' ? l.x - w / 2 : l.x;
    take(x0, l.y - 2.4);
    take(x0 + w, l.y + 0.8);
  }
  return { minX, minY, maxX, maxY, w: maxX - minX, h: maxY - minY };
}

function pathOf(cmds) {
  return cmds
    .map((c) => {
      if (c.t === 'M') return `M ${c.x} ${c.y}`;
      if (c.t === 'L') return `L ${c.x} ${c.y}`;
      if (c.t === 'Q') return `Q ${c.cx} ${c.cy} ${c.x} ${c.y}`;
      if (c.t === 'C') return `C ${c.c1x} ${c.c1y} ${c.c2x} ${c.c2y} ${c.x} ${c.y}`;
      return 'Z';
    })
    .join(' ');
}

/** 纸样图附带的数据表（量体 / 放量 / 成衣），排在裁片下方，随图存档 */
function renderTables(tables, x0, y0) {
  const fontSize = 2.4;
  const rowH = 4.4;
  let x = x0;
  let out = '';
  let maxY = y0;
  for (const t of tables) {
    const colW = t.headers.map((h, i) => {
      let w = textWidth(String(h), fontSize);
      for (const row of t.rows) w = Math.max(w, textWidth(String(row[i] ?? ''), fontSize));
      return w + 3.2;
    });
    const w = colW.reduce((a, b) => a + b, 0);
    const top = y0 + 4.4; // 标题下方
    const h = (t.rows.length + 1) * rowH;
    const gx = x;
    out += `<text x="${gx.toFixed(2)}" y="${(y0 + 2.8).toFixed(2)}" class="tbltitle">${t.title}</text>`;
    out += `<rect x="${gx.toFixed(2)}" y="${top.toFixed(2)}" width="${w.toFixed(2)}" height="${rowH.toFixed(2)}" class="tblhead"/>`;
    out += `<rect x="${gx.toFixed(2)}" y="${top.toFixed(2)}" width="${w.toFixed(2)}" height="${h.toFixed(2)}" class="tblbox"/>`;
    let cx = gx;
    t.headers.forEach((hd, i) => {
      out += `<text x="${(cx + 1.2).toFixed(2)}" y="${(top + 2.9).toFixed(2)}" class="tblcell">${hd}</text>`;
      cx += colW[i];
    });
    t.rows.forEach((row, ri) => {
      const ry = top + rowH * (ri + 1);
      out += `<line x1="${gx.toFixed(2)}" y1="${ry.toFixed(2)}" x2="${(gx + w).toFixed(2)}" y2="${ry.toFixed(2)}" class="tblline"/>`;
      let tx = gx;
      row.forEach((cell, ci) => {
        out += `<text x="${(tx + 1.2).toFixed(2)}" y="${(ry + 2.9).toFixed(2)}" class="tblcell">${cell}</text>`;
        tx += colW[ci];
      });
    });
    x += w + 8;
    maxY = Math.max(maxY, top + h);
  }
  return { svg: out, width: x - 8 - x0, height: maxY - y0 };
}

export function renderSheet({ pieces, title = '', subtitle = '', tables = [] }) {
  const GAP_X = 18;
  const GAP_Y = 22;
  const boxes = pieces.map((p) => ({ piece: p, box: bboxOf(p) }));

  // 两列布局：前两个并排，其余换行
  const placed = [];
  let cursorX = 0;
  let cursorY = 0;
  let rowH = 0;
  let col = 0;
  for (const item of boxes) {
    if (col === 2) {
      cursorX = 0;
      cursorY += rowH + GAP_Y;
      rowH = 0;
      col = 0;
    }
    placed.push({ ...item, x: cursorX, y: cursorY });
    cursorX += item.box.w + GAP_X;
    rowH = Math.max(rowH, item.box.h);
    col += 1;
  }
  const piecesW = Math.max(...placed.map((p) => p.x + p.box.w));
  const piecesH = cursorY + rowH;

  // 数据表放在裁片上方，裁片整体下移，避免遮挡
  const tableBlock = tables.length ? renderTables(tables, 0, 0) : { svg: '', width: 0, height: 0 };
  const piecesOffsetY = tables.length ? tableBlock.height + GAP_Y : 0;
  const totalW = Math.max(piecesW, tableBlock.width);
  const totalH = piecesOffsetY + piecesH;

  const pad = 6;
  const headH = subtitle ? 12 : title ? 6 : 0;
  const vbX = -pad;
  const vbY = -pad - headH;
  const vbW = totalW + pad * 2;
  const vbH = totalH + pad * 2 + headH;

  const body = placed
    .map(({ piece, box, x, y }) => {
      const tx = x - box.minX;
      const ty = y - box.minY + piecesOffsetY;
      const labels = (piece.labels ?? [])
        .map(
          (l) =>
            `<text x="${l.x.toFixed(2)}" y="${l.y.toFixed(2)}" text-anchor="${l.anchor}" class="dim">${l.text}</text>`
        )
        .join('');
      const dots = (piece.dots ?? [])
        .map(
          (d) =>
            `<circle cx="${d.x.toFixed(2)}" cy="${d.y.toFixed(2)}" r="0.5" class="dot"/>` +
            `<text x="${(d.x + 1.1).toFixed(2)}" y="${(d.y - 0.9).toFixed(2)}" class="dim">${d.label}</text>`
        )
        .join('');
      const lines = (piece.lines ?? [])
        .map(
          (l) =>
            `<line x1="${l.x1}" y1="${l.y1}" x2="${l.x2}" y2="${l.y2}" class="${l.type ?? 'foldV'}"/>` +
            // 端点黑点：给参考虚线的收尾做记号，避免虚线末端看不清
            (l.endDot
              ? `<circle cx="${l.x2}" cy="${l.y2}" r="0.45" class="dotk"/>`
              : '')
        )
        .join('');
      const g = piece.grain;
      const grain = g
        ? `<line x1="${g.x}" y1="${g.y1}" x2="${g.x}" y2="${g.y2}" class="grain"/>` +
          `<path d="M ${g.x - 0.9} ${g.y1 + 1.8} L ${g.x} ${g.y1} L ${g.x + 0.9} ${g.y1 + 1.8}" class="grain"/>` +
          `<path d="M ${g.x - 0.9} ${g.y2 - 1.8} L ${g.x} ${g.y2} L ${g.x + 0.9} ${g.y2 - 1.8}" class="grain"/>`
        : '';
      return `<g transform="translate(${tx.toFixed(2)},${ty.toFixed(2)})">
      <text x="${box.minX.toFixed(2)}" y="${(box.minY - 2.6).toFixed(2)}" class="pname">${piece.name}</text>
      <path d="${pathOf(piece.cmds)}" class="outline"/>
      ${(piece.extra ?? []).map((cmds) => `<path d="${pathOf(cmds)}" class="alt"/>`).join('')}
      ${lines}
      ${grain}
      ${dots}
      ${labels}
    </g>`;
    })
    .join('\n');

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vbX} ${vbY} ${vbW} ${vbH}" width="100%" style="max-width:1100px;background:#fff">
  <style>
    .outline { fill: #f6f6f4; stroke: #1f1f1f; stroke-width: 0.28; stroke-linejoin: round; }
    .alt { fill: none; stroke: #8a6d3b; stroke-width: 0.24; stroke-dasharray: 1.8 1.2; }
    .dim { fill: #5b5b5b; font: 2.6px ${FONT}; }
    .pname { fill: #1f1f1f; font: 3px ${FONT}; font-weight: 600; }
    .dot { fill: #c0392b; }
    .dotk { fill: #1f1f1f; }
    .grain { stroke: #9a9a9a; stroke-width: 0.16; stroke-dasharray: 1.4 1.1; fill: none; }
    .foldM { stroke: #1f1f1f; stroke-width: 0.2; stroke-dasharray: 2 1; fill: none; }
    .foldV { stroke: #1f1f1f; stroke-width: 0.13; stroke-dasharray: 0.7 0.7; fill: none; }
    .seam { stroke: #1f1f1f; stroke-width: 0.26; fill: none; }
    .join { stroke: #c0392b; stroke-width: 0.2; stroke-dasharray: 3 1.2; fill: none; }
    .foldline { stroke: #8a6d3b; stroke-width: 0.2; stroke-dasharray: 2.6 1; fill: none; }
    .title { fill: #1f1f1f; font: 4.2px ${FONT}; font-weight: 600; }
    .sub { fill: #5b5b5b; font: 2.8px ${FONT}; }
    .tbltitle { fill: #1f1f1f; font: 2.8px ${FONT}; font-weight: 600; }
    .tblhead { fill: #f0efec; }
    .tblbox { fill: none; stroke: #1f1f1f; stroke-width: 0.16; }
    .tblcell { fill: #333; font: 2.4px ${FONT}; }
    .tblline { stroke: #c9c9c4; stroke-width: 0.12; }
  </style>
  ${title ? `<text x="0" y="${(vbY + 4.2).toFixed(2)}" class="title">${title}</text>` : ''}
  ${subtitle ? `<text x="0" y="${(vbY + 8.6).toFixed(2)}" class="sub">${subtitle}</text>` : ''}
  ${body}
  ${tableBlock.svg}
</svg>`;
}

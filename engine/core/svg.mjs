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
      return 'Z';
    })
    .join(' ');
}

export function renderSheet({ pieces, title = '', subtitle = '' }) {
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
  const totalW = Math.max(...placed.map((p) => p.x + p.box.w));
  const totalH = cursorY + rowH;

  const pad = 6;
  const headH = subtitle ? 12 : title ? 6 : 0;
  const vbX = -pad;
  const vbY = -pad - headH;
  const vbW = totalW + pad * 2;
  const vbH = totalH + pad * 2 + headH;

  const body = placed
    .map(({ piece, box, x, y }) => {
      const tx = x - box.minX;
      const ty = y - box.minY;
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
            `<line x1="${l.x1}" y1="${l.y1}" x2="${l.x2}" y2="${l.y2}" class="${l.type ?? 'foldV'}"/>`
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
    .dim { fill: #5b5b5b; font: 2.6px ${FONT}; }
    .pname { fill: #1f1f1f; font: 3px ${FONT}; font-weight: 600; }
    .dot { fill: #c0392b; }
    .grain { stroke: #9a9a9a; stroke-width: 0.16; stroke-dasharray: 1.4 1.1; fill: none; }
    .foldM { stroke: #1f1f1f; stroke-width: 0.2; stroke-dasharray: 2 1; fill: none; }
    .foldV { stroke: #1f1f1f; stroke-width: 0.13; stroke-dasharray: 0.7 0.7; fill: none; }
    .seam { stroke: #1f1f1f; stroke-width: 0.26; fill: none; }
    .join { stroke: #c0392b; stroke-width: 0.2; stroke-dasharray: 3 1.2; fill: none; }
    .foldline { stroke: #8a6d3b; stroke-width: 0.2; stroke-dasharray: 2.6 1; fill: none; }
    .title { fill: #1f1f1f; font: 4.2px ${FONT}; font-weight: 600; }
    .sub { fill: #5b5b5b; font: 2.8px ${FONT}; }
  </style>
  ${title ? `<text x="0" y="${(vbY + 4.2).toFixed(2)}" class="title">${title}</text>` : ''}
  ${subtitle ? `<text x="0" y="${(vbY + 8.6).toFixed(2)}" class="sub">${subtitle}</text>` : ''}
  ${body}
</svg>`;
}

// Рисование фигур и надписей на canvas (прямоугольники, эллипс, линии, стрелки, текст внутри).

import type { Shape } from './engine';

export const SHAPE_NAMES = [
  'Прямоугольник', 'Скруглённый прямоугольник', 'Эллипс', 'Линия', 'Стрелка', 'Надпись',
  'Равнобедренный треугольник', 'Прямоугольный треугольник', 'Ромб', 'Параллелограмм', 'Трапеция', 'Пятиугольник', 'Шестиугольник',
  'Пятиконечная звезда', 'Знак «плюс»', 'Стрелка вправо', 'Стрелка влево', 'Стрелка вверх', 'Стрелка вниз', 'Сердце', 'Шеврон',
];

/** Последний допустимый вид фигуры (совпадает с `SHAPE_MAX_KIND` движка). */
export const SHAPE_MAX_KIND = SHAPE_NAMES.length - 1;

/** Многоугольники галереи в единичном квадрате: вид → вершины (x, y от 0 до 1). */
const POLYGONS: Record<number, number[][]> = {
  6: [[0.5, 0], [1, 1], [0, 1]],
  7: [[0, 0], [0, 1], [1, 1]],
  8: [[0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]],
  9: [[0.25, 0], [1, 0], [0.75, 1], [0, 1]],
  10: [[0.25, 0], [0.75, 0], [1, 1], [0, 1]],
  11: [[0.5, 0], [1, 0.382], [0.809, 1], [0.191, 1], [0, 0.382]],
  12: [[0.25, 0], [0.75, 0], [1, 0.5], [0.75, 1], [0.25, 1], [0, 0.5]],
  13: Array.from({ length: 10 }, (_, i) => {
    const a = -Math.PI / 2 + (i * Math.PI) / 5, rad = i % 2 ? 0.19 : 0.5;
    return [0.5 + rad * Math.cos(a) * 1.05, 0.53 + rad * Math.sin(a)];
  }),
  14: [[0.333, 0], [0.667, 0], [0.667, 0.333], [1, 0.333], [1, 0.667], [0.667, 0.667], [0.667, 1], [0.333, 1], [0.333, 0.667], [0, 0.667], [0, 0.333], [0.333, 0.333]],
  15: [[0, 0.25], [0.6, 0.25], [0.6, 0], [1, 0.5], [0.6, 1], [0.6, 0.75], [0, 0.75]],
  16: [[1, 0.25], [0.4, 0.25], [0.4, 0], [0, 0.5], [0.4, 1], [0.4, 0.75], [1, 0.75]],
  17: [[0.25, 1], [0.25, 0.4], [0, 0.4], [0.5, 0], [1, 0.4], [0.75, 0.4], [0.75, 1]],
  18: [[0.25, 0], [0.25, 0.6], [0, 0.6], [0.5, 1], [1, 0.6], [0.75, 0.6], [0.75, 0]],
  20: [[0, 0], [0.7, 0], [1, 0.5], [0.7, 1], [0, 1], [0.3, 0.5]],
};

/** Контур фигуры из галереи (виды 6 и далее) в прямоугольнике r. */
function galleryPath(ctx: CanvasRenderingContext2D, r: { x: number; y: number; w: number; h: number }, kind: number): void {
  if (kind === 19) {
    const X = (u: number) => r.x + u * r.w, Y = (v: number) => r.y + v * r.h;
    ctx.moveTo(X(0.5), Y(0.3));
    ctx.bezierCurveTo(X(0.5), Y(0.1), X(0.25), Y(0), X(0.1), Y(0.1));
    ctx.bezierCurveTo(X(-0.05), Y(0.22), X(0), Y(0.5), X(0.5), Y(1));
    ctx.bezierCurveTo(X(1), Y(0.5), X(1.05), Y(0.22), X(0.9), Y(0.1));
    ctx.bezierCurveTo(X(0.75), Y(0), X(0.5), Y(0.1), X(0.5), Y(0.3));
    ctx.closePath();
    return;
  }
  const pts = POLYGONS[kind];
  if (!pts) { ctx.rect(r.x, r.y, r.w, r.h); return; }
  pts.forEach(([u, v], i) => (i ? ctx.lineTo(r.x + u * r.w, r.y + v * r.h) : ctx.moveTo(r.x + u * r.w, r.y + v * r.h)));
  ctx.closePath();
}

/** Новая фигура с настройками по умолчанию: заливка и контур в цвет Excel, у надписи — без них. */
export function newShape(kind: number, row: number, column: number): Shape {
  const line = kind === 3 || kind === 4;
  return {
    kind, text: '', fill: kind === 5 || line ? '' : '#DDEBF7', line_color: kind === 5 ? '' : line ? '#000000' : '#2F75B5',
    line_width: line ? 2 : 1, text_color: '', font_size: 0, bold: false, align: kind === 5 ? 0 : 1, flip: false, flip_h: false, flip_v: false, rotation: 0,
    row, column, dx: 4, dy: 4, width: line ? 140 : kind === 5 ? 160 : 140, height: line ? 0 : kind === 5 ? 50 : 80,
  };
}

function words(ctx: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    let cur = '';
    for (const w of para.split(/(\s+)/)) {
      if (cur && ctx.measureText(cur + w).width > maxW && w.trim()) { out.push(cur.trimEnd()); cur = w; } else cur += w;
    }
    out.push(cur.trimEnd());
  }
  return out;
}

export function drawShape(ctx: CanvasRenderingContext2D, r: { x: number; y: number; w: number; h: number }, s: Shape, defaultText = '#000000'): void {
  ctx.save();
  const lw = Math.max(1, s.line_width || 1);
  if (s.kind === 3 || s.kind === 4) {
    const x1 = r.x, x2 = r.x + r.w, y1 = s.flip ? r.y + r.h : r.y, y2 = s.flip ? r.y : r.y + r.h;
    ctx.strokeStyle = s.line_color || '#000000'; ctx.lineWidth = lw; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    if (s.kind === 4) {
      const a = Math.atan2(y2 - y1, x2 - x1), len = 8 + lw * 2;
      ctx.fillStyle = s.line_color || '#000000';
      ctx.beginPath();
      ctx.moveTo(x2, y2);
      ctx.lineTo(x2 - len * Math.cos(a - 0.4), y2 - len * Math.sin(a - 0.4));
      ctx.lineTo(x2 - len * Math.cos(a + 0.4), y2 - len * Math.sin(a + 0.4));
      ctx.closePath(); ctx.fill();
    }
    ctx.restore();
    return;
  }
  // Отражение зеркалит только рисунок фигуры, текст остаётся читаемым (как в Office).
  const mirrored = !!(s.flip_h || s.flip_v);
  if (mirrored) { ctx.save(); ctx.translate(r.x + r.w / 2, r.y + r.h / 2); ctx.scale(s.flip_h ? -1 : 1, s.flip_v ? -1 : 1); ctx.translate(-(r.x + r.w / 2), -(r.y + r.h / 2)); }
  ctx.beginPath();
  if (s.kind === 2) ctx.ellipse(r.x + r.w / 2, r.y + r.h / 2, Math.max(1, r.w / 2), Math.max(1, r.h / 2), 0, 0, Math.PI * 2);
  else if (s.kind === 1) {
    const k = Math.min(r.w, r.h) * 0.1667;
    ctx.moveTo(r.x + k, r.y); ctx.arcTo(r.x + r.w, r.y, r.x + r.w, r.y + r.h, k); ctx.arcTo(r.x + r.w, r.y + r.h, r.x, r.y + r.h, k);
    ctx.arcTo(r.x, r.y + r.h, r.x, r.y, k); ctx.arcTo(r.x, r.y, r.x + r.w, r.y, k); ctx.closePath();
  } else if (s.kind >= 6) galleryPath(ctx, r, s.kind);
  else ctx.rect(r.x, r.y, r.w, r.h);
  if (s.fill) { ctx.fillStyle = s.fill; ctx.fill(); }
  if (s.line_color) { ctx.strokeStyle = s.line_color; ctx.lineWidth = lw; ctx.stroke(); }
  if (mirrored) ctx.restore();
  if (s.text) {
    const px = Math.round((s.font_size || 11) * 1.33);
    ctx.font = `${s.bold ? 'bold ' : ''}${px}px sans-serif`;
    ctx.fillStyle = s.text_color || defaultText;
    ctx.textBaseline = 'middle';
    const pad = 6, lines = words(ctx, s.text, Math.max(10, r.w - pad * 2)), lh = Math.round(px * 1.25);
    ctx.beginPath(); ctx.rect(r.x + 1, r.y + 1, r.w - 2, r.h - 2); ctx.clip();
    let y = s.kind === 5 ? r.y + pad + lh / 2 : r.y + (r.h - lines.length * lh) / 2 + lh / 2;
    ctx.textAlign = s.align === 2 ? 'right' : s.align === 1 ? 'center' : 'left';
    const x = s.align === 2 ? r.x + r.w - pad : s.align === 1 ? r.x + r.w / 2 : r.x + pad;
    for (const l of lines) { ctx.fillText(l, x, y); y += lh; }
  }
  ctx.restore();
}

/** Контур фигуры для значка в галерее: путь SVG в рамке w×h (линии и стрелка разомкнуты). */
export function shapeSvgPath(kind: number, w: number, h: number): { d: string; open: boolean } {
  const X = (u: number) => (u * w).toFixed(1), Y = (v: number) => (v * h).toFixed(1);
  if (kind === 3 || kind === 4) {
    const head = kind === 4 ? ` M${X(0.78)} ${Y(0.1)} L${X(1)} ${Y(0)} L${X(0.9)} ${Y(0.34)}` : '';
    return { d: `M${X(0)} ${Y(1)} L${X(1)} ${Y(0)}${head}`, open: true };
  }
  if (kind === 2) return { d: `M0 ${Y(0.5)} A${X(0.5)} ${Y(0.5)} 0 1 0 ${X(1)} ${Y(0.5)} A${X(0.5)} ${Y(0.5)} 0 1 0 0 ${Y(0.5)} Z`, open: false };
  if (kind === 1) { const k = Math.min(w, h) * 0.1667; return { d: `M${k} 0 H${w - k} Q${w} 0 ${w} ${k} V${h - k} Q${w} ${h} ${w - k} ${h} H${k} Q0 ${h} 0 ${h - k} V${k} Q0 0 ${k} 0 Z`, open: false }; }
  if (kind === 19) {
    return { d: `M${X(0.5)} ${Y(0.3)} C${X(0.5)} ${Y(0.1)} ${X(0.25)} ${Y(0)} ${X(0.1)} ${Y(0.1)} C${X(-0.05)} ${Y(0.22)} ${X(0)} ${Y(0.5)} ${X(0.5)} ${Y(1)} C${X(1)} ${Y(0.5)} ${X(1.05)} ${Y(0.22)} ${X(0.9)} ${Y(0.1)} C${X(0.75)} ${Y(0)} ${X(0.5)} ${Y(0.1)} ${X(0.5)} ${Y(0.3)} Z`, open: false };
  }
  const pts = POLYGONS[kind];
  if (!pts) return { d: `M0 0 H${w} V${h} H0 Z`, open: false };
  return { d: pts.map(([u, v], i) => `${i ? 'L' : 'M'}${X(u)} ${Y(v)}`).join(' ') + ' Z', open: false };
}

/** Группы галереи «Фигуры» (как в Excel): название и виды. */
export const SHAPE_GALLERY: { title: string; kinds: number[] }[] = [
  { title: 'Линии', kinds: [3, 4] },
  { title: 'Основные фигуры', kinds: [0, 1, 2, 6, 7, 8, 9, 10, 11, 12, 14, 19, 13] },
  { title: 'Стрелки', kinds: [15, 16, 17, 18, 20] },
  { title: 'Надписи', kinds: [5] },
];

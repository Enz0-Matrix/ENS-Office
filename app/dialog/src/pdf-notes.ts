// SPDX-License-Identifier: AGPL-3.0-or-later
// Пометки в PDF: выделение, рисунок от руки, надпись. Оригинал не меняется: получается новый файл.
// Пометки страницы кладутся в PDF прозрачной картинкой поверх: так русский текст не требует вложенных шрифтов.

export type Tool = 'mark' | 'pen' | 'text';
/** Координаты в долях страницы (0..1), чтобы не зависеть от масштаба. */
type Point = [number, number];
export type Note = { tool: 'mark' | 'pen'; points: Point[] } | { tool: 'text'; at: Point; text: string };

export function drawNotes(canvas: HTMLCanvasElement, notes: Note[]): void {
  const g = canvas.getContext('2d')!;
  const w = canvas.width, h = canvas.height;
  g.clearRect(0, 0, w, h);
  for (const n of notes) {
    if (n.tool === 'mark') {
      const [a, b] = [n.points[0], n.points[n.points.length - 1]];
      g.fillStyle = 'rgba(255, 214, 0, .4)';
      g.fillRect(a[0] * w, a[1] * h, (b[0] - a[0]) * w, (b[1] - a[1]) * h);
    } else if (n.tool === 'pen') {
      g.strokeStyle = '#d01030';
      g.lineWidth = Math.max(2, w / 350);
      g.lineCap = g.lineJoin = 'round';
      g.beginPath();
      n.points.forEach(([x, y], i) => (i ? g.lineTo(x * w, y * h) : g.moveTo(x * w, y * h)));
      g.stroke();
    } else if ('at' in n) {
      const size = Math.max(14, w / 50);
      g.font = `${size}px sans-serif`;
      g.textBaseline = 'top';
      const lines = n.text.split('\n');
      const width = Math.max(...lines.map((l) => g.measureText(l).width));
      g.fillStyle = 'rgba(255, 250, 205, .92)';
      g.fillRect(n.at[0] * w - 4, n.at[1] * h - 4, width + 8, lines.length * size * 1.25 + 8);
      g.fillStyle = '#8a0020';
      lines.forEach((l, i) => g.fillText(l, n.at[0] * w, n.at[1] * h + i * size * 1.25));
    }
  }
}

/** Где на странице лежит видимое изображение: левый нижний угол и размер в единицах PDF, поворот. */
export interface Frame { x: number; y: number; width: number; height: number; rotate: number }

/** Новый PDF с пометками; `layers`: номер страницы (с 1), её рамка и холст с пометками. */
export async function notesToPdf(data: Uint8Array, layers: { page: number; frame: Frame; canvas: HTMLCanvasElement }[]): Promise<Uint8Array> {
  const { PDFDocument, degrees } = await import('pdf-lib');
  const doc = await PDFDocument.load(data);
  for (const { page, frame, canvas } of layers) {
    const image = await doc.embedPng(canvas.toDataURL('image/png'));
    doc.getPage(page - 1).drawImage(image, { x: frame.x, y: frame.y, width: frame.width, height: frame.height, rotate: degrees(frame.rotate) });
  }
  return doc.save();
}

// SPDX-License-Identifier: AGPL-3.0-or-later
// Правка точек пути движения (как «Изменить узлы» в PowerPoint): путь виден на слайде при открытой области анимации;
// узлы и направляющие кривых перетаскиваются, двойной щелчок по линии добавляет узел, по узлу — удаляет.

export interface Node { cmd: string; pts: [number, number][] }

const ARGS: Record<string, number> = { M: 1, L: 1, C: 3, Q: 2, Z: 0, E: 0 };

/** «M 0 0 C … E» → команды с точками; повторные наборы чисел после команды — отдельные команды. */
export function parsePath(path: string): Node[] {
  const out: Node[] = [];
  const tokens = path.replace(/[A-DF-Za-df-z]/g, (c) => ` ${c} `).replace(/(^|\s)E(\s|$)/g, ' E ').trim().split(/\s+/);
  let cmd = '';
  let nums: number[] = [];
  const flush = () => {
    const n = ARGS[cmd];
    if (n === 0) out.push({ cmd, pts: [] });
    else if (n) for (let i = 0; i + n * 2 <= nums.length; i += n * 2) out.push({ cmd: cmd === 'M' && i ? 'L' : cmd, pts: Array.from({ length: n }, (_, k): [number, number] => [nums[i + k * 2], nums[i + k * 2 + 1]]) });
    nums = [];
  };
  for (const t of tokens) {
    if (/^[A-Za-z]$/.test(t)) { flush(); cmd = t.toUpperCase(); } else if (!isNaN(+t)) nums.push(+t);
  }
  flush();
  return out;
}

const round = (v: number) => String(Math.round(v * 100000) / 100000);
export const writePath = (nodes: Node[]): string => nodes.map((n) => [n.cmd, ...n.pts.flatMap(([x, y]) => [round(x), round(y)])].join(' ')).join(' ');

const NS = 'http://www.w3.org/2000/svg';

/**
 * Нарисовать редактор пути поверх холста. origin — центр объекта, size — слайд, всё в пикселях экрана.
 * done вызывается с новой строкой пути после изменения.
 */
export function drawPathEditor(canvas: HTMLElement, path: string, origin: [number, number], size: [number, number], done: (path: string) => void): void {
  const nodes = parsePath(path);
  if (!nodes.length) return;
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', 'path-edit');
  svg.setAttribute('width', String(size[0]));
  svg.setAttribute('height', String(size[1]));
  const at = ([x, y]: [number, number]): [number, number] => [origin[0] + x * size[0], origin[1] + y * size[1]];
  const el = (name: string, attrs: Record<string, string | number>) => {
    const e = document.createElementNS(NS, name);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
    svg.append(e);
    return e;
  };
  /** Конец предыдущей команды: начало отрезка. */
  const before = (i: number): [number, number] => {
    for (let k = i - 1; k >= 0; k--) if (nodes[k].pts.length) return nodes[k].pts.at(-1)!;
    return [0, 0];
  };
  const draw = () => {
    svg.replaceChildren();
    nodes.forEach((n, i) => {
      if (!n.pts.length || n.cmd === 'M') return;
      const d = `M ${at(before(i))} ${n.cmd} ${n.pts.map(at).join(' ')}`;
      el('path', { d, class: 'pe-line' });
      const hit = el('path', { d, class: 'pe-hit' });
      hit.addEventListener('dblclick', (e) => {
        const r = svg.getBoundingClientRect(), m = e as MouseEvent;
        nodes.splice(i, 0, { cmd: 'L', pts: [[(m.clientX - r.left - origin[0]) / size[0], (m.clientY - r.top - origin[1]) / size[1]]] });
        done(writePath(nodes));
      });
    });
    nodes.forEach((n, i) => n.pts.forEach((p, k) => {
      const anchor = k === n.pts.length - 1;
      const [x, y] = at(p);
      if (!anchor) el('path', { d: `M ${at(k === 0 ? before(i) : n.pts.at(-1)!)} L ${[x, y]}`, class: 'pe-arm' });
      const dot = anchor ? el('circle', { cx: x, cy: y, r: 5, class: 'pe-node' }) : el('rect', { x: x - 4, y: y - 4, width: 8, height: 8, class: 'pe-ctrl' });
      dot.setAttribute('data-node', `${i}:${k}`);
      dot.addEventListener('pointerdown', (e) => {
        const down = e as PointerEvent;
        down.preventDefault();
        down.stopPropagation();
        const start: [number, number] = [...p];
        let moved = false;
        const move = (ev: PointerEvent) => {
          const dx = ev.clientX - down.clientX, dy = ev.clientY - down.clientY;
          if (!moved && Math.hypot(dx, dy) < 3) return;
          moved = true;
          n.pts[k] = [start[0] + dx / size[0], start[1] + dy / size[1]];
          p = n.pts[k];
          draw();
        };
        const up = () => {
          window.removeEventListener('pointermove', move);
          window.removeEventListener('pointerup', up);
          if (moved) done(writePath(nodes));
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
      });
      if (anchor && i > 0) dot.addEventListener('dblclick', () => {
        if (nodes.filter((x) => x.pts.length).length <= 2) return;
        nodes.splice(i, 1);
        done(writePath(nodes));
      });
    }));
  };
  draw();
  svg.addEventListener('pointerdown', (e) => e.stopPropagation());
  canvas.append(svg);
}

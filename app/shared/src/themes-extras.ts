// SPDX-License-Identifier: AGPL-3.0-or-later
// Расширения файла темы (8.12.2026, сезонные темы): параметры темы и окно «Настройки темы», лёгкие «частицы» (снег, листья),
// неподвижный и интерактивный «декор» в углах окна (гирлянда, ёлка с игрушками), «часы до даты».
// Всё описывается в самом файле темы (JSON), общий код только исполняет описание; формат: `app/shared/themes/README.md`.
// Лёгкость: один canvas на все частицы, ~24 кадра в секунду, холст в половину разрешения, не больше 150 частиц, пауза в фоне и когда окно скрыто,
// без движения (в «уменьшить движение» или при выключенной анимации темы) частицы рисуются один раз неподвижными.

import { saveSettings, settings } from './settings';

export interface ThemeOption {
  id: string;
  label: string;
  type: 'bool' | 'choice';
  default: boolean | string;
  choices?: { value: string; label: string }[];
}

/** Падающие или поднимающиеся частицы (снег, листья, лепестки). */
export interface ThemeParticles {
  id: string;
  /** Логическая настройка, включающая частицы (по умолчанию всегда). */
  option?: string;
  /** Настройка с выбором (значение → число частиц): густота. Иначе берётся `count`. */
  densityOption?: string;
  count: number | Record<string, number>;
  /** Рисунки частиц, SVG (внутри `viewBox`), берутся по очереди. */
  svg: string[];
  size: [number, number];
  /** Скорость падения, px в секунду. */
  speed: [number, number];
  sway?: number;
  spin?: boolean;
  /** `fall` вниз (снег, дождь, листья), `rise` вверх (пузырьки), `right` и `left` горизонтально (птицы, облака, бабочки; рисунок смотрит вправо). */
  kind?: 'fall' | 'rise' | 'right' | 'left';
  opacity?: number;
}

/** Рисунок в углу окна; игрушки на нём можно расставлять щелчком. */
export interface ThemeDecor {
  id: string;
  option?: string;
  where: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | 'top-strip';
  width: number;
  height: number;
  svg: string;
  /** Игрушки: выбор рисунка из `items`, расстановка щелчком, пока включена настройка `modeOption`. */
  placeable?: { modeOption?: string; itemOption: string; items: Record<string, string>; size: number; max?: number };
}

/** Надпись «До даты: N дн.» в строке состояния. */
export interface ThemeTicker {
  id: string;
  option?: string;
  /** Месяц-день, например `01-01`. */
  date: string;
  /** Текст; `{n}` заменяется числом дней. */
  text: string;
}

/** Готовый эффект, который исполняет программа (данные, не код): сейчас только «цифровой дождь» в заголовке окна. */
export interface ThemeEffect {
  id: string;
  kind: 'digital-rain';
  /** Символы дождя. */
  glyphs: string;
  /** Размер ячейки, px. */
  step: number;
  /** Обычный и яркий цвет символов. */
  color: string;
  glow: string;
}

export interface ThemeExtras {
  effects?: ThemeEffect[];
  options?: ThemeOption[];
  particles?: ThemeParticles[];
  decor?: ThemeDecor[];
  ticker?: ThemeTicker[];
}

/** Состояние тем в настройках: выбранные параметры и расставленные игрушки (по номеру темы). */
export interface ThemeState { options: Record<string, boolean | string>; placed: Record<string, { x: number; y: number; item: string }[]> }

const MAX_PARTICLES = 150;

/** SVG из файла темы: без скриптов, обработчиков, внешних ссылок и вложений (программа работает без сети и без чужого кода). */
export function sanitizeSvg(svg: string): string {
  let s = String(svg).slice(0, 60_000);
  s = s.replace(/<\s*(script|foreignObject|iframe|object|embed|image|audio|video)\b[\s\S]*?(<\/\s*\1\s*>|\/>|$)/gi, '');
  s = s.replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  s = s.replace(/\s(?:xlink:)?href\s*=\s*("([^"#][^"]*)"|'([^'#][^']*)')/gi, '');
  s = s.replace(/url\(\s*(['"]?)\s*(?!#)[^)]*\)/gi, 'none');
  s = s.replace(/javascript:/gi, '');
  return s;
}

const num = (v: unknown, d: number, lo: number, hi: number): number => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
const str = (v: unknown, max = 200): string => String(v ?? '').slice(0, max);
const pair = (v: unknown, d: [number, number]): [number, number] => Array.isArray(v) && v.length === 2 ? [num(v[0], d[0], 0, 4000), num(v[1], d[1], 0, 4000)] : d;
const ID = /^[\w-]{1,40}$/;

/** Читает расширения из JSON файла темы; неверное отбрасывает. */
export function parseExtras(j: Record<string, unknown>): ThemeExtras | undefined {
  const out: ThemeExtras = {};
  const arr = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object').slice(0, 20) as Record<string, unknown>[] : []);
  const options = arr(j.options).flatMap((o): ThemeOption[] => {
    const id = str(o.id, 40), type = o.type === 'choice' ? 'choice' : 'bool';
    if (!ID.test(id)) return [];
    const choices = type === 'choice' ? arr(o.choices).map((c) => ({ value: str(c.value, 40), label: str(c.label, 60) })).filter((c) => c.value) : undefined;
    if (type === 'choice' && !choices?.length) return [];
    const def = type === 'bool' ? o.default !== false : (choices!.some((c) => c.value === o.default) ? str(o.default, 40) : choices![0].value);
    return [{ id, label: str(o.label, 80) || id, type, default: def, choices }];
  });
  if (options.length) out.options = options;
  const particles = arr(j.particles).flatMap((p): ThemeParticles[] => {
    const id = str(p.id, 40);
    const svg = (Array.isArray(p.svg) ? p.svg : [p.svg]).filter((x) => typeof x === 'string').slice(0, 8).map((x) => sanitizeSvg(x as string)).filter(Boolean);
    if (!ID.test(id) || !svg.length) return [];
    const count: number | Record<string, number> = typeof p.count === 'object' && p.count
      ? Object.fromEntries(Object.entries(p.count as object).slice(0, 10).map(([k, v]) => [k, num(v, 0, 0, MAX_PARTICLES)]))
      : num(p.count, 40, 0, MAX_PARTICLES);
    return [{ id, option: p.option ? str(p.option, 40) : undefined, densityOption: p.densityOption ? str(p.densityOption, 40) : undefined, count, svg,
      size: pair(p.size, [8, 16]), speed: pair(p.speed, [20, 50]), sway: num(p.sway, 0, 0, 80), spin: p.spin === true, kind: p.kind === 'rise' ? 'rise' : p.kind === 'right' ? 'right' : p.kind === 'left' ? 'left' : 'fall', opacity: num(p.opacity, 0.9, 0.1, 1) }];
  });
  if (particles.length) out.particles = particles;
  const decor = arr(j.decor).flatMap((d): ThemeDecor[] => {
    const id = str(d.id, 40), where = ['top-left', 'top-right', 'bottom-left', 'bottom-right', 'top-strip'].includes(String(d.where)) ? String(d.where) as ThemeDecor['where'] : 'bottom-right';
    const svg = typeof d.svg === 'string' ? sanitizeSvg(d.svg) : '';
    if (!ID.test(id) || !svg) return [];
    let placeable: ThemeDecor['placeable'];
    const pl = d.placeable as Record<string, unknown> | undefined;
    if (pl && typeof pl === 'object' && typeof pl.itemOption === 'string' && pl.items && typeof pl.items === 'object') {
      placeable = {
        modeOption: pl.modeOption ? str(pl.modeOption, 40) : undefined, itemOption: str(pl.itemOption, 40), size: num(pl.size, 14, 4, 60), max: num(pl.max, 40, 1, 100),
        items: Object.fromEntries(Object.entries(pl.items as object).slice(0, 12).map(([k, v]) => [k, sanitizeSvg(String(v))])),
      };
    }
    return [{ id, option: d.option ? str(d.option, 40) : undefined, where, width: num(d.width, 120, 20, 1200), height: num(d.height, 160, 10, 900), svg, placeable }];
  });
  if (decor.length) out.decor = decor;
  const ticker = arr(j.ticker).flatMap((t): ThemeTicker[] => {
    const id = str(t.id, 40), date = str(t.date, 5);
    return ID.test(id) && /^\d\d-\d\d$/.test(date) ? [{ id, option: t.option ? str(t.option, 40) : undefined, date, text: str(t.text, 80) || '{n}' }] : [];
  });
  if (ticker.length) out.ticker = ticker;
  const css = (v: unknown, d: string) => (typeof v === 'string' && /^#[0-9a-f]{3,8}$/i.test(v) ? v : d);
  const effects = arr(j.effects).flatMap((e): ThemeEffect[] => {
    const id = str(e.id, 40);
    return ID.test(id) && e.kind === 'digital-rain'
      ? [{ id, kind: 'digital-rain', glyphs: str(e.glyphs, 200) || '01', step: num(e.step, 10, 6, 24), color: css(e.color, '#00e04a'), glow: css(e.glow, '#d8ffe0') }] : [];
  });
  if (effects.length) out.effects = effects;
  return Object.keys(out).length ? out : undefined;
}

// --- Состояние (параметры и игрушки) ---

function state(themeId: string): ThemeState {
  const all = (settings.themeState ??= {});
  return (all[themeId] ??= { options: {}, placed: {} });
}

export function optionValue(themeId: string, o: ThemeOption): boolean | string {
  const v = state(themeId).options[o.id];
  if (o.type === 'bool') return typeof v === 'boolean' ? v : (o.default as boolean);
  return typeof v === 'string' && o.choices?.some((c) => c.value === v) ? v : (o.default as string);
}

// --- Исполнение ---

interface Active { themeId: string; extras: ThemeExtras; motion: boolean }
let active: Active | null = null;
let onChange: (() => void) | null = null;

const optOn = (a: Active, id: string | undefined): boolean => {
  if (!id) return true;
  const o = a.extras.options?.find((x) => x.id === id);
  return o ? !!optionValue(a.themeId, o) : true;
};
const optStr = (a: Active, id: string): string => {
  const o = a.extras.options?.find((x) => x.id === id);
  return o ? String(optionValue(a.themeId, o)) : '';
};

/** Включить расширения темы (или убрать, если у темы их нет). `motion` — анимация темы включена. */
export function applyThemeExtras(themeId: string, extras: ThemeExtras | undefined, motion: boolean): void {
  active = extras ? { themeId, extras, motion } : null;
  const root = document.documentElement;
  for (const k of [...root.getAttributeNames()]) if (k.startsWith('data-opt-')) root.removeAttribute(k);
  if (active) for (const o of active.extras.options ?? []) root.setAttribute(`data-opt-${o.id}`, o.type === 'bool' ? (optionValue(themeId, o) ? 'on' : 'off') : String(optionValue(themeId, o)));
  renderDecor();
  renderTickers();
  restartParticles();
  runEffects();
}

/** У текущей темы есть параметры (нужна кнопка «Настройки темы»). */
export const themeHasOptions = (): boolean => !!active?.extras.options?.length;

// Частицы: один canvas на всё окно, несколько слоёв (например, лепестки и птицы) делят его и общий предел числа частиц.
let canvas: HTMLCanvasElement | null = null;
/** Разрешение холста относительно окна и частота кадров: частицы мелкие и медленные, лишняя чёткость стоила бы процессора (замер 8.12.2026). */
const Q = Number((window as unknown as { __ensParticleQ?: number }).__ensParticleQ ?? 0.5);
const FRAME_MS = Number((window as unknown as { __ensParticleMs?: number }).__ensParticleMs ?? 41);
interface Part { x: number; y: number; s: number; v: number; ph: number; sw: number; rot: number; spin: number; img: number; layer: number }
let parts: Part[] = [];
let layers: { spec: ThemeParticles; sprites: HTMLImageElement[] }[] = [];
let raf = 0;
let lastT = 0;
let hidden = false;

const svgImage = (svg: string): HTMLImageElement => {
  const img = new Image();
  const body = /^\s*<svg\b/i.test(svg) ? svg : `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">${svg}</svg>`;
  img.src = `data:image/svg+xml;utf8,${encodeURIComponent(body.includes('xmlns') ? body : body.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"'))}`;
  return img;
};

function stopParticles(): void {
  cancelAnimationFrame(raf); raf = 0;
  canvas?.remove(); canvas = null; parts = []; layers = [];
}

function restartParticles(): void {
  stopParticles();
  const a = active;
  const specs = (a?.extras.particles ?? []).filter((p) => optOn(a!, p.option));
  if (!a || !specs.length) return;
  let left = MAX_PARTICLES;
  const counts = specs.map((spec) => {
    const dens = spec.densityOption ? optStr(a, spec.densityOption) : '';
    const n = Math.min(left, typeof spec.count === 'number' ? spec.count : (spec.count[dens] ?? Object.values(spec.count)[0] ?? 0));
    left -= n;
    return n;
  });
  if (!counts.some((n) => n > 0)) return;
  layers = specs.map((spec) => ({ spec, sprites: spec.svg.map(svgImage) }));
  canvas = document.createElement('canvas');
  canvas.className = 'ens-theme-particles';
  canvas.setAttribute('aria-hidden', 'true');
  Object.assign(canvas.style, { position: 'fixed', inset: '0', width: '100%', height: '100%', pointerEvents: 'none', zIndex: '60' });
  document.body.append(canvas);
  canvas.width = Math.ceil(innerWidth * Q); canvas.height = Math.ceil(innerHeight * Q);
  specs.forEach((spec, li) => {
    for (let i = 0; i < counts[li]; i++) {
      parts.push({
        x: Math.random() * innerWidth, y: Math.random() * innerHeight, s: spec.size[0] + Math.random() * (spec.size[1] - spec.size[0]),
        v: spec.speed[0] + Math.random() * (spec.speed[1] - spec.speed[0]), ph: Math.random() * 6.28, sw: (spec.sway ?? 0) * (0.5 + Math.random()),
        rot: spec.spin ? Math.random() * 6.28 : 0, spin: spec.spin ? (Math.random() - 0.5) * 2 : 0, img: i % layers[li].sprites.length, layer: li,
      });
    }
  });
  lastT = 0;
  if (a.motion) raf = requestAnimationFrame(tick); else paint(0);
}

function paint(dt: number): void {
  const c = canvas;
  if (!c || !layers.length) return;
  if (c.width !== Math.ceil(innerWidth * Q) || c.height !== Math.ceil(innerHeight * Q)) { c.width = Math.ceil(innerWidth * Q); c.height = Math.ceil(innerHeight * Q); }
  const ctx = c.getContext('2d')!;
  ctx.setTransform(Q, 0, 0, Q, 0, 0);
  ctx.clearRect(0, 0, innerWidth, innerHeight);
  for (const p of parts) {
    const { spec, sprites } = layers[p.layer];
    const kind = spec.kind ?? 'fall';
    if (dt) {
      p.ph += dt; p.rot += p.spin * dt;
      if (kind === 'fall' || kind === 'rise') {
        const dir = kind === 'rise' ? -1 : 1;
        p.y += dir * p.v * dt;
        p.x += Math.sin(p.ph) * p.sw * dt;
        if (dir > 0 && p.y - p.s > innerHeight) { p.y = -p.s; p.x = Math.random() * innerWidth; }
        if (dir < 0 && p.y + p.s < 0) { p.y = innerHeight + p.s; p.x = Math.random() * innerWidth; }
      } else {
        const dir = kind === 'right' ? 1 : -1;
        p.x += dir * p.v * dt;
        p.y += Math.cos(p.ph) * p.sw * dt;
        if (dir > 0 && p.x - p.s > innerWidth) { p.x = -p.s * 2; p.y = Math.random() * innerHeight; }
        if (dir < 0 && p.x + p.s < 0) { p.x = innerWidth + p.s * 2; p.y = Math.random() * innerHeight; }
      }
    }
    const img = sprites[p.img];
    if (!img.complete || !img.naturalWidth) continue;
    ctx.globalAlpha = spec.opacity ?? 0.9;
    if (p.rot || kind === 'left') {
      ctx.save(); ctx.translate(p.x, p.y); if (kind === 'left') ctx.scale(-1, 1); if (p.rot) ctx.rotate(p.rot);
      ctx.drawImage(img, -p.s / 2, -p.s / 2, p.s, p.s); ctx.restore();
    } else ctx.drawImage(img, p.x - p.s / 2, p.y - p.s / 2, p.s, p.s);
  }
}

function tick(t: number): void {
  raf = requestAnimationFrame(tick);
  if (hidden || document.hidden) { lastT = 0; return; }
  if (t - lastT < FRAME_MS - 3) return; // ~24 кадра в секунду
  const dt = lastT ? Math.min(0.1, (t - lastT) / 1000) : FRAME_MS / 1000;
  lastT = t;
  paint(dt);
}

window.addEventListener('blur', () => { hidden = true; });
window.addEventListener('focus', () => { hidden = false; });

// Декор в углах окна.
function renderDecor(): void {
  document.querySelectorAll('.ens-theme-decor').forEach((e) => e.remove());
  const a = active;
  if (!a) return;
  for (const d of a.extras.decor ?? []) {
    if (!optOn(a, d.option)) continue;
    const box = document.createElement('div');
    box.className = `ens-theme-decor ens-decor-${d.where}`;
    box.dataset.decor = d.id;
    const pos: Record<string, string> = d.where === 'top-strip'
      ? { left: '0', right: '0', top: '0', height: `${d.height}px` }
      : { [d.where.includes('left') ? 'left' : 'right']: '8px', [d.where.includes('top') ? 'top' : 'bottom']: d.where.includes('top') ? '40px' : '34px', width: `${d.width}px`, height: `${d.height}px` };
    Object.assign(box.style, { position: 'fixed', zIndex: '58', pointerEvents: 'none', ...pos });
    box.innerHTML = d.svg;
    const svg = box.querySelector('svg');
    if (svg) { svg.setAttribute('width', '100%'); svg.setAttribute('height', '100%'); svg.setAttribute('preserveAspectRatio', d.where === 'top-strip' ? 'none' : 'xMidYMax meet'); }
    if (d.placeable && svg) renderPlaced(box, svg as unknown as SVGSVGElement, a, d);
    document.body.append(box);
  }
}

function renderPlaced(box: HTMLElement, svg: SVGSVGElement, a: Active, d: ThemeDecor): void {
  const pl = d.placeable!;
  const placed = state(a.themeId).placed[d.id] ?? [];
  const vb = svg.viewBox.baseVal;
  const W = vb && vb.width ? vb.width : d.width, H = vb && vb.height ? vb.height : d.height;
  const ns = 'http://www.w3.org/2000/svg';
  const g = document.createElementNS(ns, 'g');
  for (const p of placed) {
    const src = pl.items[p.item];
    if (!src) continue;
    const sg = document.createElementNS(ns, 'g');
    sg.setAttribute('transform', `translate(${p.x} ${p.y}) scale(${(pl.size / 24).toFixed(3)}) translate(-12 -12)`);
    sg.setAttribute('data-ornament', '1');
    sg.innerHTML = src;
    g.append(sg);
  }
  svg.append(g);
  const mode = !pl.modeOption || optOn(a, pl.modeOption);
  if (!mode) return;
  svg.style.pointerEvents = 'auto';
  svg.style.cursor = 'copy';
  box.style.pointerEvents = 'none';
  svg.addEventListener('click', (e) => {
    const r = svg.getBoundingClientRect();
    // viewBox отображён с сохранением пропорций (xMidYMax): считаем масштаб и сдвиг.
    const sc = Math.min(r.width / W, r.height / H);
    const ox = (r.width - W * sc) / 2, oy = r.height - H * sc;
    const x = (e.clientX - r.left - ox) / sc, y = (e.clientY - r.top - oy) / sc;
    if (x < 0 || y < 0 || x > W || y > H) return;
    const st = state(a.themeId);
    const list = (st.placed[d.id] ??= []);
    // Щелчок по уже висящей игрушке снимает её.
    const hit = list.findIndex((p) => Math.hypot(p.x - x, p.y - y) < pl.size * 0.6);
    if (hit >= 0) list.splice(hit, 1);
    else if (list.length < (pl.max ?? 40)) list.push({ x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10, item: optStr(a, pl.itemOption) || Object.keys(pl.items)[0] });
    saveSettings();
    renderDecor();
  });
}

// Часы «до даты».
let tickerTimer = 0;
function renderTickers(): void {
  clearInterval(tickerTimer);
  document.querySelectorAll('.ens-theme-ticker').forEach((e) => e.remove());
  const a = active;
  const list = (a?.extras.ticker ?? []).filter((t) => optOn(a!, t.option));
  if (!a || !list.length) return;
  const host = document.querySelector('.statusbar .status-right') ?? document.querySelector('.statusbar') ?? document.querySelector('footer');
  if (!host) return;
  const spans = list.map((t) => { const s = document.createElement('span'); s.className = 'ens-theme-ticker'; s.dataset.ticker = t.id; host.prepend(s); return [t, s] as const; });
  const upd = () => {
    const now = new Date();
    for (const [t, s] of spans) {
      const [mm, dd] = t.date.split('-').map(Number);
      let target = new Date(now.getFullYear(), mm - 1, dd);
      if (target.getTime() + 86_400_000 <= now.getTime()) target = new Date(now.getFullYear() + 1, mm - 1, dd);
      const n = Math.max(0, Math.ceil((target.getTime() - now.getTime()) / 86_400_000));
      s.textContent = t.text.replace('{n}', String(n));
    }
  };
  upd();
  tickerTimer = window.setInterval(upd, 3_600_000);
}

// --- Окно «Настройки темы» ---

/** Окно параметров текущей темы (по описанию `options` из файла темы). `done` вызывается после каждого изменения. */
export function openThemeSettings(themeName: string, done?: () => void): void {
  const a = active;
  if (!a?.extras.options?.length) return;
  document.querySelector('.ens-theme-dialog')?.remove();
  const back = document.createElement('div');
  back.className = 'overlay ens-theme-dialog';
  const box = document.createElement('div');
  box.className = 'modal small';
  box.setAttribute('role', 'dialog');
  const h = document.createElement('h2'); h.textContent = `Настройки темы «${themeName}»`; box.append(h);
  const apply = () => { applyThemeExtras(a.themeId, a.extras, a.motion); saveSettings(); done?.(); };
  for (const o of a.extras.options) {
    const row = document.createElement('label');
    row.style.cssText = 'display:flex;align-items:center;gap:8px;margin:8px 0';
    if (o.type === 'bool') {
      const cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = !!optionValue(a.themeId, o); cb.dataset.opt = o.id;
      cb.addEventListener('change', () => { state(a.themeId).options[o.id] = cb.checked; apply(); });
      row.append(cb, document.createTextNode(o.label));
    } else {
      const sel = document.createElement('select'); sel.dataset.opt = o.id;
      for (const c of o.choices!) { const op = document.createElement('option'); op.value = c.value; op.textContent = c.label; sel.append(op); }
      sel.value = String(optionValue(a.themeId, o));
      sel.addEventListener('change', () => { state(a.themeId).options[o.id] = sel.value; apply(); });
      row.append(document.createTextNode(`${o.label}: `), sel);
    }
    box.append(row);
  }
  const hasPlaced = (a.extras.decor ?? []).some((d) => d.placeable);
  const foot = document.createElement('div');
  foot.style.cssText = 'display:flex;gap:8px;justify-content:space-between;margin-top:14px';
  if (hasPlaced) {
    const clear = document.createElement('button'); clear.textContent = 'Снять все игрушки';
    clear.addEventListener('click', () => { state(a.themeId).placed = {}; apply(); });
    foot.append(clear);
  }
  const reset = document.createElement('button'); reset.textContent = 'По умолчанию';
  reset.addEventListener('click', () => { state(a.themeId).options = {}; apply(); back.remove(); openThemeSettings(themeName, done); });
  const ok = document.createElement('button'); ok.textContent = 'Готово'; ok.addEventListener('click', () => back.remove());
  foot.append(reset, ok);
  box.append(foot);
  back.append(box);
  back.addEventListener('mousedown', (e) => { if (e.target === back) back.remove(); });
  onChange = done ?? null;
  document.body.append(back);
}
void onChange;

// --- Эффекты: «цифровой дождь» в заголовке окна (лёгкий: ~15 кадров в секунду; только при включённой анимации темы) ---
let rain: { canvas: HTMLCanvasElement; timer: number } | null = null;

function runEffects(): void {
  if (rain) { clearInterval(rain.timer); rain.canvas.remove(); rain = null; }
  const eff = active?.motion ? active.extras.effects?.find((e) => e.kind === 'digital-rain') : undefined;
  if (!eff) return;
  const bar = document.querySelector<HTMLElement>('.titlebar');
  if (!bar) return;
  const canvas = document.createElement('canvas');
  canvas.className = 'matrix-rain';
  canvas.setAttribute('aria-hidden', 'true');
  bar.prepend(canvas);
  const ctx = canvas.getContext('2d')!;
  const glyphs = [...eff.glyphs];
  const step = eff.step;
  let drops: number[] = [];
  const resize = () => {
    canvas.width = bar.clientWidth;
    canvas.height = bar.clientHeight;
    drops = Array.from({ length: Math.ceil(canvas.width / step) }, () => Math.random() * -20);
  };
  resize();
  const timer = window.setInterval(() => {
    if (canvas.width !== bar.clientWidth) resize();
    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.font = `${step}px monospace`;
    drops.forEach((y, i) => {
      const ch = glyphs[(Math.random() * glyphs.length) | 0];
      ctx.fillStyle = Math.random() < 0.06 ? eff.glow : eff.color;
      ctx.fillText(ch, i * step, y * step);
      drops[i] = y * step > canvas.height && Math.random() > 0.9 ? 0 : y + 1;
    });
  }, 66);
  rain = { canvas, timer };
}

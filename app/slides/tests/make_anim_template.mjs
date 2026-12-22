// SPDX-License-Identifier: AGPL-3.0-or-later
// Собирает шаблон «Приёмы анимации» (public/templates/priyomy.pptx) самой программой: только свои фигуры и тексты.
// Запуск из app/slides: npx vite --port 5176 --strictPort & node tests/make_anim_template.mjs
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const pw = createRequire(import.meta.url)('playwright');
const browser = await pw.chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM } : {});
const page = await browser.newPage();
await page.goto('http://localhost:5176/');
await page.waitForFunction(() => window.ens);

const bytes = await page.evaluate(() => {
  const W = 12192000, H = 6858000, BG = '#1F2430', ORANGE = '#F28C28', WHITE = '#FFFFFF', GREY = '#C9CED8';
  let id = 1;
  const text = (t, size, color, extra = {}) => ({ paras: t.split('\n').map((line) => ({ align: extra.align ?? 'ctr', ...(extra.bullet ? { bullet: '•' } : {}), runs: [{ text: line, size, color, font: 'Montserrat', ...(extra.b ? { b: true } : {}) }] })), anchor: extra.anchor ?? 'ctr', defColor: color });
  const shape = (name, x, y, w, h, fill, t, geom = 'roundRect') => ({ id: ++id, ...(fill ? { kind: 'shape', geom } : { kind: 'text' }), name, x, y, w, h, ...(fill ? { fill } : {}), ...(t ? { text: t } : {}) });
  const title = (t) => shape('Заголовок', 600000, 350000, 11000000, 900000, null, text(t, 36, WHITE, { b: true, align: 'l' }), 'rect');
  const fx = (o, cls, preset, extra = {}) => ({ id: o.id, cls, preset, sub: 0, start: 'click', delay: 0, dur: 600, ...extra });
  const step = (list, extra = {}) => ({ show: list.filter((f) => f.cls === 'entr' && f.para == null).map((f) => f.id), hide: [], fx: list, ...extra });
  const slides = [];
  const slide = (notes, objs, extra = {}) => { slides.push({ id: `t${slides.length}`, notes, bg: BG, objs, ...extra }); id = 1; };

  {
    const h = shape('Название', 1200000, 2100000, 9800000, 1300000, null, text('Приёмы анимации', 54, WHITE, { b: true }), 'rect');
    const s = shape('Подпись', 2200000, 3600000, 7800000, 700000, null, text('Щёлкайте: каждый слайд показывает один приём', 22, GREY), 'rect');
    slide('Вход: «Плавное приближение вверх», затем подпись выцветанием сама, после заголовка.', [h, s],
      { steps: [step([fx(h, 'entr', 42, { start: 'after', dur: 900 }), fx(s, 'entr', 10, { start: 'after' })], { auto: true })] });
  }
  // «3D-прокрутка»: одни и те же карточки на трёх слайдах меняют место и размер, переход «Трансформация».
  const names = ['Идея', 'План', 'Проба', 'Запуск', 'Рост'];
  const colors = ['#E86A1C', '#F28C28', '#F5A623', '#C9571B', '#A94E1F'];
  for (const focus of [1, 2, 3]) {
    const cards = names.map((n, i) => {
      const d = i - focus, far = Math.abs(d), k = far === 0 ? 1 : far === 1 ? 0.72 : far === 2 ? 0.52 : 0.4;
      const w = Math.round(3400000 * k), h = Math.round(4000000 * k);
      const cx = W / 2 + Math.sign(d) * [0, 2900000, 4900000, 6300000][far];
      return { o: { ...shape(`Карточка ${i + 1}`, Math.round(cx - w / 2), Math.round(3900000 - h / 2), w, h, colors[i], text(`${i + 1}\n${n}`, Math.round(34 * k), WHITE, { b: true })), id: i + 2 }, far };
    }).sort((a, b) => b.far - a.far).map((c) => c.o);
    id = 6;
    slide('«3D-прокрутка»: одинаковые имена карточек на соседних слайдах и переход «Трансформация».', [title('3D-прокрутка'), ...cards],
      { transition: 'morph', trArgs: { option: 'byObject' }, trDur: 1200 });
  }
  {
    const h = title('Пункты по щелчку');
    const list = shape('Список', 900000, 1700000, 10000000, 4200000, null, text('Сначала мысль\nПотом доказательство\nИ вывод', 32, WHITE, { align: 'l', bullet: true, anchor: 't' }), 'rect');
    slide('Анимация «По абзацам»: вылет слева, каждый пункт своим щелчком.', [h, list],
      { transition: 'push', trArgs: { dir: 'u' }, trDur: 800, steps: [0, 1, 2].map((para) => step([fx(list, 'entr', 2, { sub: 8, para })])) });
  }
  {
    const h = title('Триггер: ответ по щелчку на кнопку');
    const q = shape('Вопрос', 1200000, 1700000, 9800000, 900000, null, text('Что держит внимание зала?', 30, GREY), 'rect');
    const button = shape('Кнопка', 4300000, 3000000, 3600000, 900000, ORANGE, text('Показать ответ', 24, WHITE, { b: true }));
    const a = shape('Ответ', 2000000, 4400000, 8200000, 1400000, '#2E3547', text('Одна мысль на слайде и движение по делу', 28, WHITE));
    slide('Триггер: эффект запускается щелчком по кнопке, а не по порядку слайда.', [h, q, button, a],
      { transition: 'wipe', trDur: 800, steps: [step([fx(a, 'entr', 31, { dur: 900, trigger: button.id })], { trigger: button.id })] });
  }
  {
    const h = title('Движение по пути');
    const sun = shape('Центр', W / 2 - 700000, 2900000, 1400000, 1400000, ORANGE, undefined, 'ellipse');
    const moon = shape('Спутник', W / 2 - 250000, 1700000, 500000, 500000, WHITE, undefined, 'ellipse');
    const n = (v) => Math.round(v * 10000) / 10000, K = 0.5523, rx = 0.156, ry = 0.277;
    const c = (...v) => `C ${v.map(n).join(' ')}`;
    const path = `M 0 0 ${c(rx * K, 0, rx, ry * (1 - K), rx, ry)} ${c(rx, ry * (1 + K), rx * K, 2 * ry, 0, 2 * ry)} ${c(-rx * K, 2 * ry, -rx, ry * (1 + K), -rx, ry)} ${c(-rx, ry * (1 - K), -rx * K, 0, 0, 0)} Z E`;
    slide('Путь «Круг» с повтором до конца слайда; стартует сам.', [h, sun, moon],
      { transition: 'split', trArgs: { orient: 'vert', dir: 'out' }, trDur: 900, steps: [step([fx(moon, 'path', 0, { start: 'after', dur: 4000, path, repeat: -1 })], { auto: true })] });
  }
  {
    const h = shape('Финал', 1500000, 2500000, 9200000, 1800000, ORANGE, text('Теперь ваша очередь', 44, WHITE, { b: true }));
    slide('Переход «Куб» и эффект «Колесо».', [h], { transition: 'prism', trArgs: { dir: 'l' }, trDur: 1200, steps: [step([fx(h, 'entr', 21, { sub: 1, start: 'after', dur: 1500 })], { auto: true })] });
  }
  return [...window.ens.exportPptx({ w: W, h: H, slides, media: {}, meta: { lossy: [], title: 'Приёмы анимации', source: 'new' } })];
});
writeFileSync(new URL('../public/templates/priyomy.pptx', import.meta.url), Uint8Array.from(bytes));
await browser.close();
console.log(`priyomy.pptx: ${bytes.length} байт`);

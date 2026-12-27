// SPDX-License-Identifier: AGPL-3.0-or-later
// Проба качества распознавания (Tesseract в WASM) на искусственных «сканах».
// Запуск после npm ci в app/pdf: ENS_CHROMIUM=путь_к_Chromium_128 node prototypes/ocr-probe/probe.mjs
import { execSync } from 'node:child_process';
import { createReadStream, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const app = join(dirname(fileURLToPath(import.meta.url)), '../../app/pdf');
const nm = join(app, 'node_modules');
let pw;
try { pw = createRequire(import.meta.url)('playwright'); } catch { pw = createRequire(join(execSync('npm root -g').toString().trim(), 'x.js'))('playwright'); }
const files = {
  '/t.js': join(nm, 'tesseract.js/dist/tesseract.min.js'),
  '/w.js': join(nm, 'tesseract.js/dist/worker.min.js'),
  '/core.wasm.js': join(nm, 'tesseract.js-core/tesseract-core-simd-lstm.wasm.js'),
  '/best_int/rus.traineddata.gz': join(nm, '@tesseract.js-data/rus/4.0.0_best_int/rus.traineddata.gz'),
  '/best_int/eng.traineddata.gz': join(nm, '@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz'),
  '/font.ttf': join(app, 'public/fonts/LiberationSerif-Regular.ttf'),
};
const server = createServer((q, r) => {
  if (q.url === '/favicon.ico') return r.end();
  if (q.url === '/') return r.setHeader('Content-Type', 'text/html').end('<meta charset="utf-8"><script src="/t.js"></script>');
  const f = files[q.url];
  if (!f || !existsSync(f)) { r.statusCode = 404; return r.end(); }
  r.setHeader('Content-Type', f.endsWith('.js') ? 'text/javascript' : 'application/octet-stream');
  createReadStream(f).pipe(r);
}).listen(5390);
const browser = await pw.chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM } : {});
console.log(`Chromium ${browser.version()}`);
const page = await browser.newPage();
page.on('console', (m) => console.log(m.text()));
page.on('pageerror', (e) => console.log(e.message));
await page.goto('http://localhost:5390/');
const rows = await page.evaluate(async () => {
  const font = new FontFace('S', 'url(/font.ttf)');
  document.fonts.add(await font.load());
  const TEXT = [
    'Договор поставки № 15/2026 от 27 декабря 2026 года',
    'Общество с ограниченной ответственностью «Ромашка», именуемое',
    'в дальнейшем «Поставщик», в лице генерального директора Ёлкиной',
    'Юлии Сергеевны, действующей на основании Устава, с одной стороны,',
    'и акционерное общество «Василёк» (ИНН 7701234567, КПП 770101001),',
    'заключили настоящий договор о нижеследующем: Поставщик обязуется',
    'передать товар на сумму 1 248 300,50 руб. в срок до 15.03.2027.',
    'Contact: info@example.com, phone +7 (495) 123-45-67.',
  ];
  const scan = (dpi, pt, { noise = 0, angle = 0, gray = '#000' } = {}) => {
    const k = dpi / 72, c = document.createElement('canvas');
    c.width = 595 * k; c.height = 260 * k;
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.rotate((angle * Math.PI) / 180);
    g.fillStyle = gray; g.font = `${pt * k}px S`;
    TEXT.forEach((t, i) => g.fillText(t, 40 * k, (40 + i * pt * 1.7) * k));
    if (noise) {
      const d = g.getImageData(0, 0, c.width, c.height);
      let seed = 1;
      for (let i = 0; i < d.data.length; i += 4) {
        seed = (seed * 48271) % 2147483647;
        const n = (seed / 2147483647 - 0.5) * noise;
        d.data[i] += n; d.data[i + 1] += n; d.data[i + 2] += n;
      }
      g.putImageData(d, 0, 0);
    }
    return c;
  };
  const distance = (a, b) => {
    let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
      const row = [i];
      for (let j = 1; j <= b.length; j++) row.push(Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)));
      prev = row;
    }
    return prev[b.length];
  };
  let t = performance.now();
  const worker = await Tesseract.createWorker(['rus', 'eng'], 1, { workerPath: '/w.js', corePath: '/core.wasm.js', langPath: '/best_int', cacheMethod: 'none', workerBlobURL: false });
  const out = [['запуск и модели', '', Math.round(performance.now() - t)]];
  for (const [name, c] of [
    ['300 dpi, 12 пт', scan(300, 12)], ['200 dpi, 12 пт', scan(200, 12)], ['150 dpi, 11 пт', scan(150, 11)],
    ['200 dpi, шум', scan(200, 12, { noise: 120 })], ['200 dpi, перекос 1,5°', scan(200, 12, { angle: 1.5 })],
    ['200 dpi, бледный', scan(200, 12, { gray: '#999', noise: 60 })], ['200 dpi, 8 пт', scan(200, 8)],
  ]) {
    t = performance.now();
    const { data } = await worker.recognize(c, {}, { text: true });
    const got = data.text.replace(/\s+/g, ' ').trim(), want = TEXT.join(' ');
    out.push([name, `${(100 - (100 * distance(want, got)) / want.length).toFixed(1)}%`, Math.round(performance.now() - t)]);
  }
  await worker.terminate();
  return out;
});
for (const [name, ok, ms] of rows) console.log(`${name.padEnd(24)} ${ok.padStart(7)} ${String(ms).padStart(6)} мс`);
await browser.close();
server.close();

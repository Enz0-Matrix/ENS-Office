// SPDX-License-Identifier: AGPL-3.0-or-later
// ADR-039: разбор двоичных форм (MS-OFORMS). Форма собирается здесь же по спецификации, чужие файлы не нужны.
// Запуск: в app/table — node tests/vba-forms.mjs (без браузера).
import { parseForm } from '../../shared/src/vba/forms.ts';

let fails = 0;
let count = 0;
const ok = (cond, what) => { count++; if (!cond) { fails++; console.log(`FAIL ${what}`); } };

const le = (n, size) => Array.from({ length: size }, (_, i) => (n >>> (8 * i)) & 255);
const u16 = (n) => le(n, 2);
const u32 = (n) => le(n, 4);
const pad = (b) => [...b, ...Array((4 - (b.length % 4)) % 4).fill(0)];
/** Строка: сжатая (латиница, по байту) или UTF-16. */
const str = (text) => {
  const narrow = [...text].every((c) => c.charCodeAt(0) < 256);
  const bytes = [...text].flatMap((c) => (narrow ? [c.charCodeAt(0)] : u16(c.charCodeAt(0))));
  return { count: (bytes.length | (narrow ? 0x80000000 : 0)) >>> 0, bytes: pad(bytes) };
};
const mask = (...bits) => bits.reduce((m, b) => (m | (1 << b)) >>> 0, 0);
/** Размер в HIMETRIC по пунктам. */
const hm = (pt) => u32(Math.round((pt * 2540) / 72));
/** Элемент: версия, cb, маска, данные и расширенные данные, затем хвост (картинки, TextProps). */
const control = (maskBytes, data, extra, tail = []) => [0, 2, ...u16(maskBytes.length + data.length + extra.length), ...maskBytes, ...data, ...extra, ...tail];
const font = (name, size, bold) => {
  const n = str(name);
  const body = [...u32(mask(0, 1, 2)), ...u32(n.count), ...u32(bold ? 1 : 0), ...u32(size * 20), ...n.bytes];
  return [0, 2, ...u16(body.length), ...body];
};

// Label: подпись «Имя», 100×18 пт.
const caption = str('Имя');
const label = control(u32(mask(3, 5)), u32(caption.count), [...caption.bytes, ...hm(100), ...hm(18)], font('Arial', 10, true));
// TextBox: значение, пароль «*», заблокирован; маска 8 байт.
const value = str('abc');
const textbox = control([...u32(mask(0, 8, 9, 22)), ...u32(0)], [...u32(0x2c80081f), ...u16(42), 0, 0, ...u32(value.count)], [...hm(120), ...hm(18), ...value.bytes], font('Tahoma', 8, false));
// CommandButton: красный фон.
const ok_ = str('OK');
const button = control(u32(mask(1, 3, 5)), [...u32(0x000000ff), ...u32(ok_.count)], [...ok_.bytes, ...hm(72), ...hm(24)], font('Tahoma', 8, false));

/** Запись списка элементов: имя, номер, размер в потоке o, порядок, тип, положение. */
const site = (name, id, size, tab, type, left, top) => {
  const n = str(name);
  const data = pad([...u32(n.count), ...u32(id), ...u32(size), ...u16(tab), ...u16(type)]);
  const body = [...u32(mask(0, 2, 5, 6, 7, 8)), ...data, ...n.bytes, ...hm(left), ...hm(top)];
  return [...u16(0), ...u16(body.length), ...body];
};
const sites = [site('lblName', 1, label.length, 0, 21, 12, 14), site('txtName', 2, textbox.length, 1, 23, 120, 12), site('cmdOk', 3, button.length, 2, 17, 12, 48)];
const siteData = sites.flat();
// FormControl: DisplayedSize 300×200; DONTSAVECLASSTABLE не задан, значит таблица классов есть (пустая).
const formBody = [...u32(mask(10)), ...hm(300), ...hm(200)];
const depths = pad([0, 1, 0, 1, 0, 1]);
const f = [0, 4, ...u16(formBody.length), ...formBody, ...u16(0), ...u32(sites.length), ...u32(depths.length + siteData.length), ...depths, ...siteData];
const vbframe = 'VERSION 5.00\r\nBegin {C62A69F0-16DC-11CE-9E98-00AA00574A4F} UserForm1 \r\n   Caption         =   "Проба ""1"""\r\n   ClientHeight    =   4000\r\n   ClientWidth     =   6000\r\nEnd\r\n';
const cp1251 = (t) => [...t].map((c) => { const x = c.charCodeAt(0); return x >= 0x410 && x <= 0x44f ? x - 0x410 + 0xc0 : x; });

const form = parseForm({ name: 'UserForm1', files: [{ path: 'f', data: f }, { path: 'o', data: [...label, ...textbox, ...button] }, { path: '\u0003VBFrame', data: cp1251(vbframe) }] });
ok(form.caption === 'Проба "1"' && form.width === 300 && form.height === 200, `форма: ${form.caption} ${form.width}×${form.height}`);
const [l, t, b] = form.controls;
/** Размеры в файле в HIMETRIC: пункты возвращаются с погрешностью в сотые. */
const near = (a, z) => Math.abs(a - z) < 0.05;
ok(form.controls.length === 3 && l.type === 'Label' && t.type === 'TextBox' && b.type === 'CommandButton', `типы: ${form.controls.map((c) => c.type)}`);
ok(l.name === 'lblName' && l.caption === 'Имя' && near(l.left, 12) && near(l.top, 14) && near(l.width, 100) && near(l.height, 18), `Label: ${JSON.stringify(l)}`);
ok(l.font?.name === 'Arial' && l.font.size === 10 && l.font.bold, `шрифт: ${JSON.stringify(l.font)}`);
ok(t.value === 'abc' && t.passwordChar === '*' && t.locked && t.enabled && near(t.width, 120), `TextBox: ${JSON.stringify(t)}`);
ok(b.caption === 'OK' && b.backColor === '#ff0000' && b.tabIndex === 2 && b.visible, `CommandButton: ${JSON.stringify(b)}`);

// Картинка: Image 30×30 пт с PNG, режим «вписать».
const png = [0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10];
const stdPicture = [...Array(16).fill(1), ...u32(0x746c), ...u32(png.length), ...png];
const image = control(u32(mask(7, 9, 10)), [3, 0, ...u16(0xffff)], [...hm(30), ...hm(30)], stdPicture);
const one = [site('img', 1, image.length, 0, 12, 0, 0)].flat();
const head = [...u32(mask(10)), ...hm(100), ...hm(100)];
const withImage = [0, 4, ...u16(head.length), ...head, ...u16(0), ...u32(1), ...u32(4 + one.length), 0, 1, 0, 0, ...one];
const pictured = parseForm({ name: 'p', files: [{ path: 'f', data: withImage }, { path: 'o', data: image }] }).controls[0];
ok(pictured.type === 'Image' && pictured.picture?.startsWith('data:image/png;base64,iVBOR') && pictured.pictureSize === 3, `картинка: ${JSON.stringify(pictured)}`);

// Повреждённый поток даёт ошибку, а не зависание или падение.
for (const bad of [f.slice(0, 20), [0, 4, ...u16(4), ...u32(0), ...u16(0), ...u32(1e9), ...u32(0)]]) {
  let message = '';
  try { parseForm({ name: 'x', files: [{ path: 'f', data: bad }] }); } catch (e) { message = e.message; }
  ok(message.includes('повреждена'), `повреждённая форма: ${message}`);
}

console.log(`${count - fails} из ${count} проверок пройдено`);
process.exit(fails ? 1 : 0);

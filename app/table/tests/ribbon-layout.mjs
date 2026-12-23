// SPDX-License-Identifier: AGPL-3.0-or-later
// ADR-043, модель настройки ленты (без браузера). Запуск: node tests/ribbon-layout.mjs
import { applyLayout, parseLayout, EMPTY_LAYOUT } from '../../shared/src/ribbon-layout.ts';

let fails = 0;
let count = 0;
const ok = (cond, what) => { count++; if (!cond) { fails++; console.log(`FAIL ${what}`); } };
const button = (command) => ({ type: 'small', command, icon: 'x' });
const tabs = [
  { id: 'home', label: 'Главная', groups: [{ name: 'Буфер', items: [button('a')] }, { name: 'Шрифт', items: [button('b'), { type: 'select', command: 'size', options: [] }] }, { name: 'Число', items: [button('c')] }] },
  { id: 'insert', label: 'Вставка', groups: [{ name: 'Таблицы', items: [button('d')] }] },
  { id: 'pic', label: 'Рисунок', context: { color: 'red', when: () => true }, groups: [] },
  { id: 'view', label: 'Вид', groups: [{ name: 'Окно', items: [button('e')] }] },
];
const names = (t) => t.map((x) => x.id).join();
const groups = (t, id) => t.find((x) => x.id === id).groups.map((g) => g.name).join();

ok(applyLayout(tabs, EMPTY_LAYOUT) === tabs, 'без настройки лента та же самая');
let t = applyLayout(tabs, { version: 1, tabs: [{ id: 'view' }, { id: 'home' }, { id: 'insert', hidden: true }] });
ok(names(t) === 'view,home,pic', `порядок и скрытие вкладок: ${names(t)}`);
t = applyLayout(tabs, { version: 1, tabs: [{ id: 'home', groups: [{ name: 'Число' }, { name: 'Буфер', hidden: true }] }] });
ok(groups(t, 'home') === 'Число,Шрифт' && t[0].groups[1] === tabs[0].groups[1] && names(t) === 'home,insert,view,pic', `группы: ${groups(t, 'home')} ${names(t)}`);
// Новое в следующей версии программы встаёт после своего соседа.
t = applyLayout([...tabs, { id: 'dev', label: 'Разработчик', groups: [] }], { version: 1, tabs: [{ id: 'view' }, { id: 'insert' }, { id: 'home' }] });
ok(names(t) === 'view,dev,insert,home,pic', `новая вкладка: ${names(t)}`);
t = applyLayout(tabs, { version: 1, tabs: [{ id: 'my', custom: true, label: 'Моё', groups: [{ name: 'Частое', custom: true, commands: ['size', 'b', 'nope', 'z'] }] }] }, (c) => c !== 'nope');
const mine = t.find((x) => x.id === 'my');
ok(mine.label === 'Моё' && mine.groups[0].items.map((i) => i.command).join() === 'size,b,z' && mine.groups[0].items[0].type === 'select' && mine.groups[0].items[2].type === 'medium', `своя вкладка: ${JSON.stringify(mine)}`);
ok(names(applyLayout(tabs, { version: 1, tabs: [{ id: 'home', hidden: true }, { id: 'insert', hidden: true }, { id: 'view', hidden: true }] })) === 'home,insert,view,pic', 'все вкладки скрыть нельзя');
ok(groups(applyLayout(tabs, { version: 1, tabs: [{ id: 'gone' }, { id: 'home', groups: [{ name: 'Нет такой' }] }] }), 'home') === 'Буфер,Шрифт,Число', 'незнакомое пропускается');

ok(parseLayout('{') === null && parseLayout('[]') === null && parseLayout('{"version":2}') === null, 'не настройка');
const p = parseLayout(JSON.stringify({ version: 1, qat: ['file.save', '<script>', 5], extra: 1, tabs: [{ id: 'x y' }, { id: 'home', hidden: 'да', groups: [{ name: '  Моя \n', custom: true, commands: ['a', 'b c'] }, { name: '' }] }] }));
ok(JSON.stringify(p) === '{"version":1,"tabs":[{"id":"home","groups":[{"name":"Моя","custom":true,"commands":["a"]}]}],"qat":["file.save"]}', `разбор: ${JSON.stringify(p)}`);

console.log(`${count - fails} из ${count} проверок пройдено`);
process.exit(fails ? 1 : 0);

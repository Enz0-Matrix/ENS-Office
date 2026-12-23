// SPDX-License-Identifier: AGPL-3.0-or-later
// ADR-039: диаграммы из макроса на настоящем движке. Запуск: npm run engine, затем node tests/vba-charts.mjs
import { readFileSync } from 'node:fs';
import init, { Model } from '../src/engine-pkg/engine.js';
import { parseModule } from '../../shared/src/vba/parser.ts';
import { Interpreter, drive } from '../../shared/src/vba/interpreter.ts';
import { ExcelContext, excelHost } from '../src/vba/excel.ts';

await init({ module_or_path: readFileSync(new URL('../src/engine-pkg/engine_bg.wasm', import.meta.url)) });
let fails = 0;
let count = 0;
const ok = (cond, what) => { count++; if (!cond) { fails++; console.log(`FAIL ${what}`); } };

function run(body) {
  const m = new Model('Книга', 'ru', 'Europe/Moscow', 'ru');
  m.renameSheet(0, 'Данные');
  [['Месяц', 'Продажи'], ['Янв', '10'], ['Фев', '20'], ['Мар', '15']].forEach((row, i) => row.forEach((v, j) => m.setUserInput(0, i + 1, j + 1, v)));
  const ctx = new ExcelContext(m);
  const it = new Interpreter([parseModule(`Sub T()\n${body}\nEnd Sub`)], excelHost(ctx));
  const out = [];
  ctx.begin();
  let error = 0;
  let message = '';
  try { drive(it.run('T'), (q) => { out.push(q.text); return 1; }); } catch (e) { error = e.number; message = e.message; } finally { ctx.end(); }
  return { m, charts: m.getCharts(0), out, error, message };
}

let r = run(`Dim co As ChartObject
Set co = ActiveSheet.ChartObjects.Add(Left:=300, Top:=20, Width:=400, Height:=250)
With co.Chart
.SetSourceData Source:=Range("A1:B4")
.ChartType = xlColumnClustered
.HasTitle = True
.ChartTitle.Text = "Продажи по месяцам"
.HasLegend = False
.Axes(xlValue).HasTitle = True
.Axes(xlValue).AxisTitle.Text = "руб."
.Axes(xlValue).MinimumScale = 0
.ApplyDataLabels
End With
MsgBox ActiveSheet.ChartObjects.Count`);
let c = r.charts[0];
ok(!r.error && r.charts.length === 1 && c.range === 'A1:B4' && c.title === 'Продажи по месяцам' && c.kind === 0, `гистограмма: ${r.error} ${r.message} ${JSON.stringify(c)}`);
ok(c.width === 533 && c.height === 333 && c.column > 1 && c.legend === 2 && c.y_title === 'руб.' && c.y_min === 0 && c.labels && r.out[0] === '1', `размер и свойства: ${JSON.stringify(c)}`);

r = run('Range("A1:B4").Select\nActiveSheet.Shapes.AddChart2(201, xlPie).Select\nActiveChart.HasTitle = True\nActiveChart.ChartTitle.Text = "Доли"');
ok(!r.error && r.charts[0]?.kind === 2 && r.charts[0].title === 'Доли' && r.charts[0].range === 'A1:B4', `из выделения: ${r.error} ${r.message} ${JSON.stringify(r.charts)}`);
r = run('Set co = ActiveSheet.ChartObjects.Add(Range("D2").Left, Range("D2").Top, 300, 200)\nco.Chart.SetSourceData Range("A1:B4")\nco.Chart.ChartType = xlLine\nco.Width = 150');
ok(!r.error && r.charts[0].column === 4 && r.charts[0].row === 2 && r.charts[0].width === 200 && r.charts[0].kind === 1, `у ячейки D2: ${JSON.stringify(r.charts)}`);
r = run('ActiveSheet.ChartObjects.Add(0, 0, 100, 100).Chart.SetSourceData Range("A1:B4")\nActiveSheet.ChartObjects.Delete');
ok(!r.error && r.charts.length === 0, `удаление: ${r.error} ${r.message}`);
r = run('Set co = ActiveSheet.ChartObjects.Add(0, 0, 100, 100)');
ok(!r.error && r.charts.length === 0, 'без данных диаграмма не создаётся');
r = run('Worksheets.Add\nSet co = ActiveSheet.ChartObjects.Add(0, 0, 300, 200)\nco.Chart.SetSourceData Worksheets("Данные").Range("A1:B4")');
ok(!r.error && r.m.getCharts(r.m.getWorksheetsProperties().findIndex((p) => p.name !== 'Данные'))[0]?.range === 'Данные!A1:B4', `данные другого листа: ${r.error} ${r.message}`);
ok(run('ActiveSheet.ChartObjects.Add(0,0,100,100).Chart.SetSourceData Range("A1:A4")').error === 1004, 'один столбец');
ok(run('ActiveSheet.ChartObjects.Add(0,0,100,100).Chart.ChartType = xlXYScatter').error === 438, 'неподдерживаемый вид');
ok(run('ActiveSheet.Shapes.AddShape 1, 0, 0, 10, 10').error === 438, 'прочие фигуры не поддерживаются');

// Диаграмма в новой книге: `ActiveChart` берётся из активной, своя книга не меняется.
{
  const m = new Model('Книга', 'ru', 'Europe/Moscow', 'ru');
  const made = [];
  const ctx = new ExcelContext(m, { newBook: () => { const b = new Model('Новая', 'ru', 'Europe/Moscow', 'ru'); made.push(b); return b; } });
  const it = new Interpreter([parseModule('Sub T()\nWorkbooks.Add\nRange("A1") = "м"\nRange("B1") = "v"\nRange("A2") = "я"\nRange("B2") = 1\nRange("A1:B2").Select\nActiveSheet.Shapes.AddChart2(201, xlLine).Select\nActiveChart.HasTitle = True\nActiveChart.ChartTitle.Text = "Новая"\nEnd Sub')], excelHost(ctx));
  ctx.begin();
  try { drive(it.run('T'), () => 1); } finally { ctx.end(); }
  ok(made[0]?.getCharts(0)[0]?.title === 'Новая' && m.getCharts(0).length === 0, `диаграмма в новой книге: ${JSON.stringify(made[0]?.getCharts(0))}`);
}

console.log(`${count - fails} из ${count} проверок пройдено`);
process.exit(fails ? 1 : 0);

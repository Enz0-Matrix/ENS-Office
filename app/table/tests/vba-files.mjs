// SPDX-License-Identifier: AGPL-3.0-or-later
// ADR-039, этап 2.6: текстовые файлы из макроса только с разрешения. Запуск: node tests/vba-files.mjs
import { FileAccess, decodeFile, encodeFile, forbiddenPath } from '../src/macro-files.ts';
import { parseModule } from '../../shared/src/vba/parser.ts';
import { Interpreter } from '../../shared/src/vba/interpreter.ts';

let fails = 0;
let count = 0;
const ok = (cond, what) => { count++; if (!cond) { fails++; console.log(`FAIL ${what}`); } };

// Запреты путей.
for (const p of ['C:\\Data\\a.txt', '/home/u/отчёт.csv', '\\\\server\\share\\a.txt']) ok(forbiddenPath(p, true) === null, `можно: ${p}`);
for (const [p, code] of [['a.txt', 75], ['/home/u/../x.txt', 75], ['C:\\d\\*.txt', 75], ['/home/u/.bashrc', 70], ['/home/u/.config/x.txt', 70], ['C:\\d\\a.exe', 70], ['/home/u/run.sh', 70], ['C:\\d\\a.txt:stream', 70], ['C:\\Windows\\a.txt', 70], ['/etc/passwd', 70], ['C:\\Users\\u\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Startup\\a.txt', 70], ['C:\\d\\a.exe.', 70], ['C:\\b\\КНИГА.xlsx', 70]]) {
  ok(forbiddenPath(p, true, 'c:\\b\\книга.xlsx') === code, `нельзя ${p}: ${forbiddenPath(p, true, 'c:\\b\\книга.xlsx')}`);
}
ok(forbiddenPath('/etc/hosts', false) === null, 'чтение системного файла только спрашивается');
ok(decodeFile(encodeFile('Привет, мир')) === 'Привет, мир' && encodeFile('Привет')[0] === 0xcf, '1251');
ok(decodeFile(encodeFile('漢')) === '漢', 'UTF-8 с BOM');

/** Мир в памяти и ответы пользователя. */
function world(files, answers, { desktop = true, policy = { fileRead: 'ask', fileWrite: 'ask' }, links = {} } = {}) {
  const asked = [];
  const downloads = [];
  const deps = {
    desktop, bookPath: '/b/book.xlsm', policy: () => policy,
    ask: async (q) => { asked.push(q); return answers.shift() ?? 'deny'; },
    resolve: async (p) => { for (const [from, to] of Object.entries(links)) if (p === from || p.startsWith(`${from}/`)) return to + p.slice(from.length); return p; },
    exists: async (p) => p in files,
    // Папки выводятся из путей файлов; пустая папка — ключ с «/» на конце.
    list: async (p) => {
      const root = p.endsWith('/') ? p : `${p}/`;
      const names = new Map();
      for (const k of Object.keys(files)) {
        if (!k.startsWith(root) || k === root) continue;
        const [name, ...rest] = k.slice(root.length).split('/');
        names.set(name, { name, dir: names.get(name)?.dir || rest.length > 0, size: rest.length ? 0 : files[k].length, modified_ms: Date.UTC(2026, 0, 2, 12) });
      }
      if (!names.size && !((`${p}/`) in files)) throw new Error('нет папки');
      return [...names.values()].sort((a, b) => a.name.localeCompare(b.name));
    },
    mkdir: async (p) => { files[`${p}/`] = new Uint8Array(); },
    read: async (p) => files[p], write: async (p, b) => { files[p] = b; },
    download: (n, b) => downloads.push([n, decodeFile(b)]),
  };
  return { files, asked, downloads, access: new FileAccess(deps) };
}

async function run(body, w) {
  const out = [];
  const it = new Interpreter([parseModule(`Sub T()\n${body}\nEnd Sub`)], { print: (t) => out.push(t) });
  const gen = it.run('T');
  let step = gen.next();
  while (!step.done) step = gen.next(step.value.type === 'file' ? await w.access.handle(step.value) : 1);
  return out;
}
const fails_with = async (body, w, number) => {
  try { await run(body, w); ok(false, `нет ошибки ${number}: ${body}`); } catch (e) { ok(e.number === number, `${body}: ${e.number} ${e.message}`); }
};
const text = (w, p) => decodeFile(w.files[p] ?? new Uint8Array());

let w = world({}, ['allow', 'allow']);
await run('Open "/d/out.txt" For Output As #1\nPrint #1, "строка"; 5\nPrint #1, "a", "b"\nWrite #1, "x", 3, True\nClose #1\nOpen "/d/out.txt" For Input As #2\nDo Until EOF(2)\nLine Input #2, s\nDebug.Print s\nLoop\nClose', w);
ok(text(w, '/d/out.txt') === 'строка5\r\na\tb\r\n"x",3,#TRUE#\r\n', `запись: ${JSON.stringify(text(w, '/d/out.txt'))}`);
ok(w.asked.length === 2 && w.asked[0].op === 'write' && !w.asked[0].overwrite && w.asked[1].op === 'read', `спрошено дважды: ${w.asked.length}`);

w = world({ '/d/in.csv': encodeFile('"Иванов",10\r\nПетров , 20\r\n') }, ['allow']);
const out = await run('Open "/d/in.csv" For Input As #1\nDo While Not EOF(1)\nInput #1, n, q\nDebug.Print n & "=" & q\nLoop\nClose #1', w);
ok(out.join(';') === 'Иванов=10;Петров=20', `Input #: ${out}`);

w = world({ '/d/a.txt': encodeFile('1\r\n') }, ['allow']);
await run('Open "/d/a.txt" For Append As #1\nPrint #1, "2"', w);
ok(text(w, '/d/a.txt') === '1\r\n2\r\n' && w.asked[0].overwrite, `Append без Close и признак перезаписи: ${JSON.stringify(text(w, '/d/a.txt'))}`);

await fails_with('Open "/d/x.txt" For Output As #1', world({}, ['deny']), 70);
await fails_with('Open "/d/no.txt" For Input As #1', world({}, ['allow']), 53);
await fails_with('Open "/b/book.xlsm" For Output As #1', world({}, ['allow']), 70);
await fails_with('Open "/d/x.sh" For Output As #1', world({}, ['allow']), 70);
await fails_with('Open "x.txt" For Output As #1', world({}, ['allow']), 75);
await fails_with('Open "/d/a.txt" For Output As #1\nOpen "/d/b.txt" For Output As #1', world({}, ['allow', 'allow']), 55);
await fails_with('Print #3, "x"', world({}, []), 52);
await fails_with('Kill "/d/a.txt"', world({}, []), 429);
await fails_with('x = Dir("*.txt")', world({}, []), 75);

w = world({}, ['folder', 'allow']);
await run('Open "/d/1.txt" For Output As #1\nClose\nOpen "/d/2.txt" For Output As #1\nClose\nDebug.Print Dir("/d/2.txt")', { ...w, access: w.access });
ok(w.asked.length === 2, `разрешение на папку действует на запись, чтение спрашивается отдельно: ${w.asked.length}`);

w = world({}, [], { policy: { fileRead: 'deny', fileWrite: 'deny' } });
await fails_with('Open "/d/a.txt" For Output As #1', w, 70);
ok(w.asked.length === 0, 'запрет политики: не спрашиваем');
w = world({}, [], { policy: { fileRead: 'allow', fileWrite: 'allow' } });
await run('Open "/d/a.txt" For Output As #1\nPrint #1, "x"', w);
ok(w.asked.length === 0 && text(w, '/d/a.txt') === 'x\r\n', 'разрешение политики: без вопросов');

w = world({}, ['allow'], { desktop: false });
await run('Open "/d/a.txt" For Output As #1\nPrint #1, "x"', w);
ok(w.downloads[0]?.[0] === 'a.txt' && w.downloads[0][1] === 'x\r\n' && w.asked[0].download, 'в браузере: скачивание');
await fails_with('Open "/d/a.txt" For Input As #1', world({}, ['allow'], { desktop: false }), 429);

// Символические ссылки: проверяется то, куда путь ведёт на самом деле.
const links = { '/d/book-link.txt': '/b/book.xlsm', '/d/etc': '/etc', '/d/rc': '/home/u/.bashrc', '/d/other': '/data/reports' };
for (const p of ['/d/book-link.txt', '/d/etc/new.txt', '/d/rc']) {
  const lw = world({}, ['allow'], { links });
  await fails_with(`Open "${p}" For Output As #1`, lw, 70);
  ok(lw.asked.length === 0 && Object.keys(lw.files).length === 0, `${p}: ни вопроса, ни записи`);
}
w = world({}, ['folder'], { links });
await run('Open "/d/other/a.txt" For Output As #1\nPrint #1, "x"', w);
ok(w.asked[0].path === '/data/reports/a.txt' && w.asked[0].asked === '/d/other/a.txt' && text(w, '/data/reports/a.txt') === 'x\r\n' && !('/d/other/a.txt' in w.files), 'в вопросе и на диске настоящий путь');
const broken = world({}, ['allow']);
broken.access = new FileAccess({ desktop: true, policy: () => ({ fileRead: 'allow', fileWrite: 'allow' }), resolve: async () => { throw new Error('кольцо'); }, exists: async () => false, read: async () => new Uint8Array(), write: async () => {}, ask: async () => 'allow', download: () => {} });
await fails_with('Open "/d/a.txt" For Output As #1', broken, 75);

// Копия книги и лист в CSV: объектная модель поручает действие, доступ тот же.
const { ExcelContext, excelHost } = await import('../src/vba/excel.ts');
const fakeModel = { pauseEvaluation() {}, resumeEvaluation() {}, evaluate() {}, getWorksheetsProperties: () => [{ name: 'Лист1' }] };
async function saves(body) {
  const ctx = new ExcelContext(fakeModel, { workbookPath: '/d' });
  const it = new Interpreter([parseModule(`Sub T()\n${body}\nEnd Sub`)], excelHost(ctx));
  const list = [];
  const gen = it.run('T');
  let step = gen.next();
  while (!step.done) { list.push(step.value); step = gen.next(0); }
  return list;
}
const list = await saves('ThisWorkbook.SaveCopyAs ThisWorkbook.Path & "/копия"\nActiveWorkbook.SaveAs "/d/data.csv", xlCSV\nWorksheets(1).SaveAs Filename:="/d/x", FileFormat:=xlCSV\nActiveSheet.ExportAsFixedFormat xlTypePDF\nActiveSheet.PrintOut');
ok(list.map((r) => `${r.format}:${r.path}`).join() === 'xlsx:/d/копия.xlsx,csv:/d/data.csv,csv:/d/x.csv,print:,print:', `поручения: ${list.map((r) => `${r.format}:${r.path}`)}`);
// Close завершает макрос, как в Excel, но открытую книгу не закрывает: ничего не сохраняется и не выполняется дальше.
const closed = await saves('ThisWorkbook.Close False\nThisWorkbook.SaveCopyAs "/d/после.xlsx"');
ok(closed.length === 0, `после Close ничего не выполняется: ${closed.length}`);
for (const [body, n] of [['ThisWorkbook.Save', 429], ['ThisWorkbook.SaveAs "/d/x.xlsm", 52', 429]]) {
  try { await saves(body); ok(false, `нет ошибки: ${body}`); } catch (e) { ok(e.number === n, `${body}: ${e.number}`); }
}
const bytes = new Uint8Array([80, 75, 3, 4]);
w = world({}, ['allow']);
ok((await w.access.handle({ type: 'file', op: 'write', path: '/d/копия.xlsx', bytes })) === 0 && w.files['/d/копия.xlsx'] === bytes, 'байты пишутся как есть');
w = world({}, ['allow']);
ok((await w.access.handle({ type: 'file', op: 'write', path: '/d/копия.xlsm', bytes })) === 70 && (await w.access.handle({ type: 'file', op: 'write', path: '/b/book.xlsm', bytes })) === 70, 'макросную копию и саму книгу писать нельзя');

// Папки: Dir с маской, MkDir, FileSystemObject — всё с разрешения.
const tree = () => Object.fromEntries(['/d/a.txt', '/d/b.TXT', '/d/c.csv', '/d/.hidden.txt', '/d/~$a.txt', '/d/sub/x.txt', '/d/sub/deep/y.txt'].map((p) => [p, encodeFile('1')]));
const LOOP = 'f = Dir("/d/*.txt")\nDo While f <> ""\nDebug.Print f\nf = Dir\nLoop';
w = world(tree(), ['allow']);
let got = await run(LOOP, w);
ok(got.join() === 'a.txt,b.TXT' && w.asked.length === 1 && w.asked[0].op === 'list' && w.asked[0].path === '/d', `Dir по маске: ${got}`);
got = await run('Debug.Print Dir("/d\\")\nDebug.Print Dir("/d/su*", vbDirectory)\nDebug.Print "[" & Dir("/d/*.doc") & "]"\nDebug.Print "[" & Dir("/нет/*.*") & "]"', world(tree(), ['allow', 'allow']));
ok(got.join() === 'a.txt,sub,[],[]', `Dir: папка целиком, с папками, пусто: ${got}`);
await fails_with(LOOP, world(tree(), ['deny']), 70);
await fails_with('x = Dir("/d/*.doc")\nx = Dir', world(tree(), ['allow']), 5);
w = world(tree(), ['allow', 'allow']);
got = await run('If Dir("/d/new", vbDirectory) = "" Then MkDir "/d/new"\nDebug.Print Dir("/d/new", vbDirectory)', w);
ok(got.join() === 'new' && '/d/new/' in w.files && w.asked.map((q) => q.op).join() === 'list,mkdir', `MkDir: ${got} ${w.asked.map((q) => q.op)}`);
await fails_with('MkDir "/d/sub"', world(tree(), ['allow']), 75);
await fails_with('MkDir "/d/x/y"', world(tree(), ['allow']), 76);
await fails_with('MkDir "/d/new"', world(tree(), ['deny']), 70);
await fails_with('MkDir "/etc/new"', world(tree(), ['allow']), 70);
await fails_with('MkDir "/d/.config"', world(tree(), ['allow']), 70);
await fails_with('MkDir "/d/new"', world(tree(), ['allow'], { desktop: false }), 429);
await fails_with('RmDir "/d/sub"', world(tree(), []), 429);

const WALK = `Set fso = CreateObject("Scripting.FileSystemObject")
Walk fso.GetFolder("/d")
End Sub
Sub Walk(fd)
For Each f In fd.Files
Debug.Print f.Name
Next
For Each s In fd.SubFolders
Walk s
Next`;
w = world(tree(), ['folder']);
got = await run(WALK, w);
ok(got.join() === 'a.txt,b.TXT,c.csv,x.txt,y.txt' && w.asked.length === 1, `обход с одним разрешением: ${got} (${w.asked.length})`);
await run('Open "/d/sub/x.txt" For Input As #1', w);
ok(w.asked.length === 1, 'в разрешённом дереве чтение без вопроса');
w = world(tree(), ['allow', 'allow', 'allow']);
await run(WALK, w);
ok(w.asked.length === 3, `разрешение по одной папке: ${w.asked.length}`);
const FSO = 'Dim fso As New Scripting.FileSystemObject\n';
w = world(tree(), ['allow', 'allow', 'allow', 'allow', 'allow', 'allow']);
got = await run(`${FSO}Debug.Print fso.FileExists("/d/a.txt"); fso.FileExists("/d/no.txt"); fso.FolderExists("/d/sub"); fso.FolderExists("/d/no")\nSet fd = fso.GetFolder("/d/")\nDebug.Print fd.Name; fd.Files.Count; fd.SubFolders.Count\nDebug.Print fd.Files("c.csv").Size; Format(fd.Files(1).DateLastModified, "yyyy")\nfso.CreateFolder fso.BuildPath("/d", "out")\nDebug.Print fso.GetBaseName("/d/a.txt") & "|" & fso.GetExtensionName("/d/a.txt") & "|" & fso.GetParentFolderName("/d/a.txt")`, w);
ok(got.join(';') === 'True False True False;d 3 1;1 2026;a|txt|/d' && '/d/out/' in w.files, `FSO: ${got}`);
await fails_with(`${FSO}fso.DeleteFile "/d/a.txt"`, world(tree(), []), 438);
await fails_with(`${FSO}Set fd = fso.GetFolder("/нет")`, world(tree(), ['allow']), 76);

// Текстовые потоки FSO и пути с «\».
w = world(tree(), ['allow', 'allow', 'allow']);
got = await run(`${FSO}Set ts = fso.CreateTextFile("/d/log.txt")\nts.WriteLine "раз;1"\nts.Write "два"\nts.Close\nSet ts = fso.OpenTextFile("/d/log.txt", 8)\nts.WriteLine "!"\nts.Close\nSet ts = fso.OpenTextFile("/d/log.txt")\nDo Until ts.AtEndOfStream\nDebug.Print ts.ReadLine\nLoop\nts.Close`, w);
ok(got.join() === 'раз;1,два!', `TextStream: ${got}`);
w = world(tree(), ['allow']);
await run(`${FSO}fso.CreateTextFile("/d/open.txt").Write "без Close"`, w);
ok(text(w, '/d/open.txt') === 'без Close', `незакрытый поток записан в конце: ${text(w, '/d/open.txt')}`);
await fails_with(`${FSO}Set ts = fso.OpenTextFile("/d/no.txt")`, world(tree(), ['allow']), 53);
await fails_with(`${FSO}Set ts = fso.CreateTextFile("/d/a.txt", False)`, world(tree(), ['allow']), 58);
await fails_with(`${FSO}Set ts = fso.CreateTextFile("/d/x.vbs")`, world(tree(), ['allow']), 70);
w = world(tree(), ['allow']);
await run('Open "/d/sub\\z.txt" For Output As #1\nPrint #1, "x"', w);
ok(text(w, '/d/sub/z.txt') === 'x\r\n', '«\\» в пути Linux — тот же разделитель');

console.log(`${count - fails} из ${count} проверок пройдено`);
process.exit(fails ? 1 : 0);

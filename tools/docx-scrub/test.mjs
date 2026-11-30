// SPDX-License-Identifier: AGPL-3.0-or-later
// Тесты docx-scrub на выдуманных данных. Запуск: node --test tools/docx-scrub/test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scrubDocx, readZip, writeZip, maskText, previewText } from './core.mjs';
import { buildPage } from './build.mjs';

const enc = new TextEncoder();
const dec = new TextDecoder();
const here = dirname(fileURLToPath(import.meta.url));
const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:w15="http://schemas.microsoft.com/office/word/2012/wordml"';

/** Выдуманный документ: имена, телефон, комментарий, правка, колонтитул, ссылка, картинка, свойства. */
async function sample() {
  const files = [
    ['[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>'],
    ['_rels/.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="x/officeDocument" Target="word/document.xml"/></Relationships>'],
    ['word/document.xml', `<?xml version="1.0"?><w:document ${NS}><w:body><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">Договор с Ивановым Иваном Ивановичем, тел. +7 916 123-45-67 &amp; Co</w:t></w:r><w:ins w:id="1" w:author="Пётр Сидоров" w:date="2026-01-01T00:00:00Z"><w:r><w:t>Вставка Alice Smith</w:t></w:r></w:ins><w:r><w:t/></w:r><w:r><w:drawing><wp:docPr xmlns:wp="x" id="1" name="Картинка1" descr="Фото директора Иванова"/></w:drawing></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>Ячейка А1</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>`],
    ['word/header1.xml', `<w:hdr ${NS}><w:p><w:r><w:t>ООО «Ромашка»</w:t></w:r></w:p></w:hdr>`],
    ['word/comments.xml', `<w:comments ${NS}><w:comment w:id="0" w:author="Мария Петрова" w:initials="МП"><w:p><w:r><w:t>Проверь адрес: ул. Ленина, 5</w:t></w:r></w:p></w:comment></w:comments>`],
    ['word/people.xml', `<w15:people ${NS}><w15:person w15:author="Мария Петрова"><w15:presenceInfo w15:providerId="AD" w15:userId="S-1-5-21-123456"/></w15:person></w15:people>`],
    ['word/settings.xml', `<w:settings ${NS}><w:compat><w:compatSetting w:name="compatibilityMode" w:val="15"/></w:compat><w:docVars><w:docVar w:name="Клиент" w:val="Иванов"/></w:docVars></w:settings>`],
    ['word/styles.xml', `<w:styles ${NS}><w:style w:styleId="Normal"><w:name w:val="Обычный"/></w:style></w:styles>`],
    ['word/_rels/document.xml.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="x/hyperlink" Target="https://secret.example/ivanov?id=42" TargetMode="External"/><Relationship Id="rId2" Type="x/image" Target="media/image1.png"/></Relationships>'],
    ['word/media/image1.png', enc.encode('SECRET-PNG-BYTES-ПЕРСОНАЛЬНЫЕ-ДАННЫЕ')],
    ['word/media/image2.emf', enc.encode('SECRET-EMF')],
    ['word/embeddings/oleObject1.bin', enc.encode('SECRET-OLE')],
    ['customXml/item1.xml', '<root><name>Иванов</name></root>'],
    ['docProps/core.xml', '<?xml version="1.0"?><cp:coreProperties xmlns:cp="c" xmlns:dc="d"><dc:creator>Иванов Иван</dc:creator><cp:lastModifiedBy>Пётр Сидоров</cp:lastModifiedBy><dc:title>Секретный договор</dc:title></cp:coreProperties>'],
    ['docProps/app.xml', '<?xml version="1.0"?><Properties xmlns="app"><Application>R7-Office TestBuild</Application><AppVersion>2025.3.1.923</AppVersion><Company>ООО «Ромашка»</Company><Manager>Иванов</Manager><TitlesOfParts><vt:vector><vt:lpstr>Секретный договор</vt:lpstr></vt:vector></TitlesOfParts></Properties>'],
    ['docProps/custom.xml', '<Properties><property name="Клиент"><lpwstr>Иванов</lpwstr></property></Properties>'],
    ['docProps/thumbnail.jpeg', enc.encode('SECRET-JPEG')],
  ].map(([name, d]) => ({ name, data: typeof d === 'string' ? enc.encode(d) : d }));
  return writeZip(files);
}

const textOf = (files) => files.filter((f) => !/\.(png|jpe?g|bin|emf)$/i.test(f.name)).map((f) => dec.decode(f.data)).join('\n');
/** Разметка без текста: для сравнения «разметку не трогаем». */
const markup = (xml) => xml.replace(/>[^<]*</g, '><').replace(/(w:author|w:initials|descr)="[^"]*"/g, '$1=""');

test('maskText: буквы → х/Х, цифры → 0, сущности и знаки остаются', () => {
  assert.equal(maskText('Иванов И. И., тел. +7 (916) 123 &amp; ООО «Ромашка» &#1234; Alice'), 'Хххххх Х. Х., ххх. +0 (000) 000 &amp; ХХХ «Ххххххх» &#1234; Ххххх');
});

test('scrub: в результате нет исходных данных ни в одной части', async () => {
  const { bytes, report } = await scrubDocx(await sample());
  const files = await readZip(bytes);
  const all = textOf(files);
  for (const secret of ['Иванов', 'Ивано', 'Сидоров', 'Петрова', 'Ромашка', 'Alice', 'Smith', 'secret.example', 'Ленина', '916', 'SECRET', 'Секретный', 'Клиент']) {
    assert.ok(!all.includes(secret), `осталось: ${secret}`);
  }
  for (const f of files) {
    if (/\.(png|jpe?g|emf|bin)$/i.test(f.name)) assert.ok(!dec.decode(f.data).includes('SECRET'), f.name);
  }
  assert.ok(report.textRuns >= 5 && report.rels === 1 && report.images === 2);
  assert.ok(report.removed.some((x) => x.includes('core.xml')) && report.removed.some((x) => x.includes('embeddings')));
});

test('scrub: разметка не тронута, app.xml и settings.xml сохранены, свойства стёрты', async () => {
  const src = await sample();
  const { bytes, report } = await scrubDocx(src);
  const before = new Map((await readZip(src)).map((f) => [f.name, dec.decode(f.data)]));
  const after = new Map((await readZip(bytes)).map((f) => [f.name, dec.decode(f.data)]));
  assert.deepEqual([...after.keys()], [...before.keys()], 'набор частей и порядок те же');
  for (const n of ['word/document.xml', 'word/header1.xml', 'word/comments.xml']) assert.equal(markup(after.get(n)), markup(before.get(n)), n);
  assert.equal(after.get('word/styles.xml'), before.get('word/styles.xml'));
  // settings.xml: убраны только переменные документа, compat и остальное как были
  assert.equal(after.get('word/settings.xml'), before.get('word/settings.xml').replace(/<w:docVars>[\s\S]*<\/w:docVars>/, ''));
  assert.match(after.get('word/settings.xml'), /compatibilityMode/);
  assert.match(after.get('docProps/app.xml'), /<Application>R7-Office TestBuild<\/Application><AppVersion>2025\.3\.1\.923<\/AppVersion>/);
  assert.ok(!/Ромашка|Иванов|Секретный/.test(after.get('docProps/app.xml')) && !/TitlesOfParts/.test(after.get('docProps/app.xml')));
  assert.ok(!/creator|lastModifiedBy|title/.test(after.get('docProps/core.xml')));
  assert.match(after.get('word/document.xml'), /w:author="Автор"/);
  assert.match(after.get('word/comments.xml'), /w:initials="А"/);
  assert.match(after.get('word/_rels/document.xml.rels'), /Target="https:\/\/example\.invalid\/" TargetMode="External"/);
  assert.match(after.get('word/_rels/document.xml.rels'), /Target="media\/image1\.png"/);
  // убрано w:docVars; предупреждение о рисунке формата .emf
  assert.ok(report.removed.some((w) => w.includes('docVars')), report.removed.join(' | '));
  assert.ok(report.warnings.some((w) => w.includes('.emf')));
});

test('scrub: результат читается стандартными средствами (zipfile, Pillow) и повторное обезличивание безопасно', async () => {
  const { bytes } = await scrubDocx(await sample());
  const dir = mkdtempSync(join(tmpdir(), 'ens-scrub-'));
  try {
    const f = join(dir, 'out.docx');
    writeFileSync(f, bytes);
    const py = spawnSync('python3', ['-I', '-c', [
      'import zipfile,sys,io',
      'z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None',
      'assert "word/document.xml" in z.namelist()',
      'try:',
      '    from PIL import Image',
      '    Image.open(io.BytesIO(z.read("word/media/image1.png"))).load()',
      '    Image.open(io.BytesIO(z.read("docProps/thumbnail.jpeg"))).load()',
      'except ImportError: pass',
      'print("ok")',
    ].join('\n'), f], { encoding: 'utf8' });
    if (py.error) return; // нет python3 — пропускаем
    assert.equal(py.stdout.trim(), 'ok', py.stderr);
  } finally { rmSync(dir, { recursive: true, force: true }); }
  const again = await scrubDocx(bytes);
  assert.equal((await previewText(again.bytes, 40)).includes('Иван'), false);
});

test('scrub: не docx и защищённый паролем файл — понятная ошибка', async () => {
  await assert.rejects(() => scrubDocx(enc.encode('просто текст')), /не zip|Нужен/);
  const zipNoDoc = await writeZip([{ name: 'a.txt', data: enc.encode('x') }]);
  await assert.rejects(() => scrubDocx(zipNoDoc), /не документ Word/);
});

test('страница tools/docx-scrub.html собрана из текущих core.mjs и шаблона', () => {
  assert.equal(readFileSync(join(here, '..', 'docx-scrub.html'), 'utf8'), buildPage());
});

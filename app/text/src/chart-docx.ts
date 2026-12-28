// SPDX-License-Identifier: AGPL-3.0-or-later
// Диаграммы в DOCX настоящими диаграммами Word (c:chart с вложенной книгой), а не картинками.
// Диаграмма из чужого файла, пока её данные не меняли, пишется обратно теми же частями (оформление не теряется).
import { strToU8, zipSync, type Zippable } from 'fflate';
import type { ChartData } from './chart-svg';

export const CHART_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart';
export const CHART_NS = 'http://schemas.openxmlformats.org/drawingml/2006/chart';
const PACKAGE_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/package';
const CHART_TYPE = 'application/vnd.openxmlformats-officedocument.drawingml.chart+xml';
const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
/** Метка в расширении: диаграмму сделал ENS-Text, при записи её можно построить заново без потерь. */
export const OWN_MARK = 'urn:ens-office:text:chart';
const MAX_ORIG = 4 * 1024 * 1024;

/** Исходные части диаграммы из файла: XML диаграммы и то, на что она ссылается. */
export interface ChartOrig {
  xml: string;
  rels: { id: string; type: string; target: string; external: boolean }[];
  /** Вложенные части: `target` — как в связи, `data` — base64. */
  parts: { target: string; type: string; data: string }[];
}

const esc = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const toBase64 = (b: Uint8Array): string => {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
};
const fromBase64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const extOf = (s: string) => /\.([a-z0-9]{1,5})$/i.exec(s)?.[1].toLowerCase() ?? 'bin';

/** Забрать части диаграммы из пакета; null — перенести целиком нельзя (вложенные связи или слишком велико). */
export function captureChart(files: Record<string, Uint8Array>, path: string, rels: ChartOrig['rels'], resolved: Map<string, string>): ChartOrig | null {
  const parts: ChartOrig['parts'] = [];
  const types = new TextDecoder().decode(files['[Content_Types].xml']);
  let size = files[path].length;
  for (const r of rels) {
    if (r.external) continue;
    const full = resolved.get(r.id);
    const bytes = full ? files[full] : undefined;
    if (!full || !bytes) return null;
    const slash = full.lastIndexOf('/') + 1;
    if (files[`${full.slice(0, slash)}_rels/${full.slice(slash)}.rels`]) return null;
    size += bytes.length;
    const declared = new RegExp(`<Override\\b[^>]*PartName="/${full.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"[^>]*ContentType="([^"<>&]+)"`).exec(types)?.[1];
    parts.push({ target: r.target, type: declared ?? (extOf(full) === 'xlsx' ? XLSX_TYPE : 'application/xml'), data: toBase64(bytes) });
  }
  if (size > MAX_ORIG) return null;
  return { xml: new TextDecoder().decode(files[path]), rels, parts };
}

const column = (i: number): string => (i < 26 ? '' : column(Math.floor(i / 26) - 1)) + String.fromCharCode(65 + (i % 26));

/** Книга с данными диаграммы: по ней Word даёт «Изменить данные». */
function workbook(d: ChartData): Uint8Array {
  const text = (ref: string, v: string) => `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
  const rows = [
    `<row r="1">${d.series.map((s, k) => text(`${column(k + 1)}1`, s.name)).join('')}</row>`,
    ...d.labels.map((l, i) => `<row r="${i + 2}">${text(`A${i + 2}`, l)}${d.series.map((s, k) => `<c r="${column(k + 1)}${i + 2}"><v>${Number(s.values[i]) || 0}</v></c>`).join('')}</row>`),
  ];
  const X = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main', R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const rel = (type: string, target: string) => `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/${type}" Target="${target}"/></Relationships>`;
  const files: Zippable = {
    '[Content_Types].xml': strToU8(`${head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`),
    '_rels/.rels': strToU8(rel('officeDocument', 'xl/workbook.xml')),
    'xl/workbook.xml': strToU8(`${head}<workbook xmlns="${X}" xmlns:r="${R}"><sheets><sheet name="Лист1" sheetId="1" r:id="rId1"/></sheets></workbook>`),
    'xl/_rels/workbook.xml.rels': strToU8(rel('worksheet', 'worksheets/sheet1.xml')),
    'xl/worksheets/sheet1.xml': strToU8(`${head}<worksheet xmlns="${X}"><sheetData>${rows.join('')}</sheetData></worksheet>`),
  };
  return zipSync(files);
}

const COLORS = ['4472C4', 'ED7D31', 'A5A5A5', 'FFC000', '5B9BD5', '70AD47', '264478', '9E480E'];

/** Новая диаграмма Word по данным ENS-Text. */
export function buildChart(kind: string, title: string, d: ChartData): ChartOrig {
  const n = d.labels.length;
  const strCache = (list: string[]) => `<c:strCache><c:ptCount val="${list.length}"/>${list.map((v, i) => `<c:pt idx="${i}"><c:v>${esc(v)}</c:v></c:pt>`).join('')}</c:strCache>`;
  const series = d.series.map((s, k) => {
    const col = column(k + 1), color = `<a:solidFill><a:srgbClr val="${COLORS[k % COLORS.length]}"/></a:solidFill>`;
    const head = `<c:idx val="${k}"/><c:order val="${k}"/><c:tx><c:strRef><c:f>Лист1!$${col}$1</c:f>${strCache([s.name])}</c:strRef></c:tx>`;
    const data = `<c:cat><c:strRef><c:f>Лист1!$A$2:$A$${n + 1}</c:f>${strCache(d.labels)}</c:strRef></c:cat>` +
      `<c:val><c:numRef><c:f>Лист1!$${col}$2:$${col}$${n + 1}</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="${n}"/>${s.values.map((v, i) => `<c:pt idx="${i}"><c:v>${Number(v) || 0}</c:v></c:pt>`).join('')}</c:numCache></c:numRef></c:val>`;
    // Цвета секторов задаём явно: не каждая программа раскрашивает круг по одному varyColors.
    if (kind === 'pie') return `<c:ser>${head}${d.labels.map((_, i) => `<c:dPt><c:idx val="${i}"/><c:bubble3D val="0"/><c:spPr><a:solidFill><a:srgbClr val="${COLORS[i % COLORS.length]}"/></a:solidFill></c:spPr></c:dPt>`).join('')}${data}</c:ser>`;
    if (kind === 'line') return `<c:ser>${head}<c:spPr><a:ln w="31750">${color}</a:ln></c:spPr><c:marker><c:symbol val="circle"/><c:size val="6"/></c:marker>${data}<c:smooth val="0"/></c:ser>`;
    return `<c:ser>${head}<c:spPr>${color}</c:spPr><c:invertIfNegative val="0"/>${data}</c:ser>`;
  }).join('');
  const axes = '<c:axId val="1001"/><c:axId val="1002"/>';
  const plot = kind === 'pie' ? `<c:pieChart><c:varyColors val="1"/>${series}<c:firstSliceAng val="0"/></c:pieChart>`
    : (kind === 'line' ? `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${series}<c:marker val="1"/>${axes}</c:lineChart>`
      : `<c:barChart><c:barDir val="col"/><c:grouping val="clustered"/><c:varyColors val="0"/>${series}<c:gapWidth val="80"/>${axes}</c:barChart>`) +
      '<c:catAx><c:axId val="1001"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/><c:majorTickMark val="out"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:crossAx val="1002"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/></c:catAx>' +
      '<c:valAx><c:axId val="1002"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="l"/><c:majorGridlines/><c:numFmt formatCode="General" sourceLinked="1"/><c:majorTickMark val="out"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:crossAx val="1001"/><c:crosses val="autoZero"/><c:crossBetween val="between"/></c:valAx>';
  const heading = title ? `<c:title><c:tx><c:rich><a:bodyPr/><a:p><a:r><a:t>${esc(title)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title><c:autoTitleDeleted val="0"/>` : '<c:autoTitleDeleted val="1"/>';
  const legend = kind === 'pie' || d.series.length > 1 ? '<c:legend><c:legendPos val="r"/><c:overlay val="0"/></c:legend>' : '';
  const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    `<c:chartSpace xmlns:c="${CHART_NS}" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<c:roundedCorners val="0"/><c:chart>${heading}<c:plotArea><c:layout/>${plot}</c:plotArea>${legend}<c:plotVisOnly val="1"/></c:chart>` +
    `<c:externalData r:id="rId1"><c:autoUpdate val="0"/></c:externalData><c:extLst><c:ext uri="${OWN_MARK}"/></c:extLst></c:chartSpace>`;
  const target = '../embeddings/data.xlsx';
  return { xml, rels: [{ id: 'rId1', type: PACKAGE_REL, target, external: false }], parts: [{ target, type: XLSX_TYPE, data: toBase64(workbook(d)) }] };
}

/** Записать диаграмму номер `n` в пакет; возвращает строки для [Content_Types].xml. */
export function writeChart(chart: ChartOrig, n: number, files: Record<string, unknown>): string {
  let types = `<Override PartName="/word/charts/chart${n}.xml" ContentType="${CHART_TYPE}"/>`;
  const rels = chart.rels.map((r) => {
    let target = r.target;
    const part = r.external ? undefined : chart.parts.find((p) => p.target === r.target);
    if (part) {
      // Имена частей свои: у разных диаграмм они не должны совпасть, а чужой путь — увести часть из папки.
      const ext = extOf(part.target), book = ext === 'xlsx' || ext === 'xlsb' || ext === 'xlsm';
      const name = book ? `word/embeddings/chart${n}_${r.id.replace(/\W/g, '')}.${ext}` : `word/charts/chart${n}_${r.id.replace(/\W/g, '')}.${ext}`;
      target = book ? `../${name.slice('word/'.length)}` : name.slice('word/charts/'.length);
      files[name] = fromBase64(part.data);
      types += `<Override PartName="/${name}" ContentType="${part.type.replace(/["<>&]/g, '')}"/>`;
    }
    return `<Relationship Id="${esc(r.id)}" Type="${esc(r.type)}" Target="${esc(target)}"${r.external ? ' TargetMode="External"' : ''}/>`;
  });
  files[`word/charts/chart${n}.xml`] = strToU8(chart.xml);
  if (rels.length) files[`word/charts/_rels/chart${n}.xml.rels`] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.join('')}</Relationships>`);
  return types;
}

/** Данные из текста диаграммы (chartToText): первая строка — названия рядов. */
export function chartDataOf(text: string): ChartData | null {
  const rows = text.split('\n').map((l) => l.split(';').map((c) => c.trim())).filter((r) => r.some(Boolean));
  if (rows.length < 2 || rows[0].length < 2) return null;
  return { labels: rows.slice(1).map((r) => r[0] ?? ''), series: rows[0].slice(1).map((name, k) => ({ name, values: rows.slice(1).map((r) => Number((r[k + 1] ?? '').replace(',', '.')) || 0) })) };
}

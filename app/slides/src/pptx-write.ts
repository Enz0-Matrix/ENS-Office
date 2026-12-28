// SPDX-License-Identifier: AGPL-3.0-or-later
// Запись модели ENS-Slides в .pptx. Версия 0.0.1 собирает файл заново: свой образец, один макет «Пустой», тема Office,
// страницы заметок. Поэтому презентация, открытая из чужого файла, сохраняется только как новый файл, а не поверх
// исходного (ADR-005, docs/09-ens-slides-plan.md, раздел 2): «хирургия по исходнику» — в следующих версиях.

import { strToU8, zipSync } from 'fflate';
import { timingFromSteps } from './anim-xml';
import { patchChartXml } from './chartpatch';
import { SHEET, buildWorkbook, chartSig, colName } from './chartbook';
import { P14 } from './transitions';
import { keptXml } from './keep';
import { DEFAULT_SHADOW, shadowXml } from './shadow';
import type { Sound, Keep, AnimEffect, Cell, Chart, CustPath, Fill, Line, Obj, Para, Pres, Run, Slide, Step, TextBody } from './model';

const esc = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const NS_A = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"';
const NS_R = 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const NS_P = 'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const RT = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const int = (v: number) => String(Math.round(v));
/** #RRGGBB или #RRGGBBAA (прозрачность → a:alpha). */
const clr = (c: string) => {
  const h = c.replace('#', '').toUpperCase();
  return h.length === 8 ? `<a:srgbClr val="${h.slice(0, 6)}"><a:alpha val="${Math.round((parseInt(h.slice(6), 16) / 255) * 100000)}"/></a:srgbClr>` : `<a:srgbClr val="${h}"/>`;
};
const lineEndXml = (tag: string, e?: { t: string; w?: string; l?: string }) => (e ? `<a:${tag} type="${esc(e.t)}"${e.w ? ` w="${esc(e.w)}"` : ''}${e.l ? ` len="${esc(e.l)}"` : ''}/>` : '');

function fillXml(f: Fill | undefined, ctx?: SlideCtx): string {
  if (f === undefined) return '';
  if (f === null) return '<a:noFill/>';
  if (typeof f === 'string') return `<a:solidFill>${clr(f)}</a:solidFill>`;
  if ('pic' in f) return ctx ? `<a:blipFill><a:blip r:embed="${ctx.media(f.pic)}"/><a:stretch><a:fillRect/></a:stretch></a:blipFill>` : '';
  return `<a:gradFill rotWithShape="1"><a:gsLst>${f.stops.map((s) => `<a:gs pos="${int(s.pos * 100000)}">${clr(s.color)}</a:gs>`).join('')}</a:gsLst><a:lin ang="${int(f.angle * 60000)}" scaled="0"/></a:gradFill>`;
}

function lineXml(l: Line | null | undefined): string {
  if (l === undefined) return '';
  if (l === null) return '<a:ln><a:noFill/></a:ln>';
  return `<a:ln w="${int(l.width)}"><a:solidFill>${clr(l.color)}</a:solidFill>${l.dash ? `<a:prstDash val="${esc(l.dash)}"/>` : ''}${lineEndXml('headEnd', l.head)}${lineEndXml('tailEnd', l.tail)}</a:ln>`;
}

const xfrmXml = (o: Obj, tag = 'a:xfrm') =>
  `<${tag}${o.rot ? ` rot="${int(o.rot * 60000)}"` : ''}${o.flipH ? ' flipH="1"' : ''}${o.flipV ? ' flipV="1"' : ''}><a:off x="${int(o.x)}" y="${int(o.y)}"/><a:ext cx="${int(Math.max(o.w, 0))}" cy="${int(Math.max(o.h, 0))}"/></${tag}>`;

const avXml = (o: Obj) => {
  const list = Object.entries(o.adj ?? {}).map(([n, v]) => `<a:gd name="${esc(n)}" fmla="val ${Math.round(v)}"/>`).join('');
  return list ? `<a:avLst>${list}</a:avLst>` : '<a:avLst/>';
};

function runXml(r: Run, ctx: SlideCtx): string {
  if (r.text === '\n') return '<a:br><a:rPr lang="ru-RU"/></a:br>';
  const attrs = [`lang="ru-RU"`];
  if (r.size) attrs.push(`sz="${int(r.size * 100)}"`);
  if (r.b !== undefined) attrs.push(`b="${r.b ? 1 : 0}"`);
  if (r.i) attrs.push('i="1"');
  if (r.u) attrs.push('u="sng"');
  if (r.strike) attrs.push('strike="sngStrike"');
  if (r.base) attrs.push(`baseline="${r.base === 'sup' ? 30000 : -25000}"`);
  let inner = r.color ? `<a:solidFill>${clr(r.color)}</a:solidFill>` : '';
  if (r.hl) inner += `<a:highlight>${clr(r.hl)}</a:highlight>`;
  if (r.font) inner += `<a:latin typeface="${esc(r.font)}"/><a:cs typeface="${esc(r.font)}"/>`;
  if (r.href) inner += `<a:hlinkClick r:id="${ctx.rel('hyperlink', r.href, true)}"/>`;
  return `<a:r><a:rPr ${attrs.join(' ')} dirty="0">${inner}</a:rPr><a:t>${esc(r.text)}</a:t></a:r>`;
}

function paraXml(p: Para, t: TextBody, ctx: SlideCtx): string {
  const lvl = p.level ?? 0;
  const attrs: string[] = [];
  if (p.align && p.align !== 'l') attrs.push(`algn="${p.align}"`);
  if (lvl) attrs.push(`lvl="${lvl}"`);
  let inner = '';
  if (p.bullet) {
    attrs.push(`marL="${342900 + lvl * 457200}"`, 'indent="-342900"');
    inner = /^[a-z]/i.test(p.bullet) && p.bullet.length > 1 ? `<a:buFont typeface="+mj-lt"/><a:buAutoNum type="${esc(p.bullet)}"/>` : `<a:buFont typeface="Arial"/><a:buChar char="${esc(p.bullet)}"/>`;
  } else if (p.bullet === null || t.paras.some((x) => x.bullet)) {
    inner = '<a:buNone/>';
  }
  const pPr = attrs.length || inner ? `<a:pPr ${attrs.join(' ')}>${inner}</a:pPr>` : '';
  const end = p.endSize ?? t.defSize;
  return `<a:p>${pPr}${p.runs.map((r) => runXml(r, ctx)).join('')}<a:endParaRPr lang="ru-RU"${end ? ` sz="${int(end * 100)}"` : ''} dirty="0"/></a:p>`;
}

function bodyPrXml(t: TextBody): string {
  const a: string[] = ['rtlCol="0"'];
  if (t.wrap === false) a.push('wrap="none"');
  if (t.anchor && t.anchor !== 't') a.push(`anchor="${t.anchor}"`);
  if (t.insets) a.push(`lIns="${int(t.insets[0])}" tIns="${int(t.insets[1])}" rIns="${int(t.insets[2])}" bIns="${int(t.insets[3])}"`);
  const fit = t.autofit === 'shape' ? '<a:spAutoFit/>' : t.autofit === 'norm' ? `<a:normAutofit${t.fontScale && t.fontScale < 1 ? ` fontScale="${int(t.fontScale * 100000)}"` : ''}/>` : '<a:noAutofit/>';
  return `<a:bodyPr ${a.join(' ')}>${fit}</a:bodyPr>`;
}

/** Свойства текста по умолчанию (кегль, цвет, шрифт из макета) переносим в lstStyle, чтобы вид не менялся. */
function lstXml(t: TextBody): string {
  if (!t.defSize && !t.defColor && !t.defFont && !t.defBold) return '<a:lstStyle/>';
  const attrs = [t.defSize ? `sz="${int(t.defSize * 100)}"` : '', t.defBold ? 'b="1"' : ''].filter(Boolean).join(' ');
  const inner = (t.defColor ? `<a:solidFill>${clr(t.defColor)}</a:solidFill>` : '') + (t.defFont ? `<a:latin typeface="${esc(t.defFont)}"/><a:cs typeface="${esc(t.defFont)}"/>` : '');
  const lvl = `<a:defRPr ${attrs}>${inner}</a:defRPr>`;
  return `<a:lstStyle>${[1, 2, 3, 4, 5].map((i) => `<a:lvl${i}pPr>${lvl}</a:lvl${i}pPr>`).join('')}</a:lstStyle>`;
}

const txBodyXml = (t: TextBody, ctx: SlideCtx, tag = 'p:txBody') => `<${tag}>${bodyPrXml(t)}${lstXml(t)}${t.paras.map((p) => paraXml(p, t, ctx)).join('')}</${tag}>`;

const PH: Record<string, string> = { ctrTitle: 'ctrTitle', title: 'title', subTitle: 'subTitle', body: 'body' };

/** Переход слайда. Переходы PowerPoint 2010+ (p14) пишутся как AlternateContent: Choice с p14 и запасной «Выцветание». */
function transitionXml(s: Slide, soundRel: string): string {
  const sound = soundRel ? `<p:sndAc><p:stSnd${s.trSound!.loop ? ' loop="1"' : ''}><p:snd r:embed="${soundRel}" name="${esc(s.trSound!.name)}"/></p:stSnd></p:sndAc>` : '';
  const base = s.transition && TRANSITIONS.has(s.transition) ? s.transition : null;
  const p14 = s.transition && P14.has(s.transition) ? s.transition : null;
  const p15 = s.transition === 'prstTrans' && !!s.trArgs?.prst;
  if (!base && !p14 && !p15 && !sound && s.advTm == null && s.advClick !== false) return '';
  const adv = `${s.advClick === false ? ' advClick="0"' : ''}${s.advTm != null ? ` advTm="${Math.round(s.advTm)}"` : ''}`;
  const spd = s.trSpd ? ` spd="${esc(s.trSpd)}"` : base || p14 || p15 ? ' spd="med"' : '';
  const args = Object.entries(s.trArgs ?? {}).map(([k, v]) => ` ${esc(k)}="${esc(v)}"`).join('');
  const dur = s.trDur != null ? ` p14:dur="${Math.round(s.trDur)}"` : '';
  // «Трансформация» — p159 (PowerPoint 2016+), prstTrans — p15 (2013+), остальные новые — p14 (2010+); обычный переход
  // с точной длительностью тоже требует p14. Запасной вариант для старых программ: тот же обычный или выцветание.
  if (p14 || p15 || (base && dur)) {
    const ns = p14 === 'morph' ? 'p159' : p15 ? 'p15' : p14 ? 'p14' : null;
    const URI: Record<string, string> = { p14: 'http://schemas.microsoft.com/office/powerpoint/2010/main', p15: 'http://schemas.microsoft.com/office/powerpoint/2012/main', p159: 'http://schemas.microsoft.com/office/powerpoint/2015/09/main' };
    const xmlns = [...new Set([ns ?? 'p14', 'p14'])].map((n) => `xmlns:${n}="${URI[n]}"`).join(' ');
    const inner = `<${ns ?? 'p'}:${s.transition}${args}/>`;
    const fallback = base ? inner : '<p:fade/>';
    return `<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Choice ${xmlns} Requires="${ns ?? 'p14'}"><p:transition${spd}${dur}${adv}>${inner}${sound}</p:transition></mc:Choice><mc:Fallback><p:transition${spd}${adv}>${fallback}${sound}</p:transition></mc:Fallback></mc:AlternateContent>`;
  }
  return base ? `<p:transition${spd}${adv}><p:${base}${args}/>${sound}</p:transition>` : sound ? `<p:transition${adv}>${sound}</p:transition>` : `<p:transition${adv}/>`;
}

const CUST = 100000;
/** Произвольная форма: контуры в долях 0..1 пишутся в системе 100000 × 100000, размер задаёт xfrm. */
function custGeomXml(paths: CustPath[]): string {
  const pt = (x: number, y: number) => `<a:pt x="${Math.round(x * CUST)}" y="${Math.round(y * CUST)}"/>`;
  const body = (p: CustPath) => p.cmds.map((c) => {
    switch (c[0]) {
      case 'M': return `<a:moveTo>${pt(c[1], c[2])}</a:moveTo>`;
      case 'L': return `<a:lnTo>${pt(c[1], c[2])}</a:lnTo>`;
      case 'Q': return `<a:quadBezTo>${pt(c[1], c[2])}${pt(c[3], c[4])}</a:quadBezTo>`;
      case 'C': return `<a:cubicBezTo>${pt(c[1], c[2])}${pt(c[3], c[4])}${pt(c[5], c[6])}</a:cubicBezTo>`;
      default: return '<a:close/>';
    }
  }).join('');
  const list = paths.map((p) => `<a:path w="${CUST}" h="${CUST}"${p.fill ? '' : ' fill="none"'}${p.stroke ? '' : ' stroke="0"'}>${body(p)}</a:path>`).join('');
  return `<a:custGeom><a:avLst/><a:gdLst/><a:ahLst/><a:cxnLst/><a:rect l="0" t="0" r="r" b="b"/><a:pathLst>${list}</a:pathLst></a:custGeom>`;
}

function spXml(o: Obj, ctx: SlideCtx): string {
  const ph = o.ph && PH[o.ph] ? `<p:ph type="${PH[o.ph]}"${o.ph === 'body' || o.ph === 'subTitle' ? ` idx="${ctx.phIdx++}"` : ''}/>` : '';
  const txBox = o.kind === 'text' && !ph ? ' txBox="1"' : '';
  const geom = o.kind === 'text' ? 'rect' : o.geom ?? 'rect';
  const isLine = geom === 'line' || geom.includes('Connector');
  const tag = isLine ? 'p:cxnSp' : 'p:sp';
  const nv = isLine
    ? `<p:nvCxnSpPr><p:cNvPr id="${o.id}" name="${esc(o.name ?? `Линия ${o.id}`)}"/><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr>`
    : `<p:nvSpPr><p:cNvPr id="${o.id}" name="${esc(o.name ?? `Фигура ${o.id}`)}"/><p:cNvSpPr${txBox}/><p:nvPr>${ph}</p:nvPr></p:nvSpPr>`;
  const effect = o.fx ?? (o.shadow ? `<a:effectLst>${shadowXml(o.shdw ?? DEFAULT_SHADOW)}</a:effectLst>` : '');
  const defaultFill = o.kind === 'shape' && o.fill === undefined && !isLine ? '#4472C4' : undefined;
  const defaultLine = o.kind === 'shape' && o.line === undefined ? { color: isLine ? '#4472C4' : '#2F528F', width: 12700 } : undefined;
  const geomXml = o.custom && o.kind !== 'text' ? custGeomXml(o.custom) : `<a:prstGeom prst="${esc(geom)}">${avXml(o)}</a:prstGeom>`;
  const spPr = `<p:spPr>${xfrmXml(o)}${geomXml}${fillXml(o.fill ?? (defaultFill ?? (o.kind === 'text' ? undefined : undefined)), ctx)}${lineXml(o.line ?? defaultLine)}${effect}</p:spPr>`;
  const txt = o.text && !isLine ? txBodyXml(o.text, ctx) : '';
  return `<${tag}>${nv}${spPr}${txt}</${tag}>`;
}

function picXml(o: Obj, ctx: SlideCtx): string {
  const rid = o.media ? ctx.media(o.media) : '';
  const c = o.crop;
  const src = c && c.some((v) => v) ? `<a:srcRect l="${int(c[0] * 100000)}" t="${int(c[1] * 100000)}" r="${int(c[2] * 100000)}" b="${int(c[3] * 100000)}"/>` : '';
  const effect = o.fx ?? (o.shadow ? `<a:effectLst>${shadowXml(o.shdw ?? DEFAULT_SHADOW)}</a:effectLst>` : '');
  return `<p:pic><p:nvPicPr><p:cNvPr id="${o.id}" name="${esc(o.name ?? `Рисунок ${o.id}`)}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>`
    + `<p:blipFill><a:blip r:embed="${rid}">${o.blipFx ?? ''}</a:blip>${src}<a:stretch><a:fillRect/></a:stretch></p:blipFill>`
    + `<p:spPr>${xfrmXml(o)}<a:prstGeom prst="${esc(o.geom ?? 'rect')}">${avXml(o)}</a:prstGeom>${lineXml(o.line)}${effect}</p:spPr></p:pic>`;
}

function cellXml(c: Cell, ctx: SlideCtx): string {
  const a = [c.gridSpan && c.gridSpan > 1 ? `gridSpan="${c.gridSpan}"` : '', c.rowSpan && c.rowSpan > 1 ? `rowSpan="${c.rowSpan}"` : '', c.hMerge ? 'hMerge="1"' : '', c.vMerge ? 'vMerge="1"' : ''].filter(Boolean).join(' ');
  const t = c.text;
  const ins = t.insets ? ` marL="${int(t.insets[0])}" marR="${int(t.insets[2])}" marT="${int(t.insets[1])}" marB="${int(t.insets[3])}"` : '';
  const anchor = t.anchor && t.anchor !== 't' ? ` anchor="${t.anchor}"` : '';
  const extra = Object.entries(c.tcAttrs ?? {}).map(([k, v]) => ` ${k}="${esc(v)}"`).join('');
  return `<a:tc${a ? ` ${a}` : ''}>${txBodyXml(t, ctx, 'a:txBody')}<a:tcPr${ins}${anchor}${extra}>${c.tcXml ?? ''}${fillXml(c.fill, ctx)}</a:tcPr></a:tc>`;
}

function tableXml(o: Obj, ctx: SlideCtx): string {
  const t = o.table!;
  // Стиль «Средний стиль 2 — акцент 1» — тот же, что ENS-Slides показывает для таблиц без своего оформления.
  const pr = `<a:tblPr${(['firstRow', 'bandRow', 'lastRow', 'firstCol', 'lastCol', 'bandCol'] as const).map((f) => (t[f] ? ` ${f}="1"` : '')).join('')}><a:tableStyleId>${esc(t.styleId ?? '{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}')}</a:tableStyleId></a:tblPr>`;
  const grid = `<a:tblGrid>${t.cols.map((w) => `<a:gridCol w="${int(w)}"/>`).join('')}</a:tblGrid>`;
  const rows = t.rows.map((r) => `<a:tr h="${int(r.h)}">${r.cells.map((c) => cellXml(c, ctx)).join('')}</a:tr>`).join('');
  return `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${o.id}" name="${esc(o.name ?? `Таблица ${o.id}`)}"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>`
    + `${xfrmXml(o, 'p:xfrm')}<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl>${pr}${grid}${rows}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;
}

function chartFrameXml(o: Obj, ctx: SlideCtx): string {
  const rid = ctx.chart(o.chart!);
  return `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${o.id}" name="${esc(o.name ?? `Диаграмма ${o.id}`)}"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>`
    + `${xfrmXml(o, 'p:xfrm')}<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="${rid}"/></a:graphicData></a:graphic></p:graphicFrame>`;
}

function objXml(o: Obj, ctx: SlideCtx): string {
  if (o.keep) { o.keep.rels.forEach((k) => ctx.keep(k)); return keptXml(o); }
  switch (o.kind) {
    case 'pic': return o.media ? picXml(o, ctx) : '';
    case 'table': return o.table ? tableXml(o, ctx) : '';
    case 'chart': return o.chart ? chartFrameXml(o, ctx) : '';
    case 'group': {
      const kids = (o.children ?? []).map((c) => objXml(c, ctx)).join('');
      const x = `<a:xfrm${o.rot ? ` rot="${int(o.rot * 60000)}"` : ''}><a:off x="${int(o.x)}" y="${int(o.y)}"/><a:ext cx="${int(o.w)}" cy="${int(o.h)}"/><a:chOff x="${int(o.x)}" y="${int(o.y)}"/><a:chExt cx="${int(o.w)}" cy="${int(o.h)}"/></a:xfrm>`;
      return `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="${o.id}" name="${esc(o.name ?? `Группа ${o.id}`)}"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr>${x}</p:grpSpPr>${kids}</p:grpSp>`;
    }
    case 'other': return spXml({ ...o, kind: 'shape', geom: 'rect', fill: '#F2F2F2', line: { color: '#A6A6A6', width: 9525, dash: 'dash' }, text: { paras: [{ runs: [{ text: o.note ?? 'Объект' }], align: 'ctr' }], anchor: 'ctr', defSize: 14 } }, ctx);
    default: return spXml(o, ctx);
  }
}

// ---------- диаграммы ----------

function chartXml(c: Chart): string {
  const C = 'xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"';
  const cat = `<c:cat><c:strRef><c:f>${SHEET}!$A$2:$A$${c.cats.length + 1}</c:f><c:strCache><c:ptCount val="${c.cats.length}"/>${c.cats.map((v, i) => `<c:pt idx="${i}"><c:v>${esc(v)}</c:v></c:pt>`).join('')}</c:strCache></c:strRef></c:cat>`;
  const ser = c.series.map((s, i) => `<c:ser><c:idx val="${i}"/><c:order val="${i}"/><c:tx><c:strRef><c:f>${SHEET}!$${colName(i + 1)}$1</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>${esc(s.name)}</c:v></c:pt></c:strCache></c:strRef></c:tx>`
    + (s.color ? `<c:spPr><a:solidFill>${clr(s.color)}</a:solidFill></c:spPr>` : '')
    + (c.kind === 'line' ? '<c:marker><c:symbol val="circle"/><c:size val="5"/></c:marker>' : '')
    + (c.kind === 'pie' || c.kind === 'doughnut' ? '<c:explosion val="0"/>' : '')
    + (s.points ?? []).map((pc, k) => (pc ? `<c:dPt><c:idx val="${k}"/><c:bubble3D val="0"/><c:spPr><a:solidFill>${clr(pc)}</a:solidFill><a:ln w="3175"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:ln></c:spPr></c:dPt>` : '')).join('')
    + `${cat}<c:val><c:numRef><c:f>${SHEET}!$${colName(i + 1)}$2:$${colName(i + 1)}$${c.cats.length + 1}</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="${s.values.length}"/>${s.values.map((v, k) => `<c:pt idx="${k}"><c:v>${v}</c:v></c:pt>`).join('')}</c:numCache></c:numRef></c:val>`
    + (c.kind === 'line' ? '<c:smooth val="0"/>' : '') + '</c:ser>').join('');
  const labels = `<c:dLbls><c:showLegendKey val="0"/><c:showVal val="${c.labels ? 1 : 0}"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="0"/><c:showBubbleSize val="0"/>${c.kind === 'pie' || c.kind === 'doughnut' ? '<c:showLeaderLines val="1"/>' : ''}</c:dLbls>`;
  const axes = '<c:axId val="111111111"/><c:axId val="222222222"/>';
  let plot: string;
  if (c.kind === 'pie') plot = `<c:pieChart><c:varyColors val="1"/>${ser}${labels}<c:firstSliceAng val="0"/></c:pieChart>`;
  else if (c.kind === 'doughnut') plot = `<c:doughnutChart><c:varyColors val="1"/>${ser}${labels}<c:firstSliceAng val="0"/><c:holeSize val="${Math.round(c.hole ?? 50)}"/></c:doughnutChart>`;
  else if (c.kind === 'line') plot = `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${ser}${labels}<c:marker val="1"/>${axes}</c:lineChart>`;
  else plot = `<c:barChart><c:barDir val="${c.kind === 'bar' ? 'bar' : 'col'}"/><c:grouping val="clustered"/><c:varyColors val="0"/>${ser}${labels}<c:gapWidth val="219"/><c:overlap val="-27"/>${axes}</c:barChart>`;
  const axXml = c.kind === 'pie' || c.kind === 'doughnut' ? '' :
    `<c:catAx><c:axId val="111111111"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="${c.kind === 'bar' ? 'l' : 'b'}"/><c:numFmt formatCode="General" sourceLinked="1"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:crossAx val="222222222"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/></c:catAx>`
    + `<c:valAx><c:axId val="222222222"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="${c.kind === 'bar' ? 'b' : 'l'}"/><c:majorGridlines/><c:numFmt formatCode="General" sourceLinked="1"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:crossAx val="111111111"/><c:crosses val="autoZero"/><c:crossBetween val="between"/></c:valAx>`;
  const title = c.title ? `<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="ru-RU"/><a:t>${esc(c.title)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title><c:autoTitleDeleted val="0"/>` : '<c:autoTitleDeleted val="1"/>';
  const legend = c.legend === false ? '' : '<c:legend><c:legendPos val="b"/><c:overlay val="0"/></c:legend>';
  const layout = c.plot ? `<c:layout><c:manualLayout><c:layoutTarget val="inner"/><c:xMode val="edge"/><c:yMode val="edge"/><c:x val="${c.plot[0]}"/><c:y val="${c.plot[1]}"/><c:w val="${c.plot[2]}"/><c:h val="${c.plot[3]}"/></c:manualLayout></c:layout>` : '<c:layout/>';
  const space = c.bg === null || c.bg === undefined ? '<c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr>' : `<c:spPr><a:solidFill>${clr(c.bg)}</a:solidFill><a:ln><a:noFill/></a:ln></c:spPr>`;
  return `${XML}<c:chartSpace ${C} ${NS_A} ${NS_R}><c:roundedCorners val="0"/><c:chart>${title}<c:plotArea>${layout}${plot}${axXml}</c:plotArea>${legend}<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart>${space}<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="1200"/></a:pPr><a:endParaRPr lang="ru-RU"/></a:p></c:txPr><c:externalData r:id="rId1"><c:autoUpdate val="0"/></c:externalData></c:chartSpace>`;
}

// ---------- анимации и переходы ----------

const TRANSITIONS = new Set(['fade', 'push', 'wipe', 'cut', 'cover', 'pull', 'split', 'zoom', 'dissolve', 'randomBar', 'blinds', 'checker', 'circle', 'diamond', 'plus', 'wedge', 'wheel', 'strips', 'newsflash', 'random', 'comb']);

function timingXml(slide: Slide, sound: (s: Sound) => string): string {
  if (!slide.steps?.length && !slide.timingExtra?.seqs.length) return '';
  // Исходные анимации пишем как были, если все объекты, на которые они ссылаются, на месте (иначе PowerPoint «восстанавливает» файл).
  // Ссылки на части пакета (звук) в исходном XML указывают на прежний файл: такие анимации пишем заново.
  if (slide.timingRaw && !/\br:(embed|link|id)=/.test(slide.timingRaw)) {
    const have = new Set<number>();
    const w = (list: Obj[]) => list.forEach((o) => { have.add(o.id); if (o.children) w(o.children); });
    w(slide.objs);
    const used = [...slide.timingRaw.matchAll(/spid="(\d+)"/g)].map((m) => +m[1]);
    if (used.every((id) => have.has(id))) return slide.timingRaw;
  }
  const ids = new Set<number>();
  const walk = (list: Obj[]) => list.forEach((o) => { ids.add(o.id); if (o.children) walk(o.children); });
  walk(slide.objs);
  // Шаги без эффектов (старые копии для восстановления): простое появление и исчезновение по спискам show и hide.
  const steps = (slide.steps ?? []).map((st): Step => st.fx?.length ? st : {
    ...st,
    fx: [...st.show.map((id, i): AnimEffect => ({ id, cls: 'entr', preset: 1, sub: 0, start: i === 0 ? 'click' : 'with', delay: 0, dur: 0 })), ...st.hide.map((id, i): AnimEffect => ({ id, cls: 'exit', preset: 1, sub: 0, start: !st.show.length && i === 0 ? 'click' : 'with', delay: 0, dur: 0 }))],
  });
  return timingFromSteps(steps, ids, slide.timingExtra, sound);
}

// ---------- части пакета ----------

interface SlideCtx {
  rel: (type: string, target: string, external?: boolean) => string;
  media: (key: string) => string;
  sound: (key: string) => string;
  keep: (k: Keep) => void;
  chart: (c: Chart) => string;
  phIdx: number;
}

const THEME = `${XML}<a:theme ${NS_A} name="Office"><a:themeElements><a:clrScheme name="Office"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="44546A"/></a:dk2><a:lt2><a:srgbClr val="E7E6E6"/></a:lt2><a:accent1><a:srgbClr val="4472C4"/></a:accent1><a:accent2><a:srgbClr val="ED7D31"/></a:accent2><a:accent3><a:srgbClr val="A5A5A5"/></a:accent3><a:accent4><a:srgbClr val="FFC000"/></a:accent4><a:accent5><a:srgbClr val="5B9BD5"/></a:accent5><a:accent6><a:srgbClr val="70AD47"/></a:accent6><a:hlink><a:srgbClr val="0563C1"/></a:hlink><a:folHlink><a:srgbClr val="954F72"/></a:folHlink></a:clrScheme>`
  + '<a:fontScheme name="Office"><a:majorFont><a:latin typeface="Calibri Light"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme>'
  + '<a:fmtScheme name="Office"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"><a:tint val="50000"/></a:schemeClr></a:solidFill><a:solidFill><a:schemeClr val="phClr"><a:shade val="80000"/></a:schemeClr></a:solidFill></a:fillStyleLst>'
  + '<a:lnStyleLst><a:ln w="6350"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="12700"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst>'
  + '<a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>'
  + '<a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"><a:tint val="95000"/></a:schemeClr></a:solidFill><a:solidFill><a:schemeClr val="phClr"><a:shade val="90000"/></a:schemeClr></a:solidFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>';

const GRP = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';
const CLRMAP = 'bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"';
const lvls = (sizes: number[], bullet: boolean) => sizes.map((sz, i) => `<a:lvl${i + 1}pPr marL="${bullet ? 228600 + i * 457200 : 0}" indent="${bullet ? -228600 : 0}" algn="l" defTabSz="914400" rtl="0" eaLnBrk="1" latinLnBrk="0" hangingPunct="1"><a:lnSpc><a:spcPct val="90000"/></a:lnSpc><a:spcBef><a:spcPts val="${bullet ? 1000 : 0}"/></a:spcBef>${bullet ? '<a:buFont typeface="Arial"/><a:buChar char="•"/>' : '<a:buNone/>'}<a:defRPr sz="${sz}" kern="1200"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/><a:ea typeface="+mn-ea"/><a:cs typeface="+mn-cs"/></a:defRPr></a:lvl${i + 1}pPr>`).join('');

function masterXml(w: number, h: number): string {
  const title = `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Заголовок"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="${int(w * 0.06875)}" y="${int(h * 0.0532)}"/><a:ext cx="${int(w * 0.8625)}" cy="${int(h * 0.1933)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr vert="horz" lIns="91440" tIns="45720" rIns="91440" bIns="45720" rtlCol="0" anchor="ctr"><a:normAutofit/></a:bodyPr><a:lstStyle/><a:p><a:r><a:rPr lang="ru-RU"/><a:t>Заголовок слайда</a:t></a:r></a:p></p:txBody></p:sp>`;
  const body = `<p:sp><p:nvSpPr><p:cNvPr id="3" name="Текст"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="${int(w * 0.06875)}" y="${int(h * 0.2662)}"/><a:ext cx="${int(w * 0.8625)}" cy="${int(h * 0.6345)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr vert="horz" lIns="91440" tIns="45720" rIns="91440" bIns="45720" rtlCol="0"><a:normAutofit/></a:bodyPr><a:lstStyle/><a:p><a:pPr lvl="0"/><a:r><a:rPr lang="ru-RU"/><a:t>Текст слайда</a:t></a:r></a:p></p:txBody></p:sp>`;
  const tx = `<p:txStyles><p:titleStyle><a:lvl1pPr algn="l" defTabSz="914400" rtl="0" eaLnBrk="1" latinLnBrk="0" hangingPunct="1"><a:lnSpc><a:spcPct val="90000"/></a:lnSpc><a:spcBef><a:spcPct val="0"/></a:spcBef><a:buNone/><a:defRPr sz="4400" kern="1200"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mj-lt"/><a:ea typeface="+mj-ea"/><a:cs typeface="+mj-cs"/></a:defRPr></a:lvl1pPr></p:titleStyle>`
    + `<p:bodyStyle>${lvls([2800, 2400, 2000, 1800, 1800], true)}</p:bodyStyle><p:otherStyle>${lvls([1800, 1800, 1800, 1800, 1800], false)}</p:otherStyle></p:txStyles>`;
  return `${XML}<p:sldMaster ${NS_A} ${NS_R} ${NS_P}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree>${GRP}${title}${body}</p:spTree></p:cSld><p:clrMap ${CLRMAP}/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>${tx}</p:sldMaster>`;
}

const LAYOUT = `${XML}<p:sldLayout ${NS_A} ${NS_R} ${NS_P} type="blank" preserve="1"><p:cSld name="Пустой слайд"><p:spTree>${GRP}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`;

function notesMasterXml(): string {
  return `${XML}<p:notesMaster ${NS_A} ${NS_R} ${NS_P}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree>${GRP}`
    + '<p:sp><p:nvSpPr><p:cNvPr id="2" name="Изображение слайда"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg" idx="2"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="685800" y="1143000"/><a:ext cx="5486400" cy="3086100"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/><a:ln w="12700"><a:solidFill><a:prstClr val="black"/></a:solidFill></a:ln></p:spPr></p:sp>'
    + '<p:sp><p:nvSpPr><p:cNvPr id="3" name="Заметки"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" sz="quarter" idx="3"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="685800" y="4400550"/><a:ext cx="5486400" cy="3600450"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="ru-RU"/></a:p></p:txBody></p:sp>'
    + `</p:spTree></p:cSld><p:clrMap ${CLRMAP}/><p:notesStyle>${lvls([1200, 1200, 1200, 1200, 1200], false)}</p:notesStyle></p:notesMaster>`;
}

function notesSlideXml(text: string): string {
  const paras = text.split('\n').map((l) => `<a:p><a:r><a:rPr lang="ru-RU" dirty="0"/><a:t>${esc(l)}</a:t></a:r></a:p>`).join('');
  return `${XML}<p:notes ${NS_A} ${NS_R} ${NS_P}><p:cSld><p:spTree>${GRP}`
    + '<p:sp><p:nvSpPr><p:cNvPr id="2" name="Изображение слайда"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp>'
    + `<p:sp><p:nvSpPr><p:cNvPr id="3" name="Заметки"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>${paras}</p:txBody></p:sp>`
    + `</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>`;
}

const relsXml = (list: { id: string; type: string; target: string; external?: boolean }[]) =>
  `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map((r) => `<Relationship Id="${r.id}" Type="${r.type.startsWith('http') ? r.type : `${RT}/${r.type}`}" Target="${esc(r.target)}"${r.external ? ' TargetMode="External"' : ''}/>`).join('')}</Relationships>`;

function dataUrlBytes(url: string): { bytes: Uint8Array; ext: string } {
  const m = /^data:([^;,]+)(;base64)?,(.*)$/s.exec(url);
  if (!m) return { bytes: new Uint8Array(), ext: 'bin' };
  const mime = m[1];
  const ext = ({ 'image/png': 'png', 'image/jpeg': 'jpeg', 'image/gif': 'gif', 'image/bmp': 'bmp', 'image/svg+xml': 'svg', 'image/webp': 'webp', 'image/tiff': 'tiff', 'image/emf': 'emf', 'image/wmf': 'wmf' } as Record<string, string>)[mime] ?? 'bin';
  if (!m[2]) return { bytes: strToU8(decodeURIComponent(m[3])), ext };
  const bin = atob(m[3]);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return { bytes: out, ext };
}

export function exportPptx(pres: Pres): Uint8Array {
  const files: Record<string, Uint8Array> = {};
  const put = (p: string, s: string) => { files[p] = strToU8(s); };
  const ct: string[] = [];
  const mediaParts = new Map<string, string>();
  const exts = new Set<string>();
  let charts = 0;
  const kept = new Set<string>();
  /** Записать сохраняемую часть и всё, на что она ссылается. */
  const keepPart = (name: string): void => {
    const p = pres.parts?.[name];
    if (!p || kept.has(name)) return;
    kept.add(name);
    files[name] = Uint8Array.from(atob(p.data), (c) => c.charCodeAt(0));
    ct.push(`<Override PartName="/${esc(name)}" ContentType="${esc(p.type)}"/>`);
    if (!p.rels?.length) return;
    const at = name.lastIndexOf('/');
    put(`${name.slice(0, at)}/_rels/${name.slice(at + 1)}.rels`, relsXml(p.rels.map((r) => ({ id: r.id, type: r.type, target: r.url ?? `/${r.part}`, external: !!r.url }))));
    p.rels.forEach((r) => r.part && keepPart(r.part));
  };

  pres.slides.forEach((slide, i) => {
    const n = i + 1;
    const rels: { id: string; type: string; target: string; external?: boolean }[] = [{ id: 'rId1', type: 'slideLayout', target: '../slideLayouts/slideLayout1.xml' }];
    const rel = (type: string, target: string, external = false) => {
      const found = rels.find((r) => r.type === type && r.target === target);
      if (found) return found.id;
      const id = `rId${rels.length + 1}`;
      rels.push({ id, type, target, external });
      return id;
    };
    const ctx: SlideCtx = {
      rel,
      media: (key) => {
        let part = mediaParts.get(key);
        if (!part) {
          const { bytes, ext } = dataUrlBytes(pres.media[key] ?? '');
          part = `image${mediaParts.size + 1}.${ext}`;
          files[`ppt/media/${part}`] = bytes;
          exts.add(ext);
          mediaParts.set(key, part);
        }
        return rel('image', `../media/${part}`);
      },
      sound: (key) => {
        let part = mediaParts.get(key);
        if (!part) {
          part = `audio${mediaParts.size + 1}.wav`;
          files[`ppt/media/${part}`] = dataUrlBytes(pres.media[key]).bytes;
          exts.add('wav');
          mediaParts.set(key, part);
        }
        return rel('audio', `../media/${part}`);
      },
      keep: (k) => {
        if (k.part) keepPart(k.part);
        if (!rels.some((r) => r.id === k.id)) rels.push({ id: k.id, type: k.type, target: k.url ?? `/${k.part}`, external: !!k.url });
      },
      chart: (c) => {
        charts++;
        // Нетронутая диаграмма из файла — как была; иначе своя разметка и новая книга с данными.
        const same = c.src && c.src.sig === chartSig(c) ? c.src : undefined;
        const book = same ? (same.wb ? dataUrlBytes(pres.media[same.wb] ?? '').bytes : undefined) : buildWorkbook(c);
        put(`ppt/charts/chart${charts}.xml`, same ? same.xml : patchChartXml(c) ?? chartXml(c));
        if (book) {
          files[`ppt/embeddings/Microsoft_Excel_Worksheet${charts}.xlsx`] = book;
          put(`ppt/charts/_rels/chart${charts}.xml.rels`, relsXml([{ id: 'rId1', type: 'package', target: `../embeddings/Microsoft_Excel_Worksheet${charts}.xlsx` }]));
          exts.add('xlsx');
        }
        ct.push(`<Override PartName="/ppt/charts/chart${charts}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>`);
        return rel('chart', `../charts/chart${charts}.xml`);
      },
      phIdx: 1,
    };
    const body = slide.objs.map((o) => objXml(o, ctx)).join('');
    const bg = slide.bg ? `<p:bg><p:bgPr>${fillXml(slide.bg, ctx)}<a:effectLst/></p:bgPr></p:bg>` : '';
    const tr = transitionXml(slide, slide.trSound && pres.media[slide.trSound.media] ? ctx.sound(slide.trSound.media) : '');
    if (slide.notes) {
      rel('notesSlide', `../notesSlides/notesSlide${n}.xml`);
      put(`ppt/notesSlides/notesSlide${n}.xml`, notesSlideXml(slide.notes));
      put(`ppt/notesSlides/_rels/notesSlide${n}.xml.rels`, relsXml([{ id: 'rId1', type: 'notesMaster', target: '../notesMasters/notesMaster1.xml' }, { id: 'rId2', type: 'slide', target: `../slides/slide${n}.xml` }]));
      ct.push(`<Override PartName="/ppt/notesSlides/notesSlide${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml"/>`);
    }
    put(`ppt/slides/slide${n}.xml`, `${XML}<p:sld ${NS_A} ${NS_R} ${NS_P}><p:cSld>${bg}<p:spTree>${GRP}${body}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>${tr}${timingXml(slide, (s) => (pres.media[s.media] ? ctx.sound(s.media) : ''))}</p:sld>`);
    put(`ppt/slides/_rels/slide${n}.xml.rels`, relsXml(rels));
    ct.push(`<Override PartName="/ppt/slides/slide${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`);
  });

  if (pres.tableStyles) {
    put('ppt/tableStyles.xml', pres.tableStyles);
    ct.push('<Override PartName="/ppt/tableStyles.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.tableStyles+xml"/>');
  }
  const n = pres.slides.length;
  const presRels = [{ id: 'rId1', type: 'slideMaster', target: 'slideMasters/slideMaster1.xml' }, { id: 'rId2', type: 'theme', target: 'theme/theme1.xml' }, { id: 'rId3', type: 'notesMaster', target: 'notesMasters/notesMaster1.xml' }];
  if (pres.tableStyles) presRels.push({ id: 'rId4', type: 'tableStyles', target: 'tableStyles.xml' });
  pres.slides.forEach((_, i) => presRels.push({ id: `rId${i + 10}`, type: 'slide', target: `slides/slide${i + 1}.xml` }));
  put('ppt/presentation.xml', `${XML}<p:presentation ${NS_A} ${NS_R} ${NS_P} saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:notesMasterIdLst><p:notesMasterId r:id="rId3"/></p:notesMasterIdLst>`
    + `<p:sldIdLst>${pres.slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 10}"/>`).join('')}</p:sldIdLst><p:sldSz cx="${int(pres.w)}" cy="${int(pres.h)}"/><p:notesSz cx="6858000" cy="9144000"/><p:defaultTextStyle><a:defPPr><a:defRPr lang="ru-RU"/></a:defPPr></p:defaultTextStyle></p:presentation>`);
  put('ppt/_rels/presentation.xml.rels', relsXml(presRels));
  put('ppt/slideMasters/slideMaster1.xml', masterXml(pres.w, pres.h));
  put('ppt/slideMasters/_rels/slideMaster1.xml.rels', relsXml([{ id: 'rId1', type: 'slideLayout', target: '../slideLayouts/slideLayout1.xml' }, { id: 'rId2', type: 'theme', target: '../theme/theme1.xml' }]));
  put('ppt/slideLayouts/slideLayout1.xml', LAYOUT);
  put('ppt/slideLayouts/_rels/slideLayout1.xml.rels', relsXml([{ id: 'rId1', type: 'slideMaster', target: '../slideMasters/slideMaster1.xml' }]));
  // Акценты и ссылки — из темы открытого файла: на них опираются стили таблиц и диаграммы.
  const theme = Object.entries(pres.themeColors ?? {}).reduce((x, [name, c]) => (/^(accent[1-6]|dk2|lt2|hlink|folHlink)$/.test(name) ? x.replace(new RegExp(`<a:${name}>.*?</a:${name}>`), `<a:${name}><a:srgbClr val="${c.slice(1, 7)}"/></a:${name}>`) : x), THEME);
  put('ppt/theme/theme1.xml', theme);
  put('ppt/theme/theme2.xml', theme);
  put('ppt/notesMasters/notesMaster1.xml', notesMasterXml());
  put('ppt/notesMasters/_rels/notesMaster1.xml.rels', relsXml([{ id: 'rId1', type: 'theme', target: '../theme/theme2.xml' }]));
  const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  put('docProps/core.xml', `${XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${esc(pres.meta.title)}</dc:title><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>`);
  put('docProps/app.xml', `${XML}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>ENS-Slides</Application><Slides>${n}</Slides><PresentationFormat>Широкоэкранный</PresentationFormat></Properties>`);
  put('_rels/.rels', relsXml([{ id: 'rId1', type: 'officeDocument', target: 'ppt/presentation.xml' }, { id: 'rId2', type: 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties', target: 'docProps/core.xml' }, { id: 'rId3', type: 'extended-properties', target: 'docProps/app.xml' }]));
  const MIME: Record<string, string> = { png: 'image/png', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', svg: 'image/svg+xml', webp: 'image/webp', tiff: 'image/tiff', emf: 'image/x-emf', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', wmf: 'image/x-wmf', wav: 'audio/wav', bin: 'application/octet-stream' };
  put('[Content_Types].xml', `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>`
    + [...exts].map((e) => `<Default Extension="${e}" ContentType="${MIME[e] ?? 'application/octet-stream'}"/>`).join('')
    + '<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>'
    + '<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>'
    + '<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>'
    + '<Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>'
    + '<Override PartName="/ppt/theme/theme2.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>'
    + '<Override PartName="/ppt/notesMasters/notesMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesMaster+xml"/>'
    + '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>'
    + '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>'
    + ct.join('') + '</Types>');
  return zipSync(files, { level: 6 });
}

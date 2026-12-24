// SPDX-License-Identifier: AGPL-3.0-or-later
// Запись анимаций слайда (`p:timing`) из эффектов модели в форме, которую пишет PowerPoint: щелчок → группа «после предыдущего» →
// эффект с пресетом (presetID, presetClass, presetSubtype). Поддержаны пресеты anim-edit.ts; остальные эффекты пишутся простым
// появлением или исчезновением. Читает это же `readSteps` (pptx-read.ts): круг «записать, прочитать» без потерь.

import { extraBody, extraFx } from './anim-fx';
import { fxLength, type AnimEffect, type Sound, type Step } from './model';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Атрибут внутри открывающего тега (заменить или добавить). */
const attr = (tag: string, name: string, value: string): string =>
  new RegExp(` ${name}="[^"]*"`).test(tag) ? tag.replace(new RegExp(` ${name}="[^"]*"`), ` ${name}="${value}"`) : tag.replace(/\/?>$/, (end) => ` ${name}="${value}"${end}`);

/** Настройки эффекта — атрибуты его p:cTn; пустое значение убирает атрибут. */
const settings = (fx: AnimEffect): [string, string][] => [
  ['accel', fx.accel ? String(Math.round(fx.accel * 100000)) : ''],
  ['decel', fx.decel ? String(Math.round(fx.decel * 100000)) : ''],
  ['autoRev', fx.autoRev ? '1' : ''],
  ['repeatCount', !fx.repeat ? '' : fx.repeat < 0 ? 'indefinite' : String(Math.round(fx.repeat * 1000))],
  ['fill', fx.rewind ? 'remove' : 'hold'],
];
const withSettings = (tag: string, fx: AnimEffect): string =>
  settings(fx).reduce((t, [n, v]) => (v ? attr(t, n, v) : t.replace(new RegExp(` ${n}="[^"]*"`), '')), tag);

/** Эффект из файла годится, пока его вид, сторона и путь не меняли (длительность, запуск и задержку подставляем). */
export const rawFits = (fx: AnimEffect): boolean =>
  !!fx.raw && fx.raw.cls === fx.cls && fx.raw.preset === fx.preset && fx.raw.sub === fx.sub && fx.raw.path === fx.path && fx.raw.para === fx.para && fx.raw.iterate === fx.iterate?.type && fx.raw.color === fx.color;

/** Исходный p:cTn эффекта с новыми номерами, объектом, запуском, задержкой и (пропорционально) длительностью. */
function fromRaw(fx: AnimEffect, node: string, delay: number, nid: () => number): string {
  const { xml, dur } = fx.raw!;
  const k = dur > 1 && fx.dur > 1 && fx.dur !== dur ? fx.dur / dur : 1;
  let own = true, ownCond = true;
  const out = xml.replace(/<(?:[\w-]+:)?(cTn|cond|spTgt)\b[^>]*>/g, (tag, name: string) => {
    if (name === 'spTgt') return attr(tag, 'spid', String(fx.id));
    if (name === 'cond') {
      if (ownCond) { ownCond = false; return attr(tag, 'delay', String(Math.round(delay))); }
      return k === 1 ? tag : tag.replace(/ delay="(\d+)"/, (_, v) => ` delay="${Math.round(+v * k)}"`);
    }
    let t = attr(tag, 'id', String(nid()));
    if (own) { own = false; return withSettings(attr(t, 'nodeType', node), fx); }
    if (k !== 1) t = t.replace(/ dur="(\d+)"/, (m, v) => (+v > 1 ? ` dur="${Math.round(+v * k)}"` : m));
    return t;
  });
  return `<p:par>${out}</p:par>`;
}

export function timingFromSteps(steps: Step[], have: Set<number>, extra?: { seqs: string[]; bld: string[] }, soundRel?: (s: Sound) => string): string {
  let id = 2;
  const nid = () => ++id;
  /** Абзац текущего эффекта: цель поведения — он, а не вся фигура. */
  let para: number | undefined;
  const tgt = (spid: number) => `<p:tgtEl><p:spTgt spid="${spid}"${para == null ? '/>' : `><p:txEl><p:pRg st="${para}" end="${para}"/></p:txEl></p:spTgt>`}</p:tgtEl>`;
  const setVis = (spid: number, vis: 'visible' | 'hidden', delay = 0) =>
    `<p:set><p:cBhvr><p:cTn id="${nid()}" dur="1" fill="hold"><p:stCondLst><p:cond delay="${delay}"/></p:stCondLst></p:cTn>${tgt(spid)}<p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst></p:cBhvr><p:to><p:strVal val="${vis}"/></p:to></p:set>`;
  const filter = (spid: number, dur: number, f: string, trans: 'in' | 'out') =>
    `<p:animEffect transition="${trans}" filter="${f}"><p:cBhvr><p:cTn id="${nid()}" dur="${dur}"/>${tgt(spid)}</p:cBhvr></p:animEffect>`;
  const anim = (spid: number, dur: number, attr: string, from: string, to: string) =>
    `<p:anim calcmode="lin" valueType="num"><p:cBhvr additive="base"><p:cTn id="${nid()}" dur="${dur}" fill="hold"/>${tgt(spid)}<p:attrNameLst><p:attrName>${attr}</p:attrName></p:attrNameLst></p:cBhvr><p:tavLst><p:tav tm="0"><p:val><p:strVal val="${from}"/></p:val></p:tav><p:tav tm="100000"><p:val><p:strVal val="${to}"/></p:val></p:tav></p:tavLst></p:anim>`;
  const wipe = (sub: number) => (sub & 1 ? 'wipe(up)' : sub & 2 ? 'wipe(right)' : sub & 4 ? 'wipe(down)' : 'wipe(left)');
  /** Начальное смещение вылета: атрибут и выражение PowerPoint. */
  const flyFrom = (sub: number): [string, string, string] =>
    sub & 1 ? ['ppt_y', '0-#ppt_h/2', '#ppt_y'] : sub & 2 ? ['ppt_x', '1+#ppt_w/2', '#ppt_x'] : sub & 8 ? ['ppt_x', '0-#ppt_w/2', '#ppt_x'] : ['ppt_y', '1+#ppt_h/2', '#ppt_y'];

  const body = (fx: AnimEffect): string => {
    para = fx.para;
    const d = Math.max(fx.dur, 1);
    const more = fx.cls === 'entr' || fx.cls === 'exit' ? extraFx(fx.preset) : undefined;
    if (more) {
      const out = fx.cls === 'exit';
      const what = extraBody(more, fx.sub || more.dir || 0, out, d, tgt(fx.id), nid);
      return out ? what + setVis(fx.id, 'hidden', Math.max(fx.dur - 1, 0)) : setVis(fx.id, 'visible') + what;
    }
    if (fx.cls === 'entr') {
      if (fx.preset === 10) return setVis(fx.id, 'visible') + filter(fx.id, d, 'fade', 'in');
      if (fx.preset === 22) return setVis(fx.id, 'visible') + filter(fx.id, d, wipe(fx.sub), 'in');
      if (fx.preset === 2) { const [a, f, t] = flyFrom(fx.sub); return setVis(fx.id, 'visible') + anim(fx.id, d, a, f, t); }
      if (fx.preset === 53) return setVis(fx.id, 'visible') + anim(fx.id, d, 'ppt_w', '0', '#ppt_w') + anim(fx.id, d, 'ppt_h', '0', '#ppt_h') + filter(fx.id, d, 'fade', 'in');
      return setVis(fx.id, 'visible');
    }
    if (fx.cls === 'exit') {
      const hide = setVis(fx.id, 'hidden', Math.max(fx.dur - 1, 0));
      if (fx.preset === 10) return filter(fx.id, d, 'fade', 'out') + hide;
      if (fx.preset === 22) return filter(fx.id, d, wipe(fx.sub), 'out') + hide;
      if (fx.preset === 2) { const [a, f, t] = flyFrom(fx.sub); return anim(fx.id, d, a, t, f) + hide; }
      if (fx.preset === 53) return anim(fx.id, d, 'ppt_w', '#ppt_w', '0') + anim(fx.id, d, 'ppt_h', '#ppt_h', '0') + filter(fx.id, d, 'fade', 'out') + hide;
      return setVis(fx.id, 'hidden');
    }
    if (fx.cls === 'emph') {
      const scale = (by: number, dur: number, rev: boolean) => `<p:animScale><p:cBhvr><p:cTn id="${nid()}" dur="${dur}"${rev ? ' autoRev="1"' : ''} fill="hold"/>${tgt(fx.id)}</p:cBhvr><p:by x="${by}" y="${by}"/></p:animScale>`;
      if (fx.preset === 8) return `<p:animRot by="21600000"><p:cBhvr><p:cTn id="${nid()}" dur="${d}" fill="hold"/>${tgt(fx.id)}<p:attrNameLst><p:attrName>r</p:attrName></p:attrNameLst></p:cBhvr></p:animRot>`;
      if (fx.preset === 6) return scale(150000, d, false);
      if (fx.preset === 32) {
        const step = Math.max(Math.round(d / 5), 1);
        return [480000, -960000, 840000, -600000, 240000].map((by, i) => `<p:animRot by="${by}"><p:cBhvr><p:cTn id="${nid()}" dur="${step}" fill="hold"><p:stCondLst><p:cond delay="${step * i}"/></p:stCondLst></p:cTn>${tgt(fx.id)}<p:attrNameLst><p:attrName>r</p:attrName></p:attrNameLst></p:cBhvr></p:animRot>`).join('');
      }
      if (fx.preset === 9) return `<p:set><p:cBhvr rctx="PPT"><p:cTn id="${nid()}" dur="${d}" fill="hold"/>${tgt(fx.id)}<p:attrNameLst><p:attrName>style.opacity</p:attrName></p:attrNameLst></p:cBhvr><p:to><p:strVal val="0.5"/></p:to></p:set><p:animEffect filter="image" prLst="opacity: 0.5"><p:cBhvr rctx="IE"><p:cTn id="${nid()}" dur="${d}"/>${tgt(fx.id)}</p:cBhvr></p:animEffect>`;
      const names = (a: string) => `<p:attrNameLst><p:attrName>${a}</p:attrName></p:attrNameLst>`;
      const set = (a: string, v: string) => `<p:set><p:cBhvr><p:cTn id="${nid()}" dur="${d}" fill="hold"/>${tgt(fx.id)}${names(a)}</p:cBhvr><p:to><p:strVal val="${v}"/></p:to></p:set>`;
      const paint = (a: string, dur: number, rev = false) => `<p:animClr clrSpc="rgb" dir="cw"><p:cBhvr><p:cTn id="${nid()}" dur="${dur}"${rev ? ' autoRev="1"' : ''} fill="hold"/>${tgt(fx.id)}${names(a)}</p:cBhvr><p:to><a:srgbClr val="${(fx.color ?? '#F28C28').slice(1, 7).toUpperCase()}"/></p:to></p:animClr>`;
      if (fx.preset === 1) return paint('fillcolor', d) + set('fill.type', 'solid') + set('fill.on', 'true');
      if (fx.preset === 3) return paint('style.color', d);
      if (fx.preset === 7) return paint('stroke.color', d) + set('stroke.on', 'true');
      if (fx.preset === 27) return paint('fillcolor', Math.max(Math.round(d / 2), 1), true) + set('fill.type', 'solid') + set('fill.on', 'true');
      // Затемнение, осветление, обесцвечивание, дополнительный цвет: сдвиг цвета в пространстве HSL.
      const hsl: Record<number, [number, number, number]> = { 24: [0, 0, -12549], 30: [0, 0, 12549], 25: [0, -70588, 0], 21: [10800000, 0, 0] };
      if (hsl[fx.preset]) { const [h, s, l] = hsl[fx.preset]; return `<p:animClr clrSpc="hsl" dir="cw"><p:cBhvr><p:cTn id="${nid()}" dur="${d}" fill="hold"/>${tgt(fx.id)}${names('fillcolor')}</p:cBhvr><p:by><p:hsl h="${h}" s="${s}" l="${l}"/></p:by></p:animClr>` + set('fill.type', 'solid'); }
      return scale(110000, Math.max(Math.round(d / 2), 1), true);
    }
    return `<p:animMotion origin="layout" path="${esc(fx.path ?? 'M 0 0 L 0.25 0 E')}" pathEditMode="relative" ptsTypes="AA"><p:cBhvr><p:cTn id="${nid()}" dur="${d}" fill="hold"/>${tgt(fx.id)}<p:attrNameLst><p:attrName>ppt_x</p:attrName><p:attrName>ppt_y</p:attrName></p:attrNameLst></p:cBhvr></p:animMotion>`;
  };

  /** Звук эффекта — в p:subTnLst его p:cTn, как пишет PowerPoint. */
  const withSound = (xml: string, fx: AnimEffect): string => {
    const rel = fx.sound && soundRel?.(fx.sound);
    if (!rel) return xml;
    const own = /<(?:[\w-]+:)?cTn\b[^>]*?\bid="(\d+)"/.exec(xml)?.[1];
    const cTn = nid();
    const sub = `<p:subTnLst><p:audio><p:cMediaNode vol="${Math.round((fx.sound!.vol ?? 0.8) * 100000)}"><p:cTn id="${cTn}" display="0" masterRel="sameClick"><p:stCondLst><p:cond evt="begin" delay="0"><p:tn val="${own}"/></p:cond></p:stCondLst><p:endCondLst><p:cond evt="onStopAudio" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:endCondLst></p:cTn><p:tgtEl><p:sndTgt r:embed="${rel}" name="${esc(fx.sound!.name)}"/></p:tgtEl></p:cMediaNode></p:audio></p:subTnLst>`;
    const at = xml.lastIndexOf('</', xml.lastIndexOf('</') - 1);
    return xml.slice(0, at) + sub + xml.slice(at);
  };
  const effect = (fx: AnimEffect, node: string, delay: number): string => withSound(plain(fx, node, delay), fx);
  const plain = (fx: AnimEffect, node: string, delay: number): string =>
    rawFits(fx) ? fromRaw(fx, node, delay, nid) : `<p:par><p:cTn id="${nid()}"${fx.para == null ? '' : ' grpId="0"'} presetID="${fx.preset}" presetClass="${fx.cls}" presetSubtype="${fx.cls === 'path' ? 0 : fx.sub}"${settings(fx).map(([n, v]) => (v ? ` ${n}="${v}"` : '')).join('')} nodeType="${node}"><p:stCondLst><p:cond delay="${Math.round(delay)}"/></p:stCondLst>${fx.iterate ? `<p:iterate type="${fx.iterate.type}"><p:tmPct val="${Math.round(fx.iterate.gap * 100000)}"/></p:iterate>` : ''}<p:childTnLst>${body(fx)}</p:childTnLst></p:cTn></p:par>`;

  const stepXml = (st: Step): string => {
    const list = (st.fx ?? []).filter((f) => have.has(f.id));
    if (!list.length) return '';
    // Эффекты шага делятся на группы: «после предыдущего» начинает новую группу с задержкой, равной концу предыдущей.
    const groups: { start: number; items: string[] }[] = [];
    let prevEnd = 0;
    let groupStart = 0;
    list.forEach((fx, i) => {
      const first = i === 0;
      if (first || fx.start === 'after') {
        groupStart = first ? 0 : prevEnd;
        groups.push({ start: groupStart, items: [] });
      }
      const node = first ? (st.auto ? (fx.start === 'with' ? 'withEffect' : 'afterEffect') : 'clickEffect') : fx.start === 'after' ? 'afterEffect' : 'withEffect';
      groups[groups.length - 1].items.push(effect(fx, node, fx.delay - groupStart));
      prevEnd = Math.max(prevEnd, fx.delay + fxLength(fx));
    });
    const outerCond = st.auto ? '<p:cond evt="onBegin" delay="0"><p:tn val="2"/></p:cond>' : '<p:cond delay="indefinite"/>';
    const inner = groups.map((g) => `<p:par><p:cTn id="${nid()}" fill="hold"><p:stCondLst><p:cond delay="${Math.round(g.start)}"/></p:stCondLst><p:childTnLst>${g.items.join('')}</p:childTnLst></p:cTn></p:par>`).join('');
    return `<p:par><p:cTn id="${nid()}" fill="hold"><p:stCondLst>${outerCond}</p:stCondLst><p:childTnLst>${inner}</p:childTnLst></p:cTn></p:par>`;
  };
  const clicks = steps.filter((st) => st.trigger == null).map(stepXml).join('');
  const triggers = [...new Set(steps.flatMap((st) => (st.trigger != null && have.has(st.trigger) ? [st.trigger] : [])))].map((on) => {
    const head = nid();
    const inner = steps.filter((st) => st.trigger === on).map(stepXml).join('');
    if (!inner) return '';
    const click = `<p:cond evt="onClick" delay="0"><p:tgtEl><p:spTgt spid="${on}"/></p:tgtEl></p:cond>`;
    return `<p:seq concurrent="1" nextAc="seek"><p:cTn id="${head}" restart="whenNotActive" fill="hold" evtFilter="cancelBubble" nodeType="interactiveSeq"><p:stCondLst>${click}</p:stCondLst><p:endSync evt="end" delay="0"><p:rtn val="all"/></p:endSync><p:childTnLst>${inner}</p:childTnLst></p:cTn><p:nextCondLst>${click}</p:nextCondLst></p:seq>`;
  }).join('');
  // Триггеры и список сборки — только для объектов, которые остались на слайде.
  const alive = (x: string) => [...x.matchAll(/spid="(\d+)"/g)].every((m) => have.has(+m[1]));
  const seqs = triggers + (extra?.seqs ?? []).filter(alive).map((q) => q.replace(/<(?:[\w-]+:)?cTn\b[^>]*>/g, (tag) => attr(tag, 'id', String(nid())))).join('');
  const used = new Set(steps.flatMap((st) => (st.fx ?? []).filter(rawFits).map((f) => f.id)));
  const bld = (extra?.bld ?? []).filter((x) => alive(x) && [...x.matchAll(/spid="(\d+)"/g)].some((m) => used.has(+m[1]) || seqs.includes(`spid="${m[1]}"`))).join('');
  // Сборка по абзацам: PowerPoint требует запись bldP build="p" на каждую такую фигуру.
  const byPara = [...new Set(steps.flatMap((st) => (st.fx ?? []).filter((f) => f.para != null && !rawFits(f) && have.has(f.id)).map((f) => f.id)))]
    .filter((id) => !bld.includes(`spid="${id}"`)).map((id) => `<p:bldP spid="${id}" grpId="0" build="p"/>`).join('');
  if (!clicks && !seqs) return '';
  const main = clicks ? `<p:seq concurrent="1" nextAc="seek"><p:cTn id="2" dur="indefinite" nodeType="mainSeq"><p:childTnLst>${clicks}</p:childTnLst></p:cTn>`
    + '<p:prevCondLst><p:cond evt="onPrev" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:prevCondLst><p:nextCondLst><p:cond evt="onNext" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:nextCondLst></p:seq>' : '';
  return `<p:timing><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst>${main}${seqs}</p:childTnLst></p:cTn></p:par></p:tnLst>${bld || byPara ? `<p:bldLst>${bld}${byPara}</p:bldLst>` : ''}</p:timing>`;
}

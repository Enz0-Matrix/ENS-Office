// SPDX-License-Identifier: AGPL-3.0-or-later
// Запись анимаций слайда (`p:timing`) из эффектов модели в форме, которую пишет PowerPoint: щелчок → группа «после предыдущего» →
// эффект с пресетом (presetID, presetClass, presetSubtype). Поддержаны пресеты anim-edit.ts; остальные эффекты пишутся простым
// появлением или исчезновением. Читает это же `readSteps` (pptx-read.ts): круг «записать, прочитать» без потерь.

import type { AnimEffect, Step } from './model';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function timingFromSteps(steps: Step[], have: Set<number>): string {
  let id = 2;
  const nid = () => ++id;
  const tgt = (spid: number) => `<p:tgtEl><p:spTgt spid="${spid}"/></p:tgtEl>`;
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
    const d = Math.max(fx.dur, 1);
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
      return scale(110000, Math.max(Math.round(d / 2), 1), true);
    }
    return `<p:animMotion origin="layout" path="${esc(fx.path ?? 'M 0 0 L 0.25 0 E')}" pathEditMode="relative" ptsTypes="AA"><p:cBhvr><p:cTn id="${nid()}" dur="${d}" fill="hold"/>${tgt(fx.id)}<p:attrNameLst><p:attrName>ppt_x</p:attrName><p:attrName>ppt_y</p:attrName></p:attrNameLst></p:cBhvr></p:animMotion>`;
  };

  const effect = (fx: AnimEffect, node: string, delay: number): string =>
    `<p:par><p:cTn id="${nid()}" presetID="${fx.preset}" presetClass="${fx.cls}" presetSubtype="${fx.cls === 'path' ? 0 : fx.sub}" fill="hold" nodeType="${node}"><p:stCondLst><p:cond delay="${Math.round(delay)}"/></p:stCondLst><p:childTnLst>${body(fx)}</p:childTnLst></p:cTn></p:par>`;

  const clicks = steps.map((st) => {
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
      prevEnd = Math.max(prevEnd, fx.delay + fx.dur);
    });
    const outerCond = st.auto ? '<p:cond evt="onBegin" delay="0"><p:tn val="2"/></p:cond>' : '<p:cond delay="indefinite"/>';
    const inner = groups.map((g) => `<p:par><p:cTn id="${nid()}" fill="hold"><p:stCondLst><p:cond delay="${Math.round(g.start)}"/></p:stCondLst><p:childTnLst>${g.items.join('')}</p:childTnLst></p:cTn></p:par>`).join('');
    return `<p:par><p:cTn id="${nid()}" fill="hold"><p:stCondLst>${outerCond}</p:stCondLst><p:childTnLst>${inner}</p:childTnLst></p:cTn></p:par>`;
  }).join('');
  if (!clicks) return '';
  return `<p:timing><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst><p:seq concurrent="1" nextAc="seek"><p:cTn id="2" dur="indefinite" nodeType="mainSeq"><p:childTnLst>${clicks}</p:childTnLst></p:cTn>`
    + '<p:prevCondLst><p:cond evt="onPrev" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:prevCondLst><p:nextCondLst><p:cond evt="onNext" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:nextCondLst></p:seq></p:childTnLst></p:cTn></p:par></p:tnLst></p:timing>';
}

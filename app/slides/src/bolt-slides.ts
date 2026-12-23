// SPDX-License-Identifier: AGPL-3.0-or-later
// «У. Болт» в ENS-Slides: что он замечает на слайде. Сам помощник общий (app/shared/src/bolt.ts).

import { boltComplain, configureBolt } from '../../shared/src/bolt';
import type { Obj, Slide } from './model';

configureBolt({
  idle: [
    'Одна мысль на слайд. Две — это уже спор.',
    'Зал читает быстрее, чем вы говорите. Пока читают — вас не слушают.',
    'Крупный шрифт — это вежливость к последнему ряду. Сам я сижу в последнем.',
    'Анимация ради анимации — как болт без гайки. Обидно за болт.',
    'F5 — и посмотрите глазами зала. Я отвернусь.',
  ],
});

const all = (list: Obj[]): Obj[] => list.flatMap((o) => [o, ...all(o.children ?? [])]);

/** Первое замечание к слайду или null. */
export function slideSlip(slide: Slide): string | null {
  const objs = all(slide.objs);
  const paras = objs.flatMap((o) => o.text?.paras ?? []);
  const runs = paras.flatMap((p) => p.runs).filter((r) => r.text.trim());
  const words = runs.map((r) => r.text).join(' ').split(/\s+/).filter(Boolean).length;
  if (words > 60) return `На слайде ${words} слов. Это уже не слайд, это чтение вслух. Половину — в заметки докладчика.`;
  if (paras.filter((p) => p.bullet && p.runs.some((r) => r.text.trim())).length > 6) return 'Больше шести пунктов. Зал запомнит три, и то если повезёт.';
  if (runs.some((r) => r.size && r.size < 14)) return 'Шрифт меньше 14 пт. Из зала это не текст, а орнамент.';
  if ((slide.steps ?? []).flatMap((s) => s.fx ?? []).length > 8) return 'Больше восьми эффектов на слайде. Всё летает, а мысль стоит.';
  return null;
}

export const boltSlide = (slide: Slide): void => boltComplain(`slide:${slide.id}`, slideSlip(slide));

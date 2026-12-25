// SPDX-License-Identifier: AGPL-3.0-or-later
// Проверка по кнопке: немного своих правил с малым числом ложных тревог. Без DOM.
// Находка — это замена куска строки; программа только предлагает, сама ничего не правит.

export interface Finding {
  from: number;
  to: number;
  fix: string;
  message: string;
}

const L = '[а-яёА-ЯЁ]';
// Граница русского слова: \b в JavaScript знает только латиницу.
const before = `(?<!${L})`;
const after = `(?!${L})`;

type Rule = [RegExp, (m: RegExpExecArray) => { at: number; old: string; fix: string } | null, string];
const whole = (fix: (m: RegExpExecArray) => string) => (m: RegExpExecArray) => ({ at: m.index, old: m[0], fix: fix(m) });
const keepCase = (was: string, now: string) => (was[0] === was[0].toUpperCase() ? now[0].toUpperCase() + now.slice(1) : now);
const rx = (s: string) => new RegExp(s, 'giu');

const DATIVE: Record<string, string> = { приказа: 'приказу', распоряжения: 'распоряжению', договора: 'договору', плана: 'плану', графика: 'графику', закона: 'закону', устава: 'уставу', регламента: 'регламенту' };

const RULES: Rule[] = [
  [rx(`${before}(${L}{2,}) +\\1${after}`), (m) => (/^(еле|чуть|очень|вот|так|да|нет|всё|все)$/i.test(m[1]) ? null : { at: m.index, old: m[0], fix: m[1] }), 'Слово повторяется'],
  [/(?<=[\p{L}\p{N}»")]) +(?=[,;!?](?!\p{N})|:(?! ?\p{N})|\.(?![\p{L}\p{N}.]))/gu, whole(() => ''), 'Пробел перед знаком'],
  [/,(?=\p{L}{2})/gu, whole(() => ', '), 'Нет пробела после запятой'],
  // «должен подписыватся», «не задерживатся»: после этих слов нужна неопределённая форма.
  [rx(`${before}(?:должен|должна|должно|должны|может|могут|можно|нужно|надо|необходимо|следует|будет|будут|будем|просьба не|не стоит) +(${L}+тся|${L}+тся)${after}`),
    (m) => ({ at: m.index + m[0].length - m[1].length, old: m[1], fix: m[1].replace(/тся$/i, 'ться') }), 'После этого слова пишется «-ться»'],
  [rx(`${before}согласно +(${Object.keys(DATIVE).join('|')})${after}`),
    (m) => ({ at: m.index + m[0].length - m[1].length, old: m[1], fix: keepCase(m[1], DATIVE[m[1].toLowerCase()]) }), 'Согласно чему? (дательный падеж)'],
  [rx(`${before}по +(окончанию|приезду|прибытию|завершению)${after}(?= +(?:работ|срока|проверки|строительства|договора))`),
    (m) => ({ at: m.index + m[0].length - m[1].length, old: m[1], fix: m[1].replace(/ю$|у$/, (e) => (e === 'ю' ? 'и' : 'е')) }), 'В значении «после» пишется «по окончании»'],
  [rx(`${before}в виду(?= +(?:отсутствия|того|чего|невозможности|необходимости|болезни)${after})`), whole((m) => keepCase(m[0], 'ввиду')), 'Предлог «ввиду» пишется слитно'],
];

export function ruleFindings(line: string): Finding[] {
  const out: Finding[] = [];
  for (const [re, make, message] of RULES) {
    re.lastIndex = 0;
    for (let m = re.exec(line); m; m = re.exec(line)) {
      const f = make(m);
      if (!f) continue;
      let { at, old, fix } = f;
      // Пробел или запятую подсветить нечем: берём и соседнюю букву.
      if (!old.trim() && at > 0) { at -= 1; fix = line[at] + fix; old = line[at] + old; }
      else if (old === ',' && at > 0) { at -= 1; fix = line[at] + fix; old = line[at] + old; }
      out.push({ from: at, to: at + old.length, fix, message });
    }
  }
  return out;
}

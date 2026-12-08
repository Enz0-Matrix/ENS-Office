// SPDX-License-Identifier: AGPL-3.0-or-later
// Персонажи-помощники для всех редакторов ENS-Office (bolt.ts рисует и оживляет выбранного): «У. Болт» (скептик),
// «Фенёк-Пенёк» (шкодный), «Капибара» (добрая, с холодком), «Удюдюка» (дурашливый), «Цветок» (высокомерный).
// Все рисунки свои (SVG), чужих персонажей не копируем. Реплики только про то, что программа умеет:
// ошибки, сохранение, отмена; подсказки редактора (`tips`) каждый персонаж говорит своим голосом.
// Имя «Цветка» рабочее: пользователь выберет из трёх вариантов (docs/04-backlog.md).

export interface Character {
  id: string;
  /** Название в «Параметрах» и в подсказке над фигуркой. */
  name: string;
  /** Короткая подпись в «Параметрах». */
  note: string;
  svg: string;
  /** Размер рисунка на экране (px); viewBox везде `0 0 80 120`. */
  width: number;
  height: number;
  /** Слова перед подсказкой об ошибке. */
  openers: string[];
  /** Реплики «от скуки», общие для всех редакторов (про сохранение, отмену). */
  idle: string[];
  laid: string[];
  stood: string[];
  hello: string;
  /** Подсказка при наведении: что можно делать с фигуркой (ложится ли она). */
  layHint: string;
}

const S = (inner: string): string => `<svg viewBox="0 0 80 120" width="72" height="108" aria-hidden="true">${inner}</svg>`;

const BOLT = S(`
  <polygon points="14,4 66,4 76,22 66,40 14,40 4,22" fill="#8a96a3" stroke="#4a5560" stroke-width="3" stroke-linejoin="round"/>
  <rect x="26" y="40" width="28" height="70" rx="3" fill="#a7b2bd" stroke="#4a5560" stroke-width="3"/>
  <g stroke="#4a5560" stroke-width="2.5"><line x1="26" y1="54" x2="54" y2="60"/><line x1="26" y1="70" x2="54" y2="76"/><line x1="26" y1="86" x2="54" y2="92"/><line x1="26" y1="102" x2="54" y2="108"/></g>
  <circle cx="28" cy="22" r="7" fill="#fff" stroke="#4a5560" stroke-width="2"/><circle cx="52" cy="22" r="7" fill="#fff" stroke="#4a5560" stroke-width="2"/>
  <circle class="bolt-pupil" cx="30" cy="24" r="3" fill="#222"/><circle class="bolt-pupil" cx="50" cy="24" r="3" fill="#222"/>
  <path d="M19 15 L36 19" stroke="#4a5560" stroke-width="3" stroke-linecap="round"/><path d="M61 15 L44 19" stroke="#4a5560" stroke-width="3" stroke-linecap="round"/>
  <path d="M30 34 Q40 30 50 34" fill="none" stroke="#4a5560" stroke-width="2.5" stroke-linecap="round"/>`);

// Фенёк-Пенёк: как настоящий фенек: огромные уши, узкая мордочка, крупные тёмные глаза, песочная шерсть, пушистый хвост с тёмным кончиком; подмигивает.
const FENEK = S(`
  <path class="helper-tail" d="M54 106 Q84 104 80 70 Q74 94 52 94 Z" fill="#e9b97c" stroke="#8d5e33" stroke-width="2.5" stroke-linejoin="round"/>
  <path d="M80 70 Q82 82 77 92 Q73 84 80 70 Z" fill="#3a2a1c"/>
  <path d="M30 78 Q40 70 50 78 L52 106 Q40 112 28 106 Z" fill="#e9b97c" stroke="#8d5e33" stroke-width="3" stroke-linejoin="round"/>
  <path d="M33 80 Q40 76 47 80 L47 104 Q40 108 33 104 Z" fill="#fff3dc"/>
  <ellipse cx="32" cy="114" rx="7.5" ry="3.6" fill="#e9b97c" stroke="#8d5e33" stroke-width="2.5"/><ellipse cx="48" cy="114" rx="7.5" ry="3.6" fill="#e9b97c" stroke="#8d5e33" stroke-width="2.5"/>
  <path class="helper-ear-l" d="M20 44 Q-1 24 5 2 Q26 6 38 30 Z" fill="#e9b97c" stroke="#8d5e33" stroke-width="3" stroke-linejoin="round"/><path d="M19 36 Q9 24 11 9 Q24 14 31 28 Z" fill="#f2b3a8"/>
  <path class="helper-ear-r" d="M60 44 Q81 24 75 2 Q54 6 42 30 Z" fill="#e9b97c" stroke="#8d5e33" stroke-width="3" stroke-linejoin="round"/><path d="M61 36 Q71 24 69 9 Q56 14 49 28 Z" fill="#f2b3a8"/>
  <path d="M12 46 Q14 28 40 26 Q66 28 68 46 Q66 62 48 68 Q40 71 32 68 Q14 62 12 46 Z" fill="#e9b97c" stroke="#8d5e33" stroke-width="3" stroke-linejoin="round"/>
  <path d="M21 50 Q40 42 59 50 Q55 64 40 69 Q25 64 21 50 Z" fill="#fff3dc"/>
  <path d="M22 44 Q16 42 13 45 M58 44 Q64 42 67 45" fill="none" stroke="#2a1a10" stroke-width="2" stroke-linecap="round"/>
  <ellipse cx="30" cy="45" rx="6" ry="7.2" fill="#1d120a"/><circle class="bolt-pupil" cx="32" cy="42.5" r="2.2" fill="#fff"/>
  <g class="helper-wink"><ellipse cx="50" cy="45" rx="6" ry="7.2" fill="#1d120a"/><circle class="bolt-pupil" cx="52" cy="42.5" r="2.2" fill="#fff"/></g>
  <ellipse cx="40" cy="61" rx="3.4" ry="2.4" fill="#1d120a"/>
  <path d="M40 63.5 Q43 68 49 64.5" fill="none" stroke="#1d120a" stroke-width="1.8" stroke-linecap="round"/>
  <path d="M18 24 L26 30" stroke="#8d5e33" stroke-width="0" />`);

// Капибара: как настоящая: крупная голова с широким тупым носом, маленькие ушки, тяжёлые веки (невозмутимый, чуть презрительный взгляд), бочонок-туловище.
const CAPY = S(`
  <ellipse cx="40" cy="94" rx="33" ry="24" fill="#a8723f" stroke="#5f3f22" stroke-width="3"/>
  <ellipse cx="40" cy="100" rx="19" ry="13" fill="#bf8a57"/>
  <rect x="20" y="109" width="12" height="9" rx="4" fill="#8f6034" stroke="#5f3f22" stroke-width="2.5"/><rect x="48" y="109" width="12" height="9" rx="4" fill="#8f6034" stroke="#5f3f22" stroke-width="2.5"/>
  <ellipse cx="19" cy="22" rx="5.5" ry="6.5" fill="#8f6034" stroke="#5f3f22" stroke-width="2.5"/><ellipse cx="61" cy="22" rx="5.5" ry="6.5" fill="#8f6034" stroke="#5f3f22" stroke-width="2.5"/>
  <ellipse cx="40" cy="42" rx="28" ry="26" fill="#a8723f" stroke="#5f3f22" stroke-width="3"/>
  <rect x="20" y="44" width="40" height="24" rx="12" fill="#bf8a57" stroke="#5f3f22" stroke-width="2.5"/>
  <rect x="26" y="45" width="28" height="13" rx="6.5" fill="#7a4f2a"/><ellipse cx="34" cy="50" rx="3" ry="2" fill="#2a170a"/><ellipse cx="46" cy="50" rx="3" ry="2" fill="#2a170a"/>
  <path d="M32 63 L48 63" stroke="#4a2f17" stroke-width="2.4" stroke-linecap="round"/>
  <ellipse cx="28" cy="35" rx="5.5" ry="4.5" fill="#fff6e6"/><ellipse cx="52" cy="35" rx="5.5" ry="4.5" fill="#fff6e6"/>
  <circle class="bolt-pupil" cx="29" cy="36.5" r="2.6" fill="#1b0f06"/><circle class="bolt-pupil" cx="51" cy="36.5" r="2.6" fill="#1b0f06"/>
  <path class="helper-blink" d="M21 34 L35 33.5 M45 33.5 L59 34" stroke="#4a2f17" stroke-width="4.2" stroke-linecap="round"/>`);

// Удюдюка: дурашливое зелёное существо с рожками, разными глазами и языком.
const UDYU = S(`
  <ellipse cx="40" cy="74" rx="30" ry="40" fill="#7ec38a" stroke="#2f6b45" stroke-width="3"/>
  <ellipse cx="40" cy="86" rx="19" ry="24" fill="#b6e5bb"/>
  <path d="M18 24 L12 4 L30 16 Z" fill="#2f6b45" stroke="#1f4a30" stroke-width="2" stroke-linejoin="round"/><path d="M62 24 L68 4 L50 16 Z" fill="#2f6b45" stroke="#1f4a30" stroke-width="2" stroke-linejoin="round"/>
  <ellipse cx="28" cy="40" rx="9" ry="10" fill="#fff" stroke="#1f4a30" stroke-width="2.5"/><ellipse cx="53" cy="42" rx="6" ry="7" fill="#fff" stroke="#1f4a30" stroke-width="2.5"/>
  <circle class="bolt-pupil" cx="30" cy="42" r="4" fill="#111"/><circle class="bolt-pupil" cx="54" cy="43" r="3" fill="#111"/>
  <path d="M17 28 L36 33" stroke="#1f4a30" stroke-width="3.5" stroke-linecap="round"/><path d="M46 36 L62 31" stroke="#1f4a30" stroke-width="3.5" stroke-linecap="round"/>
  <path d="M22 60 Q40 78 62 58 Q56 70 40 72 Q28 72 22 60 Z" fill="#7a1f33" stroke="#1f4a30" stroke-width="2.5" stroke-linejoin="round"/>
  <path d="M27 62 L31 68 L35 63 M44 66 L48 70 L52 64" fill="#fff" stroke="#fff" stroke-width="2" stroke-linejoin="round"/>
  <path class="helper-tongue" d="M44 70 Q46 82 52 78 Q54 70 50 68 Z" fill="#ff6f91" stroke="#c23a5e" stroke-width="1.6"/>
  <ellipse cx="28" cy="116" rx="9" ry="4" fill="#2f6b45"/><ellipse cx="52" cy="116" rx="9" ry="4" fill="#2f6b45"/>`);

// Цветок: высокомерная красавица-пион: нос кверху, ресницы, приподнятая бровь, листья-руки в бока.
const FLOWER = S(`
  <path d="M40 66 Q38 92 40 118" stroke="#3f9a4a" stroke-width="5" fill="none" stroke-linecap="round"/>
  <path d="M39 96 Q14 90 12 74 Q30 76 39 90 Z" fill="#4fb35a" stroke="#2f7a3a" stroke-width="2.5" stroke-linejoin="round"/>
  <path d="M41 96 Q66 90 68 74 Q50 76 41 90 Z" fill="#4fb35a" stroke="#2f7a3a" stroke-width="2.5" stroke-linejoin="round"/>
  <g class="helper-petals" stroke="#c2417a" stroke-width="2.2">
    <ellipse cx="40" cy="14" rx="11" ry="13" fill="#ff8fc0"/><ellipse cx="66" cy="32" rx="13" ry="11" fill="#ff8fc0"/><ellipse cx="14" cy="32" rx="13" ry="11" fill="#ff8fc0"/>
    <ellipse cx="60" cy="56" rx="12" ry="11" fill="#ff8fc0"/><ellipse cx="20" cy="56" rx="12" ry="11" fill="#ff8fc0"/><ellipse cx="40" cy="64" rx="12" ry="9" fill="#ff8fc0"/>
  </g>
  <circle cx="40" cy="38" r="22" fill="#ffd9ea" stroke="#c2417a" stroke-width="2.5"/>
  <path d="M26 32 Q31 24 38 28 M42 28 Q49 24 54 32" fill="none" stroke="#7a2a50" stroke-width="2.2" stroke-linecap="round"/>
  <path d="M24 38 Q30 33 36 38 Q30 42 24 38 Z M44 38 Q50 33 56 38 Q50 42 44 38 Z" fill="#fff" stroke="#7a2a50" stroke-width="1.8"/>
  <circle class="bolt-pupil" cx="31" cy="38.3" r="2.2" fill="#3a1030"/><circle class="bolt-pupil" cx="51" cy="38.3" r="2.2" fill="#3a1030"/>
  <path d="M23 36 L20 33 M27 33 L25 29 M57 36 L60 33 M53 33 L55 29" stroke="#3a1030" stroke-width="1.8" stroke-linecap="round"/>
  <path d="M40 42 L38 46 L41 46" fill="none" stroke="#c2417a" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M34 51 Q40 55 46 51 Q40 53 34 51 Z" fill="#e0407a" stroke="#c2185b" stroke-width="2" stroke-linejoin="round"/>
  <circle cx="28" cy="46" r="3.4" fill="#ff7aa8" opacity=".55"/><circle cx="52" cy="46" r="3.4" fill="#ff7aa8" opacity=".55"/>`);

export const CHARACTERS: Character[] = [
  {
    id: 'bolt', name: 'У. Болт', note: 'скептик, но добрый', svg: BOLT, width: 72, height: 108,
    openers: ['Опять?', 'Ну вот.', 'Я так и знал.', 'Не смотри на меня.', 'Хм.'],
    idle: [
      'Если что — я не здесь.',
      'Сохраняйся почаще. Я серьёзно. Мне всё равно, но тебе будет не всё равно.',
      'Положи меня, пожалуйста. Мне так спокойнее.',
    ],
    laid: ['Ну, положили — и ладно.', 'Вот теперь хорошо.', 'Горизонтально — значит, правильно.', 'Спасибо. Не ожидал.'],
    stood: ['Опять стоять…', 'Ладно, постою.', 'Вертикально. Как неудобно.'],
    hello: 'Ну, привет. Я У. Болт. Не обращай на меня внимания.',
    layHint: 'Перетащите — перенести; двойной щелчок — уложить или поставить',
  },
  {
    id: 'fenek', name: 'Фенёк-Пенёк', note: 'шкодный, подмигивает', svg: FENEK, width: 72, height: 108,
    openers: ['Хи-хи!', 'Ой-ой-ой, что тут у нас:', 'Подмигиваю:', 'Тсс, по секрету:', 'А я заметил!'],
    idle: [
      'Я бы пошалил, но ты работаешь. Так что просто подмигну.',
      'Сохраняйся! Шалости у меня безобидные, а потерянные данные — нет.',
      'Ctrl+Z — это когда «я нечаянно» превращается в «ничего не было».',
      'Двойной щелчок по мне — притворюсь спящим. Одним глазом подглядываю.',
    ],
    laid: ['Сплю. Совсем не подглядываю. Ну, чуть-чуть.', 'Тихо-тихо. Это не я.'],
    stood: ['Ага! А я и не спал!', 'Встал. Что я пропустил?'],
    hello: 'Привет! Я Фенёк-Пенёк. Пошалим? Шучу: просто подскажу, если что-то не так.',
    layHint: 'Перетащите — перенести; двойной щелчок — притвориться спящим или встать',
  },
  {
    id: 'capybara', name: 'Капибара', note: 'добрая, невозмутимая, с холодком', svg: CAPY, width: 72, height: 108,
    openers: ['Хм.', 'Заметила. Спокойно.', 'Ничего страшного.', 'Не переживай. Я не переживаю.', 'Это поправимо.'],
    idle: [
      'Я рядом. Не потому что волнуюсь. Просто мне некуда спешить.',
      'Ctrl+Z. Всё можно вернуть. Люди так редко об этом вспоминают.',
      'Сохранилась ли книга? Не отвечай. Лучше проверь.',
      'Тебе помочь? Не отвечай, я всё равно подскажу.',
    ],
    laid: ['Прилегла. Не мешай. Но я рядом.', 'Тишина. Мне подходит.'],
    stood: ['Встала. Ну и что.', 'Я здесь. Как всегда.'],
    hello: 'Здравствуй. Я Капибара. Ошибки найду, поправим. Не нервничай.',
    layHint: 'Перетащите — перенести; двойной щелчок — прилечь или встать',
  },
  {
    id: 'udyudyuka', name: 'Удюдюка', note: 'дурашливое зелёное существо', svg: UDYU, width: 72, height: 108,
    openers: ['Уть-ть-ть!', 'Ой-ёй-ёйки!', 'Бабах!', 'Удюдюка заметил:', 'Ух ты, ух ты!'],
    idle: [
      'Удюдюка! Это я. Просто проверяю, слышно ли.',
      'Сохраняйся! Сохраняйся! Сохраняйся! Я просто люблю повторять.',
      'Ctrl+Z — это «ой» наоборот.',
      'Я не знаю, что такое макрос, но звучит как конфета.',
    ],
    laid: ['Бульк. Я лёг.', 'Лежу и делаю вид, что я коврик.'],
    stood: ['Вскочил! Что? Где?', 'Встал! Удюдюка!'],
    hello: 'Удюдюка! Это я. Я тут, чтобы подсказывать и чтобы было весело.',
    layHint: 'Перетащите — перенести; двойной щелчок — лечь или встать',
  },
  {
    id: 'flower', name: 'Цветок', note: 'высокомерная красавица', svg: FLOWER, width: 72, height: 108,
    openers: ['Дорогуша,', 'Ах, какая досада:', 'Я, конечно, прекрасна, но тут:', 'Не хочу тебя расстраивать, но', 'Фи.'],
    idle: [
      'Я сегодня особенно хороша. Заметили?',
      'Сохраняйся. Красота требует жертв, но не потерянных данных.',
      'Все смотрят на таблицу, а надо бы на меня.',
      'Ctrl+Z: даже у цветов бывают неудачные дни, а у формул и подавно.',
    ],
    laid: ['Прилегла отдохнуть. Красота требует сна.', 'Не разбудите. Я в образе.'],
    stood: ['Встала. Любуйтесь.', 'Ну вот, я снова великолепна.'],
    hello: 'Ах, здравствуйте. Я Цветок. Да-да, это я такая красивая. Подскажу, если что-то пойдёт не так.',
    layHint: 'Перетащите — перенести; двойной щелчок — прилечь или встать',
  },
];

export const characterById = (id: string | undefined): Character => CHARACTERS.find((c) => c.id === id) ?? CHARACTERS[0];

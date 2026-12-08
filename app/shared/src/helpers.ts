// SPDX-License-Identifier: AGPL-3.0-or-later
// Персонажи-помощники для всех редакторов ENS-Office (bolt.ts рисует и оживляет выбранного): «У. Болт» (скептик),
// «Фенёк-Пенёк» (ушастый любопытный), «Капибара» (спокойная), «Лучик» (добрый), «Шкода» (шкодный).
// Все рисунки свои (SVG), чужих персонажей не копируем. Реплики только про то, что программа умеет:
// ошибки, сохранение, отмена; подсказки редактора (`tips`) каждый персонаж говорит своим голосом.
// Имена добрых и шкодных рабочие: пользователь выберет окончательные (см. docs/04-backlog.md).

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

// Фенёк: огромные уши, песочная шерсть, пушистый хвост.
const FENEK = S(`
  <path class="helper-tail" d="M58 104 Q84 100 78 66 Q74 90 56 92 Z" fill="#efc08a" stroke="#9b6a3c" stroke-width="2.5" stroke-linejoin="round"/>
  <path d="M78 66 Q80 76 76 84 Q74 76 78 66 Z" fill="#fff6e6"/>
  <ellipse cx="40" cy="90" rx="19" ry="24" fill="#efc08a" stroke="#9b6a3c" stroke-width="3"/>
  <ellipse cx="40" cy="96" rx="11" ry="17" fill="#fdeccf"/>
  <ellipse cx="30" cy="113" rx="8" ry="4" fill="#efc08a" stroke="#9b6a3c" stroke-width="2.5"/><ellipse cx="50" cy="113" rx="8" ry="4" fill="#efc08a" stroke="#9b6a3c" stroke-width="2.5"/>
  <path class="helper-ear-l" d="M17 46 L4 2 L34 30 Z" fill="#efc08a" stroke="#9b6a3c" stroke-width="3" stroke-linejoin="round"/><path d="M15 36 L9 12 L26 29 Z" fill="#f4a9a0"/>
  <path class="helper-ear-r" d="M63 46 L76 2 L46 30 Z" fill="#efc08a" stroke="#9b6a3c" stroke-width="3" stroke-linejoin="round"/><path d="M65 36 L71 12 L54 29 Z" fill="#f4a9a0"/>
  <ellipse cx="40" cy="45" rx="25" ry="21" fill="#efc08a" stroke="#9b6a3c" stroke-width="3"/>
  <ellipse cx="40" cy="52" rx="15" ry="11" fill="#fdeccf"/>
  <circle cx="30" cy="42" r="5.5" fill="#2a1a10"/><circle cx="50" cy="42" r="5.5" fill="#2a1a10"/>
  <circle class="bolt-pupil" cx="31.5" cy="40.5" r="1.8" fill="#fff"/><circle class="bolt-pupil" cx="51.5" cy="40.5" r="1.8" fill="#fff"/>
  <ellipse cx="40" cy="52" rx="3.4" ry="2.4" fill="#2a1a10"/>
  <path d="M40 54.5 Q36 60 32 57 M40 54.5 Q44 60 48 57" fill="none" stroke="#2a1a10" stroke-width="1.8" stroke-linecap="round"/>`);

// Капибара: круглая, спокойная, с мандаринкой на голове.
const CAPY = S(`
  <ellipse cx="40" cy="92" rx="31" ry="24" fill="#b58355" stroke="#6e4a2a" stroke-width="3"/>
  <ellipse cx="40" cy="98" rx="18" ry="14" fill="#c99a6b"/>
  <rect x="22" y="108" width="11" height="9" rx="4" fill="#9a6c42" stroke="#6e4a2a" stroke-width="2.5"/><rect x="47" y="108" width="11" height="9" rx="4" fill="#9a6c42" stroke="#6e4a2a" stroke-width="2.5"/>
  <circle cx="19" cy="31" r="6" fill="#9a6c42" stroke="#6e4a2a" stroke-width="2.5"/><circle cx="61" cy="31" r="6" fill="#9a6c42" stroke="#6e4a2a" stroke-width="2.5"/>
  <rect x="12" y="24" width="56" height="48" rx="22" fill="#b58355" stroke="#6e4a2a" stroke-width="3"/>
  <rect x="22" y="46" width="36" height="24" rx="12" fill="#cfa274"/>
  <ellipse cx="40" cy="51" rx="9" ry="4.5" fill="#5a3a22"/><circle cx="36" cy="51" r="1.2" fill="#2a1a10"/><circle cx="44" cy="51" r="1.2" fill="#2a1a10"/>
  <path d="M33 62 Q40 67 47 62" fill="none" stroke="#5a3a22" stroke-width="2.2" stroke-linecap="round"/>
  <path class="helper-blink" d="M20 40 Q26 35 32 40 M48 40 Q54 35 60 40" fill="none" stroke="#3a2412" stroke-width="2.6" stroke-linecap="round"/>
  <circle cx="40" cy="20" r="8" fill="#ff9f1c" stroke="#c46a00" stroke-width="2"/><path d="M40 12 Q45 8 49 11 Q45 15 40 12 Z" fill="#5fae3a" stroke="#3a7a20" stroke-width="1.5"/>`);

// Лучик: добрый солнечный шарик с лучиками и румянцем.
const LUCH = S(`
  <g class="helper-rays" stroke="#f2a900" stroke-width="5" stroke-linecap="round"><line x1="40" y1="2" x2="40" y2="14"/><line x1="40" y1="86" x2="40" y2="98"/><line x1="-2" y1="50" x2="10" y2="50"/><line x1="70" y1="50" x2="82" y2="50"/>
    <line x1="10" y1="20" x2="18" y2="28"/><line x1="62" y1="72" x2="70" y2="80"/><line x1="70" y1="20" x2="62" y2="28"/><line x1="18" y1="72" x2="10" y2="80"/></g>
  <circle cx="40" cy="50" r="28" fill="#ffd84a" stroke="#d99a00" stroke-width="3"/>
  <circle cx="26" cy="58" r="6" fill="#ff9aa2" opacity=".7"/><circle cx="54" cy="58" r="6" fill="#ff9aa2" opacity=".7"/>
  <circle cx="30" cy="44" r="4.2" fill="#4a3000"/><circle cx="50" cy="44" r="4.2" fill="#4a3000"/>
  <circle class="bolt-pupil" cx="31.4" cy="42.6" r="1.4" fill="#fff"/><circle class="bolt-pupil" cx="51.4" cy="42.6" r="1.4" fill="#fff"/>
  <path d="M29 56 Q40 68 51 56" fill="none" stroke="#4a3000" stroke-width="3" stroke-linecap="round"/>
  <ellipse cx="30" cy="108" rx="9" ry="5" fill="#ffd84a" stroke="#d99a00" stroke-width="2.5"/><ellipse cx="50" cy="108" rx="9" ry="5" fill="#ffd84a" stroke="#d99a00" stroke-width="2.5"/>
  <path d="M40 78 Q40 96 40 102" stroke="#d99a00" stroke-width="3" fill="none"/>`);

// Шкода: зелёный проказник с рожками, кривой ухмылкой и языком.
const SHKODA = S(`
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
    id: 'fenek', name: 'Фенёк-Пенёк', note: 'ушастый, любопытный', svg: FENEK, width: 72, height: 108,
    openers: ['Ой!', 'Ушки навострил:', 'Пенёк на связи.', 'Смотри-ка:', 'Хм-хм?'],
    idle: [
      'Пенёк рядом. Если что-то пойдёт не так, шепну.',
      'Сохраняйся почаще: ушки не любят потерянных данных.',
      'Ctrl+Z вернёт всё назад. Проверено ушками.',
      'Если хочешь, чтобы я отдохнул, щёлкни меня дважды: свернусь клубочком.',
    ],
    laid: ['Свернулся клубочком. Сплю одним ухом.', 'Тепло. Не буди без дела.'],
    stood: ['Встал, ушами хлопаю.', 'Опять на посту!'],
    hello: 'Привет! Я Фенёк-Пенёк. Если в ячейке что-то не так, подскажу.',
    layHint: 'Перетащите — перенести; двойной щелчок — свернуть клубочком или поднять',
  },
  {
    id: 'capybara', name: 'Капибара', note: 'спокойная, всё поправимо', svg: CAPY, width: 72, height: 108,
    openers: ['Спокойно.', 'Без паники.', 'Выдохни.', 'Бывает.', 'Всё поправимо.'],
    idle: [
      'Всё хорошо. Данные на месте, а если нет, есть Ctrl+Z.',
      'Глоток чая. Таблица подождёт.',
      'Сохраняйся, и можно не волноваться.',
      'Я никуда не тороплюсь. И ты не торопись.',
    ],
    laid: ['Прилегла. Хорошо.', 'Тишина и покой.'],
    stood: ['Встала. Ладно.', 'Если что, я рядом.'],
    hello: 'Привет. Я Капибара. Не волнуйся, ошибки случаются у всех.',
    layHint: 'Перетащите — перенести; двойной щелчок — прилечь или встать',
  },
  {
    id: 'kind', name: 'Лучик', note: 'добрый, подбадривает', svg: LUCH, width: 72, height: 108,
    openers: ['Не страшно!', 'Давай вместе:', 'Ничего, поправим.', 'Хорошая попытка!', 'Я верю в тебя:'],
    idle: [
      'У тебя отлично получается.',
      'Не забывай сохранять: я за тебя волнуюсь.',
      'Ошибка — это просто подсказка. Исправим.',
      'Ctrl+Z всегда рядом, как друг.',
    ],
    laid: ['Прилёг отдохнуть. Я рядом.', 'Какой хороший день, чтобы немного посветить лёжа.'],
    stood: ['Встал и свечу дальше!', 'Снова на месте.'],
    hello: 'Привет! Я Лучик. Если что-то не получится, подскажу и подбодрю.',
    layHint: 'Перетащите — перенести; двойной щелчок — прилечь или встать',
  },
  {
    id: 'naughty', name: 'Шкода', note: 'шкодный, с ухмылкой', svg: SHKODA, width: 72, height: 108,
    openers: ['Хи-хи.', 'Ага, попался!', 'Упс.', 'А я говорил…', 'Ой, что это у нас:'],
    idle: [
      'Я бы тут ничего не трогал. Хотя нет, потрогал бы.',
      'Сохраняйся. А то вдруг я что-нибудь нажму?',
      'Ctrl+Z — это волшебная кнопка «я этого не делал».',
      'Двойной щелчок по мне, и я притворюсь спящим.',
    ],
    laid: ['Сплю. Совсем не подглядываю.', 'Тихо-тихо. Я ничего не делал.'],
    stood: ['Я проснулся! Что я пропустил?', 'Встал. Подозрительно тихо.'],
    hello: 'Хи-хи, привет! Я Шкода. Ошибки твои найду и подразню, но по-доброму.',
    layHint: 'Перетащите — перенести; двойной щелчок — притвориться спящим или встать',
  },
];

export const characterById = (id: string | undefined): Character => CHARACTERS.find((c) => c.id === id) ?? CHARACTERS[0];

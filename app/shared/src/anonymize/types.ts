// SPDX-License-Identifier: AGPL-3.0-or-later
// Типы движка обезличивания (ADR-021).

/** Что нашли. «custom» — пользовательское правило, «word» — слово из списка. */
export type Category =
  | 'fio' | 'phone' | 'email' | 'passport' | 'snils' | 'inn' | 'card' | 'address'
  | 'plate' | 'place' | 'unit' | 'org' | 'equipment'
  | 'custom' | 'word';

/** Подсказка редактора: значение целиком относится к категории (режим «по столбцам»), без угадывания. */
export type Hint = Exclude<Category, 'custom' | 'word'>;

export interface Item {
  /** Любой устойчивый идентификатор (редактор сам знает, куда вернуть замену). */
  id: string;
  /** Откуда текст: 'text', 'cell', 'header', 'comment', 'meta' и т. п.; 'formula' — формула со строковыми литералами. */
  kind: string;
  text: string;
  hint?: Hint;
  /** Текст — формула: ищем только внутри строковых литералов "…", находки помечаются inFormula. */
  inFormula?: boolean;
}

export interface CustomRule {
  kind: 'text' | 'regex';
  pattern: string;
  /** Название категории для псевдонима («Организация» → «Организация 1»). */
  label: string;
  replacement?: string;
}

export interface Rules {
  /** Категории, которые искать (по умолчанию все автоматические). */
  categories?: Category[];
  /** Основы имён и фамилий из словарей (parseNameList). */
  names?: Set<string>;
  surnames?: Set<string>;
  custom?: CustomRule[];
  words?: { value: string; replacement?: string }[];
  /** Словари security-data (parsePhraseList): названия населённых пунктов, подразделений, марки и модели техники. */
  places?: string[];
  units?: string[];
  /** Названия организаций («Ютагаз»): правило по суффиксу -газ и этот словарь. */
  orgs?: string[];
  equipment?: string[];
}

export interface Finding {
  /** Устойчивый ключ находки в пределах одного scan: «id#start». */
  key: string;
  itemId: string;
  category: Category;
  /** Название для окна и файла соответствия («Лицо», «Телефон», …). */
  label: string;
  start: number;
  end: number;
  original: string;
  /** Предлагаемый псевдоним; окончательный выдаёт apply. */
  alias: string;
  /** Найдено автоматически или по подсказке столбца. */
  source: 'auto' | 'hint' | 'rule';
  /** Строковый литерал внутри формулы: показать с пометкой, молча не менять. */
  inFormula?: boolean;
  /** Готовая замена из правила или списка слов (нумерация не нужна). */
  fixed?: string;
}

export interface MapRow {
  type: string;
  original: string;
  alias: string;
  document: string;
}

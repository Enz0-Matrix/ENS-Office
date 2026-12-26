// SPDX-License-Identifier: AGPL-3.0-or-later
// Безопасность макросов (ADR-039, этап 0.1): уровни и доверенные расположения, как в «Центре управления
// безопасностью» Office. Исполнителя VBA пока нет, поэтому решение определяет только, показывать ли полосу
// и в каком состоянии считать макросы книги. Настройки хранятся в профиле приложения (localStorage); ключ и слова задаёт приложение (`setMacroProfile`).
// Общий код ENS-Table и ENS-Text (ADR-047).

/** Уровни как в Office: отключить все без уведомления; с уведомлением (по умолчанию); только подписанные; включить все. */
export type MacroLevel = 'disableAll' | 'disableNotify' | 'signedOnly' | 'enableAll';

export interface TrustedLocation { path: string; subfolders: boolean }

export interface MacroSecurity {
  level: MacroLevel;
  trustedLocations: TrustedLocation[];
}

/** Что делать с макросами открытого файла. */
export type MacroDecision =
  /** Макросы выключены, полосу не показываем (уровень «отключить все без уведомления»). */
  | { kind: 'off-silent' }
  /** Выключены, показать полосу с кнопками «Включить содержимое / Не включать». */
  | { kind: 'ask'; note?: string; canEnable?: false }
  /** Включены: доверенное расположение или уровень «включить все». */
  | { kind: 'on'; why: 'trusted-location' | 'enable-all' };

/** Как приложение называет свой файл и где хранит настройки. */
export interface MacroProfile { key: string; /** «книги», «документа» */ ofFile: string; /** «Книги», «Документы» */ files: string }
export const profile: MacroProfile = { key: 'ens-office.macroSecurity', ofFile: 'файла', files: 'Файлы' };
export const setMacroProfile = (p: MacroProfile): void => {
  Object.assign(profile, p);
  LEVEL_LABELS.disableNotify.hint = `Макросы выключены, при открытии ${p.ofFile} показывается полоса с выбором. Рекомендуется.`;
};

export const LEVEL_LABELS: Record<MacroLevel, { title: string; hint: string }> = {
  disableAll: { title: 'Отключить все макросы без уведомления', hint: 'Макросы выключены, предупреждений нет. Исключение: доверенные расположения.' },
  disableNotify: { title: 'Отключить все макросы с уведомлением', hint: 'Макросы выключены, при открытии файла показывается полоса с выбором. Рекомендуется.' },
  signedOnly: { title: 'Отключить все макросы, кроме макросов с цифровой подписью', hint: 'Пока подпись не проверяется: все макросы считаются неподписанными и остаются выключенными.' },
  enableAll: { title: 'Включить все макросы (не рекомендуется)', hint: 'Опасно: может выполняться любой код из любого файла.' },
};

export const DEFAULT_SECURITY: MacroSecurity = { level: 'disableNotify', trustedLocations: [] };

const LEVELS: MacroLevel[] = ['disableAll', 'disableNotify', 'signedOnly', 'enableAll'];

export function loadSecurity(): MacroSecurity {
  try {
    const raw = JSON.parse(localStorage.getItem(profile.key) ?? 'null');
    if (!raw || typeof raw !== 'object') return { ...DEFAULT_SECURITY, trustedLocations: [] };
    const level: MacroLevel = LEVELS.includes(raw.level) ? raw.level : 'disableNotify';
    const locs: TrustedLocation[] = Array.isArray(raw.trustedLocations)
      ? raw.trustedLocations.filter((l: unknown): l is TrustedLocation =>
        !!l && typeof (l as TrustedLocation).path === 'string' && typeof (l as TrustedLocation).subfolders === 'boolean' && isTrustablePath((l as TrustedLocation).path))
      : [];
    return { level, trustedLocations: locs };
  } catch {
    return { ...DEFAULT_SECURITY, trustedLocations: [] };
  }
}

export function saveSecurity(s: MacroSecurity): void {
  try { localStorage.setItem(profile.key, JSON.stringify(s)); } catch { /* профиль недоступен: настройки живут до закрытия */ }
}

/** Путь к папке на локальном диске: не сетевой (\\сервер, //сервер, smb://), абсолютный, без `..`. */
export function isTrustablePath(p: string): boolean {
  const s = p.trim();
  if (!s || /^(\\\\|\/\/)/.test(s) || /^[a-z][a-z0-9+.-]*:\/\//i.test(s)) return false;
  if (/(^|[\\/])\.\.([\\/]|$)/.test(s)) return false;
  return /^[a-z]:[\\/]/i.test(s) || s.startsWith('/');
}

const norm = (p: string, winLike: boolean): string => {
  let s = p.trim().replace(/\\/g, '/').replace(/\/+/g, '/');
  if (s.length > 1) s = s.replace(/\/$/, '');
  return winLike ? s.toLowerCase() : s;
};

/** Лежит ли файл в доверенном расположении (сетевые расположения и пути не доверяются). */
export function inTrustedLocation(filePath: string | undefined, locs: TrustedLocation[]): boolean {
  if (!filePath || !isTrustablePath(filePath)) return false;
  const win = /^[a-z]:[\\/]/i.test(filePath);
  const file = norm(filePath, win);
  const dir = file.slice(0, file.lastIndexOf('/')) || '/';
  return locs.some((l) => {
    if (!isTrustablePath(l.path) || /^[a-z]:[\\/]/i.test(l.path) !== win) return false;
    const root = norm(l.path, win);
    if (dir === root) return true;
    return l.subfolders && dir.startsWith(root === '/' ? '/' : `${root}/`);
  });
}

/** Решение по книге с макросами. `filePath` нет у книги из браузера и у новой книги: доверенных мест у неё нет. */
export function decideMacros(sec: MacroSecurity, filePath: string | undefined): MacroDecision {
  if (sec.level === 'enableAll') return { kind: 'on', why: 'enable-all' };
  if (inTrustedLocation(filePath, sec.trustedLocations)) return { kind: 'on', why: 'trusted-location' };
  if (sec.level === 'disableAll') return { kind: 'off-silent' };
  if (sec.level === 'signedOnly') return { kind: 'ask', canEnable: false, note: 'Включён уровень «только с цифровой подписью»: подпись пока не проверяется, макросы остаются выключенными.' };
  return { kind: 'ask' };
}

// SPDX-License-Identifier: AGPL-3.0-or-later
// Политика организации для макросов (ADR-039, раздел 4.3 исследования): администратор задаёт уровень,
// доверенные расположения и запреты, пользователь обойти их не может. Файл читает оболочка
// (`platform.readPolicy`); здесь разбор полей и объединение с настройками пользователя.
// Правило «закрыто по умолчанию»: непринятый или непонятный файл выключает макросы.
import { readPolicy } from '../platform';
import { isTrustablePath, loadSecurity, type MacroLevel, type MacroSecurity, type TrustedLocation } from './security';

export interface Policy {
  /** Откуда прочитана (пусто, если политики нет). */
  source: string;
  /** Файл есть, но не принят или в нём ошибка: действует самый строгий режим. */
  strict: boolean;
  problem?: string;
  level?: MacroLevel;
  /** true: уровень задан окончательно. false: пользователь может выбрать только более строгий. */
  lockLevel: boolean;
  allowEnableAll: boolean;
  allowUserLocations: boolean;
  trustedLocations: TrustedLocation[];
  /** Чтение и запись файлов макросом: по умолчанию спрашивать пользователя. */
  fileRead: Permission;
  fileWrite: Permission;
  /** Запуск программ: пользователя спрашивают всегда, политика может только запретить (`allow` действует как `ask`). */
  shell: Permission;
  /** Черновики писем: как `shell`, спрашивают всегда, политика может только запретить. */
  mail: Permission;
}

export type Permission = 'deny' | 'ask' | 'allow';

export const NO_POLICY: Policy = { source: '', strict: false, lockLevel: false, allowEnableAll: true, allowUserLocations: true, trustedLocations: [], fileRead: 'ask', fileWrite: 'ask', shell: 'ask', mail: 'ask' };

/** От самого строгого к самому мягкому. */
const STRICTNESS: MacroLevel[] = ['disableAll', 'signedOnly', 'disableNotify', 'enableAll'];
const rank = (l: MacroLevel) => STRICTNESS.indexOf(l);

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Разобрать ответ оболочки. Неизвестные поля пропускаются; неверное значение известного поля — строгий режим. */
export function parsePolicy(reply: { policy: unknown; source?: string; problem?: string; untrusted?: boolean }): Policy {
  // Пустой ответ (старая или неполная оболочка): политики нет.
  if (!reply) return NO_POLICY;
  const source = reply.source ?? '';
  const strict = (problem: string): Policy => ({ ...NO_POLICY, source, strict: true, problem, lockLevel: true, allowEnableAll: false, allowUserLocations: false, fileRead: 'deny', fileWrite: 'deny', shell: 'deny', mail: 'deny' });
  if (reply.untrusted || (reply.problem && !reply.policy)) return strict(reply.problem ?? 'файл политики не принят');
  if (!reply.policy) return NO_POLICY;
  if (!isObj(reply.policy) || reply.policy.version !== 1) return strict('неверный формат политики');
  const m = reply.policy.macros;
  if (m === undefined) return { ...NO_POLICY, source };
  if (!isObj(m)) return strict('раздел «macros» имеет неверный формат');
  const out: Policy = { ...NO_POLICY, source, trustedLocations: [] };
  if (m.level !== undefined) {
    if (typeof m.level !== 'string' || !STRICTNESS.includes(m.level as MacroLevel)) return strict(`неизвестный уровень «${String(m.level)}»`);
    out.level = m.level as MacroLevel;
  }
  for (const key of ['lockLevel', 'allowEnableAll', 'allowUserLocations'] as const) {
    const v = m[key];
    if (v === undefined) continue;
    if (typeof v !== 'boolean') return strict(`поле «${key}» должно быть true или false`);
    out[key] = v;
  }
  if (m.permissions !== undefined) {
    if (!isObj(m.permissions)) return strict('«permissions» должно быть объектом');
    for (const key of ['fileRead', 'fileWrite', 'shell', 'mail'] as const) {
      const v = m.permissions[key];
      if (v === undefined) continue;
      if (v !== 'deny' && v !== 'ask' && v !== 'allow') return strict(`поле «permissions.${key}» должно быть deny, ask или allow`);
      out[key] = v;
    }
  }
  if (m.trustedLocations !== undefined) {
    if (!Array.isArray(m.trustedLocations)) return strict('«trustedLocations» должно быть списком');
    for (const l of m.trustedLocations) {
      if (!isObj(l) || typeof l.path !== 'string' || !isTrustablePath(l.path)) return strict('неверная запись в «trustedLocations»');
      out.trustedLocations.push({ path: l.path, subfolders: l.subfolders === true });
    }
  }
  return out;
}

/** Действующие параметры: настройки пользователя с наложенной политикой. */
export function effectiveSecurity(user: MacroSecurity, p: Policy): MacroSecurity {
  if (p.strict) return { level: 'disableAll', trustedLocations: [] };
  let level = user.level;
  if (p.level) level = p.lockLevel || rank(p.level) < rank(level) ? p.level : level;
  if (!p.allowEnableAll && level === 'enableAll' && p.level !== 'enableAll') level = 'disableNotify';
  return { level, trustedLocations: [...p.trustedLocations, ...(p.allowUserLocations ? user.trustedLocations : [])] };
}

let current: Policy | null = null;
let loading: Promise<Policy> | null = null;

/** Действующая политика; `null`, пока оболочка не ответила. */
export function currentPolicy(): Policy | null { return current; }

/** Прочитать политику (один раз за запуск). */
export function initPolicy(): Promise<Policy> {
  loading ??= readPolicy().then((r) => (current = parsePolicy(r)), (e) => (current = parsePolicy({ policy: null, problem: String(e) })));
  return loading;
}

/** Для тестов: подставить ответ оболочки. */
export function applyPolicyReply(reply: Parameters<typeof parsePolicy>[0]): void {
  current = parsePolicy(reply);
  loading = Promise.resolve(current);
}

/** Действующие настройки с учётом политики (для решения по файлу). */
export function activeSecurity(): MacroSecurity {
  return effectiveSecurity(loadSecurity(), current ?? NO_POLICY);
}

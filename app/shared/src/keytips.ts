// SPDX-License-Identifier: AGPL-3.0-or-later
// Alt-подсказки ленты (KeyTips), как в русском Office: Alt или F10 — буквы на вкладках,
// буква вкладки — буквы на командах. Действуют в любой раскладке: берётся клавиша, а не символ.

/** Русская буква на клавише (ЙЦУКЕН) по её физическому коду. */
const KEYS: Record<string, string> = Object.fromEntries([
  ...'QWERTYUIOP'.split('').map((k, i) => [`Key${k}`, 'ЙЦУКЕНГШЩЗ'[i]]),
  ...'ASDFGHJKL'.split('').map((k, i) => [`Key${k}`, 'ФЫВАПРОЛД'[i]]),
  ...'ZXCVBNM'.split('').map((k, i) => [`Key${k}`, 'ЯЧСМИТЬ'[i]]),
  ['BracketLeft', 'Х'], ['BracketRight', 'Ъ'], ['Semicolon', 'Ж'], ['Quote', 'Э'], ['Comma', 'Б'], ['Period', 'Ю'], ['Backquote', 'Ё'],
  ...'1234567890'.split('').flatMap((d) => [[`Digit${d}`, d], [`Numpad${d}`, d]]),
]);
const ALPHABET = 'ЯСЛЫРОФВАПГДКНТМИБЕУШЩЗЦЧЬЭЮЖХЙЪЁ123456789';
/** Буквы вкладок русского Office. */
const TABS: Record<string, string> = { Файл: 'Ф', Главная: 'Я', Вставка: 'С', Макет: 'З', 'Разметка страницы': 'З', Формулы: 'Л', Данные: 'Ы', Рецензирование: 'Р', Вид: 'О' };

/** Раздаёт коды из одной или двух букв так, что ни один код не начинает другой. */
export function assignKeys(items: { label: string; fixed?: string }[]): string[] {
  const out: string[] = items.map(() => '');
  const firsts = new Set<string>();
  items.forEach((it, i) => {
    if (it.fixed && !firsts.has(it.fixed)) { out[i] = it.fixed; firsts.add(it.fixed); }
  });
  const letters = (label: string) => [...label.toUpperCase()].filter((c) => ALPHABET.includes(c));
  const groups = new Map<string, number[]>();
  items.forEach((it, i) => {
    if (out[i]) return;
    // Первая буква названия; если занята кодом из одной буквы — следующая свободная.
    const first = [...letters(it.label), ...ALPHABET].find((c) => !firsts.has(c)) ?? ALPHABET[0];
    groups.set(first, [...(groups.get(first) ?? []), i]);
  });
  for (const [first, members] of groups) {
    if (members.length === 1) { out[members[0]] = first; continue; }
    const used = new Set<string>();
    for (const i of members) {
      const second = [...letters(items[i].label).slice(1), ...ALPHABET].find((c) => !used.has(c)) ?? '';
      used.add(second);
      out[i] = first + second;
    }
  }
  return out;
}

interface Tip { code: string; el: HTMLElement; badge: HTMLElement }

export function attachKeyTips(tabsEl: HTMLElement, bodyEl: HTMLElement): void {
  let armed = false;
  let level: 'tabs' | 'commands' | null = null;
  let typed = '';
  let tips: Tip[] = [];

  const clear = () => { for (const t of tips) t.badge.remove(); tips = []; typed = ''; };
  const stop = () => { clear(); level = null; };
  const visible = (el: HTMLElement) => !el.hidden && el.getClientRects().length > 0;
  const nameOf = (el: HTMLElement) => (el instanceof HTMLSelectElement ? '' : el.textContent?.trim())
    || el.getAttribute('aria-label') || el.title.replace(/\s*\(.*\)$/, '');

  const show = (next: 'tabs' | 'commands') => {
    clear();
    level = next;
    const box = next === 'tabs' ? tabsEl : bodyEl;
    const found = Array.from(box.querySelectorAll<HTMLElement>('button:not(:disabled), select:not(:disabled), input:not(:disabled)')).filter(visible);
    const codes = assignKeys(found.map((el) => ({ label: nameOf(el), fixed: next === 'tabs' ? TABS[nameOf(el)] : undefined })));
    tips = found.map((el, i) => {
      const badge = document.createElement('div');
      badge.className = 'keytip';
      badge.textContent = codes[i];
      const r = el.getBoundingClientRect();
      badge.style.left = `${r.left + r.width / 2}px`;
      badge.style.top = `${r.bottom - 9}px`;
      document.body.append(badge);
      return { code: codes[i], el, badge };
    });
    if (!tips.length) stop();
  };

  /** Ленту ничего не закрывает: ни окно, ни меню «Файл». */
  const reachable = () => {
    const tab = Array.from(tabsEl.querySelectorAll<HTMLElement>('button')).find(visible);
    if (!tab) return false;
    const r = tab.getBoundingClientRect();
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !!top && tabsEl.contains(top);
  };

  const activate = (tip: Tip) => {
    if (level === 'tabs') {
      const file = tip.el.classList.contains('file');
      tip.el.click();
      if (file) stop(); else show('commands');
      return;
    }
    stop();
    tip.el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    if (tip.el instanceof HTMLSelectElement) {
      tip.el.focus();
      try { tip.el.showPicker(); } catch { /* список откроется стрелками */ }
    } else tip.el.click();
  };

  window.addEventListener('keydown', (e) => {
    const solitary = (e.key === 'Alt' || e.key === 'F10') && !e.ctrlKey && !e.shiftKey && !e.metaKey;
    if (!level) {
      armed = e.key === 'Alt' && solitary && !e.repeat ? true : false;
      if (e.key === 'F10' && solitary && reachable()) { e.preventDefault(); e.stopImmediatePropagation(); show('tabs'); }
      return;
    }
    if (['Shift', 'Control', 'Meta', 'CapsLock'].includes(e.key)) return;
    if (solitary || e.key === 'Escape') {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.key === 'Escape' && level === 'commands') show('tabs'); else stop();
      return;
    }
    const letter = /^[а-яё]$/i.test(e.key) ? e.key.toUpperCase() : KEYS[e.code];
    if (!letter || e.ctrlKey || e.metaKey) { stop(); return; }
    e.preventDefault();
    e.stopImmediatePropagation();
    const next = typed + letter;
    const left = tips.filter((t) => t.code.startsWith(next));
    if (!left.length) return; // нет такой подсказки: ждём другую букву
    typed = next;
    for (const t of tips) t.badge.hidden = !left.includes(t);
    const exact = left.find((t) => t.code === typed);
    if (exact) activate(exact);
  }, true);
  window.addEventListener('keyup', (e) => {
    if (e.key !== 'Alt' || !armed) return;
    armed = false;
    if (reachable()) { e.preventDefault(); show('tabs'); }
  }, true);
  // Alt+щелчок, Alt+колесо, переключение окон — не вызов подсказок.
  const cancel = () => { armed = false; if (level) stop(); };
  for (const type of ['mousedown', 'wheel', 'resize', 'blur'] as const) window.addEventListener(type, (e) => { if (type !== 'blur' || e.target === window) cancel(); }, true);
}

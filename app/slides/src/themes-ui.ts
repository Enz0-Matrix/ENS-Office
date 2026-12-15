// SPDX-License-Identifier: AGPL-3.0-or-later
// Темы оформления ENS-Slides — те же, что в ENS-Table и ENS-Text (CSS, список и настройки общие): меняют вид программы;
// слайды и файл остаются как есть.

import '../../shared/src/themes.css';
import '../../shared/src/themes2.css';
import {
  THEMES, migrateRemovedTheme, isBuiltinTheme, allThemes, applyTheme, themeHasOptions, openThemeSettings, readThemeFiles, setCustomThemes, setHiddenThemes, systemReducesMotion, themeById, themeTemplate,
} from '../../shared/src/themes';
import { copyText } from '../../shared/src/platform';
import { showThemeHelp } from '../../shared/src/themes-help';
import { startSeasonAuto, seasonManualPick, setSeasonAuto, SEASON_HINT } from '../../shared/src/themes-season';
import { saveSettings, settings } from '../../shared/src/settings';

type Dialog = (build: (box: HTMLElement, close: () => void) => void) => void;
let dialog: Dialog = () => {};
let toast: (text: string) => void = () => {};
/** Окно и сообщение берутся у программы (main.ts), чтобы у тем было то же оформление, что у остальных окон Slides. */
export function bindThemeUi(d: Dialog, t: (text: string) => void): void { dialog = d; toast = t; }

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') e.className = String(v);
    else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v as EventListener);
    else if (v !== undefined && v !== false) (e as unknown as Record<string, unknown>)[k] = v;
  }
  e.append(...kids);
  return e;
}


const BUILTIN = { has: isBuiltinTheme };
void THEMES;

/** Включить тему из настроек: атрибуты для CSS, цвет листа. */
export function setTheme(): void {
  applyTheme(settings.theme, { theme: {} as never, render: () => {} }, settings.themeMotion, settings.themeMotionForced);
}

export function initThemes(): void {
  setHiddenThemes(settings.hiddenThemes);
  setCustomThemes(settings.customThemes);
  const migrated = migrateRemovedTheme();
  setTheme();
  startSeasonAuto(setTheme);
  if (migrated) setTimeout(() => toast(migrated), 1500);
}

function loadThemeFile(done: () => void): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.multiple = true; // можно выбрать сразу несколько файлов (например, все темы из каталога)
  input.accept = '.json,.enstheme,application/json';
  input.addEventListener('change', async () => {
    if (!input.files?.length) return;
    const { themes, errors } = await readThemeFiles([...input.files]);
    if (errors.length) toast(errors.join(' '));
    if (!themes.length) return;
    settings.customThemes = [...settings.customThemes.filter((x) => !themes.some((t) => t.id === x.id)), ...themes];
    settings.theme = themes[themes.length - 1].id;
    saveSettings();
    setCustomThemes(settings.customThemes);
    setTheme();
    toast(themes.length === 1 ? `Тема «${themes[0].name}» добавлена и включена.` : `Добавлено тем: ${themes.length}, включена «${themes[themes.length - 1].name}».`);
    done();
  });
  input.click();
}

/** «Вид → Тема»: выбор темы оформления. */
export function themeDialog(): void {
  dialog((box, close) => {
    const reduce = systemReducesMotion();
    const moving = settings.themeMotion && (!reduce || settings.themeMotionForced);
    const reopen = () => { close(); themeDialog(); };
    const list = el('div', { class: 'theme-list' }, ...allThemes().map((t) => el('button', {
      class: `theme-row${t.id === settings.theme ? ' on' : ''}`,
      onclick: () => { settings.theme = t.id; seasonManualPick(); saveSettings(); setTheme(); reopen(); },
    }, el('b', { textContent: `${t.id === settings.theme ? '✓ ' : ''}${t.name}` }), el('span', { textContent: ` — ${t.note}` }))));
    const extra = el('div', { class: 'theme-extra' },
      el('button', {
        textContent: moving ? 'Выключить анимацию темы' : reduce ? 'Включить анимацию темы (в системе она уменьшена)' : 'Включить анимацию темы',
        onclick: () => { settings.themeMotion = !moving; settings.themeMotionForced = !moving && reduce; saveSettings(); setTheme(); reopen(); },
      }),
      el('button', { textContent: `${settings.seasonAuto ? '✓ ' : ''}Менять тему автоматически по сезону`, title: SEASON_HINT, onclick: () => { setSeasonAuto(!settings.seasonAuto, setTheme); toast(settings.seasonAuto ? `Тема будет меняться по сезону. ${SEASON_HINT}` : 'Автосмена темы по сезону выключена.'); reopen(); } }),
      ...(themeHasOptions() ? [el('button', { textContent: 'Настройки темы…', onclick: () => { close(); openThemeSettings(themeById(settings.theme).name); } })] : []),
      el('button', { textContent: 'Загрузить тему из файла…', onclick: () => loadThemeFile(reopen) }),
      el('button', { textContent: 'Где взять темы…', onclick: () => showThemeHelp(() => loadThemeFile(reopen), toast) }),
      el('button', {
        textContent: 'Сохранить копию темы (в буфер обмена)',
        onclick: () => { void copyText(themeTemplate(settings.theme)).then(() => toast('Копия темы скопирована (цвета, правила, частицы, декор). Вставьте в Блокнот, поправьте и сохраните как .json.')); },
      }),
      el('button', {
        textContent: 'Скрыть выбранную тему из списка', disabled: settings.theme === 'classic' || !BUILTIN.has(settings.theme),
        onclick: () => { settings.hiddenThemes = [...settings.hiddenThemes, settings.theme]; setHiddenThemes(settings.hiddenThemes); settings.theme = 'classic'; saveSettings(); setTheme(); reopen(); },
      }),
      ...(settings.hiddenThemes.length ? [el('button', { textContent: `Показать скрытые темы (${settings.hiddenThemes.length})`, onclick: () => { settings.hiddenThemes = []; setHiddenThemes([]); saveSettings(); reopen(); } })] : []),
      ...settings.customThemes.map((t) => el('button', {
        class: 'danger', textContent: `Удалить свою тему «${t.name}»`,
        onclick: () => { settings.customThemes = settings.customThemes.filter((x) => x.id !== t.id); if (settings.theme === t.id) settings.theme = 'classic'; saveSettings(); setCustomThemes(settings.customThemes); setTheme(); reopen(); },
      })),
    );
    box.append(el('h2', { textContent: 'Тема оформления' }), el('p', { textContent: 'Меняет вид программы. Слайды, файл и печать остаются как есть.' }), list, extra,
      el('div', { class: 'dlg-actions' }, el('button', { class: 'primary', textContent: 'Готово', onclick: close })));
  });
}

// SPDX-License-Identifier: AGPL-3.0-or-later
// Правый щелчок: меню программы вместо меню браузера. Shift + правый щелчок оставляет системное (варианты браузера, если нашу проверку выключили).

import { run } from '../../shared/src/commands';
import { popMenu, type MenuItem } from './popmenu';

export interface ContextHost {
  /** Щелчок по объекту на холсте: выделить его (если не выделен). */
  pickObject(id: number): void;
  pickSlide(index: number): void;
  editObject(id: number): void;
  canEdit(id: number): boolean;
  /** Варианты замены для подчёркнутого слова в надписи. */
  spelling(x: number, y: number): Promise<MenuItem[]>;
}

const cmd = (label: string, id: string, arg?: string): MenuItem => ({ label, run: () => run(id, arg) });

export function initContextMenu(host: ContextHost): void {
  document.addEventListener('contextmenu', (e) => {
    // Поля ввода и диалоги уже обслужены общим меню (input-menu); в показе своё поведение.
    if (e.defaultPrevented || e.shiftKey) return;
    const t = e.target as HTMLElement;
    if (t.closest('.show')) return;
    e.preventDefault();
    if (t.closest('.ProseMirror')) {
      const { clientX: x, clientY: y } = e;
      void host.spelling(x, y).then((spell) => popMenu(x, y, [
        ...spell,
        { label: 'Вырезать', run: () => document.execCommand('cut') },
        { label: 'Копировать', run: () => document.execCommand('copy') },
        cmd('Вставить только текст', 'edit.pasteText'),
        '-', cmd('Шрифт…', 'format.fontDialog'), cmd('Регистр: следующий вариант', 'format.case'), cmd('Очистить форматирование', 'format.clear'),
      ]));
      return;
    }
    const thumb = t.closest<HTMLElement>('.thumb');
    if (thumb) {
      host.pickSlide(Number(thumb.dataset.i));
      popMenu(e.clientX, e.clientY, [cmd('Создать слайд', 'slide.new'), cmd('Дублировать слайд', 'slide.duplicate'), cmd('Удалить слайд', 'slide.delete'), '-', cmd('Переместить выше', 'slide.up'), cmd('Переместить ниже', 'slide.down'), '-', cmd('Показ с этого слайда', 'show.current')]);
      return;
    }
    const obj = t.closest<HTMLElement>('.canvas .slide > .obj');
    if (obj) {
      const id = Number(obj.dataset.id);
      host.pickObject(id);
      popMenu(e.clientX, e.clientY, [
        cmd('Вырезать', 'edit.cut'), cmd('Копировать', 'edit.copy'), cmd('Вставить', 'edit.paste'), cmd('Специальная вставка…', 'edit.pasteSpecial'),
        '-', { label: 'Изменить текст', run: () => host.editObject(id), disabled: !host.canEdit(id) }, cmd('Формат по образцу', 'format.painter'), cmd('Формат фигуры…', 'format.shape'), cmd('Размер и положение…', 'format.size'), ...(obj.classList.contains('obj-pic') ? [cmd('Обрезка', 'format.crop')] : []), ...(obj.classList.contains('obj-chart') ? [cmd('Данные и оформление диаграммы…', 'chart.edit')] : []),
        cmd('На передний план', 'arrange.front'), cmd('На задний план', 'arrange.back'), cmd('Область анимации', 'anim.pane'),
        '-', cmd('Дублировать', 'edit.duplicate'), cmd('Удалить', 'edit.delete'),
      ]);
      return;
    }
    if (t.closest('.stage')) popMenu(e.clientX, e.clientY, [cmd('Вставить', 'edit.paste'), cmd('Специальная вставка…', 'edit.pasteSpecial'), cmd('Выделить все', 'edit.selectAll'), '-', cmd('Создать слайд', 'slide.new'), cmd('Тема оформления…', 'view.theme')]);
  });
}

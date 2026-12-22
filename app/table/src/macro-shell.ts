// SPDX-License-Identifier: AGPL-3.0-or-later
// Запуск программы из макроса (`Shell`, ADR-039): вопрос с полной командой на каждый запуск, «разрешить
// всегда» нет, политика организации может запретить. Только в установленной программе.
import type { Permission } from './macro-policy';

export interface ShellDeps {
  desktop: boolean;
  policy(): { shell: Permission };
  ask(command: string): Promise<boolean>;
  run(command: string): Promise<number>;
}

/** Невидимые знаки и смена направления письма: с ними в вопросе видно не то, что выполнится. */
const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/;
const MAX_LENGTH = 8000;

export class ProgramAccess {
  private deps: ShellDeps;
  /** После отказа в этом запуске макроса больше не спрашиваем: цикл не должен засыпать вопросами. */
  private refused = false;
  constructor(deps: ShellDeps) { this.deps = deps; }

  /** Номер процесса или код ошибки VBA со знаком минус. */
  async handle(command: string): Promise<number> {
    if (!command.trim() || command.length > MAX_LENGTH || HIDDEN.test(command)) return -5;
    if (!this.deps.desktop) return -429;
    if (this.refused || this.deps.policy().shell === 'deny') return -70;
    if (!(await this.deps.ask(command))) {
      this.refused = true;
      return -70;
    }
    try { return await this.deps.run(command); } catch { return -53; }
  }
}

// SPDX-License-Identifier: AGPL-3.0-or-later
// Орфография в ENS-Dialog: поля, где пишут сами, — письмо и тема, подпись, чат, заметки.

import { installInputMenu } from '../../shared/src/input-menu';
import { initFieldSpelling } from '../../shared/src/proof/fields';
import { misspelledWords, proofEnabled, setProofEnabled, startProof } from '../../shared/src/proof/proof';
import { isKnownWord } from '../../shared/src/proof/userdict';

const AREAS = 'textarea:not([readonly]), input[name="subject"], .dlg-say input[name="text"], .dlg-sig-edit';

export function initSpelling(): void {
  startProof({ roots: () => [...document.querySelectorAll<HTMLElement>(AREAS)], ignored: isKnownWord });
  // Своё меню полей ввода (как в других редакторах): в нём варианты замены.
  installInputMenu();
  initFieldSpelling();
}

export { misspelledWords, proofEnabled, setProofEnabled };

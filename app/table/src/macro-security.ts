// SPDX-License-Identifier: AGPL-3.0-or-later
// Безопасность макросов — общий код (app/shared/src/macro); здесь только профиль ENS-Table.
import { setMacroProfile } from '../../shared/src/macro/security';

setMacroProfile({ key: 'ens-table.macroSecurity', ofFile: 'книги', files: 'Книги' });

export * from '../../shared/src/macro/security';

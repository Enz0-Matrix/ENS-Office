// SPDX-License-Identifier: AGPL-3.0-or-later
// `tauri android init` ставит стандартный значок Tauri: заменяем нашим (src-tauri/icons/android).
// Вызывается из tauri.android.conf.json перед сборкой. Значки пересобрать: `npx tauri icon
// src-tauri/icons/android-src/manifest.json -o <временная папка>` и взять из неё папку android.
import { cpSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const res = fileURLToPath(new URL('../src-tauri/gen/android/app/src/main/res', import.meta.url));
if (!existsSync(res)) throw new Error(`нет проекта Android (${res}): сначала tauri android init`);
cpSync(fileURLToPath(new URL('../src-tauri/icons/android', import.meta.url)), res, { recursive: true });
console.log('Значок ENS-Table для Android установлен.');

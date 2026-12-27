// SPDX-License-Identifier: AGPL-3.0-or-later
// `tauri android init` ставит стандартный значок Tauri: заменяем значком приложения (src-tauri/icons/android).
// Вызывается из tauri.android.conf.json перед сборкой, в каталоге приложения. Значки Text, PDF, Dialog и Slides
// пересобирает tools/android-icons-gen.py из настольного icon.png. Значки Table собраны так:
// `npx tauri icon src-tauri/icons/android-src/manifest.json -o <временная папка>` и взять из неё папку android.
import { cpSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const res = resolve('src-tauri/gen/android/app/src/main/res');
if (!existsSync(res)) throw new Error(`нет проекта Android (${res}): сначала tauri android init`);
cpSync(resolve('src-tauri/icons/android'), res, { recursive: true });
console.log('Значок приложения для Android установлен.');

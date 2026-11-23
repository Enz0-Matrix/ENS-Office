// SPDX-License-Identifier: AGPL-3.0-or-later
// Версия ENS-Slides: единый источник — поле version в app/slides/package.json; tauri.conf.json берёт его оттуда же.
import { version } from '../package.json';

export const APP_VERSION: string = version;

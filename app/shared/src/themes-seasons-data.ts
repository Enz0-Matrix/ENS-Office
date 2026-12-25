// SPDX-License-Identifier: AGPL-3.0-or-later
// Сезонные темы, вшитые в программу из файлов `themes/seasons/*.json` (тот же формат, что у загружаемых тем;
// расширения формата: themes-extras.ts, README рядом с файлами). Номер темы = ключ ниже. Правила автосмены по дате: themes-season.ts.

import newyear from '../../../themes/seasons/newyear.json';
import winter from '../../../themes/seasons/winter.json';
import spring from '../../../themes/seasons/spring.json';
import summer from '../../../themes/seasons/summer.json';
import autumn from '../../../themes/seasons/autumn.json';

export const SEASON_JSON: Record<string, Record<string, unknown>> = { newyear, winter, spring, summer, autumn };

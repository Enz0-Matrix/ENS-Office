// Встроенные свободные шрифты (OFL) с теми же размерами символов, что у шрифтов
// Office. В файле остаётся привычное имя (Calibri, Arial…), а если такого шрифта
// в системе нет (РЕД ОС, Linux), рисуется аналог — вёрстка не «плывёт».

import '@fontsource/carlito/400.css';
import '@fontsource/carlito/700.css';
import '@fontsource/carlito/400-italic.css';
import '@fontsource/carlito/700-italic.css';
import '@fontsource/caladea/400.css';
import '@fontsource/caladea/700.css';
import '@fontsource/arimo/400.css';
import '@fontsource/arimo/700.css';
import '@fontsource/tinos/400.css';
import '@fontsource/tinos/700.css';
import '@fontsource/cousine/400.css';
import '@fontsource/cousine/700.css';
import '@fontsource/roboto-condensed/400.css';
import '@fontsource/roboto-condensed/700.css';
// Свободные шрифты (OFL), которые часто встречаются в документах и презентациях: ставятся вместе с программой
// и рисуются как есть, а не аналогом. Только кириллица и латиница, обычный и полужирный; файл шрифта грузится,
// только когда текст им действительно набран.
import '@fontsource/open-sans/cyrillic-400.css';
import '@fontsource/open-sans/cyrillic-700.css';
import '@fontsource/open-sans/latin-400.css';
import '@fontsource/open-sans/latin-700.css';
import '@fontsource/commissioner/cyrillic-400.css';
import '@fontsource/commissioner/cyrillic-700.css';
import '@fontsource/commissioner/latin-400.css';
import '@fontsource/commissioner/latin-700.css';
import '@fontsource/play/cyrillic-400.css';
import '@fontsource/play/cyrillic-700.css';
import '@fontsource/play/latin-400.css';
import '@fontsource/play/latin-700.css';
import '@fontsource/roboto/cyrillic-400.css';
import '@fontsource/roboto/cyrillic-700.css';
import '@fontsource/roboto/latin-400.css';
import '@fontsource/roboto/latin-700.css';
import '@fontsource/montserrat/cyrillic-400.css';
import '@fontsource/montserrat/cyrillic-700.css';
import '@fontsource/montserrat/latin-400.css';
import '@fontsource/montserrat/latin-700.css';
import '@fontsource/pt-sans/cyrillic-400.css';
import '@fontsource/pt-sans/cyrillic-700.css';
import '@fontsource/pt-sans/latin-400.css';
import '@fontsource/pt-sans/latin-700.css';
import '@fontsource/pt-serif/cyrillic-400.css';
import '@fontsource/pt-serif/cyrillic-700.css';
import '@fontsource/pt-serif/latin-400.css';
import '@fontsource/pt-serif/latin-700.css';
import '@fontsource/fira-sans/cyrillic-400.css';
import '@fontsource/fira-sans/cyrillic-700.css';
import '@fontsource/fira-sans/latin-400.css';
import '@fontsource/fira-sans/latin-700.css';
import '@fontsource/noto-sans/cyrillic-400.css';
import '@fontsource/noto-sans/cyrillic-700.css';
import '@fontsource/noto-sans/latin-400.css';
import '@fontsource/noto-sans/latin-700.css';
import '@fontsource/source-sans-3/cyrillic-400.css';
import '@fontsource/source-sans-3/cyrillic-700.css';
import '@fontsource/source-sans-3/latin-400.css';
import '@fontsource/source-sans-3/latin-700.css';
import '@fontsource/inter/cyrillic-400.css';
import '@fontsource/inter/cyrillic-700.css';
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-700.css';
import condensedCyrillic from '@fontsource/roboto-condensed/files/roboto-condensed-cyrillic-300-normal.woff2?url';
import condensedLatin from '@fontsource/roboto-condensed/files/roboto-condensed-latin-300-normal.woff2?url';

/** Инженерный шрифт: узкий, светлый, с кириллицей — открытый аналог Bahnschrift Light (OFL). */
export const ENGINEERING_FONT = 'Roboto Condensed Light';
for (const [url, range] of [
  [condensedCyrillic, 'U+0301,U+0400-045F,U+0490-0491,U+04B0-04B1,U+2116'],
  [condensedLatin, 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD'],
]) {
  const face = new FontFace(ENGINEERING_FONT, `url(${url}) format("woff2")`, { weight: '400', unicodeRange: range });
  document.fonts.add(face);
  void face.load();
}

/** Шрифт Office → встроенный аналог. */
const SUBSTITUTES: Record<string, string> = {
  calibri: 'Carlito',
  cambria: 'Caladea',
  arial: 'Arimo',
  helvetica: 'Arimo',
  'liberation sans': 'Arimo',
  'times new roman': 'Tinos',
  'liberation serif': 'Tinos',
  'courier new': 'Cousine',
  'liberation mono': 'Cousine',
  'source sans pro': 'Source Sans 3',
  bahnschrift: ENGINEERING_FONT,
  'bahnschrift light': ENGINEERING_FONT,
};

/** Шрифты, вложенные в программу (OFL, см. THIRD_PARTY_NOTICES.md): есть всегда, в любой системе. */
export const BUNDLED_FONTS = ['Open Sans', 'Commissioner', 'Play', 'Roboto', 'Montserrat', 'PT Sans', 'PT Serif', 'Fira Sans', 'Noto Sans', 'Source Sans 3', 'Inter'];

/** Шрифт, которым рисуется текст, если ни шрифта, ни его аналога нет (первый в запасном списке fontStack). */
export const FALLBACK_FONT = 'Carlito';

export const isBundled = (name: string): boolean => BUNDLED_FONTS.some((f) => f.toLowerCase() === name.trim().toLowerCase());

const OFFICE_BASE = ['Calibri', 'Cambria', 'Arial', 'Times New Roman', 'Courier New', 'Verdana', 'Tahoma', 'Segoe UI', 'Inter', ENGINEERING_FONT, 'Roboto Condensed'];

/** Список шрифтов ленты: шрифты Office (с аналогами) и вложенные. */
export const OFFICE_FONTS = [...new Set([...OFFICE_BASE, ...BUNDLED_FONTS])];

const requested = new Set<string>();
/** Canvas сам не загружает веб-шрифт: просим браузер загрузить вложенный шрифт при первом обращении. Когда загрузка
 *  закончится, document.fonts пришлёт «loadingdone» — по нему сетка перерисовывается (grid.ts). */
function requestBundled(name: string): void {
  const face = BUNDLED_FONTS.find((f) => f.toLowerCase() === name.trim().toLowerCase());
  if (!face || requested.has(face) || typeof document === 'undefined' || !document.fonts) return;
  requested.add(face);
  for (const w of ['400', '700']) void document.fonts.load(`${w} 16px "${face}"`, 'AaЖж').catch(() => []);
}

/** Список шрифтов для CSS/Canvas: сам шрифт, его аналог, затем запасные. */
export function fontStack(name?: string): string {
  const parts: string[] = [];
  if (name) {
    requestBundled(name);
    parts.push(`"${name}"`);
    const sub = SUBSTITUTES[name.toLowerCase()];
    if (sub) parts.push(`"${sub}"`);
  }
  parts.push(`"${FALLBACK_FONT}"`, '"Arimo"', 'sans-serif');
  return parts.join(', ');
}

/** Загрузить встроенные шрифты до первой отрисовки Canvas. */
export async function loadFonts(): Promise<void> {
  const faces = ['Carlito', 'Caladea', 'Arimo', 'Tinos', 'Cousine', 'Roboto Condensed', ENGINEERING_FONT];
  const loads: Promise<unknown>[] = [];
  for (const face of faces) {
    for (const weight of ['400', '700']) {
      loads.push(document.fonts.load(`${weight} 15px "${face}"`, 'Ая'));
    }
  }
  loads.push(document.fonts.load('italic 400 15px "Carlito"', 'Ая'));
  await Promise.allSettled(loads);
}

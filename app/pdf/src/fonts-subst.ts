// SPDX-License-Identifier: AGPL-3.0-or-later
// Какой свободный шрифт из public/fonts взять вместо того, в котором нет нужных букв.

export interface FontTraits { name: string; flags: number; weight: number; italicAngle: number }

/** `want` — семейство, выбранное пользователем: начертание всё равно берётся от прежнего шрифта. */
export function substitute(f: FontTraits, want?: string): { file: string; family: string } {
  const name = f.name.replace(/^[A-Z]{6}\+/, '').toLowerCase();
  const bold = /bold|black|heavy|demi/.test(name) || f.weight >= 600 || (f.flags & (1 << 18)) !== 0;
  const italic = /italic|oblique/.test(name) || f.italicAngle !== 0 || (f.flags & 64) !== 0;
  const family = want ?? (/calibri|carlito/.test(name) ? 'Carlito'
    : /courier|mono|consol/.test(name) || (f.flags & 1) !== 0 ? 'LiberationMono'
    : /times|cambria|georgia|roman|tinos|pt.?serif|(^|[^s])serif|liberationserif/.test(name) && !/sans/.test(name) ? 'LiberationSerif'
    : /arial|helvetica|sans|verdana|tahoma|segoe/.test(name) ? 'LiberationSans'
    : (f.flags & 2) !== 0 ? 'LiberationSerif' : 'LiberationSans');
  const style = bold && italic ? 'BoldItalic' : bold ? 'Bold' : italic ? 'Italic' : 'Regular';
  return { file: `${family}-${style}`, family: family.replace(/^Liberation/, 'Liberation ') };
}

export const FONT_FILES = ['LiberationSans', 'LiberationSerif', 'LiberationMono', 'Carlito'].flatMap((f) => ['Regular', 'Bold', 'Italic', 'BoldItalic'].map((s) => `${f}-${s}`));

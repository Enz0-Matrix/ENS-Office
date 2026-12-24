// SPDX-License-Identifier: AGPL-3.0-or-later
// Звук переходов и анимаций (как в PowerPoint): файл WAV лежит в Pres.media и внутри PPTX; свои звуки Office не поставляются.

import type { Pres, Sound } from './model';

const playing = new Set<HTMLAudioElement>();

/** Проиграть звук в показе или просмотре; loop — по кругу до следующего звука. */
export function playSound(pres: Pres, s: Sound, delay = 0): void {
  const url = pres.media[s.media];
  if (!url) return;
  const a = new Audio(url);
  a.loop = !!s.loop;
  if (s.vol != null) a.volume = Math.max(0, Math.min(1, s.vol));
  const timer = window.setTimeout(() => {
    for (const other of playing) if (other.loop) { other.pause(); playing.delete(other); }
    a.onended = () => playing.delete(a);
    void a.play().catch(() => playing.delete(a));
  }, delay);
  a.onpause = () => window.clearTimeout(timer);
  playing.add(a);
}

export function stopSounds(): void {
  for (const a of playing) { a.pause(); a.dispatchEvent(new Event('pause')); }
  playing.clear();
}

/** Спросить у пользователя WAV и положить в презентацию. */
export function pickSound(pres: Pres, done: (s: Sound) => void, fail: (text: string) => void): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.wav,audio/wav';
  input.id = 'sound-input';
  input.hidden = true;
  input.onchange = () => {
    const f = input.files?.[0];
    input.remove();
    if (!f) return;
    if (!/\.wav$/i.test(f.name)) { fail('PowerPoint принимает для этого только звук WAV.'); return; }
    const reader = new FileReader();
    reader.onload = () => {
      let n = 1;
      while (pres.media[`sound${n}.wav`]) n++;
      const key = `sound${n}.wav`;
      pres.media[key] = String(reader.result).replace(/^data:[^;,]*/, 'data:audio/wav');
      done({ media: key, name: f.name });
    };
    reader.readAsDataURL(f);
  };
  document.querySelector('#sound-input')?.remove();
  document.body.append(input);
  input.click();
}

// SPDX-License-Identifier: AGPL-3.0-or-later
// Печать: листы снимаются картинками (150 точек на дюйм) в скрытую область и отдаются печати системы, как в
// ENS-Slides. Бумага берётся по первому листу; листы другой формы вписываются в неё.

export interface PrintHost {
  sizes: { w: number; h: number }[];
  render(page: number, width: number, height: number): Promise<ArrayBuffer>;
  area: HTMLElement;
  toast(text: string): void;
}

const DPI = 150;
let busy = false;

export async function printDocument(host: PrintHost): Promise<void> {
  if (busy) return;
  busy = true;
  const urls: string[] = [];
  const done = () => {
    host.area.replaceChildren();
    urls.forEach((u) => URL.revokeObjectURL(u));
    window.removeEventListener('afterprint', done);
    busy = false;
  };
  try {
    const canvas = document.createElement('canvas');
    const images: HTMLImageElement[] = [];
    for (let i = 0; i < host.sizes.length; i++) {
      if (host.sizes.length > 3) host.toast(`Готовлю к печати: ${i + 1} из ${host.sizes.length}…`);
      const w = Math.round((host.sizes[i].w * DPI) / 72), h = Math.round((host.sizes[i].h * DPI) / 72);
      canvas.width = w;
      canvas.height = h;
      canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(await host.render(i, w, h)), w, h), 0, 0);
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.92));
      if (!blob) throw new Error('не удалось подготовить лист к печати');
      const img = new Image();
      img.src = URL.createObjectURL(blob);
      urls.push(img.src);
      await img.decode();
      images.push(img);
    }
    host.area.replaceChildren(...images);
    let style = document.getElementById('print-page');
    if (!style) { style = document.createElement('style'); style.id = 'print-page'; document.head.append(style); }
    style.textContent = `@page { size: ${host.sizes[0].w}pt ${host.sizes[0].h}pt; margin: 0; }`;
    window.addEventListener('afterprint', done);
    window.print();
  } catch (e) {
    done();
    throw e;
  }
}

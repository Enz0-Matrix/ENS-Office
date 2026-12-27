// SPDX-License-Identifier: AGPL-3.0-or-later
// Сохранить небольшой файл JSON (отчёт «Что-то не так», настройка ленты): в установленной программе в выбранную
// папку (имеющиеся файлы не затираются), в браузере скачать.
import { inspectFile, isDesktop, pickFolder, saveFile } from './platform';

/** Возвращает, куда записано; `null` — пользователь передумал. */
export async function saveJsonFile(name: string, text: string, folderTitle: string): Promise<string | null> {
  const bytes = new TextEncoder().encode(text);
  if (!isDesktop) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([bytes], { type: 'application/json' }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    return name;
  }
  const folder = await pickFolder(folderTitle);
  if (!folder) return null;
  const sep = folder.includes('\\') ? '\\' : '/';
  for (let n = 1; ; n++) {
    const path = `${folder.replace(/[\\/]$/, '')}${sep}${n === 1 ? name : name.replace(/\.json$/, ` (${n}).json`)}`;
    if (await inspectFile(path).then(() => true, () => false)) continue;
    await saveFile(path, bytes, 0, true);
    return path;
  }
}

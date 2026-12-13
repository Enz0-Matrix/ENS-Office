#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Собирает архивы тем-файлов для выпуска: ens-themes-extra.zip (Космос, Диско, Матрица, Пустошь, Панцири, Броня) и
# ens-themes-seasons.zip (пять сезонных тем файлами, имена с пометкой «(из файла)», чтобы не путать со встроенными).
# К выпуску прикладываются вручную. Запуск из корня репозитория: tools/pack-themes.sh [каталог-результата, по умолчанию dist-themes]
set -euo pipefail
cd "$(dirname "$0")/.."
OUT="${1:-dist-themes}"
mkdir -p "$OUT"
python3 - "$OUT" <<'PY'
import json, sys, zipfile, pathlib
out = pathlib.Path(sys.argv[1])
themes = pathlib.Path('app/shared/themes')
HOWTO = """Как поставить тему из файла (ENS-Table и ENS-Text, ENS-Slides при поддержке тем)
1. Распакуйте архив в любую папку.
2. В программе: Вид, Тема, «Загрузить тему из файла…» (в ENS-Text: Вид, Тема, кнопка «Загрузить тему из файла…»).
3. Выберите нужные файлы .json (можно сразу несколько: выделите их мышью) и нажмите «Открыть». Тема включится, остальные появятся в списке тем.
4. Загруженные темы запоминаются. Убрать: в том же меню «Удалить свою тему…».
У тем с настройками (например, «Новогодняя») есть пункт «Настройки темы…».
Формат файла темы и свои темы: app/shared/themes/README.md в репозитории ENS-Office.
"""
def pack(zipname, files, rename=None):
    with zipfile.ZipFile(out / zipname, 'w', zipfile.ZIP_DEFLATED) as z:
        for f in files:
            data = json.loads(f.read_text(encoding='utf-8'))
            if rename:
                data['name'] = rename(data['name'])
            z.writestr(f.name, json.dumps(data, ensure_ascii=False, indent=1))
        z.writestr('КАК-ПОСТАВИТЬ.txt', HOWTO)
extra = [themes / f'{n}.json' for n in ('cosmos', 'disco', 'matrix', 'wasteland', 'panciri', 'bronya')]
pack('ens-themes-extra.zip', extra)
seasons = sorted((themes / 'seasons').glob('*.json'))
pack('ens-themes-seasons.zip', seasons, rename=lambda n: n if 'из файла' in n else f'{n} (из файла)')
print('готово:', out / 'ens-themes-extra.zip', out / 'ens-themes-seasons.zip')
PY

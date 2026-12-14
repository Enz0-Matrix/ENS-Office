"""Картинки установщика ENS-Dialog (NSIS): те же, что у ENS-Table, но в малиновых тонах (цвет интерфейса ENS-Dialog).
Запуск: python3 make_images.py (после `tauri icon`: нужен icons/64x64.png)."""

import importlib.util
from pathlib import Path

HERE = Path(__file__).parent
spec = importlib.util.spec_from_file_location('table_images', HERE.parent.parent.parent / 'table' / 'src-tauri' / 'installer' / 'make_images.py')
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)
m.HERE = HERE
m.ICON = HERE.parent / 'icons' / '64x64.png'
m.TOP = (0xd6, 0x33, 0x6c)
m.BOTTOM = (0xa8, 0x23, 0x4f)
m.LIGHT = (0xfb, 0xe3, 0xec)
m.main()

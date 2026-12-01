#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Проверка стиля глав книг (docs/book): без тире, эмодзи и «ИИ-оборотов».
Использование: python3 check_style.py [файл.md ...]  (без аргументов: все docs/book/**/*.md)
Код выхода 1, если найдены нарушения."""
import re, sys, pathlib

ROOT = pathlib.Path(__file__).resolve().parents[2]
DASHES = "—–‒―−"  # длинное, среднее, цифровое, горизонтальная черта, минус
EMOJI = re.compile("[\U0001F300-\U0001FAFF☀-➿⭐⬆✅❌⚠️]")
STOP = [
    r"не просто\b.{0,40}\bа\b", r"стоит отметить", r"важно отметить", r"\bключев(ой|ая|ое|ые|ых|ым)\b",
    r"\bмощн(ый|ая|ое|ые|ых)\b", r"\bбесшовн", r"\bдавайте\b", r"\bв мире\b", r"\bкрайне\b",
    r"\bнеобычайно\b", r"\bуникальн(ый|ая|ое|ые)\b", r"\bреволюци", r"\bпогрузимся\b", r"\bподводя итог\b",
    r"\bв современном\b", r"\bбез лишних слов\b", r"\bлегко и просто\b",
]
STOP_RE = [re.compile(p, re.I) for p in STOP]

def check(path):
    bad = []
    in_code = False
    for n, line in enumerate(path.read_text(encoding="utf-8").split("\n"), 1):
        if line.lstrip().startswith("```"):
            in_code = not in_code
            continue
        if in_code:
            continue
        for ch in DASHES:
            if ch in line:
                bad.append((n, f"тире/минус U+{ord(ch):04X}", line.strip()[:90]))
                break
        if EMOJI.search(line):
            bad.append((n, "эмодзи или значок", line.strip()[:90]))
        if re.search(r" - ", line) and not line.lstrip().startswith(("|", "-", "*")):
            bad.append((n, "дефис с пробелами вместо тире", line.strip()[:90]))
        for rx in STOP_RE:
            m = rx.search(line)
            if m:
                bad.append((n, f"оборот «{m.group(0)}»", line.strip()[:90]))
        if re.match(r"^\s*[-*]\s+\*\*[^*]+\*\*", line):
            bad.append((n, "жирное начало пункта списка", line.strip()[:90]))
    return bad

def main():
    files = [pathlib.Path(a) for a in sys.argv[1:]] or sorted((ROOT / "docs" / "book").rglob("*.md"))
    total = 0
    for f in files:
        for n, why, txt in check(f):
            print(f"{f}:{n}: {why}: {txt}")
            total += 1
    print(f"Нарушений: {total}")
    sys.exit(1 if total else 0)

if __name__ == "__main__":
    main()

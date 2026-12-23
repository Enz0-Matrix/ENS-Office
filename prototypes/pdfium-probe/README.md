# Проба PDFium (WASM) для ENS-PDF (ADR-042)

Запуск (нужны Python с reportlab, LibreOffice, шрифт Carlito, poppler-utils):

    npm i && python3 mk.py && soffice --headless --convert-to pdf lo.txt && node probe.mjs
    pdftotext lo-out.pdf - && pdffonts lo-out.pdf

Проверяет: чтение объектов страницы, замену текста, добавление текста со своим шрифтом, перемещение объекта,
поворот, перестановку и удаление листов, аннотацию Ink, сохранение. Результаты — в `docs/10-ens-pdf-plan.md`.

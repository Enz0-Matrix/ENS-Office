# SPDX-License-Identifier: AGPL-3.0-or-later
"""tests/fixtures/chart-book.pptx: диаграмма со встроенной книгой Excel. Запуск из app/slides: python3 tests/make_chart.py."""
import os

from pptx import Presentation
from pptx.chart.data import CategoryChartData
from pptx.enum.chart import XL_CHART_TYPE
from pptx.util import Emu

prs = Presentation()
data = CategoryChartData()
data.categories = ['Янв', 'Фев']
data.add_series('План', (1, 2))
prs.slides.add_slide(prs.slide_layouts[6]).shapes.add_chart(XL_CHART_TYPE.COLUMN_CLUSTERED, Emu(500000), Emu(500000), Emu(6000000), Emu(4000000), data)
prs.save(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'fixtures', 'chart-book.pptx'))

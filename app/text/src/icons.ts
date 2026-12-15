// Значки ENS-Text: Fluent UI System Icons (MIT). Добавляются к набору ENS-Table (ICONS).

import { ICONS } from '../../shared/src/icons';
import { CRISP } from './icons-crisp';
import bullets20 from '@fluentui/svg-icons/icons/text_bullet_list_ltr_20_regular.svg?raw';
import numbers20 from '@fluentui/svg-icons/icons/text_number_list_ltr_20_regular.svg?raw';
import indentMore20 from '@fluentui/svg-icons/icons/text_indent_increase_20_regular.svg?raw';
import indentLess20 from '@fluentui/svg-icons/icons/text_indent_decrease_20_regular.svg?raw';
import table24 from '@fluentui/svg-icons/icons/table_24_regular.svg?raw';
import docTable24 from '@fluentui/svg-icons/icons/document_table_24_regular.svg?raw';
/** Своё: «А» со стрелкой вверх / вниз (в наборе Fluent таких значков нет). */
const sizeIcon = (up: boolean): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 20 20" fill="currentColor"><path d="M7.2 3h1.6l4.7 12.5h-1.7l-1.2-3.3H5.4l-1.2 3.3H2.5L7.2 3Zm.8 1.9-2.1 5.8h4.2L8 4.9Z"/>` +
  (up ? '<path d="M16 3.2l2.6 3.3-.8.6-1.4-1.8V10h-1.1V5.3l-1.4 1.8-.8-.6L16 3.2Z"/>' : '<path d="M16 10.3l2.6-3.3-.8-.6-1.4 1.8V3h-1.1v5.2l-1.4-1.8-.8.6 2.9 3.3Z"/>') + '</svg>';
import changeCase20 from '@fluentui/svg-icons/icons/text_change_case_20_regular.svg?raw';
import table20 from '@fluentui/svg-icons/icons/table_20_regular.svg?raw';
import image24 from '@fluentui/svg-icons/icons/image_24_regular.svg?raw';
import link24 from '@fluentui/svg-icons/icons/link_24_regular.svg?raw';
import pageBreak24 from '@fluentui/svg-icons/icons/document_page_break_24_regular.svg?raw';
import rowAdd24 from '@fluentui/svg-icons/icons/table_insert_row_24_regular.svg?raw';
import colAdd24 from '@fluentui/svg-icons/icons/table_insert_column_24_regular.svg?raw';
import rowDel24 from '@fluentui/svg-icons/icons/table_delete_row_24_regular.svg?raw';
import colDel24 from '@fluentui/svg-icons/icons/table_delete_column_24_regular.svg?raw';
import split24 from '@fluentui/svg-icons/icons/table_cells_split_24_regular.svg?raw';
import spacing20 from '@fluentui/svg-icons/icons/text_line_spacing_20_regular.svg?raw';
import clearFmt20 from '@fluentui/svg-icons/icons/text_clear_formatting_20_regular.svg?raw';
import paragraph24 from '@fluentui/svg-icons/icons/text_paragraph_24_regular.svg?raw';
import paragraph20 from '@fluentui/svg-icons/icons/text_paragraph_20_regular.svg?raw';
import hyphen24 from '@fluentui/svg-icons/icons/text_wrap_24_regular.svg?raw';
import watermark24 from '@fluentui/svg-icons/icons/text_direction_rotate_315_right_24_regular.svg?raw';
import landscape24 from '@fluentui/svg-icons/icons/document_landscape_24_regular.svg?raw';
import zoomIn24 from '@fluentui/svg-icons/icons/zoom_in_24_regular.svg?raw';
import highlight20 from '@fluentui/svg-icons/icons/highlight_20_regular.svg?raw';
import docText24 from '@fluentui/svg-icons/icons/document_text_24_regular.svg?raw';
import hdr24 from '@fluentui/svg-icons/icons/document_header_24_regular.svg?raw';
import ftr24 from '@fluentui/svg-icons/icons/document_footer_24_regular.svg?raw';
import hdrFtr24 from '@fluentui/svg-icons/icons/document_header_footer_24_regular.svg?raw';
import pgCenter24 from '@fluentui/svg-icons/icons/document_page_bottom_center_24_regular.svg?raw';
import pgRight24 from '@fluentui/svg-icons/icons/document_page_bottom_right_24_regular.svg?raw';
import closeCircle24 from '@fluentui/svg-icons/icons/dismiss_circle_24_regular.svg?raw';
import history24 from '@fluentui/svg-icons/icons/history_24_regular.svg?raw';
import ccw24 from '@fluentui/svg-icons/icons/arrow_counterclockwise_24_regular.svg?raw';
import wand24 from '@fluentui/svg-icons/icons/wand_24_regular.svg?raw';
import numRot24 from '@fluentui/svg-icons/icons/text_number_list_ltr_rotate_270_24_regular.svg?raw';
import check24 from '@fluentui/svg-icons/icons/checkmark_24_regular.svg?raw';
import columns24 from '@fluentui/svg-icons/icons/column_triple_24_regular.svg?raw';
import columns20 from '@fluentui/svg-icons/icons/column_triple_20_regular.svg?raw';
import onePage24 from '@fluentui/svg-icons/icons/document_one_page_24_regular.svg?raw';
import multiPage24 from '@fluentui/svg-icons/icons/document_one_page_multiple_24_regular.svg?raw';
import pageWidth24 from '@fluentui/svg-icons/icons/arrow_autofit_width_24_regular.svg?raw';
import person24 from '@fluentui/svg-icons/icons/person_24_regular.svg?raw';

import crop24 from '@fluentui/svg-icons/icons/crop_24_regular.svg?raw';
import resizeImage24 from '@fluentui/svg-icons/icons/resize_image_24_regular.svg?raw';
import imageEdit24 from '@fluentui/svg-icons/icons/image_edit_24_regular.svg?raw';
import imageReset24 from '@fluentui/svg-icons/icons/image_arrow_counterclockwise_24_regular.svg?raw';
import toFront24 from '@fluentui/svg-icons/icons/position_to_front_24_regular.svg?raw';
import toBack24 from '@fluentui/svg-icons/icons/position_to_back_24_regular.svg?raw';
import delete24 from '@fluentui/svg-icons/icons/delete_24_regular.svg?raw';
import textDir24 from '@fluentui/svg-icons/icons/text_direction_rotate_270_right_24_regular.svg?raw';
import sortAsc24 from '@fluentui/svg-icons/icons/text_sort_ascending_24_regular.svg?raw';
import cursor24 from '@fluentui/svg-icons/icons/cursor_24_regular.svg?raw';
import tree24 from '@fluentui/svg-icons/icons/text_bullet_list_tree_24_regular.svg?raw';
import noteAdd24 from '@fluentui/svg-icons/icons/note_add_24_regular.svg?raw';
import caption24 from '@fluentui/svg-icons/icons/image_alt_text_24_regular.svg?raw';
import bookmark24 from '@fluentui/svg-icons/icons/bookmark_24_regular.svg?raw';
import compare24 from '@fluentui/svg-icons/icons/branch_compare_24_regular.svg?raw';
import checkCircle24 from '@fluentui/svg-icons/icons/checkmark_circle_24_regular.svg?raw';
import arrowUp24 from '@fluentui/svg-icons/icons/arrow_up_24_regular.svg?raw';
import arrowDown24 from '@fluentui/svg-icons/icons/arrow_down_24_regular.svg?raw';
import linkSquare24 from '@fluentui/svg-icons/icons/link_square_24_regular.svg?raw';
import shapes24 from '@fluentui/svg-icons/icons/shapes_24_regular.svg?raw';
import emoji24 from '@fluentui/svg-icons/icons/emoji_24_regular.svg?raw';
import flow24 from '@fluentui/svg-icons/icons/flowchart_24_regular.svg?raw';
import video24 from '@fluentui/svg-icons/icons/video_24_regular.svg?raw';
import maximize24 from '@fluentui/svg-icons/icons/arrow_maximize_24_regular.svg?raw';
import minimize24 from '@fluentui/svg-icons/icons/arrow_minimize_24_regular.svg?raw';
import rotateRight24 from '@fluentui/svg-icons/icons/rotate_right_24_regular.svg?raw';
import rotateLeft24 from '@fluentui/svg-icons/icons/rotate_left_24_regular.svg?raw';
import flipH24 from '@fluentui/svg-icons/icons/flip_horizontal_24_regular.svg?raw';
import flipV24 from '@fluentui/svg-icons/icons/flip_vertical_24_regular.svg?raw';

Object.assign(ICONS, {
  crop_24: crop24, resize_image_24: resizeImage24, image_edit_24: imageEdit24, image_arrow_counterclockwise_24: imageReset24,
  text_direction_rotate_24: textDir24, text_sort_ascending_24: sortAsc24, cursor_24: cursor24,
  text_bullet_list_tree_24: tree24,
  note_add_24: noteAdd24,
  image_text_24: caption24,
  bookmark_24: bookmark24,
  branch_compare_24: compare24, checkmark_circle_24: checkCircle24, arrow_up_24: arrowUp24, arrow_down_24: arrowDown24,
  link_square_24: linkSquare24,
  // Квадрат со скруглёнными углами (значок «Скругление углов»; в наборе Fluent нужного нет).
  round_square_24: '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none"><rect x="3.75" y="3.75" width="16.5" height="16.5" rx="5" stroke="#212121" stroke-width="1.5"/></svg>',
  shapes_24: shapes24, emoji_24: emoji24, flowchart_24: flow24, video_24: video24,
  rotate_right_24: rotateRight24, rotate_left_24: rotateLeft24, flip_horizontal_24: flipH24, flip_vertical_24: flipV24,
  position_to_front_24: toFront24, position_to_back_24: toBack24, delete_24: delete24, arrow_maximize_24: maximize24, arrow_minimize_24: minimize24,
});

Object.assign(ICONS, {
  person_24: person24,
  one_page_24: onePage24, multi_page_24: multiPage24, page_width_24: pageWidth24,
  columns_24: columns24, columns_20: columns20,
  checkmark_24: check24,
  arrow_counterclockwise_24: ccw24, wand_24: wand24, text_number_list_ltr_rotate_270_24: numRot24,
  history_24: history24,
  header_24: hdr24, footer_24: ftr24, header_footer_24: hdrFtr24, page_number_24: pgCenter24, page_count_24: pgRight24, close_circle_24: closeCircle24,
  text_bullet_list_20: bullets20,
  text_number_list_20: numbers20,
  text_indent_more_20: indentMore20,
  text_indent_less_20: indentLess20,
  table_24: table24,
  table_20: table20,
  text_change_case_20: changeCase20,
  text_size_up_20: sizeIcon(true),
  text_size_down_20: sizeIcon(false),
  excel_table_24: docTable24,
  image_24: image24,
  link_24: link24,
  page_break_24: pageBreak24,
  row_add_24: rowAdd24,
  col_add_24: colAdd24,
  row_del_24: rowDel24,
  col_del_24: colDel24,
  cell_split_24: split24,
  line_spacing_20: spacing20,
  clear_format_20: clearFmt20,
  paragraph_24: paragraph24,
  paragraph_20: paragraph20,
  hyphenation_24: hyphen24,
  watermark_24: watermark24,
  landscape_24: landscape24,
  zoom_in_24: zoomIn24,
  highlight_20: highlight20,
  document_text_24: docText24,
});

// Чёткие значки ленты: значок 24 px, растянутый до 32 px, размыт и тонок. В строку значка кладём три рисунка —
// под большую кнопку (32/28 px, ic-l), исходный (ic-o) и под 20 px (ic-m); text.css показывает нужный по размеру
// кнопки. Вне ленты виден исходный, как раньше.
const tag = (svg: string, cls: string) => svg.replace('<svg ', `<svg class="${cls}" `);
for (const [key, v] of Object.entries(CRISP)) {
  const orig = ICONS[key];
  if (!orig || orig.includes('ic-o')) continue;
  ICONS[key] = tag(v.l ?? orig, 'ic-l') + tag(orig, 'ic-o') + tag(v.m ?? orig, 'ic-m');
}
// Свои значки нарисованы сразу под 20 px: тот же тройной набор, чтобы на ленте они не масштабировались.
for (const key of ['text_size_up_20', 'text_size_down_20', 'paint_brush_20']) {
  const own = ICONS[key];
  if (own && !own.includes('ic-o')) ICONS[key] = tag(own, 'ic-l') + tag(own, 'ic-o') + tag(own, 'ic-m');
}

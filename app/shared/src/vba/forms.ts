// SPDX-License-Identifier: AGPL-3.0-or-later
// ADR-039: разбор двоичных форм VBA (UserForm) по открытой спецификации Microsoft [MS-OFORMS].
// Читает потоки `f`, `o`, `x` и `\x03VBFrame` хранилища формы. Файл недоверенный: выход за границы
// даёт ошибку, число элементов и глубина вложенности ограничены. Код формы здесь не выполняется.

export interface FormFont { name: string; size: number; bold: boolean; italic: boolean; underline: boolean; strike: boolean; align?: 'left' | 'right' | 'center' }
export interface FormControl {
  type: ControlType;
  name: string;
  /** Положение и размер в пунктах, от левого верхнего угла родителя. */
  left: number; top: number; width: number; height: number;
  tabIndex: number;
  visible: boolean;
  enabled: boolean;
  locked: boolean;
  multiline: boolean;
  caption?: string;
  value?: string;
  tip?: string;
  tag?: string;
  group?: string;
  passwordChar?: string;
  maxLength?: number;
  columnCount?: number;
  listStyle?: number;
  multiSelect?: boolean;
  /** Ширины столбцов списка в пунктах; `-1` не задана, `0` столбец скрыт. */
  columnWidths?: number[];
  controlSource?: string;
  /** Картинка элемента как `data:` адрес; `pictureSize`: 0 как есть, 1 растянуть, 3 вписать. */
  picture?: string;
  pictureSize?: number;
  /** 0 слева сверху, 1 справа сверху, 2 по центру, 3 слева снизу, 4 справа снизу. */
  pictureAlign?: number;
  rowSource?: string;
  backColor?: string;
  foreColor?: string;
  font?: FormFont;
  min?: number; max?: number;
  children?: FormControl[];
  /** Подписи вкладок `TabStrip` или страниц `MultiPage`. */
  tabs?: string[];
}
export type ControlType = 'CommandButton' | 'Label' | 'TextBox' | 'ListBox' | 'ComboBox' | 'CheckBox' | 'OptionButton' | 'ToggleButton'
  | 'Frame' | 'MultiPage' | 'Page' | 'TabStrip' | 'Image' | 'ScrollBar' | 'SpinButton' | 'Unknown';
export interface UserForm { picture?: string; pictureSize?: number; pictureAlign?: number; name: string; caption: string; width: number; height: number; backColor?: string; foreColor?: string; font?: FormFont; controls: FormControl[] }
/** Потоки одной формы: путь внутри хранилища (`f`, `o`, `i03/f`) → байты. */
export interface FormFiles { name: string; files: { path: string; data: Uint8Array | number[] }[] }

const MAX_CONTROLS = 5000;
const MAX_DEPTH = 8;
const TYPES: Record<number, ControlType> = {
  7: 'Page', 12: 'Image', 14: 'Frame', 16: 'SpinButton', 17: 'CommandButton', 18: 'TabStrip', 21: 'Label', 23: 'TextBox',
  24: 'ListBox', 25: 'ComboBox', 26: 'CheckBox', 27: 'OptionButton', 28: 'ToggleButton', 47: 'ScrollBar', 57: 'MultiPage',
};

/** Чтение по смещению с проверкой границ. */
class Reader {
  pos = 0;
  readonly data: Uint8Array;
  private view: DataView;
  constructor(data: Uint8Array) { this.data = data; this.view = new DataView(data.buffer, data.byteOffset, data.byteLength); }
  private need(n: number): number {
    const at = this.pos;
    if (n < 0 || at + n > this.data.length) throw new Error('форма повреждена: выход за конец потока');
    this.pos = at + n;
    return at;
  }
  u8(): number { return this.data[this.need(1)]; }
  u16(): number { return this.view.getUint16(this.need(2), true); }
  u32(): number { return this.view.getUint32(this.need(4), true); }
  i16(): number { return this.view.getInt16(this.need(2), true); }
  i32(): number { return this.view.getInt32(this.need(4), true); }
  bytes(n: number): Uint8Array { const at = this.need(n); return this.data.subarray(at, at + n); }
  skip(n: number): void { this.need(n); }
  /** Выравнивание относительно начала структуры. */
  align(size: number, from: number): void { const rest = (this.pos - from) % size; if (rest) this.skip(size - rest); }
  /** fmString: длина и признак сжатия (по байту на знак), дополнена до 4 байт. */
  str(count: number, from: number): string {
    const length = count & 0x7fffffff;
    const text = count >>> 31 ? String.fromCharCode(...this.bytes(length)) : new TextDecoder('utf-16le').decode(this.bytes(length));
    const rest = (this.pos - from) % 4;
    if (rest) this.skip(Math.min(4 - rest, this.data.length - this.pos));
    return text;
  }
}

type Field = [name: string, size: 1 | 2 | 4];
type Values = Record<string, number>;

/** DataBlock: значения есть только для установленных битов маски, каждое выровнено по своему размеру. */
function dataBlock(r: Reader, start: number, has: (name: string) => boolean, fields: Field[]): Values {
  const out: Values = {};
  for (const [name, size] of fields) {
    if (!has(name)) continue;
    r.align(size, start);
    out[name] = size === 1 ? r.u8() : size === 2 ? r.u16() : r.u32();
  }
  r.align(4, start);
  return out;
}

const maskOf = (bits: string, low: number, high = 0) => {
  const names = bits.split(' ');
  return (name: string): boolean => {
    const i = names.indexOf(name);
    return i >= 0 && !!((i < 32 ? low >>> i : high >>> (i - 32)) & 1);
  };
};

const color = (v: number | undefined): string | undefined => {
  if (v === undefined) return undefined;
  const kind = v >>> 24;
  if (kind === 0x80) return `system:${v & 0xffff}`;
  return `#${[v & 255, (v >> 8) & 255, (v >> 16) & 255].map((x) => x.toString(16).padStart(2, '0')).join('')}`;
};
const points = (himetric: number): number => Math.round((himetric * 72 / 2540) * 100) / 100;

function textProps(r: Reader): FormFont {
  const start = r.pos;
  r.skip(2);
  const size = r.u16();
  const end = r.pos + size;
  const mask = r.u32();
  const has = maskOf('name effects height unused charset pitch align weight', mask);
  const v = dataBlock(r, start, has, [['name', 4], ['effects', 4], ['height', 4], ['charset', 1], ['pitch', 1], ['align', 1], ['weight', 2]]);
  const name = v.name === undefined ? 'Tahoma' : r.str(v.name, start);
  r.pos = end;
  const e = v.effects ?? 0;
  return {
    name, size: v.height === undefined ? 8 : v.height / 20, bold: !!(e & 1) || (v.weight ?? 0) >= 700, italic: !!(e & 2), underline: !!(e & 4), strike: !!(e & 8),
    ...(v.align ? { align: v.align === 2 ? 'right' as const : v.align === 3 ? 'center' as const : 'left' as const } : {}),
  };
}

const GUID_STD_FONT = '0352e30b918fce119de300aa004bb851';
const hexOf = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');

const MAX_PICTURE = 4 * 1024 * 1024;

/** Вид картинки по первым байтам; метафайлы (WMF, EMF) браузер не покажет. */
function mime(b: Uint8Array): string | undefined {
  if (b[0] === 0x89 && b[1] === 0x50) return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg';
  if (b[0] === 0x47 && b[1] === 0x49) return 'image/gif';
  if (b[0] === 0x42 && b[1] === 0x4d) return 'image/bmp';
  if (b[0] === 0 && b[1] === 0 && b[2] === 1 && b[3] === 0) return 'image/x-icon';
  return undefined;
}

/** `StdPicture`: возвращает `data:` адрес, если картинку можно показать. */
function readPicture(r: Reader): string | undefined {
  r.skip(16); // CLSID StdPicture
  r.skip(4);
  const bytes = r.bytes(r.u32());
  const type = mime(bytes);
  if (!type || bytes.length > MAX_PICTURE) return undefined;
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${type};base64,${btoa(text)}`;
}
function formFont(r: Reader): FormFont {
  const guid = hexOf(r.bytes(16));
  if (guid !== GUID_STD_FONT) return textProps(r);
  r.skip(1);
  r.skip(2);
  const flags = r.u8();
  const weight = r.u16();
  const height = r.u32();
  const name = String.fromCharCode(...r.bytes(r.u8()));
  return { name, size: height / 10000, bold: weight >= 700, italic: !!(flags & 2), underline: !!(flags & 4), strike: !!(flags & 8) };
}

interface Site { name: string; tag?: string; tip?: string; id: number; flags: number; objectSize: number; tabIndex: number; type: number; left: number; top: number; controlSource?: string; rowSource?: string }
interface Parent { picture?: string; pictureSize?: number; pictureAlign?: number; caption: string; width: number; height: number; backColor?: string; foreColor?: string; font?: FormFont; sites: Site[] }

/** Поток `f`: свойства самой формы (рамки, страницы) и список её элементов. */
function parseParent(data: Uint8Array): Parent {
  const r = new Reader(data);
  r.skip(2);
  const cb = r.u16();
  const extraEnd = r.pos + cb;
  const mask = r.u32();
  const has = maskOf('unused1 BackColor ForeColor NextAvailableID unused2 unused3 BooleanProperties BorderStyle MousePointer ScrollBars DisplayedSize LogicalSize ScrollPosition GroupCnt reserved MouseIcon Cycle SpecialEffect BorderColor Caption Font Picture Zoom PictureAlignment PictureTiling PictureSizeMode ShapeCookie DrawBuffer', mask);
  const v = dataBlock(r, 0, has, [['BackColor', 4], ['ForeColor', 4], ['NextAvailableID', 4], ['BooleanProperties', 4], ['BorderStyle', 1], ['MousePointer', 1], ['ScrollBars', 1], ['GroupCnt', 4], ['MouseIcon', 2], ['Cycle', 1], ['SpecialEffect', 1], ['BorderColor', 4], ['Caption', 4], ['Font', 2], ['Picture', 2], ['Zoom', 4], ['PictureAlignment', 1], ['PictureSizeMode', 1], ['ShapeCookie', 4], ['DrawBuffer', 4]]);
  let width = 0;
  let height = 0;
  if (has('DisplayedSize')) { width = points(r.i32()); height = points(r.i32()); }
  if (has('LogicalSize')) r.skip(8);
  if (has('ScrollPosition')) r.skip(8);
  const caption = v.Caption === undefined ? '' : r.str(v.Caption, 0);
  r.pos = extraEnd;
  if (has('MouseIcon')) readPicture(r);
  const font = has('Font') ? formFont(r) : undefined;
  const picture = has('Picture') ? readPicture(r) : undefined;

  const flags = v.BooleanProperties ?? 4;
  if (!(flags & 0x8000)) {
    const classes = r.u16();
    for (let i = 0; i < classes; i++) { r.skip(2); r.skip(r.u16()); }
  }
  const count = r.u32();
  if (count > MAX_CONTROLS) throw new Error('форма повреждена: слишком много элементов');
  r.skip(4);
  const depthsStart = r.pos;
  for (let seen = 0; seen < count;) {
    r.skip(1);
    const b = r.u8();
    if (b & 0x80) { r.skip(1); seen += b & 0x7f; } else seen += 1;
  }
  r.align(4, depthsStart);
  const sites: Site[] = [];
  for (let i = 0; i < count; i++) {
    const start = r.pos;
    r.skip(2);
    const size = r.u16();
    const end = r.pos + size;
    const m = r.u32();
    const sh = maskOf('Name Tag ID HelpContextID BitFlags ObjectStreamSize TabIndex ClsidCacheIndex Position GroupID unused1 ControlTipText RuntimeLicKey ControlSource RowSource', m);
    const s = dataBlock(r, start, sh, [['Name', 4], ['Tag', 4], ['ID', 4], ['HelpContextID', 4], ['BitFlags', 4], ['ObjectStreamSize', 4], ['TabIndex', 2], ['ClsidCacheIndex', 2], ['GroupID', 2], ['ControlTipText', 4], ['RuntimeLicKey', 4], ['ControlSource', 4], ['RowSource', 4]]);
    const str = (k: string) => (s[k] === undefined ? undefined : r.str(s[k], start));
    const name = str('Name') ?? '';
    const tag = str('Tag');
    let left = 0;
    let top = 0;
    if (sh('Position')) { left = points(r.i32()); top = points(r.i32()); }
    const tip = str('ControlTipText');
    str('RuntimeLicKey');
    const controlSource = str('ControlSource');
    const rowSource = str('RowSource');
    r.pos = end;
    sites.push({ name, tag, tip, id: s.ID ?? 0, flags: s.BitFlags ?? 0x33, objectSize: s.ObjectStreamSize ?? 0, tabIndex: (s.TabIndex ?? 0) << 16 >> 16, type: s.ClsidCacheIndex ?? 0x7fff, left, top, controlSource, rowSource });
  }
  return { picture, pictureSize: v.PictureSizeMode, pictureAlign: v.PictureAlignment, caption, width, height, backColor: color(v.BackColor), foreColor: color(v.ForeColor), font, sites };
}

type Props = Partial<FormControl>;
const DEFAULT_BITS: Record<string, number> = { TextBox: 0x2c80081b, default: 0x0000001b };

/** Свойства по битам VariousPropertyBits: включён, заблокирован, многострочный. */
const bits = (v: number | undefined, type: ControlType): Props => {
  const x = v ?? DEFAULT_BITS[type] ?? DEFAULT_BITS.default;
  return { enabled: !!(x & 2), locked: !!(x & 4), multiline: !!(x & 0x80000000) };
};

/** Элемент из потока `o` (не контейнер). */
function parseObject(data: Uint8Array, type: ControlType): Props {
  const r = new Reader(data);
  r.skip(2);
  const cb = r.u16();
  const extraEnd = r.pos + cb;
  const morph = ['TextBox', 'ListBox', 'ComboBox', 'CheckBox', 'OptionButton', 'ToggleButton'].includes(type);
  const low = r.u32();
  const high = morph ? r.u32() : 0;
  const out: Props = {};
  const size = () => { out.width = points(r.i32()); out.height = points(r.i32()); };
  const pictures = (has: (n: string) => boolean, order: string[]) => {
    r.pos = extraEnd;
    for (const k of order) {
      if (!has(k)) continue;
      const picture = readPicture(r);
      if (k === 'Picture' && picture) out.picture = picture;
    }
  };
  if (morph) {
    const has = maskOf('VariousPropertyBits BackColor ForeColor MaxLength BorderStyle ScrollBars DisplayStyle MousePointer Size PasswordChar ListWidth BoundColumn TextColumn ColumnCount ListRows cColumnInfo MatchEntry ListStyle ShowDropButtonWhen unused1 DropButtonStyle MultiSelect Value Caption PicturePosition BorderColor SpecialEffect MouseIcon Picture Accelerator unused2 reserved GroupName', low, high);
    const v = dataBlock(r, 0, has, [['VariousPropertyBits', 4], ['BackColor', 4], ['ForeColor', 4], ['MaxLength', 4], ['BorderStyle', 1], ['ScrollBars', 1], ['DisplayStyle', 1], ['MousePointer', 1], ['PasswordChar', 2], ['ListWidth', 4], ['BoundColumn', 2], ['TextColumn', 2], ['ColumnCount', 2], ['ListRows', 2], ['cColumnInfo', 2], ['MatchEntry', 1], ['ListStyle', 1], ['ShowDropButtonWhen', 1], ['DropButtonStyle', 1], ['MultiSelect', 1], ['Value', 4], ['Caption', 4], ['PicturePosition', 4], ['BorderColor', 4], ['SpecialEffect', 4], ['MouseIcon', 2], ['Picture', 2], ['Accelerator', 2], ['GroupName', 4]]);
    if (has('Size')) size();
    if (v.Value !== undefined) out.value = r.str(v.Value, 0);
    if (v.Caption !== undefined) out.caption = r.str(v.Caption, 0);
    if (v.GroupName !== undefined) out.group = r.str(v.GroupName, 0);
    Object.assign(out, bits(v.VariousPropertyBits, type), { backColor: color(v.BackColor), foreColor: color(v.ForeColor) });
    if (v.MaxLength) out.maxLength = v.MaxLength;
    if (v.PasswordChar) out.passwordChar = String.fromCharCode(v.PasswordChar);
    if (v.ColumnCount !== undefined) out.columnCount = (v.ColumnCount << 16) >> 16;
    if (v.ListStyle !== undefined) out.listStyle = v.ListStyle;
    if (v.MultiSelect) out.multiSelect = true;
    pictures(has, ['MouseIcon', 'Picture']);
    out.font = textProps(r);
    const widths: number[] = [];
    for (let i = 0; i < Math.min(v.cColumnInfo ?? 0, 256) && r.pos + 8 <= data.length; i++) {
      r.skip(2);
      const size = r.u16();
      const end = r.pos + size;
      widths.push(r.u32() & 1 ? points(r.i32()) : -1);
      r.pos = end;
    }
    // В потоке столбцы идут от последнего к первому (проверено по снимку окна Excel).
    if (widths.length) out.columnWidths = widths.reverse();
  } else if (type === 'CommandButton' || type === 'Label') {
    const button = type === 'CommandButton';
    const has = maskOf(button ? 'ForeColor BackColor VariousPropertyBits Caption PicturePosition Size MousePointer Picture Accelerator TakeFocusOnClick MouseIcon'
      : 'ForeColor BackColor VariousPropertyBits Caption PicturePosition Size MousePointer BorderColor BorderStyle SpecialEffect Picture Accelerator MouseIcon', low);
    const fields: Field[] = button
      ? [['ForeColor', 4], ['BackColor', 4], ['VariousPropertyBits', 4], ['Caption', 4], ['PicturePosition', 4], ['MousePointer', 1], ['Picture', 2], ['Accelerator', 2], ['MouseIcon', 2]]
      : [['ForeColor', 4], ['BackColor', 4], ['VariousPropertyBits', 4], ['Caption', 4], ['PicturePosition', 4], ['MousePointer', 1], ['BorderColor', 4], ['BorderStyle', 2], ['SpecialEffect', 2], ['Picture', 2], ['Accelerator', 2], ['MouseIcon', 2]];
    const v = dataBlock(r, 0, has, fields);
    if (v.Caption !== undefined) out.caption = r.str(v.Caption, 0);
    if (has('Size')) size();
    Object.assign(out, bits(v.VariousPropertyBits, type), { backColor: color(v.BackColor), foreColor: color(v.ForeColor) });
    pictures(has, ['Picture', 'MouseIcon']);
    out.font = textProps(r);
  } else if (type === 'Image') {
    const has = maskOf('unused0 unused1 AutoSize BorderColor BackColor BorderStyle MousePointer PictureSizeMode SpecialEffect Size Picture PictureAlignment PictureTiling VariousPropertyBits MouseIcon', low);
    const v = dataBlock(r, 0, has, [['BorderColor', 4], ['BackColor', 4], ['BorderStyle', 1], ['MousePointer', 1], ['PictureSizeMode', 1], ['SpecialEffect', 1], ['Picture', 2], ['PictureAlignment', 1], ['VariousPropertyBits', 4], ['MouseIcon', 2]]);
    if (has('Size')) size();
    Object.assign(out, bits(v.VariousPropertyBits, type), { backColor: color(v.BackColor), pictureSize: v.PictureSizeMode, pictureAlign: v.PictureAlignment });
    pictures(has, ['Picture', 'MouseIcon']);
  } else if (type === 'ScrollBar' || type === 'SpinButton') {
    const scroll = type === 'ScrollBar';
    const has = maskOf(scroll ? 'ForeColor BackColor VariousPropertyBits Size MousePointer Min Max Position unused PrevEnabled NextEnabled SmallChange LargeChange Orientation ProportionalThumb Delay MouseIcon'
      : 'ForeColor BackColor VariousPropertyBits Size unused Min Max Position PrevEnabled NextEnabled SmallChange Orientation Delay MouseIcon MousePointer', low);
    const fields: Field[] = scroll
      ? [['ForeColor', 4], ['BackColor', 4], ['VariousPropertyBits', 4], ['MousePointer', 1], ['Min', 4], ['Max', 4], ['Position', 4], ['PrevEnabled', 4], ['NextEnabled', 4], ['SmallChange', 4], ['LargeChange', 4], ['Orientation', 4], ['ProportionalThumb', 2], ['Delay', 4], ['MouseIcon', 2]]
      : [['ForeColor', 4], ['BackColor', 4], ['VariousPropertyBits', 4], ['Min', 4], ['Max', 4], ['Position', 4], ['PrevEnabled', 4], ['NextEnabled', 4], ['SmallChange', 4], ['Orientation', 4], ['Delay', 4], ['MouseIcon', 2], ['MousePointer', 1]];
    const v = dataBlock(r, 0, has, fields);
    if (has('Size')) size();
    Object.assign(out, bits(v.VariousPropertyBits, type), { backColor: color(v.BackColor), foreColor: color(v.ForeColor), min: (v.Min ?? 0) | 0, max: v.Max === undefined ? (scroll ? 32767 : 100) : v.Max | 0, value: String((v.Position ?? 0) | 0) });
  } else if (type === 'TabStrip') {
    const has = maskOf('ListIndex BackColor ForeColor unused1 Size Items MousePointer unused2 TabOrientation TabStyle MultiRow TabFixedWidth TabFixedHeight Tooltips unused3 TipStrings unused4 Names VariousPropertyBits NewVersion TabsAllocated Tags TabData Accelerator MouseIcon', low);
    const v = dataBlock(r, 0, has, [['ListIndex', 4], ['BackColor', 4], ['ForeColor', 4], ['Items', 4], ['MousePointer', 1], ['TabOrientation', 4], ['TabStyle', 4], ['TabFixedWidth', 4], ['TabFixedHeight', 4], ['TipStrings', 4], ['Names', 4], ['VariousPropertyBits', 4], ['TabsAllocated', 4], ['Tags', 4], ['TabData', 4], ['Accelerator', 4], ['MouseIcon', 2]]);
    if (has('Size')) size();
    const tabs: string[] = [];
    const end = r.pos + (v.Items ?? 0);
    // В массивах строк, в отличие от одиночных, длина считается в знаках, а не в байтах.
    while (r.pos < end) {
      const from = r.pos;
      const cch = r.u32();
      tabs.push(r.str(cch >>> 31 ? cch : cch * 2, from));
    }
    Object.assign(out, bits(v.VariousPropertyBits, type), { tabs, value: String(v.ListIndex ?? 0) });
  }
  return out;
}

/** Страницы `MultiPage`: порядок их ID из потока `x`. */
function pageOrder(data: Uint8Array): number[] {
  const r = new Reader(data);
  const pages: number[] = [];
  // Сначала PageProperties (первый пустой), затем MultiPageProperties; начало последней ищем по длине хвоста.
  while (r.pos + 4 <= data.length) {
    const at = r.pos;
    r.skip(2);
    const cb = r.u16();
    const mask = r.u32();
    if (mask & 6 && !(mask & ~14)) {
      const has = maskOf('unused PageCount ID Flags', mask);
      const v = dataBlock(r, at, has, [['PageCount', 4], ['ID', 4]]);
      r.pos = at + 4 + cb;
      const n = Math.min(v.PageCount ?? 0, MAX_CONTROLS);
      for (let i = 0; i < n && r.pos + 4 <= data.length; i++) pages.push(r.i32());
      break;
    }
    r.pos = at + 4 + cb;
  }
  return pages;
}

const storageName = (id: number) => `i${String(id).padStart(2, '0')}`;

/** Элементы контейнера из хранилища `prefix`. */
function children(files: Map<string, Uint8Array>, prefix: string, parent: Parent, depth: number, budget: { left: number }): FormControl[] {
  if (depth > MAX_DEPTH) throw new Error('форма повреждена: слишком глубокая вложенность');
  const objects = files.get(`${prefix}o`);
  let offset = 0;
  return parent.sites.map((site) => {
    if (--budget.left < 0) throw new Error('форма повреждена: слишком много элементов');
    const type: ControlType = TYPES[site.type] ?? 'Unknown';
    const control: FormControl = {
      type, name: site.name, left: site.left, top: site.top, width: 0, height: 0, tabIndex: site.tabIndex,
      visible: !!(site.flags & 2), enabled: true, locked: false, multiline: false,
      ...(site.tip ? { tip: site.tip } : {}), ...(site.tag ? { tag: site.tag } : {}),
      ...(site.controlSource ? { controlSource: site.controlSource } : {}), ...(site.rowSource ? { rowSource: site.rowSource } : {}),
    };
    if (type === 'Frame' || type === 'MultiPage' || type === 'Page') {
      const sub = `${prefix}${storageName(site.id)}/`;
      const f = files.get(`${sub}f`);
      if (!f) return control;
      const own = parseParent(f);
      Object.assign(control, { picture: own.picture, pictureSize: own.pictureSize, pictureAlign: own.pictureAlign, width: own.width, height: own.height, caption: own.caption, backColor: own.backColor, foreColor: own.foreColor, font: own.font });
      control.children = children(files, sub, own, depth + 1, budget);
      if (type === 'MultiPage') {
        // Внутри MultiPage лежат полоса вкладок и страницы: вкладки дают подписи страницам.
        const strip = control.children.find((c) => c.type === 'TabStrip');
        const byId = new Map(own.sites.map((s, i) => [s.id, control.children![i]]));
        const order = pageOrder(files.get(`${sub}x`) ?? new Uint8Array());
        const pages = order.map((id) => byId.get(id)).filter((c): c is FormControl => !!c && c.type === 'Page');
        control.children = pages.length ? pages : control.children.filter((c) => c.type === 'Page');
        control.tabs = strip?.tabs ?? [];
        control.children.forEach((page, i) => {
          // В файле видима только открытая страница: это положение вкладок, а не свойство Visible.
          page.visible = true;
          page.caption = control.tabs![i] ?? page.caption;
          page.width = page.width || control.width;
          page.height = page.height || control.height;
        });
        control.value = strip?.value ?? '0';
      }
      return control;
    }
    if (objects && site.objectSize) {
      if (offset + site.objectSize > objects.length) throw new Error('форма повреждена: поток элементов короче ожидаемого');
      Object.assign(control, parseObject(objects.subarray(offset, offset + site.objectSize), type));
      offset += site.objectSize;
    }
    return control;
  });
}

/** Текст `\x03VBFrame`: заголовок окна и его размер (в твипах). */
function frameText(data: Uint8Array | undefined, codepage: string): { caption?: string; width?: number; height?: number } {
  if (!data) return {};
  const text = new TextDecoder(codepage).decode(data);
  const get = (key: string) => new RegExp(`^\\s*${key}\\s*=\\s*(.*?)\\s*(?:'.*)?$`, 'm').exec(text)?.[1];
  const caption = /^\s*Caption\s*=\s*"((?:[^"]|"")*)"/m.exec(text)?.[1]?.replace(/""/g, '"');
  const num = (v: string | undefined) => (v === undefined ? undefined : Number(v) / 20);
  return { caption, width: num(get('ClientWidth')), height: num(get('ClientHeight')) };
}

export function parseForm(raw: FormFiles, codepage = 'windows-1251'): UserForm {
  const files = new Map(raw.files.map((f) => [f.path, f.data instanceof Uint8Array ? f.data : Uint8Array.from(f.data)]));
  const f = files.get('f');
  if (!f) throw new Error(`У формы «${raw.name}» нет потока описания`);
  const root = parseParent(f);
  const frame = frameText(files.get('\u0003VBFrame'), codepage);
  return {
    name: raw.name,
    caption: frame.caption ?? root.caption,
    width: frame.width ?? root.width,
    height: frame.height ?? root.height,
    picture: root.picture, pictureSize: root.pictureSize, pictureAlign: root.pictureAlign,
    backColor: root.backColor, foreColor: root.foreColor, font: root.font,
    controls: children(files, '', root, 0, { left: MAX_CONTROLS }),
  };
}

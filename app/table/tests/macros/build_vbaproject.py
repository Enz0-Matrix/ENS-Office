#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Собирает настоящий vbaProject.bin (OLE + MS-OVBA) из samples/*.bas и кладёт его в samples.xlsm.
LibreOffice сам кладёт в .xlsm пустой проект (проверено: без модулей), поэтому проект пишем сами.
Собрано скриптом, в Excel не открывалось. Запуск: python3 build_vbaproject.py (после build_xlsm.py)."""
import glob, os, re, struct, zipfile, shutil, uuid

here = os.path.dirname(os.path.abspath(__file__))

def compress(data: bytes) -> bytes:
    """MS-OVBA 2.4.1 без сжатия: короткий фрагмент (до 3640 байт) литералами, длинный как несжатый фрагмент
    из 4096 байт (хвост добивается нулями, поток dir после терминатора нули не читаются)."""
    out = bytearray([1])
    for i in range(0, max(len(data), 1), 4096):
        chunk = data[i:i + 4096]
        if len(chunk) > 3640:
            out += struct.pack('<H', 0x3000 | 4095) + chunk.ljust(4096, b'\0')
            continue
        body = bytearray()
        for j in range(0, len(chunk), 8):
            body.append(0)
            body += chunk[j:j + 8]
        out += struct.pack('<H', 0xB000 | (len(body) + 2 - 3)) + body
    return bytes(out)

def rec(id_, data=b''):
    return struct.pack('<HI', id_, len(data)) + data

def build_dir(mods, cp=1251):
    d = bytearray()
    d += rec(0x01, struct.pack('<I', 1)) + rec(0x02, struct.pack('<I', 0x409)) + rec(0x14, struct.pack('<I', 0x409))
    d += rec(0x03, struct.pack('<H', cp)) + rec(0x04, b'VBAProject')
    d += rec(0x05) + rec(0x40) + rec(0x06) + rec(0x3D) + rec(0x07, struct.pack('<I', 0)) + rec(0x08, struct.pack('<I', 0))
    d += struct.pack('<HI', 0x09, 4) + struct.pack('<IH', 1, 0)
    d += rec(0x0C) + rec(0x3C)
    d += rec(0x0F, struct.pack('<H', len(mods))) + rec(0x13, struct.pack('<H', 0xFFFF))
    for name, _ in mods:
        nb = name.encode('cp1251')
        d += rec(0x19, nb) + rec(0x47, name.encode('utf-16-le')) + rec(0x1A, nb) + rec(0x32, name.encode('utf-16-le'))
        d += rec(0x1C) + rec(0x48) + rec(0x31, struct.pack('<I', 0)) + rec(0x1E, struct.pack('<I', 0))
        d += rec(0x2C, struct.pack('<H', 0xFFFF)) + rec(0x21) + rec(0x2B)
    d += rec(0x10)
    return bytes(d)

def cfb(streams):
    """streams: список (путь 'VBA/dir', байты). Версия 3 (сектор 512), мини-поток для < 4096."""
    SECT, MINI = 512, 64
    # каталог: Root, затем хранилище VBA и потоки
    names = ['Root Entry'] + ['VBA'] + [p for p, _ in streams]
    entries = []  # (имя, тип, поток|None, родитель)
    entries.append(('Root Entry', 5, None, None))
    entries.append(('VBA', 1, None, 'root'))
    for p, data in streams:
        parent, _, base = p.rpartition('/')
        entries.append((base, 2, data, 'VBA' if parent else 'root'))
    # мини-поток
    mini, mini_fat, starts = bytearray(), [], {}
    big = []
    for i, (n, t, data, par) in enumerate(entries):
        if t == 2:
            if len(data) < 4096:
                starts[i] = len(mini) // MINI
                blocks = (len(data) + MINI - 1) // MINI or 1
                for b in range(blocks):
                    mini_fat.append(len(mini_fat) + 1 if b < blocks - 1 else 0xFFFFFFFE)
                mini += data.ljust(blocks * MINI, b'\0')
            else:
                big.append(i)
    # раскладка секторов: [FAT][каталог...][мини-FAT...][мини-поток...][большие потоки...]
    n_dir = (len(entries) + 3) // 4
    n_minifat = (len(mini_fat) * 4 + SECT - 1) // SECT
    n_mini = (len(mini) + SECT - 1) // SECT
    big_sizes = {i: (len(entries[i][2]) + SECT - 1) // SECT for i in big}
    body_sectors = n_dir + n_minifat + n_mini + sum(big_sizes.values())
    n_fat = 1
    while n_fat * 128 < body_sectors + n_fat:
        n_fat += 1
    fat = [0xFFFFFFFD] * n_fat
    cursor = n_fat
    def chain(count):
        nonlocal cursor
        start = cursor
        for k in range(count):
            fat.append(cursor + 1 if k < count - 1 else 0xFFFFFFFE)
            cursor += 1
        return start if count else 0xFFFFFFFE
    dir_start = chain(n_dir)
    minifat_start = chain(n_minifat)
    mini_start = chain(n_mini)
    big_start = {i: chain(big_sizes[i]) for i in big}
    fat += [0xFFFFFFFF] * (n_fat * 128 - len(fat))
    # записи каталога: все «чёрные», сиблинги связаны правой цепочкой по имени (читатели это принимают)
    def entry(name, typ, left, right, child, start, size):
        nb = name.encode('utf-16-le') + b'\0\0'
        e = nb.ljust(64, b'\0') + struct.pack('<HBB', len(nb), typ, 1) + struct.pack('<III', left, right, child)
        e += b'\0' * 16 + b'\0' * 4 + b'\0' * 16 + struct.pack('<IQ', start, size)
        e = e[:0x74] + struct.pack('<I', start) + struct.pack('<Q', size)
        return e.ljust(128, b'\0')
    NONE = 0xFFFFFFFF
    kids = {'root': [], 'VBA': []}
    for i, (n, t, d, par) in enumerate(entries):
        if par in kids:
            kids[par].append(i)
    def key(i):
        n = entries[i][0]
        return (len(n), n.upper())
    link = {}
    child = {}
    for par, lst in kids.items():
        lst.sort(key=key)
        child[par] = lst[0] if lst else NONE
        for a, b in zip(lst, lst[1:]):
            link[a] = b
    raw = bytearray()
    for i, (n, t, d, par) in enumerate(entries):
        if t == 5:
            raw += entry(n, 5, NONE, NONE, child['root'], mini_start if len(mini) else 0xFFFFFFFE, len(mini))
        elif t == 1:
            raw += entry(n, 1, NONE, link.get(i, NONE), child['VBA'], 0, 0)
        else:
            st = starts[i] if i in starts else big_start[i]
            raw += entry(n, 2, NONE, link.get(i, NONE), NONE, st, len(d))
    # Корень: дочерние = цепочка root-уровня; VBA — одна из них.
    raw = raw.ljust(n_dir * SECT, b'\0')
    header = bytearray(512)
    header[:8] = bytes([0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1])
    struct.pack_into('<HHHHH', header, 0x18, 0x3E, 3, 0xFFFE, 9, 6)
    struct.pack_into('<IIIIIIIII', header, 0x2C, n_fat, dir_start, 0, 4096, minifat_start if n_minifat else 0xFFFFFFFE, n_minifat, 0xFFFFFFFE, 0, 0)
    struct.pack_into('<I', header, 0x28, 0)
    for k in range(109):
        struct.pack_into('<I', header, 0x4C + 4 * k, k if k < n_fat else 0xFFFFFFFF)
    out = bytearray(header)
    out += b''.join(struct.pack('<I', v) for v in fat)
    out += raw
    out += b''.join(struct.pack('<I', v) for v in mini_fat).ljust(n_minifat * SECT, b'\xff')
    out += bytes(mini).ljust(n_mini * SECT, b'\0')
    for i in big:
        out += entries[i][2].ljust(big_sizes[i] * SECT, b'\0')
    return bytes(out)

def main():
    mods = []
    for f in sorted(glob.glob(os.path.join(here, 'samples', '*.bas'))):
        src = open(f, encoding='utf-8').read()
        name = re.search(r'Attribute VB_Name = "(\w+)"', src).group(1)
        mods.append((name, src.replace('\r\n', '\n').replace('\n', '\r\n').encode('cp1251')))
    streams = [('VBA/_VBA_PROJECT', bytes.fromhex('CC61FFFF000000')),
               ('VBA/dir', compress(build_dir(mods)))]
    streams += [(f'VBA/{n}', compress(s)) for n, s in mods]
    proj = 'ID="{%s}"\r\n' % str(uuid.uuid5(uuid.NAMESPACE_DNS, 'ens-office-samples')).upper()
    proj += ''.join(f'Module={n}\r\n' for n, _ in mods) + 'Name="VBAProject"\r\nHelpContextID="0"\r\nVersionCompatible32="393222000"\r\n'
    streams.append(('PROJECT', proj.encode('cp1251')))
    blob = cfb(streams)
    xlsm = os.path.join(here, 'samples.xlsm')
    tmp = xlsm + '.tmp'
    with zipfile.ZipFile(xlsm) as zin, zipfile.ZipFile(tmp, 'w', zipfile.ZIP_DEFLATED) as zout:
        for it in zin.infolist():
            zout.writestr(it, blob if it.filename == 'xl/vbaProject.bin' else zin.read(it.filename))
    shutil.move(tmp, xlsm)
    print('vbaProject.bin:', len(blob), 'байт, модулей', len(mods))

if __name__ == '__main__':
    main()

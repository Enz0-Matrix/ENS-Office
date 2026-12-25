#!/usr/bin/env python3
# Образец .docm с макросом для тестов: минимальный vbaProject.bin (CFB + MS-OVBA). Запуск: python3 tests/make_macro_docm.py
# Word такой проект не открывал: это образец только для чтения и запуска в ENS-Text.
import struct, zipfile, pathlib

CODE = '''Attribute VB_Name = "Module1"
Sub Hello()
    ActiveDocument.Content.InsertAfter "Привет из макроса"
End Sub

Sub AutoOpen()
    MsgBox "Этот макрос не должен запускаться сам"
End Sub

Sub Forever()
    Dim n As Long
    Do
        n = n + 1
    Loop
End Sub
'''.replace('\n', '\r\n')

def compress(data):
    """MS-OVBA CompressedContainer только из литералов."""
    out = bytearray([1])
    for i in range(0, len(data), 3600):
        body = bytearray()
        part = data[i:i + 3600]
        for k in range(0, len(part), 8):
            body.append(0)
            body += part[k:k + 8]
        out += struct.pack('<H', 0xB000 | (len(body) - 1)) + body
    return bytes(out)

def rec(i, data):
    return struct.pack('<HI', i, len(data)) + data

name = b'Module1'
dir_stream = (rec(0x0003, struct.pack('<H', 1251)) + struct.pack('<HI', 0x0009, 4) + bytes(6) +
              rec(0x0019, name) + rec(0x001A, name) + rec(0x0031, struct.pack('<I', 0)) + rec(0x0021, b'') + rec(0x002B, b'') + rec(0x0010, b''))
streams = [('dir', compress(dir_stream)), ('Module1', compress(CODE.encode('cp1251')))]

S, FREE, END, FATSECT = 512, 0xFFFFFFFF, 0xFFFFFFFE, 0xFFFFFFFD
fat, sectors = [FATSECT, END], []          # сектор 0 — FAT, 1 — каталог
starts = []
for _, data in streams:
    n = (len(data) + S - 1) // S
    starts.append(len(fat))
    fat += [len(fat) + k + 1 for k in range(n - 1)] + [END]
    sectors += [data[k * S:(k + 1) * S].ljust(S, b'\0') for k in range(n)]

def entry(nm, kind, left=FREE, right=FREE, child=FREE, start=END, size=0):
    u = nm.encode('utf-16-le')
    return (u.ljust(64, b'\0') + struct.pack('<HBBIII', len(u) + 2, kind, 1, left, right, child) + bytes(36) + struct.pack('<IQ', start, size))

directory = entry('Root Entry', 5, child=1) + entry('VBA', 1, child=2) + \
    entry('dir', 2, right=3, start=starts[0], size=len(streams[0][1])) + entry('Module1', 2, start=starts[1], size=len(streams[1][1]))
header = (bytes.fromhex('D0CF11E0A1B11AE1') + bytes(16) + struct.pack('<HHHHH', 0x3E, 3, 0xFFFE, 9, 6) + bytes(6) +
          struct.pack('<IIIIIIIII', 0, 1, 1, 0, 1, END, 0, END, 0) + struct.pack('<I', 0) + struct.pack('<I', FREE) * 108)
fat_sector = b''.join(struct.pack('<I', x) for x in fat).ljust(S, b'\xff')
vba = header + fat_sector + directory.ljust(S, b'\0') + b''.join(sectors)

W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
files = {
    '[Content_Types].xml': '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="bin" ContentType="application/vnd.ms-office.vbaProject"/><Override PartName="/word/document.xml" ContentType="application/vnd.ms-word.document.macroEnabled.main+xml"/></Types>',
    '_rels/.rels': '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    'word/document.xml': f'<?xml version="1.0"?><w:document xmlns:w="{W}"><w:body><w:p><w:r><w:t>Документ с макросом.</w:t></w:r></w:p></w:body></w:document>',
    'word/vbaProject.bin': vba,
}
out = pathlib.Path(__file__).parent / 'fixtures' / 'macros.docm'
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
    for n, d in files.items():
        z.writestr(zipfile.ZipInfo(n, (1980, 1, 1, 0, 0, 0)), d, zipfile.ZIP_DEFLATED)
print(out, len(vba))

#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Сборка модуля «Запятые» (ens-commas-1.ensmod): модель RUPunct_small (MIT) int8 и ONNX Runtime Web (MIT).

Модуль не хранится в репозитории и не входит в программы: пользователь подключает файл сам.
  pip install torch transformers "optimum-onnx[onnxruntime]"
  optimum-cli export onnx -m RUPunct/RUPunct_small --task token-classification build/rupunct
  npm pack onnxruntime-web@1.31.1 && tar xzf onnxruntime-web-1.31.1.tgz -C build
  python3 tools/build-commas-module.py build/rupunct build/package/dist ens-commas-1.ensmod
Скрипт печатает SHA-256: её вписывают в TRUSTED (app/shared/src/proof/module.ts).
"""
import gzip, hashlib, json, os, struct, sys, tempfile

from onnxruntime.quantization import QuantType, quantize_dynamic

model_dir, ort_dir, out = sys.argv[1:4]
read = lambda *p: open(os.path.join(*p), 'rb').read()

with tempfile.TemporaryDirectory() as tmp:
    quantized = os.path.join(tmp, 'model.onnx')
    quantize_dynamic(os.path.join(model_dir, 'model.onnx'), quantized, weight_type=QuantType.QInt8)
    parts = [
        ('ort.mjs', read(ort_dir, 'ort.wasm.bundle.min.mjs')),
        ('ort.wasm', read(ort_dir, 'ort-wasm-simd-threaded.wasm')),
        ('model.onnx', read(quantized)),
        ('vocab.txt', read(model_dir, 'vocab.txt')),
    ]

labels = json.loads(read(model_dir, 'config.json'))['id2label']
header = json.dumps({
    'name': 'commas-1',
    # Только запятые: «PERIODCOMMA» (точка с запятой) не берём.
    'labels': sorted(int(i) for i, name in labels.items() if name.endswith('_COMMA')),
    'parts': [{'name': n, 'size': len(b)} for n, b in parts],
    'licenses': 'RUPunct_small (MIT), https://huggingface.co/RUPunct/RUPunct_small; '
                'ONNX Runtime Web (MIT), Copyright (c) Microsoft Corporation, https://github.com/microsoft/onnxruntime',
}).encode()
data = b'ENSM1' + struct.pack('<I', len(header)) + header + b''.join(b for _, b in parts)
packed = gzip.compress(data, 9, mtime=0)
open(out, 'wb').write(packed)
print(f'{out}: {len(packed) / 1e6:.1f} МБ, sha256 {hashlib.sha256(packed).hexdigest()}')

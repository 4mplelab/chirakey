#!/usr/bin/env python3
"""Generate display-import constants from trusted, local ZMK/Zephyr headers."""
import argparse
import json
from pathlib import Path
import re
import subprocess
import tempfile

parser = argparse.ArgumentParser()
parser.add_argument('--zmk', type=Path, required=True)
parser.add_argument('--zephyr', type=Path, required=True)
args = parser.parse_args()
include = args.zmk.resolve() / 'app/include'
headers = ['keys.h', 'pointing.h', 'outputs.h', 'ext_power.h']
names = []
for header in headers:
    names += re.findall(r'^#define ([A-Z][A-Z_0-9]*)\s+', (include / 'dt-bindings/zmk' / header).read_text(), re.M)
names = list(dict.fromkeys(names))
code = '#include <stdint.h>\n#include <stdio.h>\n'
code += ''.join(f'#include <dt-bindings/zmk/{header}>\n' for header in headers)
code += '\nint main(void){\n'
code += ''.join(f'printf("{name}=%u\\n", (uint32_t)({name}));\n' for name in names)
code += 'return 0;}\n'
with tempfile.TemporaryDirectory(prefix='zmk-display-codes-') as folder:
    source = Path(folder) / 'codes.c'
    binary = Path(folder) / 'codes'
    source.write_text(code)
    subprocess.run(['clang', '-w', '-I'+str(include), '-I'+str(args.zephyr.resolve() / 'include'), str(source), '-o', str(binary)], check=True)
    output = subprocess.check_output([str(binary)], text=True)
values = {key: int(value) for key, value in (line.split('=') for line in output.splitlines())}
target = Path(__file__).resolve().parent.parent / 'keebline/packages/zmk/keycodes.json'
target.write_text(json.dumps(values, indent=2)+'\n')
print(f'{len(values)} constants written to {target}')

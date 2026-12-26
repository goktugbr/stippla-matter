"""Pakete giren üçüncü taraf bileşenlerin lisans metinlerini public/licences.txt dosyasına yazar.

Bağımlılık değişince çalıştır: python scripts/licences.py  (önce npm ci; cargo gerekli)
SPDX-License-Identifier: GPL-3.0-or-later
"""
import json
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
NPM = ["three", "three-mesh-bvh", "three-gpu-pathtracer", "fflate", "@tauri-apps/api", "@tauri-apps/plugin-dialog"]
RULE = "=" * 78

MIT = """Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE."""
BSD3 = """Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are
met:

   * Redistributions of source code must retain the above copyright
notice, this list of conditions and the following disclaimer.
   * Redistributions in binary form must reproduce the above
copyright notice, this list of conditions and the following disclaimer
in the documentation and/or other materials provided with the
distribution.
   * The name of Microsoft Corporation, or the names of its contributors
may not be used to endorse or promote products derived from this
software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
"AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT
LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR
A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT
OWNER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT
LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY
THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
(INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE."""


def texts(folder):
    names = ("licen", "copying", "copyright", "notice", "unlicense")
    files = sorted(f for f in Path(folder).iterdir() if f.is_file() and f.name.lower().startswith(names) and f.suffix != ".spdx")
    return [f.read_text(encoding="utf-8", errors="replace").strip() for f in files]


def crates():
    """Windows'ta exe'ye giren crate'ler (derleme araçları hariç)."""
    run = ["cargo", "metadata", "--format-version", "1", "--locked", "--filter-platform", "x86_64-pc-windows-msvc"]
    data = json.loads(subprocess.run(run, cwd=ROOT / "src-tauri", capture_output=True, check=True).stdout)
    packages = {p["id"]: p for p in data["packages"]}
    nodes = {n["id"]: n for n in data["resolve"]["nodes"]}
    root, seen = data["resolve"]["root"], set()
    todo = [root]
    while todo:
        key = todo.pop()
        if key not in seen:
            seen.add(key)
            todo += [d["pkg"] for d in nodes[key]["deps"] if any(k["kind"] is None for k in d["dep_kinds"])]
    return sorted((packages[k] for k in seen - {root}), key=lambda p: (p["name"], p["version"]))


def main():
    parts = [("Inter 4.001 (font), SIL Open Font License 1.1", (ROOT / "scripts/Inter-OFL.txt").read_text(encoding="utf-8").strip())]
    for name in NPM:
        folder = ROOT / "node_modules" / name
        info = json.loads((folder / "package.json").read_text(encoding="utf-8"))
        found = texts(folder)
        if not found:
            found = ["Copyright (c) 2019-2022 The Tauri Programme in the Commons Conservancy\n\n" + MIT]
        parts.append((f"{name} {info['version']}, {info['license']}", "\n\n".join(found)))
    parts += [
        ("meshoptimizer decoder (in three.js), MIT", "Copyright (c) 2016-2026 Arseny Kapoulkine\n\n" + MIT),
        ("Shared Stippla icons", (ROOT / "scripts/icons-NOTICE.txt").read_text(encoding="utf-8").strip()),  # ortak ikonlar/NOTICE.txt kopyası
        ("Hash without Sine (noise in the material nodes), MIT", "Copyright (c) 2014 David Hoskins\n\n" + MIT),
        ("Khronos PBR Neutral tone mapper, Apache-2.0", "Copyright 2024 The Khronos Group, Inc.\nThe Apache License 2.0 text is included below with the Rust libraries."),
        ("Microsoft WebView2 loader, BSD-3-Clause", "Copyright (C) Microsoft Corporation. All rights reserved.\n\n" + BSD3),
    ]
    # Aynı metni taşıyan crate'ler tek başlıkta toplanır.
    groups, plain = {}, []
    for p in crates():
        title = f"{p['name']} {p['version']}, {p['license']}, {p['repository'] or ''}".rstrip(", ")
        found = texts(Path(p["manifest_path"]).parent)
        if found:
            for text in found:
                groups.setdefault(" ".join(text.split()), (text, []))[1].append(title)
        else:
            plain.append((title, p))
    for title, p in plain:
        if p["license"] == "MIT":
            groups.setdefault(p["repository"], (f"Copyright (c) the authors of {p['repository']}\n\n{MIT}", []))[1].append(title)
        elif p["license"] == "BSD-3-Clause":
            same = next(v for v in groups.values() if any(t.startswith("alloc-no-stdlib ") for t in v[1]))
            same[1].append(title)
        elif p["license"] == "MPL-2.0":
            same = next(v for v in groups.values() if any(t.startswith("cssparser ") for t in v[1]))
            same[1].append(title)
        else:
            raise SystemExit(f"Lisans metni yok: {title}")
    parts += [("\n".join(titles), text) for text, titles in sorted(groups.values(), key=lambda g: g[1][0])]
    parts.append(("Rust standard library, MIT OR Apache-2.0", "Copyright (c) The Rust Project Contributors\n\n" + MIT))
    intro = (
        "Stippla Matter\nFree software under the GNU General Public License, version 3 or later.\n\n"
        "It contains the components below, each under its own licence. The source code of\n"
        "the components under the Mozilla Public License 2.0 is available, unmodified, at\n"
        "the addresses given with their names.\n"
    )
    body = intro + "".join(f"\n{RULE}\n{title}\n{RULE}\n\n{text}\n" for title, text in parts)
    body += f"\n{RULE}\nGNU General Public License, version 3 (Stippla Matter)\n{RULE}\n\n{(ROOT / 'LICENSE').read_text(encoding='utf-8').strip()}\n"
    (ROOT / "public/licences.txt").write_text(body.replace("\r\n", "\n"), encoding="utf-8", newline="\n")
    print(len(parts), "bölüm,", len(body), "karakter")


main()

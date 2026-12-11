"""Build the self-contained Osteo Snap page without network access or packages."""
from pathlib import Path

PROJECT = Path(__file__).resolve().parent
SOURCE = PROJECT / "src"

CREDITS = """<div id="credits"><strong>模型来源</strong><br>
BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International.<br>
本项目选取骨骼表面网格，按解剖部位分组，转换坐标与单位，简化部分网格，并添加拼装定位点。<br>
<a href="https://dbarchive.biosciencedbc.jp/en/bodyparts3d/download.html" target="_blank" rel="noopener">原始模型</a> ·
<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a> ·
<a href="./index.html" download="osteo-snap.html" id="saveOffline">下载离线版</a></div>"""


def inline_script(name):
    code = (SOURCE / name).read_text(encoding="utf-8")
    return "<script>\n" + code.replace("</script", r"<\/script") + "\n</script>"


def build():
    template = (SOURCE / "interface.html").read_text(encoding="utf-8")
    scripts = [
        "vendor/three.min.js",
        "model/model.js",
        "model/registry.js",
        "model/upper.js",
    ]
    if (SOURCE / "model/full.js").is_file():
        scripts.append("model/full.js")
    scripts.extend(["snap-fit.js", "engine.js", "fallback.js"])
    license_text = (SOURCE / "vendor/THREE-LICENSE.txt").read_text(encoding="utf-8")
    replacements = {
        '<div id="credits"></div>': CREDITS,
        "<!--ENGINE-->": "<!--\n" + license_text + "\n-->\n" + "\n".join(map(inline_script, scripts)),
        "<!--APP-->": inline_script("app.js"),
    }
    for marker, contents in replacements.items():
        if template.count(marker) != 1:
            raise ValueError(f"Expected exactly one {marker} in interface.html")
        template = template.replace(marker, contents)
    output = PROJECT / "dist/index.html"
    output.parent.mkdir(exist_ok=True)
    output.write_bytes(template.encode("utf-8"))
    print(f"{output.name}: {output.stat().st_size:,} bytes")


if __name__ == "__main__":
    build()

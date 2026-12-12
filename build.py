"""Build the self-contained Osteo Snap page without network access or packages."""
from base64 import b64encode
from pathlib import Path

PROJECT = Path(__file__).resolve().parent
SOURCE = PROJECT / "src"

CREDITS = """<div id="credits"><strong>模型来源</strong><br>
BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International.<br>
人体骨骼经过简化、分组与坐标转换。幻想生物使用原创头骨，并对身体骨骼重新塑形和分组。<br>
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
        "model/full.js",
        "model/skulls.js",
        "model/creatures.js",
        "snap-fit.js",
        "engine.js",
        "fallback.js",
    ]
    license_text = (SOURCE / "vendor/THREE-LICENSE.txt").read_text(encoding="utf-8")
    replacements = {
        '/*CREATURES*/': (SOURCE / "creatures.css").read_text(encoding="utf-8"),
        '<div id="credits"></div>': CREDITS,
        "<!--ENGINE-->": "<!--\n" + license_text + "\n-->\n" + "\n".join(map(inline_script, scripts)),
        "<!--APP-->": inline_script("app.js"),
    }
    for image in ("crypt.webp", "bestiary.webp"):
        encoded = b64encode((SOURCE / image).read_bytes()).decode("ascii")
        replacements[image] = "data:image/webp;base64," + encoded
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

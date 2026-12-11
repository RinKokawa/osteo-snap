from pathlib import Path
site = Path(__file__).resolve().parent
root = site / 'src'
template = (root / 'interface.html').read_text(encoding='utf-8')
def js(path):
    code = (root / path).read_text(encoding='utf-8').replace('</script', '<\\/script')
    return '<script>\n' + code + '\n</script>'
def assert_markers(t):
    for marker in ['<!--ENGINE-->','<!--APP-->','<div id="credits"></div>']:
        assert t.count(marker)==1, marker
assert_markers(template)
credit = """<div id="credits"><strong>模型来源</strong><br>BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International.<br>选取并组合下肢骨与骨盆，转换坐标和单位，添加拼装定位点。<br><a href="https://dbarchive.biosciencedbc.jp/en/bodyparts3d/download.html" target="_blank" rel="noopener">原始模型</a> · <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a> · <a href="./index.html" download="bone-assembly.html" id="saveOffline">下载离线版</a></div>"""
template = template.replace('<div id="credits"></div>',credit)
license = (root/'vendor/THREE-LICENSE.txt').read_text(encoding='utf-8')
sources = ['vendor/three.min.js','model/model.js','engine.js','fallback.js']
page = template.replace('<!--ENGINE-->', '<!--\n' + license + '\n-->\n' + '\n'.join(js(s) for s in sources)).replace('<!--APP-->',js('app.js'))
(site / 'dist').mkdir(exist_ok=True)
(site / 'dist' / 'index.html').write_text(page, encoding='utf-8')
print(f'{len(page.encode()):,} bytes')

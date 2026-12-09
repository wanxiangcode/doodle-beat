"""把站酷快乐体（ZCOOL KuaiLe，SIL OFL 1.1）裁成只含 index.html 用到的字，转成 woff2 内嵌进页面。

页面文字改动后重新跑一次即可：
  python tools/subset-font.py path/to/ZCOOLKuaiLe-Regular.ttf
字体原文件：https://github.com/google/fonts/tree/main/ofl/zcoolkuaile （需要 fonttools 和 brotli）
内嵌位置在 index.html 的 /*FONT-START*/ ... /*FONT-END*/ 之间，字体族名 DoodleKL。
"""
import base64, io, re, sys
from pathlib import Path
from fontTools import subset
from fontTools.ttLib import TTFont
sys.stdout.reconfigure(encoding="utf-8")

ROOT = Path(__file__).resolve().parent.parent
html_path = ROOT / 'index.html'
html = html_path.read_text(encoding='utf-8')
start, end = '/*FONT-START*/', '/*FONT-END*/'
body = re.sub(re.escape(start) + '.*?' + re.escape(end), '', html, flags=re.S)  # 不把旧的 base64 算进字表

chars = set(chr(c) for c in range(0x20, 0x7F))                 # 全部 ASCII
chars |= set('，。、！？：；（）《》“”‘’…—·～♪♫')
chars |= {ch for ch in body if ord(ch) > 0x7F}                   # 页面里出现过的所有中文和符号
font = TTFont(sys.argv[1])
opts = subset.Options(); opts.flavor = 'woff2'; opts.layout_features = ['*']; opts.name_IDs = ['*']; opts.notdef_outline = True
sub = subset.Subsetter(opts); sub.populate(text=''.join(sorted(chars))); sub.subset(font)
buf = io.BytesIO(); font.flavor = 'woff2'; font.save(buf)
b64 = base64.b64encode(buf.getvalue()).decode()
face = (f'{start}@font-face{{font-family:"DoodleKL";src:url(data:font/woff2;base64,{b64}) format("woff2");'
        f'font-weight:400;font-style:normal;font-display:block}}{end}')
if start in html:
    html = re.sub(re.escape(start) + '.*?' + re.escape(end), lambda m: face, html, flags=re.S)
else:
    html = html.replace('<style>', '<style>\n' + face, 1)
html_path.write_text(html, encoding='utf-8')
print(f'{len(chars)} 个字符，woff2 {len(buf.getvalue()) / 1024:.0f} KB，已写入 {html_path.name}')

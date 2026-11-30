#!/usr/bin/env python3
"""Inline src/*.css and src/*.js into dist/index.html (single offline file)."""
from pathlib import Path

root = Path(__file__).parent
src = root / "src"
tpl = (src / "index.template.html").read_text(encoding="utf-8")
css = (src / "ui.css").read_text(encoding="utf-8")
order = ["core.js", "zip.js", "store.js", "cloud.js", "workspace.js", "sample.js", "ui.js"]
js = "\n;\n".join((src / f).read_text(encoding="utf-8") for f in order)
p2 = (src / "ui_p2.js").read_text(encoding="utf-8")
js = js.replace("/*@@P2@@*/", p2)
ws = (src / "ui_ws.js").read_text(encoding="utf-8")
js = js.replace("/*@@WS@@*/", ws)
js = js.replace("</script", "<\\/script")
out = tpl.replace("/*CSS*/", css).replace("/*JS*/", js)
(root / "dist").mkdir(exist_ok=True)
(root / "dist" / "index.html").write_text(out, encoding="utf-8")
print(f"dist/index.html {len(out):,} bytes")

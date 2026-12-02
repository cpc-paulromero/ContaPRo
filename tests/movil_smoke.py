"""Prueba de diseño responsivo: viewport de celular (390 px). Recorre todas las pestañas con una empresa de ejemplo y comprueba
que la página no se ensancha (sin desplazamiento horizontal del documento) y que los botones del menú son tocables.
Ejecutar:  python3 tests/movil_smoke.py   (deja capturas en /tmp/movil_*.png)"""
import functools, http.server, socketserver, sys, threading
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT = Path(__file__).resolve().parent.parent
handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(ROOT)); handler.log_message = lambda *a, **k: None
httpd = socketserver.TCPServer(("127.0.0.1", 0), handler); PORT = httpd.server_address[1]
threading.Thread(target=httpd.serve_forever, daemon=True).start()
fallos = []
def check(ok, msg):
    print(("✔ " if ok else "✘ ") + msg)
    if not ok: fallos.append(msg)
with sync_playwright() as p:
    br = p.chromium.launch()
    for nombre, w, h in [("movil", 390, 800), ("movil_pequeno", 340, 640), ("tableta", 768, 1024)]:
        ctx = br.new_context(viewport={"width": w, "height": h}, is_mobile=True, has_touch=True, device_scale_factor=2)
        ctx.clock.install(time="2026-11-15T12:00:00")
        pg = ctx.new_page(); errores = []
        pg.on("pageerror", lambda e: errores.append(str(e)))
        pg.route("**/config.js", lambda r: r.fulfill(content_type="application/javascript", body="window.SIRE_CONFIG={};"))
        pg.goto(f"http://127.0.0.1:{PORT}/index.html")
        pg.wait_for_function("window.__A && typeof render==='function' && DB")
        pg.evaluate("A.mockEmpresa()"); pg.wait_for_timeout(300)
        tabs = pg.evaluate("TABS.map(t=>t[0])")
        for t in tabs:
            pg.evaluate(f"A.tab('{t}')"); pg.wait_for_timeout(350)
            ancho = pg.evaluate("document.documentElement.scrollWidth")
            culpable = ""
            if ancho > w + 1:
                culpable = pg.evaluate("(()=>{const w=innerWidth;return [...document.querySelectorAll('body *')].filter(e=>e.getBoundingClientRect().right>w+1&&!e.closest('.scroll,.tw,nav,#toast')).slice(0,3).map(e=>e.tagName+'.'+e.className+'#'+e.id).join(' | ')})()")
            check(ancho <= w + 1, f"{nombre} {w}px · pestaña «{t}»: sin desplazamiento horizontal de la página ({ancho}px){' → ' + culpable if culpable else ''}")
            if t in ("emp", "proc", "detr", "r4", "cruce") and nombre == "movil": pg.screenshot(path=f"/tmp/movil_{t}.png")
        menu = pg.evaluate("[...document.querySelectorAll('nav button')].every(b=>b.getBoundingClientRect().height>=40)")
        if w <= 640: check(menu, f"{nombre}: los botones del menú miden al menos 40 px de alto")
        check(not errores, f"{nombre}: sin errores de JavaScript {errores[:1]}")
        ctx.close()
    br.close()
sys.exit(1 if fallos else 0)

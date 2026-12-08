"""Prueba de humo: Planillas PRo dentro de ContaPRo con un «Supabase» simulado en memoria (sin red).
Ejecutar:  python3 tests/planillas_smoke.py"""
import functools, http.server, socketserver, threading, json, time, urllib.parse, uuid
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

RUC = "20999999991"
BD = {"lmi_empresas": [], "pl_empresa_cfg": [], "pl_trabajadores": [], "pl_periodos": [], "pl_prestadores4ta": [], "pl_ajustes": []}
CLAVE = {"lmi_empresas": ["id"], "pl_empresa_cfg": ["empresa_id"], "pl_trabajadores": ["id"], "pl_periodos": ["empresa_id", "periodo"], "pl_prestadores4ta": ["id"], "pl_ajustes": ["clave"]}
def filtrar(tabla, qs):
    filas = BD[tabla]
    for k, v in qs.items():
        if k in ("select", "order", "limit", "offset", "on_conflict"): continue
        if v.startswith("eq."): filas = [f for f in filas if str(f.get(k)) == v[3:]]
        if v.startswith("in.("): filas = [f for f in filas if str(f.get(k)) in v[4:-1].split(",")]
    return filas
def api(route):
    req = route.request; u = urllib.parse.urlparse(req.url); tabla = u.path.split("/rest/v1/")[-1]
    qs = {k: v[0] for k, v in urllib.parse.parse_qs(u.query).items()}
    if tabla not in BD: return route.fulfill(status=404, body="{}")
    if req.method == "GET":
        f = filtrar(tabla, qs); off = int(qs.get("offset", 0)); lim = int(qs.get("limit", 100000))
        return route.fulfill(status=200, content_type="application/json", body=json.dumps(f[off:off + lim]))
    if req.method == "POST":
        filas = json.loads(req.post_data); filas = filas if isinstance(filas, list) else [filas]
        for fila in filas:
            if tabla == "lmi_empresas": fila = dict(fila, id=str(uuid.uuid4()))
            ex = next((x for x in BD[tabla] if all(x.get(c) == fila.get(c) for c in CLAVE[tabla])), None)
            if ex: ex.update(fila)
            else: BD[tabla].append(dict(fila))
        return route.fulfill(status=201, body="")
    if req.method == "DELETE":
        quitar = filtrar(tabla, qs); BD[tabla] = [x for x in BD[tabla] if x not in quitar]
        return route.fulfill(status=204, body="")
    route.fulfill(status=405, body="{}")

def PL(pg, expr):
    return pg.evaluate("e=>plFrame.contentWindow.eval(e)", expr)


def desborde(pg, ctx):
    return pg.evaluate("""()=>{const d=document.documentElement;return d.scrollWidth-innerWidth}""")
def iframe_desborde(pg):
    return pg.evaluate("""()=>{const d=plFrame.contentDocument.documentElement;return d.scrollWidth-plFrame.contentWindow.innerWidth}""")

with sync_playwright() as p:
    br = p.chromium.launch()
    for W, H in ((360, 640), (390, 700), (768, 900)):
        ctx = br.new_context(viewport={"width": W, "height": H})
        ses = {"access_token": "t", "refresh_token": "r", "expires_at": int(time.time() * 1000) + 3600000, "user": {"id": "u1", "email": "paul@x.pe"}}
        ctx.add_init_script("localStorage.setItem('sire_contasis_session', %s)" % json.dumps(json.dumps(ses)))
        pg = ctx.new_page(); errores = []; pg.on("pageerror", lambda e: errores.append(str(e)))
        ctx.route("https://bninshfcenjsiuyhzyja.supabase.co/rest/v1/**", api)
        ctx.route("https://bninshfcenjsiuyhzyja.supabase.co/auth/**", lambda r: r.fulfill(status=200, content_type="application/json", body="{}"))
        pg.goto(f"http://127.0.0.1:{PORT}/index.html"); pg.wait_for_function("window.Planillas && typeof render==='function' && DB")
        pg.evaluate("A.mockEmpresa()"); pg.wait_for_function(f"DB.activa==='{RUC}'")
        for t in ("inicio", "fuentes", "cruceC", "proc", "ventas", "sire", "detr", "r4", "emp", "maest", "cfg", "resp"):
            pg.evaluate(f"A.tab('{t}')"); pg.wait_for_timeout(250)
            d = desborde(pg, None); check(d <= 1, f"{W}px · pestaña «{t}»: sin desplazamiento horizontal ({d}px)")
        pg.evaluate("A.tab('plan')"); pg.wait_for_function("(()=>{try{return document.getElementById('plFrame').contentWindow.eval('S.empresas.length')===1}catch(e){return false}})()", timeout=15000)
        for t in ("trabajadores", "planilla", "beneficios", "honorarios", "conceptos", "afp", "regimenes", "parametros", "empresas"):
            PL(pg, f"go('{t}')"); pg.wait_for_timeout(300)
            d = iframe_desborde(pg); check(d <= 1, f"{W}px · Planillas «{t}»: sin desplazamiento horizontal ({d}px)")
        check(not errores, f"{W}px sin errores de JavaScript {errores[:1]}")
        ctx.close()
    # pantalla de entrada (sin sesión) en pantalla baja
    for W, H in ((360, 480), (1300, 400)):
        ctx = br.new_context(viewport={"width": W, "height": H}); pg = ctx.new_page()
        pg.goto(f"http://127.0.0.1:{PORT}/index.html"); pg.wait_for_selector("#gate")
        ok = pg.evaluate("(()=>{const g=document.getElementById('gate');return g.scrollHeight>=g.clientHeight&&getComputedStyle(g).overflowY==='auto'&&document.documentElement.scrollWidth<=innerWidth+1})()")
        pie = pg.evaluate("(()=>{const g=document.getElementById('gate');g.scrollTop=99999;const f=g.querySelector('.lfoot').getBoundingClientRect();return f.bottom<=innerHeight+1})()")
        check(ok and pie, f"entrada a {W}×{H}: se puede desplazar hasta el pie y sin desborde horizontal")
        ctx.close()
print("\nFALLOS:", len(fallos)); raise SystemExit(1 if fallos else 0)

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
BD = {"lmi_empresas": [], "pl_empresa_cfg": [], "pl_trabajadores": [], "pl_periodos": [], "pl_prestadores4ta": [], "pl_ajustes": [], "lmi_miembros": [], "lmi_tickets": []}
CLAVE = {"lmi_empresas": ["id"], "pl_empresa_cfg": ["empresa_id"], "pl_trabajadores": ["id"], "pl_periodos": ["empresa_id", "periodo"], "pl_prestadores4ta": ["id"], "pl_ajustes": ["clave"], "lmi_miembros": ["empresa_id"], "lmi_tickets": ["id"]}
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
    if tabla.startswith("rpc/lmi_credenciales_estado"): return route.fulfill(status=200, content_type="application/json", body='[{"configurado":true}]')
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


RUC2 = "20888888881"
def fn(route):
    b = json.loads(route.request.post_data or "{}"); a = b.get("accion")
    t = {"id": "t1", "num_ticket": "99", "libro": "compras", "periodo": "202611", "estado": "en_proceso", "des_estado_proceso": "En proceso", "cod_estado_proceso": "05"}
    route.fulfill(status=200, content_type="application/json", body=json.dumps({"ok": True, "ticket": t, "reutilizado": False}))

with sync_playwright() as p:
    ctx = p.chromium.launch().new_context(viewport={"width": 1300, "height": 900})
    ses = {"access_token": "t", "refresh_token": "r", "expires_at": int(time.time() * 1000) + 3600000, "user": {"id": "u1", "email": "paul@x.pe"}}
    ctx.add_init_script("localStorage.setItem('sire_contasis_session', %s)" % json.dumps(json.dumps(ses)))
    pg = ctx.new_page(); errores = []; pg.on("pageerror", lambda e: errores.append(str(e)))
    ctx.route("https://bninshfcenjsiuyhzyja.supabase.co/rest/v1/**", api)
    ctx.route("https://bninshfcenjsiuyhzyja.supabase.co/auth/**", lambda r: r.fulfill(status=200, content_type="application/json", body="{}"))
    ctx.route("https://bninshfcenjsiuyhzyja.supabase.co/functions/**", fn)
    BD["lmi_empresas"] += [{"id": "e1", "ruc": RUC, "razon_social": "EMPRESA A"}, {"id": "e2", "ruc": RUC2, "razon_social": "EMPRESA B"}]
    BD["lmi_miembros"] += [{"empresa_id": "e1", "user_id": "u1", "rol": "admin"}, {"empresa_id": "e2", "user_id": "u1", "rol": "admin"}]
    BD["lmi_tickets"] += [{"id": "ta", "empresa_id": "e1", "num_ticket": "TICKET-AAA-111", "libro": "compras", "periodo": "202611", "estado": "terminado", "created_at": "2026-12-08T10:00:00Z"},
                          {"id": "tb", "empresa_id": "e2", "num_ticket": "TICKET-BBB-222", "libro": "compras", "periodo": "202611", "estado": "terminado", "created_at": "2026-12-08T10:00:00Z"}]
    pg.goto(f"http://127.0.0.1:{PORT}/index.html"); pg.wait_for_function("window.SireSync && typeof render==='function' && DB")
    pg.evaluate("A.mockEmpresa()"); pg.wait_for_function(f"DB.activa==='{RUC}'")
    pg.evaluate(f"(()=>{{const b=JSON.parse(JSON.stringify(DB.empresas['{RUC}']));b.ruc='{RUC2}';b.nombre='EMPRESA B';DB.empresas['{RUC2}']=b;}})()")
    pg.evaluate("SireSync.pausa=()=>150"); pg.evaluate("SireSync.recargar()"); pg.evaluate("A.tab('sire')")
    pg.wait_for_selector("#sy_log_compras", state="attached", timeout=10000); pg.wait_for_timeout(500)
    pg.evaluate("void SireSync.sync('compras')"); pg.wait_for_timeout(1000)
    check("Consulta" in pg.inner_text("#sy_log_compras"), "empresa A: la bitácora muestra el avance de la sincronización")
    # cambio de empresa con el proceso en curso
    pg.evaluate(f"DB.activa='{RUC2}';render()"); pg.wait_for_timeout(400)
    check(pg.inner_text("#sy_log_compras").strip()=="" , "empresa B: la bitácora de A NO aparece (vacía)")
    check(pg.evaluate("document.querySelector('#view button.p').disabled")==False and "Sincronizando" not in pg.inner_text("#view"), "empresa B: el botón no queda en «Sincronizando…» por el proceso de A")
    pg.wait_for_timeout(600)
    check(pg.inner_text("#sy_log_compras").strip()=="", "empresa B sigue sin mensajes del proceso de A")
    tk = pg.inner_text("#view")
    check("TICKET-BBB-222" in tk and "TICKET-AAA-111" not in tk, "empresa B: la lista de tickets es la de B, no la de A")
    pg.evaluate(f"DB.activa='{RUC}';render()"); pg.wait_for_timeout(900)
    check("TICKET-AAA-111" in pg.inner_text("#view") and "TICKET-BBB-222" not in pg.inner_text("#view"), "al volver a A, vuelven los tickets de A")
    t = pg.inner_text("#sy_log_compras")
    check("Cambiaste de empresa" in t, "al volver a A, su bitácora explica que la espera se detuvo y no se cargó nada")
    check("Sincronizando" not in pg.inner_text("#view"), "A ya no figura ocupada")
    check(not errores, "sin errores de JavaScript " + str(errores)[:200])
print("\nFALLOS:", len(fallos)); raise SystemExit(1 if fallos else 0)

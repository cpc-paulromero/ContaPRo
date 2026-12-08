"""Prueba de humo: verificación y limpieza de los ZIP del SIRE guardados en Storage (Supabase simulado, sin red).
Ejecutar:  python3 tests/sire_archivos_smoke.py"""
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



import io, zipfile, re
src2 = (ROOT / "tests" / "cruce_smoke.py").read_text()
HDR = re.search(r'^HDR = "(.*)"$', src2, re.M).group(1)
PROV = "20100049181"
def sire(per, num, base):
    return "|".join([RUC, "EMPRESA DEMO", per, "", f"{int(num):02d}/{per[4:]}/2026", "01", "F001", str(num), "6", PROV, "PROVEEDOR SAC", f"{base:.2f}", f"{base*0.18:.2f}", f"{base*1.18:.2f}", "PEN", "1.000"])
def txt(per, nums): return "\n".join([HDR] + [sire(per, n, 100 * n) for n in nums]) + "\n"
def zipb(per, nums):
    b = io.BytesIO(); z = zipfile.ZipFile(b, "w"); z.writestr(f"LE{RUC}{per}00080400001111.txt", txt(per, nums)); z.close(); return b.getvalue()
ZIPS = {"a.zip": zipb("202611", [1, 2, 3]), "b.zip": zipb("202612", [1, 2])}
liberados = []
def fn(route):
    b = json.loads(route.request.post_data or "{}"); a = b.get("accion")
    t = next((x for x in BD["lmi_tickets"] if x["id"] == b.get("ticket_id")), None)
    if a == "descargar" and t:
        return route.fulfill(status=200, content_type="application/json", body=json.dumps({"ok": True, "ticket": t, "archivos": [{"nombre": x["nombre"], "url": "https://files.test/" + x["nombre"]} for x in t["archivos"]]}))
    if a == "liberar" and t:
        liberados.append(t["id"]); t["archivos"] = [{"nombre": x["nombre"]} for x in t["archivos"]]
        return route.fulfill(status=200, content_type="application/json", body=json.dumps({"ok": True, "liberados": 1}))
    route.fulfill(status=200, content_type="application/json", body=json.dumps({"ok": False, "error": "no simulado"}))

with sync_playwright() as p:
    ctx = p.chromium.launch().new_context(viewport={"width": 1300, "height": 1100})
    ses = {"access_token": "t", "refresh_token": "r", "expires_at": int(time.time() * 1000) + 3600000, "user": {"id": "u1", "email": "paul@x.pe"}}
    ctx.add_init_script("localStorage.setItem('sire_contasis_session', %s)" % json.dumps(json.dumps(ses)))
    pg = ctx.new_page(); errores = []; pg.on("pageerror", lambda e: errores.append(str(e)))
    ctx.route("https://bninshfcenjsiuyhzyja.supabase.co/rest/v1/**", api)
    ctx.route("https://bninshfcenjsiuyhzyja.supabase.co/auth/**", lambda r: r.fulfill(status=200, content_type="application/json", body="{}"))
    ctx.route("https://bninshfcenjsiuyhzyja.supabase.co/functions/**", fn)
    ctx.route("https://files.test/**", lambda r: r.fulfill(status=200, body=ZIPS[r.request.url.split("/")[-1]], content_type="application/zip"))
    BD["lmi_empresas"] += [{"id": "e1", "ruc": RUC, "razon_social": "EMPRESA A"}]
    BD["lmi_miembros"] += [{"empresa_id": "e1", "user_id": "u1", "rol": "admin"}]
    BD["lmi_tickets"] += [
        {"id": "t1", "empresa_id": "e1", "num_ticket": "T-OK", "libro": "compras", "periodo": "202611", "estado": "descargado", "created_at": "2026-12-08T10:00:00Z", "archivos": [{"nombre": "a.zip", "path": "e1/compras/202611/T-OK/a.zip"}]},
        {"id": "t2", "empresa_id": "e1", "num_ticket": "T-FALTA", "libro": "compras", "periodo": "202612", "estado": "descargado", "created_at": "2026-12-08T09:00:00Z", "archivos": [{"nombre": "b.zip", "path": "e1/compras/202612/T-FALTA/b.zip"}]}]
    pg.goto(f"http://127.0.0.1:{PORT}/index.html"); pg.wait_for_function("window.SireSync && typeof render==='function' && DB")
    pg.evaluate("A.mockEmpresa()"); pg.wait_for_function(f"DB.activa==='{RUC}'")
    pg.evaluate("SireSync.recargar()"); pg.evaluate("A.tab('sire')"); pg.wait_for_selector("#sy_verif", state="attached", timeout=10000); pg.wait_for_timeout(800)
    pg.wait_for_function("Cruce.almacen.asegurar()")
    # la app ya tiene como datos el período 202611 (carga SIRE) pero no el 202612
    pg.evaluate("(t)=>{const r=Concil.parseSIRE(t,'compras').rows;return Cruce.almacen.escribir('cx|202611|compras.sire',{fileName:'a.txt',loadedAt:1,n:r.length,rows:r});}", txt("202611", [1, 2, 3]))
    pg.wait_for_function("Cruce.almacen.cargas('compras','sire').some(c=>c.periodo==='202611')")
    pg.evaluate("void SireSync.verificar()"); pg.wait_for_function("document.querySelector('#sy_verif table')", timeout=15000)
    v = pg.inner_text("#sy_verif")
    check("verificado" in v and "no se borrará" in v, "la verificación distingue el archivo cuyos datos ya están en la app del que no")
    check(len(liberados) == 0, "verificar NO borra nada")
    check(pg.evaluate("document.querySelector('#sy_verif button.d').textContent.includes('1 archivo')"), "solo se ofrece eliminar el archivo verificado (1)")
    pg.evaluate("window.ask=async()=>true"); pg.evaluate("void SireSync.eliminarVerificados()"); pg.wait_for_timeout(1200)
    check(liberados == ["t1"], "se eliminó únicamente el archivo verificado (T-OK); el que tiene diferencias no se tocó")
    t1 = next(x for x in BD["lmi_tickets"] if x["id"] == "t1"); t2 = next(x for x in BD["lmi_tickets"] if x["id"] == "t2")
    check(all("path" not in a for a in t1["archivos"]) and all("path" in a for a in t2["archivos"]), "el ticket verificado quedó sin ruta de archivo; el otro conserva su archivo")
    check(not errores, "sin errores de JavaScript " + str(errores)[:200])
print("\nFALLOS:", len(fallos)); raise SystemExit(1 if fallos else 0)

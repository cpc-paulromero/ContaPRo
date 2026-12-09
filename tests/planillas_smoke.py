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

with sync_playwright() as p:
    ctx = p.chromium.launch().new_context(viewport={"width": 1300, "height": 900})
    ses = {"access_token": "t", "refresh_token": "r", "expires_at": int(time.time() * 1000) + 3600000, "user": {"id": "u1", "email": "paul@x.pe"}}
    ctx.add_init_script("localStorage.setItem('sire_contasis_session', %s)" % json.dumps(json.dumps(ses)))
    pg = ctx.new_page(); errores = []; pg.on("pageerror", lambda e: errores.append(str(e)))
    ctx.route("https://bninshfcenjsiuyhzyja.supabase.co/rest/v1/**", api)
    ctx.route("https://bninshfcenjsiuyhzyja.supabase.co/auth/**", lambda r: r.fulfill(status=200, content_type="application/json", body="{}"))
    ctx.route("https://bninshfcenjsiuyhzyja.supabase.co/functions/**", lambda r: r.fulfill(status=200, content_type="application/json", body="{}"))
    pg.goto(f"http://127.0.0.1:{PORT}/index.html"); pg.wait_for_function("window.Planillas && typeof render==='function' && DB")
    pg.evaluate("A.mockEmpresa()"); pg.wait_for_function(f"DB.activa==='{RUC}'")
    check("Planillas PRo" in pg.inner_text("#tabs"), "el menú de ContaPRo tiene el grupo «Planillas PRo»")
    pg.evaluate("A.tab('plan')")
    pg.wait_for_function("document.getElementById('plFrame') && document.getElementById('plFrame').style.display==='block'")
    check(len(BD["lmi_empresas"]) == 1 and BD["lmi_empresas"][0]["ruc"] == RUC, "la empresa activa se registra en lmi_empresas (maestro común)")
    fr = pg.frame_locator("#plFrame")
    pg.wait_for_function("(()=>{try{const f=document.getElementById('plFrame').contentWindow;return f.eval('S.empresas.length')===1&&f.document.getElementById('app').style.display===''}catch(e){return false}})()", timeout=15000)
    check(pg.evaluate("document.getElementById('view').style.display")=="none", "la vista de la suite se oculta mientras se usa Planillas")
    check(PL(pg,"S.empresas[0].ruc")==RUC, "Planillas ve la empresa de la suite por RUC")
    check(PL(pg,"empSel")==PL(pg,"S.empresas[0].id"), "la empresa seleccionada en Planillas es la activa de la suite")
    check(len(BD["pl_ajustes"]) == 3, "parámetros generales guardados en pl_ajustes (config, afps, conceptos)")
    check(len(BD["pl_empresa_cfg"]) == 1, "datos propios de planillas en pl_empresa_cfg")
    t = fr.locator("#nav, nav").first.inner_text()
    check("Mi cuenta" not in t, "sin pestaña «Mi cuenta» (la cuenta es la de ContaPRo)")
    check(pg.evaluate("getComputedStyle(plFrame.contentDocument.querySelector('header .row:last-child')).display")=="none", "sin «Cerrar sesión» ni correo propios")
    # alta de un trabajador desde la propia pantalla de Planillas
    PL(pg,"""(()=>{S.trabajadores.push({id:'w-demo-1',empresaId:empSel,dni:'12345678',nombres:'ANA',apellidoPaterno:'PRUEBA',apellidoMaterno:'DEMO',apellidos:'PRUEBA DEMO',sueldo:1500,pension:'ONP',salud:'ESSALUD',activo:true,fechaIngreso:'2026-01-01',conceptos:[],sueldoHist:[]});persist('trabajadores',S.trabajadores[0]);return 1})()""")
    pg.wait_for_timeout(int(1.2*1000))
    check(len(BD["pl_trabajadores"]) == 1 and BD["pl_trabajadores"][0]["empresa_id"] == BD["lmi_empresas"][0]["id"], "el trabajador se guarda en pl_trabajadores con el empresa_id de la empresa")
    # volver a otra pestaña y regresar: el iframe se conserva
    pg.evaluate("A.tab('inicio')"); check(pg.evaluate("document.getElementById('plFrame').style.display")=="none" and pg.evaluate("document.getElementById('view').style.display")=="", "al salir de Planillas se muestra la suite normal")
    pg.evaluate("A.tab('plan')"); pg.wait_for_timeout(int(0.5*1000))
    check(PL(pg,"S.trabajadores.length")==1, "al volver, Planillas conserva su estado (iframe persistente)")
    # recarga completa: los datos vuelven desde pl_trabajadores
    pg.evaluate("plFrame.contentWindow.__viejo=1;plFrame.contentWindow.location.reload()")
    pg.wait_for_function("(()=>{try{const w=document.getElementById('plFrame').contentWindow;return !w.__viejo&&w.eval('S.trabajadores.length')===1}catch(e){return false}})()", timeout=15000)
    check(PL(pg,"S.trabajadores[0].dni")=="12345678", "tras recargar, el trabajador vuelve desde la nube")

    # ---- cambio de empresa en la suite: Planillas sigue a la activa y la boleta usa sus datos ----
    RUC2 = "20888888882"
    id1 = BD["lmi_empresas"][0]["id"]; id2 = str(uuid.uuid4())
    BD["lmi_empresas"].append({"id": id2, "ruc": RUC2, "razon_social": "SEGUNDA SAC", "created_at": "2026-01-02"})
    BD["pl_empresa_cfg"].append({"empresa_id": id2, "tipo_cuenta": "cliente", "origen": "admin", "regimen_id": "MICRO", "direccion": "AV. SEGUNDA 123", "rubro": "COMERCIO", "ciudad": "TRUJILLO", "departamento": "La Libertad", "provincia": "Trujillo", "distrito": "Trujillo"})
    BD["pl_empresa_cfg"][0].update({"direccion": "JR. PRIMERA 456", "rubro": "SERVICIOS"})
    pg.evaluate("DB.empresas['%s']={ruc:'%s',nombre:'SEGUNDA SAC',plan:[],reglas:{},glosas:{},periodos:{},bases:{}};ensureEmp(DB.empresas['%s'])" % (RUC2, RUC2, RUC2))
    pg.evaluate("A.tab('plan')"); pg.wait_for_timeout(500)
    pg.evaluate("A.setEmp('%s')" % RUC2); pg.wait_for_timeout(900)
    pg.wait_for_function("(()=>{try{const w=document.getElementById('plFrame').contentWindow;return w.eval('S.empresas.length')===2}catch(e){return false}})()", timeout=15000)
    check(PL(pg,"emp(empSel).ruc")==RUC2, "Planillas toma la empresa 2 al seleccionarla en la suite (recarga una vez)")
    pg.evaluate("A.setEmp('%s')" % RUC); pg.wait_for_timeout(700)
    check(PL(pg,"emp(empSel).ruc")==RUC, "al volver a la empresa 1, Planillas la sigue en tiempo real")
    check(PL(pg,"JSON.stringify(datosBoleta(S.trabajadores[0],calcMes(S.trabajadores[0],{},perSel)).E.direccion)")=='"JR. PRIMERA 456"', "la boleta de la empresa 1 lleva su dirección")
    PL(pg,"S.trabajadores.push({id:'w-demo-2',empresaId:S.empresas.find(e=>e.ruc==='%s').id,dni:'87654321',nombres:'LUIS',apellidos:'DOS',sueldo:1500,pension:'ONP',salud:'ESSALUD',activo:true,fechaIngreso:'2026-01-01',conceptos:[],sueldoHist:[]})" % RUC2)
    bol = json.loads(PL(pg,"(()=>{const w=S.trabajadores.find(x=>x.id==='w-demo-2');const E=datosBoleta(w,calcMes(w,{},perSel)).E;return JSON.stringify({r:E.razon,u:E.ruc,d:dirEmp(E),b:E.rubro})})()"))
    check(bol["r"]=="SEGUNDA SAC" and bol["u"]==RUC2 and "AV. SEGUNDA 123" in bol["d"] and "TRUJILLO" in bol["d"] and bol["b"]=="COMERCIO", "la boleta toma razón social, RUC, dirección y rubro de su empresa")
    PL(pg,"S.trabajadores=S.trabajadores.filter(x=>x.id!=='w-demo-2')")

    # ---- Vacaciones: devengo, saldo y valorización ----
    PL(pg,"go('vacaciones')"); pg.wait_for_timeout(600)
    check("Vacaciones – saldo por trabajador" in PL(pg,"document.getElementById('main').innerText"), "existe la pestaña Vacaciones")
    an = PL(pg,"regW(S.trabajadores[0]).vacDias")
    check(PL(pg,"vacDevengados(S.trabajadores[0],new Date(2026,11,31))")==an, f"un año completo devenga los días anuales del régimen ({an})")
    check(abs(PL(pg,"vacDevengados(S.trabajadores[0],new Date(2026,5,30))")-an/2)<0.01, "seis meses devengan la mitad (prorrata)")
    PL(pg,"S.trabajadores[0].contrato='Tiempo parcial (menos de 4 horas diarias)';S.trabajadores[0].horasDia=3.5")
    check(PL(pg,"vacDevengados(S.trabajadores[0],new Date(2026,11,31))")==6, "tiempo parcial: 6 días al año (Res. 826-2023-SUNAFIL/TFL-Primera Sala)")
    PL(pg,"delete S.trabajadores[0].contrato;delete S.trabajadores[0].horasDia")
    PL(pg,"S.periodos['2026-03']=S.periodos['2026-03']||{};S.periodos['2026-03']['w-demo-1']={diasVac:5}")
    PL(pg,"S.trabajadores[0].vacInicial=2")
    v = PL(pg,"JSON.stringify(vacSaldo(S.trabajadores[0],new Date(2026,11,31)))"); v = json.loads(v)
    check(v["goz"]==7 and abs(v["saldo"]-(an-7))<0.01, "saldo = devengados − (iniciales + días de Ajustar)")
    check(abs(v["valor"]-round(v["rc"]/30*v["saldo"],2))<0.011, "valorización = remuneración computable ÷ 30 × saldo")
    PL(pg,"vVac()"); check("Total valorizado" in PL(pg,"document.getElementById('main').innerText"), "la tabla de saldos se dibuja")
    PL(pg,"setVacIni('w-demo-1','3')"); pg.wait_for_timeout(1200)
    check(next(x for x in BD["pl_trabajadores"] if x["id"]=="w-demo-1")["data"].get("vacInicial")==3, "los días gozados antes del sistema se guardan en la nube")
    PL(pg,"go('trabajadores')")



    # ---- Renta 4.ª categoría se alimenta de Planillas PRo ----
    BD["pl_prestadores4ta"].append({"id": "p1", "empresa_id": BD["lmi_empresas"][0]["id"], "ruc": "10123456789", "data": {"id": "p1", "nombre": "PEREZ JUAN", "ruc": "10123456789", "recibos": [
        {"tipo": "R", "serie": "E001", "numero": "61", "fechaEmision": "2026-11-03", "fechaPago": "2026-11-05", "bruto": 2000, "retencion": 160, "neto": 1840, "moneda": "PEN", "retIR": "1"},
        {"tipo": "R", "serie": "E001", "numero": "62", "fechaEmision": "2026-10-03", "fechaPago": "2026-10-03", "bruto": 1000, "retencion": 0, "neto": 1000, "moneda": "PEN"}]}})
    pg.evaluate("A.setPer('2026-11')"); pg.evaluate("A.tab('r4')"); pg.wait_for_selector("text=vienen de Planillas PRo", timeout=10000)
    t4 = pg.inner_text("#view")
    check("E001-61" in t4 and "PEREZ JUAN" in t4 and "E001-62" not in t4, "Renta 4.ª muestra los recibos de Planillas pagados en el período global (noviembre)")
    check("Retención del mes: S/ 160.00" in t4, "la retención del mes se calcula con los recibos de Planillas PRo")
    check(pg.locator("#view input[type=date]").first.is_disabled(), "la fecha de pago se edita en Planillas, no aquí")
    pg.evaluate("A.setPer('2026-10')"); pg.wait_for_timeout(300)
    check("E001-62" in pg.inner_text("#view") or "Retención del mes: S/ 0.00" in pg.inner_text("#view"), "al cambiar el período del encabezado, Renta 4.ª se actualiza")
    # ---- período único: encabezado ⇄ Planillas ⇄ SIRE ----
    pg.evaluate("A.setPer('2026-09')"); pg.evaluate("A.tab('plan')"); pg.wait_for_timeout(800)
    check(PL(pg,"perSel")=="2026-09", "Planillas toma el período del encabezado (2026-09)")
    check(pg.input_value("#perG")=="2026-09", "el selector del encabezado muestra 2026-09")
    pg.evaluate("go('planilla')") if False else PL(pg,"go('planilla')"); pg.wait_for_timeout(800)
    check(PL(pg,"document.querySelector('input[type=month]').value")=="2026-09", "el selector de período dentro de Planillas muestra el mismo mes")
    PL(pg,"PL_per('2026-08')"); pg.wait_for_timeout(1000)
    check(pg.evaluate("A.per()")=="2026-08" and pg.input_value("#perG")=="2026-08", "cambiar el período dentro de Planillas cambia el de ContaPRo")
    check(PL(pg,"perSel")=="2026-08" and PL(pg,"document.querySelector('input[type=month]').value")=="2026-08", "y Planillas se mantiene en el mismo mes")
    pg.evaluate("A.setPer('2026-07')"); pg.wait_for_timeout(1000)
    check(PL(pg,"perSel")=="2026-07" and PL(pg,"document.querySelector('input[type=month]').value")=="2026-07", "cambiar el encabezado actualiza Planillas sin recargar")
    pg.evaluate("A.tab('sire')"); pg.wait_for_selector("#sy_anio")
    check(pg.input_value("#sy_anio")=="2026" and pg.input_value("#sy_mes")=="7", "el selector de Ejercicio/Mes del SIRE muestra el período del encabezado")
    pg.select_option("#sy_mes", "5"); pg.wait_for_timeout(300)
    check(pg.evaluate("A.per()")=="2026-05" and pg.input_value("#perG")=="2026-05", "cambiar el mes en el SIRE cambia el período global")
    # ---- importador del respaldo de PlanillaPRo (archivo SINTÉTICO) ----
    import tempfile
    resp = {"config": {"uit": 5500, "rmvHist": [{"desde": "2025-01-01", "monto": 1130}], "regimenes": []}, "afps": [], "conceptos": [],
            "empresas": [{"id": "o1", "ruc": RUC, "razon": "EMPRESA DEMO", "regimenId": "MICRO", "tipo": "prueba"}, {"id": "o2", "ruc": "20888888881", "razon": "OTRA SAC", "regimenId": "PEQUENA"}],
            "trabajadores": [{"id": "iw1", "empresaId": "o1", "dni": "00000001", "sueldo": 1500}, {"id": "iw2", "empresaId": "o2", "dni": "00000002", "sueldo": 2500}],
            "periodos": {"2026-10": {"iw1": {"gen": {"c": {"neto": 1300.5}}}, "iw2": {"gen": {"c": {"neto": 2200}}}}}}
    f = Path(tempfile.mkdtemp()) / "respaldo.json"; f.write_text(json.dumps(resp))
    pg.evaluate("A.tab('resp')"); pg.wait_for_selector("#plFile")
    n0 = len(BD["pl_trabajadores"])
    pg.set_input_files("#plFile", str(f)); pg.wait_for_selector("#plImp table")
    txt = pg.inner_text("#plImp")
    check("Ya existe en ContaPRo" in txt and "Se creará" in txt, "vista previa: empresa existente y empresa nueva (por RUC)")
    check(len(BD["pl_trabajadores"]) == n0, "la vista previa no guarda nada")
    pg.click("text=Importar ahora"); pg.wait_for_selector("text=Verificación posterior", timeout=15000)
    check("coinciden con el respaldo" in pg.inner_text("#plImp"), "verificación posterior contra la nube correcta")
    ids = {e["ruc"]: e["id"] for e in BD["lmi_empresas"]}
    check("20888888881" in ids, "la empresa nueva se creó en el maestro (lmi_empresas)")
    w1 = next(x for x in BD["pl_trabajadores"] if x["id"] == "iw1"); w2 = next(x for x in BD["pl_trabajadores"] if x["id"] == "iw2")
    check(w1["empresa_id"] == ids[RUC] and w2["empresa_id"] == ids["20888888881"], "cada trabajador quedó vinculado a su empresa por RUC")
    check(sum(1 for x in BD["pl_periodos"] if x["periodo"] == "2026-10") == 2, "la planilla histórica quedó separada por empresa")
    check(all(c["tipo_cuenta"] == "cliente" for c in BD["pl_empresa_cfg"]), "no se migra el tipo de cuenta de prueba")
    cant = (len(BD["pl_trabajadores"]), len(BD["pl_periodos"]), len(BD["lmi_empresas"]))
    pg.set_input_files("#plFile", str(f)); pg.wait_for_selector("#plImp table"); pg.click("text=Importar ahora"); pg.wait_for_selector("text=Verificación posterior", timeout=15000)
    check((len(BD["pl_trabajadores"]), len(BD["pl_periodos"]), len(BD["lmi_empresas"])) == cant, "repetir la importación no duplica nada (idempotente)")

    # ---- el período persiste al cambiar de vista y al recargar ----
    pg.evaluate("A.setPer('2026-03')"); pg.evaluate("A.tab('inicio')"); pg.evaluate("A.tab('plan')"); pg.wait_for_timeout(700)
    check(PL(pg,"perSel")=="2026-03", "al volver a Planillas desde otra pestaña carga el mes de la suite (marzo), no el anterior")
    pg.evaluate("A.tab('fuentes')"); pg.evaluate("A.setPer('2026-04')"); pg.evaluate("A.tab('plan')"); pg.wait_for_timeout(700)
    check(PL(pg,"perSel")=="2026-04", "cambiar el mes fuera de Planillas y entrar: Planillas muestra abril")
    pg.reload(); pg.wait_for_function("window.Planillas && typeof render==='function' && DB && A.per")
    check(pg.evaluate("A.per()")=="2026-04", "tras recargar la página el período se conserva")
    pg.evaluate("A.tab('plan')"); pg.wait_for_function("(()=>{try{return document.getElementById('plFrame').contentWindow.eval('S.empresas.length')>=1}catch(e){return false}})()", timeout=15000)
    check(PL(pg,"perSel")=="2026-04", "y Planillas arranca en ese mismo período")
    check(not errores, "sin errores de JavaScript " + str(errores)[:200])
print("\nFALLOS:", len(fallos)); raise SystemExit(1 if fallos else 0)

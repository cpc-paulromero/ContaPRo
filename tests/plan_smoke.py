"""Plan Contable Maestro: las empresas nuevas y las existentes lo reciben; editar en una no toca al maestro ni a otra; restablecer e importar novedades."""
import functools, http.server, socketserver, sys, threading
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT = Path(__file__).resolve().parent.parent
h = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(ROOT)); h.log_message = lambda *a, **k: None
srv = socketserver.TCPServer(("127.0.0.1", 0), h); PORT = srv.server_address[1]; threading.Thread(target=srv.serve_forever, daemon=True).start()
fallos = []
def check(ok, msg):
    print(("✔ " if ok else "✘ ") + msg)
    if not ok: fallos.append(msg)
with sync_playwright() as p:
    br = p.chromium.launch(); ctx = br.new_context(viewport={"width": 1300, "height": 1000}); ctx.clock.install(time="2026-11-15T12:00:00")
    pg = ctx.new_page(); errs = []; pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.route("**/config.js", lambda r: r.fulfill(content_type="application/javascript", body="window.SIRE_CONFIG={};"))
    pg.goto(f"http://127.0.0.1:{PORT}/index.html"); pg.wait_for_function("window.__A && DB")
    # dos empresas ya existentes: A sin plan, B con un plan propio distinto + maestro cargado después
    pg.evaluate("""()=>{
      DB.empresas['20100000001']=ensureEmp({ruc:'20100000001',nombre:'EMPRESA A',plan:[],reglas:{},glosas:{},periodos:{}});
      DB.empresas['20100000002']=ensureEmp({ruc:'20100000002',nombre:'EMPRESA B',plan:[['10','EFECTIVO','','',''],['101','CAJA Y BANCOS','','',''],['777','PROPIA B','','','']],reglas:{},glosas:{},periodos:{}});
      DB.activa='20100000001';
      DB.planM={ver:1,fecha:new Date().toISOString(),archivo:'maestro.xlsx',rows:[['10','EFECTIVO','','',''],['101','CAJA','','',''],['6314','ALIMENTACION','','',''],['70','VENTAS','','','']]};
      PlanM.enlazarTodas(); render();}""")
    pl = lambda r: pg.evaluate(f"DB.empresas['{r}'].plan.map(x=>x[0]+':'+x[1])")
    check(len(pl('20100000001')) == 4, "empresa existente sin plan: recibe el maestro completo")
    check('101:CAJA Y BANCOS' in pl('20100000002') and '777:PROPIA B' in pl('20100000002') and len(pl('20100000002')) == 5, "empresa existente con plan propio: conserva lo suyo y suma lo del maestro")
    pg.evaluate("A.tab('hist')"); pg.wait_for_timeout(300)
    check("Plan de cuentas de EMPRESA A" in pg.inner_text("#view") and "Maestro" in pg.inner_text("#view"), "pestaña Histórico muestra el plan derivado del maestro")
    # editar en A
    pg.evaluate("PlanM.editarDesc('101','CAJA SOLES A')"); pg.wait_for_timeout(300)
    pg.evaluate("document.getElementById('pmC').value='9999';document.getElementById('pmD').value='CUENTA SOLO A';PlanM.agregar()"); pg.wait_for_timeout(300)
    asyncok = pg.evaluate("(async()=>{const o=window.ask;window.ask=async()=>true;await PlanM.desactivarCuenta('70');window.ask=o;return 1})()")
    a = pl('20100000001'); b = pl('20100000002'); mrows = pg.evaluate("DB.planM.rows.map(x=>x[0]+':'+x[1])")
    check('101:CAJA SOLES A' in a and '9999:CUENTA SOLO A' in a and not any(x.startswith('70:') for x in a), "editar, agregar y desactivar se aplican en la empresa A")
    check('101:CAJA Y BANCOS' in b and not any(x.startswith('9999:') for x in b) and any(x.startswith('70:') for x in b), "la empresa B no cambia")
    check('101:CAJA' in mrows and len(mrows) == 4, "el Plan Maestro no cambia")
    # novedades del maestro
    pg.evaluate("""()=>{DB.planM={ver:2,fecha:new Date().toISOString(),archivo:'v2',rows:[['10','EFECTIVO Y EQUIVALENTES','','',''],['101','CAJA','','',''],['6314','ALIMENTACION','','',''],['70','VENTAS','','',''],['75','OTROS INGRESOS','','','']]};save();render();}""")
    check("novedades para esta empresa" in pg.inner_text("#view"), "se avisa que el maestro tiene novedades")
    pg.evaluate("PlanM.importar()"); pg.wait_for_timeout(300)
    a = pl('20100000001')
    check('10:EFECTIVO Y EQUIVALENTES' in a and any(x.startswith('75:') for x in a) and '101:CAJA SOLES A' in a and not any(x.startswith('70:') for x in a) and '9999:CUENTA SOLO A' in a, "importar novedades suma lo nuevo sin pisar los ajustes propios")
    check(any(x.startswith('75:') for x in pl('20100000002')) is False, "importar en A no cambia a B")
    # restablecer
    pg.evaluate("(async()=>{window.ask=async()=>true;await PlanM.restablecer()})()"); pg.wait_for_timeout(300)
    a = pl('20100000001'); check(len(a) == 5 and '101:CAJA' in a and not any(x.startswith('9999') for x in a), "restablecer devuelve la empresa al maestro")
    # empresa nueva
    pg.evaluate("A.tab('emp')"); pg.wait_for_timeout(200)
    pg.fill("#nRuc", "20100000033"); pg.fill("#nNom", "EMPRESA NUEVA SAC"); pg.evaluate("A.crearEmp()")
    pg.wait_for_timeout(500)
    nueva = pg.evaluate("DB.empresas['20100000033']&&DB.empresas['20100000033'].plan.length")
    check(nueva == 5, f"empresa nueva: nace con el Plan Maestro ({nueva} cuentas)")
    # persistencia local
    pg.reload(); pg.wait_for_function("window.__A && DB && Object.keys(DB.empresas).length>=3"); pg.wait_for_timeout(300)
    check(pg.evaluate("DB.planM&&DB.planM.ver")==2 and len(pl('20100000002'))==5, "tras recargar, el maestro y los planes siguen ahí")
    pg.evaluate("A.tab('maest')"); pg.wait_for_timeout(300); pg.evaluate("Maestros.setSub('plan')"); pg.wait_for_timeout(300)
    check("Plan contable maestro" in pg.inner_text("#view") and "Versión 2" in pg.inner_text("#view"), "Datos maestros → Plan contable muestra la versión vigente")
    check(not errs, f"sin errores de JavaScript {errs[:1]}")
    br.close()
sys.exit(1 if fallos else 0)

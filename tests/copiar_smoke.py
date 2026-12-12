"""Prueba de humo: copia opcional SIRE → Registro de Compras/Ventas y regla de exportación a ContaSis (modo local, sin red).
Ejecutar:  python3 tests/copiar_smoke.py"""
import functools, http.server, socketserver, sys, threading, tempfile, re, zipfile
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
RUC = "20999999991"; PROV = "20100049181"
handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(ROOT)); handler.log_message = lambda *a, **k: None
httpd = socketserver.TCPServer(("127.0.0.1", 0), handler); PORT = httpd.server_address[1]
threading.Thread(target=httpd.serve_forever, daemon=True).start()
fallos = []
def check(ok, msg):
    print(("✔ " if ok else "✘ ") + msg)
    if not ok: fallos.append(msg)
src = (ROOT / "tests" / "cruce_smoke.py").read_text()
HDR = re.search(r'^HDR = "(.*)"$', src, re.M).group(1)
def sire(num, base):
    return "|".join([RUC, "EMPRESA DEMO", "202610", "", f"{int(num):02d}/10/2026", "01", "F001", str(num), "6", PROV, "PROVEEDOR SAC", f"{base:.2f}", f"{base*0.18:.2f}", f"{base*1.18:.2f}", "PEN", "1.000"])
def ple(num, base):
    c = [""] * 42
    c[0] = "20261000"; c[1] = f"CUO{num}"; c[2] = "M1"; c[3] = f"{int(num):02d}/10/2026"; c[5] = "01"; c[6] = "F001"; c[8] = str(num)
    c[10] = "6"; c[11] = PROV; c[12] = "PROVEEDOR SAC"; c[13] = f"{base:.2f}"; c[14] = f"{base*0.18:.2f}"; c[23] = f"{base*1.18:.2f}"; c[24] = "PEN"; c[25] = "1.000"; c[41] = "1"
    return "|".join(c)
tmp = Path(tempfile.mkdtemp())
sr = tmp / "sire.txt"; sr.write_text("\n".join([HDR] + [sire(n, b) for n, b in [(1, 100), (2, 200), (3, 300)]]) + "\n")
erp = tmp / f"LE{RUC}202610000008010000001111.txt"; erp.write_text("\n".join(ple(n, b) for n, b in [(2, 200)]) + "\n")   # ContaSis ya tiene la F001-2
rv = tmp / "sirev.txt"
rv.write_text("\n".join([HDR]) + "\n")   # no se usa; las ventas se cargan abajo con el formato RVIE
def filas_xlsx(path):
    z = zipfile.ZipFile(path); x = z.read("xl/worksheets/sheet1.xml").decode()
    return len(re.findall(r"<row r=\"\d+\"", x))

with sync_playwright() as p:
    pg = p.chromium.launch().new_context(viewport={"width": 1300, "height": 1600}, accept_downloads=True).new_page()
    errores = []; pg.on("pageerror", lambda e: errores.append(str(e)))
    pg.route("**/config.js", lambda r: r.fulfill(content_type="application/javascript", body="window.SIRE_CONFIG={};"))
    pg.goto(f"http://127.0.0.1:{PORT}/index.html"); pg.wait_for_function("window.Cruce && window.CopSire && typeof render==='function' && DB")
    pg.evaluate("A.mockEmpresa()"); pg.wait_for_function(f"DB.activa==='{RUC}'")
    # 1) el SIRE se carga en Conciliación → Fuentes (fuente separada)
    pg.evaluate("A.tab('fuentes')"); pg.wait_for_selector("text=Cargas guardadas")
    pg.set_input_files("#cx_compras_sire", str(sr)); pg.click("button[onclick=\"Cruce.cargar('compras','sire')\"]")
    pg.wait_for_selector("text=3 comprobantes de 10/2026")
    # 2) el Registro de Compras de octubre está vacío → botón de copia visible
    pg.evaluate("A.tab('proc')"); pg.wait_for_selector("#cardCopiar_compras")
    pg.select_option("#cpPer_compras", "202610")
    check("0 ya en el Registro" in pg.inner_text("#cardCopiar_compras"), "Registro de Compras de oct-2026 vacío; el botón ofrece copiar 3 comprobantes del SIRE")
    pg.click("#cardCopiar_compras button.p"); pg.click("#dlgOk, .modal button.p, button:text-is('Copiar')")
    pg.wait_for_selector("text=Período abierto en “Registro de Compras”")
    check(pg.evaluate("P&&P.comps.length")==3, "copia: 3 comprobantes en el Registro de Compras y período abierto")
    tb = pg.inner_text("#view")
    check("IGV/Base" in tb and tb.count("18.00 %") >= 3, "el Registro de Compras muestra la columna «IGV/Base» con la tasa calculada (IGV ÷ Base = 18.00 %)")
    tfc = pg.inner_text("#view table tfoot")
    check("3 comprobantes mostrados" in tfc and "600.00" in tfc and "108.00" in tfc and "708.00" in tfc, "Compras: fila de totales (Base 600.00, IGV 108.00, Total 708.00)")
    check(pg.evaluate("Object.keys(emp().bases['2026']['10']).includes('compras')&&emp().bases['2026']['10'].log[0].fuente.startsWith('Copia del SIRE')"), "queda registrado en el log como copia del SIRE")
    # 3) sin registro ContaSis → exporta TODO
    pg.evaluate("(()=>{const e=emp();e.glosas['6314095']='GLOSA';P.comps.forEach(c=>{c.cuenta='6314095';c.forzado=true;c.monedaOk=true});render();})()")
    check("todos los comprobantes incluidos del SIRE (3)" in pg.inner_text("#view").replace("\n"," "), "sin registro de ContaSis: el aviso dice que se exportan todos (3)")
    with pg.expect_download() as dl: pg.evaluate("A.generar(false)")
    check(filas_xlsx(dl.value.path()) == 3, "Excel (sin cabecera) con los 3 comprobantes del SIRE")
    # 4) se carga el registro de ContaSis (tiene F001-2) → solo faltantes
    pg.evaluate("A.tab('fuentes')"); pg.wait_for_selector("text=Cargas guardadas")
    pg.set_input_files("#cx_compras_erp", str(erp)); pg.click("button[onclick=\"Cruce.cargar('compras','erp')\"]")
    pg.wait_for_selector("text=1 comprobantes de 10/2026")
    pg.evaluate("A.tab('proc')"); pg.wait_for_selector("text=Generar Excel")
    t = pg.inner_text("#view").replace("\n", " ")
    check("solo los comprobantes que faltan en él — 2 de 3" in t, "con registro de ContaSis: aviso de 2 de 3 (1 ya está en ContaSis)")
    check("ya en ContaSis" in t, "el comprobante presente en ContaSis queda marcado")
    pg.evaluate("(()=>{P.comps.forEach(c=>{c.cuenta='6314095';c.forzado=true;c.monedaOk=true});render();})()")
    with pg.expect_download() as dl2: pg.evaluate("A.generar(false)")
    check(filas_xlsx(dl2.value.path()) == 2, "Excel con solo los 2 que faltan en ContaSis")
    # 5) el cruce comparativo sigue intacto
    pg.evaluate("A.tab('cruce')"); pg.click("#view button:text-is('Conciliación')"); pg.wait_for_selector("text=Solo en SIRE")
    tt = pg.inner_text("#view")
    check("Coincide (1)" in tt and "Solo en SIRE (2)" in tt, "el cruce SIRE vs ContaSis no cambia (1 coincide, 2 solo SIRE)")
    # 6) ventas: copia desde el SIRE RVIE de Fuentes
    cab = ["Ruc","Apellidos y Nombres o Razón Social","Periodo","Car SUNAT","Fecha de emisión","Fecha Vcto/Pago","Tipo CP/Doc.","Serie del CDP","Nro CP o Doc. Nro Inicial (Rango)","Nro Final (Rango)","Tipo Doc Identidad","Nro Doc Identidad","Apellidos Nombres/ Razón Social","Valor Facturado Exportación","BI Gravada","Dscto BI","IGV / IPM","Dscto IGV / IPM","Mto Exonerado","Mto Inafecto","ISC","BI Grav IVAP","IVAP","ICBPER","Otros Tributos","Total CP","Moneda","Tipo Cambio","Fecha Emisión Doc Modificado","Tipo CP Modificado","Serie CP Modificado","Nro CP Modificado","ID Proyecto Operadores","Tipo de Nota","Est. Comp.","Valor FOB Embarcado","Valor OP Gratuitas","Tipo Operación","DAM / CP","CLU"]
    fila = [RUC,"EMPRESA DEMO","202610","","05/10/2026","","01","F001","7","","6","20555555551","CLIENTE SAC","0.00","100.00","0.00","18.00","0.00","0.00","0.00","0.00","0.00","0.00","0.00","0.00","118.00","PEN","1.000","","","","","","","1","","","","",""]
    (tmp / "rvie.txt").write_text("|".join(cab) + "\n" + "|".join(fila) + "\n")
    pg.evaluate("A.tab('fuentes')"); pg.wait_for_selector("text=Cargas guardadas")
    pg.set_input_files("#cx_ventas_sire", str(tmp / "rvie.txt")); pg.click("button[onclick=\"Cruce.cargar('ventas','sire')\"]")
    pg.wait_for_selector("text=1 comprobantes de 10/2026")
    pg.evaluate("A.tab('ventas')"); pg.wait_for_selector("#cardCopiar_ventas")
    pg.select_option("#cpPer_ventas", "202610"); pg.click("#cardCopiar_ventas button.p"); pg.click("button:text-is('Copiar')")
    pg.wait_for_selector("text=Ventas guardadas")
    v = pg.evaluate("emp().bases['2026']['10'].ventas")
    check(len(v)==1 and v[0]['total']=='118.00' and v[0]['ruc']=='20555555551', "ventas: el comprobante del RVIE quedó en el Registro de Ventas")
    # 6b) ContaSis de ventas vacío: la copia llena el Registro de Ventas en formato ContaSis (fuente «erp»), igual que importarlo
    pg.wait_for_function("Cruce.almacen.cargas('ventas','erp').length>0")
    check(pg.evaluate("Cruce.almacen.cargas('ventas','erp').some(c=>c.periodo==='202610'&&c.rows.length===1&&c.rows[0].serie==='F001'&&c.rows[0].num==='7'&&c.rows[0].total===118)"), "ventas: con ContaSis vacío, la copia crea la fuente ContaSis (1 comprobante F001-7)")
    pg.evaluate("A.setPer('2026-10')"); pg.evaluate("A.tab('ventas')"); pg.wait_for_selector("#cardVentasErp")
    check("Registro de Ventas (formato ContaSis)" in pg.inner_text("#cardVentasErp"), "la pestaña Ventas muestra el Registro en formato ContaSis")
    inp = pg.locator("#cardVentasErp input.vE").nth(1); inp.fill("0008"); inp.dispatch_event("change"); pg.wait_for_timeout(500)
    check(pg.evaluate("Cruce.almacen.cargas('ventas','erp')[0].rows[0].num")=="8" and pg.evaluate("Cruce.almacen.cargas('ventas','erp')[0].rows[0].numRaw")=="0008", "editar el correlativo F001-7 → F001-0008 se guarda en la fuente")
    with pg.expect_download() as dv: pg.evaluate("A.expVentas()")
    check(filas_xlsx(dv.value.path()) == 1, "Excel para ContaSis (formato oficial, sin cabecera): 1 comprobante")
    pg.evaluate("A.tab('corr')") if False else None
    # 6c) totales por columna y vista SUNAT (solo lectura)
    t = pg.inner_text("#cardVentasErp tfoot")
    check("Total · 1 comprobantes" in t and "100.00" in t and "18.00" in t and "118.00" in t, "Ventas (ContaSis): fila de totales con Base 100.00, IGV 18.00 y Total 118.00")
    pg.evaluate("A.tab('sunatV')"); pg.wait_for_selector("#tblSunat_ventas")
    ths = pg.inner_text("#tblSunat_ventas tr").replace("\n", " ")
    check("Fecha emisión" in ths and "Valor facturado exportación" in ths and "Base imponible gravada" in ths and ths.index("Tipo CP") < ths.index("Total CP"), "Vista SUNAT 14.1: columnas en el orden del formato")
    tf = pg.inner_text("#tblSunat_ventas tfoot")
    check("100.00" in tf and "18.00" in tf and "118.00" in tf, "Vista SUNAT 14.1: totales por columna")
    before = pg.evaluate("JSON.stringify(Cruce.almacen.cargas('ventas','erp'))")
    pg.evaluate("A.tab('sunatC')"); pg.wait_for_selector("text=Vista SUNAT")
    check("compras" in pg.inner_text("#view").lower() and ("8.1" in pg.inner_text("#view")), "Vista SUNAT 8.1 de Compras disponible")
    pg.evaluate("A.setPer('2026-10')"); pg.evaluate("A.sunatFuente='sire'"); pg.evaluate("A.tab('sunatC')"); pg.wait_for_selector("#tblSunat_compras")
    tc = pg.inner_text("#tblSunat_compras tfoot")
    check("600.00" in tc and "108.00" in tc and "708.00" in tc, "Vista SUNAT 8.1: totales por columna de Compras")
    pg.evaluate("A.sunatFuente='auto'")
    # Vista SUNAT 8.1 sigue lo vigente de la pestaña 2: se elimina un comprobante allí y debe desaparecer aquí
    pg.evaluate("A.sunatFuente='auto';A.tab('proc')"); pg.wait_for_selector("#view table")
    nombre = pg.evaluate("P.comps[0].serie+P.comps[0].nro")
    pg.evaluate("A.tab('sunatC')"); pg.wait_for_selector("#tblSunat_compras")
    n1 = pg.evaluate("document.querySelectorAll('#tblSunat_compras tr').length")
    t1 = pg.evaluate("(x)=>[...document.querySelectorAll('#tblSunat_compras tr')].some(r=>r.innerText.replace(/\\s/g,'').includes(x))", nombre)
    pg.evaluate("descartarComps([P.comps[0]]);render()"); pg.wait_for_timeout(300)
    n2 = pg.evaluate("document.querySelectorAll('#tblSunat_compras tr').length")
    t2 = pg.evaluate("(x)=>[...document.querySelectorAll('#tblSunat_compras tr')].some(r=>r.innerText.replace(/\\s/g,'').includes(x))", nombre)
    check(t1 and not t2 and n1 - n2 == 1, "Vista SUNAT 8.1 refleja la eliminación hecha en la pestaña 2")
    # eliminar un proveedor: la lista sigue desplegada y en el mismo lugar de la pantalla
    pg.set_viewport_size({"width": 1280, "height": 600}); pg.evaluate("A.tab('proc')"); pg.wait_for_selector("#detProv")
    pg.evaluate("document.getElementById('detProv').open=true"); pg.wait_for_timeout(200)
    pg.evaluate("document.getElementById('detProv').scrollIntoView({block:'start'});window.scrollBy(0,-40)"); pg.wait_for_timeout(200)
    top0 = pg.evaluate("document.getElementById('detProv').getBoundingClientRect().top")
    pg.evaluate("(()=>{const ruc=P.comps[0].ruc;const cs=P.comps.filter(c=>c.ruc===ruc);descartarComps(cs);renderKeep()})()"); pg.wait_for_timeout(300)
    top1 = pg.evaluate("document.getElementById('detProv').getBoundingClientRect().top")
    check(pg.evaluate("document.getElementById('detProv').open"), "tras eliminar un proveedor la lista sigue desplegada")
    check(abs(top0 - top1) <= 2, "la lista queda en el mismo lugar de la pantalla")
    pg.evaluate("document.getElementById('detProv').open=false"); pg.wait_for_timeout(100)
    pg.evaluate("renderKeep()"); check(not pg.evaluate("document.getElementById('detProv').open"), "si la cierras, se respeta que esté cerrada")
    pg.set_viewport_size({"width": 1280, "height": 1600}); pg.evaluate("window.scrollTo(0,0);Object.keys(baseDe(emp(),P.anio,P.mes).descartes||{}).forEach(k=>A.restDesc(k))")
    pg.evaluate("Object.keys(baseDe(emp(),P.anio,P.mes).descartes||{}).forEach(k=>A.restDesc(k));A.sunatFuente='auto'")
    check(before == pg.evaluate("JSON.stringify(Cruce.almacen.cargas('ventas','erp'))"), "la vista SUNAT no altera los datos")
    pg.evaluate("A.tab('ventas')"); pg.wait_for_selector("#cardVentasErp")
    inp = pg.locator("#cardVentasErp input.vE").nth(0); inp.fill("F002"); inp.dispatch_event("change"); pg.wait_for_timeout(400)
    pg.evaluate("A.tab('sunatV')"); pg.wait_for_selector("#tblSunat_ventas")
    check("F002" in pg.inner_text("#tblSunat_ventas"), "al editar el correlativo, la vista SUNAT se actualiza")
    # 6d) Formato Excel de Ventas (plantilla ContaSis, 44 columnas): ContaSis vacío/solo copia → todos; con ContaSis real → solo faltantes
    pg.evaluate("A.tab('fmtV')"); pg.wait_for_selector("text=Formato Excel de Ventas")
    tv = pg.inner_text("#view")
    check("A exportar" in tv and "se exportan todos" in tv, "Formato Excel de Ventas: sin ContaSis real exporta todos los comprobantes")
    # cuentas sugeridas desde el plan cuando la empresa no configuró nada, y campos escritos sin pulsar «Guardar»
    pg.evaluate("window._pl0=emp().plan;emp().plan=_pl0.concat([['701','VENTAS'],['70121','TERCEROS - Mercaderias - Venta Local'],['70111','TERCEROS - Mercaderias - Ventas de Exportación'],['12','CUENTAS POR COBRAR'],['12121','TERCEROS - Facturas por cobrar emitidas']]);emp().cfg.ventasCtas={};render()")
    with pg.expect_download() as ds: pg.evaluate("A.generarVentas(false)")
    xs = zipfile.ZipFile(ds.value.path()).read("xl/worksheets/sheet1.xml").decode()
    check(">70121<" in xs and ">12121<" in xs, "Excel de Ventas: sin configurar, toma la cuenta 70 (venta local) y la 12 del plan de la empresa")
    pg.fill("#cv_base", "701")   # sin pulsar Guardar ni salir del campo
    with pg.expect_download() as ds2: pg.evaluate("A.generarVentas(false)")
    xs2 = zipfile.ZipFile(ds2.value.path()).read("xl/worksheets/sheet1.xml").decode()
    check(">701<" in xs2 and pg.evaluate("emp().cfg.ventasCtas.base")=="701", "Excel de Ventas: lo escrito en el campo se usa y se guarda aunque no pulses Guardar")
    pg.evaluate("emp().plan=window._pl0;emp().cfg.ventasCtas={};render()")
    c1, c2, c3 = pg.evaluate("emp().plan.slice(0,3).map(x=>x[0])")
    pg.fill("#cv_base", "99999"); pg.evaluate("A.guardarCtasV()"); pg.wait_for_timeout(200)
    check(pg.evaluate("emp().cfg.ventasCtas")!={"base":"99999"}, "cuentas contables de Ventas: una cuenta que no está en el plan no se guarda")
    pg.fill("#cv_base", c1); pg.fill("#cv_total", c2); pg.evaluate("A.guardarCtasV()"); pg.wait_for_timeout(300)
    check(pg.evaluate("emp().cfg.ventasCtas")=={"base":c1,"total":c2}, "cuentas contables de Ventas: se guardan por empresa")
    pg.evaluate(f"A.ctaLineaV(0,'total','{c3}')"); pg.wait_for_timeout(200)
    with pg.expect_download() as d1: pg.evaluate("A.generarVentas(false)")
    check(filas_xlsx(d1.value.path()) == 1, "Excel de Ventas sin cabecera: 1 comprobante desde la fila 1")
    with pg.expect_download() as d2: pg.evaluate("A.generarVentas(true)")
    d2.value.save_as("/tmp/vta_cab.xlsx")
    x2 = zipfile.ZipFile(d2.value.path()).read("xl/worksheets/sheet1.xml").decode()
    check('<row r="13"' in x2 and '<row r="14"' in x2 and '<row r="15"' not in x2 and "FORMATO REGISTRO DE VENTAS" not in x2 and True, "Excel de Ventas con cabecera: plantilla (filas 1–13) + comprobante en la fila 14")
    import zipfile, re
    sh = zipfile.ZipFile(d1.value.path()).read("xl/worksheets/sheet1.xml").decode()
    check("F001" in sh or "00F001" in sh, "Excel de Ventas: contiene la serie del comprobante")
    check(f">{c1}<" in sh and f">{c3}<" in sh and f">{c2}<" not in sh, "Excel de Ventas: cuenta de la empresa en todas las líneas y la editada en la línea")
    pg.evaluate("Cruce.almacen.escribir('cx|202610|ventas.erp',{fileName:'ContaSis.xlsx',loadedAt:Date.now(),n:1,rows:Cruce.almacen.cargas('ventas','sire').find(x=>x.periodo==='202610').rows})")
    pg.wait_for_function("Cruce.almacen.cargas('ventas','erp').some(c=>c.fileName==='ContaSis.xlsx')"); pg.evaluate("render()")
    check("solo los que faltan" in pg.inner_text("#view") and pg.evaluate("[...document.querySelectorAll('#view button')].find(b=>/revisar/.test(b.textContent)).disabled"), "con ContaSis real que ya tiene todo: no hay nada que exportar")
    # 7) al volver a entrar a Registro de Compras se abre solo el período guardado
    pg.evaluate("P=null"); pg.evaluate("A.tab('emp')"); pg.evaluate("A.tab('proc')"); pg.wait_for_selector("text=Comprobantes cargados")
    check(pg.evaluate("P&&P.comps.length")==3, "al reentrar, el Registro de Compras muestra los comprobantes guardados sin pulsar nada")
    # 8) Fuentes: 4 tarjetas, período global y migración de lo ya guardado en el Registro como fuente SIRE
    pg.evaluate("A.setPer('2026-10')"); pg.evaluate("Cruce.almacen.escribir('cx|202610|compras.sire', undefined)"); pg.wait_for_timeout(200)
    pg.evaluate("A.tab('fuentes')"); pg.wait_for_selector("text=Cargas guardadas")
    t = pg.inner_text("#view")
    check(all(x in t for x in ["SIRE · Compras", "ContaSis · Compras", "SIRE · Ventas", "ContaSis · Ventas"]), "Fuentes: cuatro tarjetas (SIRE y ContaSis, Compras y Ventas)")
    check("Sincronizar con SUNAT (API SIRE)" in t, "Fuentes conserva la sincronización directa con el SIRE")
    check("Usar como fuente SIRE lo ya guardado en el Registro de Compras" in t, "ofrece migrar a fuente SIRE lo ya guardado en el Registro")
    pg.click("button:text-is('Usar como fuente SIRE lo ya guardado en el Registro de Compras')"); pg.wait_for_selector("text=✔ 3 comprobantes de 10/2026")
    check(pg.evaluate("Cruce.almacen.cargas('compras','sire').some(c=>c.periodo==='202610'&&c.rows.length===3)"), "migración: 3 comprobantes quedan como fuente SIRE")
    pg.evaluate("A.setPer('2026-09')"); pg.evaluate("A.tab('proc')"); pg.wait_for_selector("text=Período de trabajo")
    check("septiembre 2026" in pg.inner_text("#view").lower() or "setiembre 2026" in pg.inner_text("#view").lower(), "el período global gobierna Registro de Compras")
    check(pg.evaluate("!document.querySelector('#fComp')&&!document.querySelector('#fVta')"), "Registro de Compras/Ventas ya no duplican la carga de archivos")
    # 9) Inicio: estado del mes, siguiente paso y logo por empresa
    import base64
    png = tmp / "logo.png"; png.write_bytes(base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="))
    pg.evaluate("A.setPer('2026-10')"); pg.evaluate("A.tab('inicio')"); pg.wait_for_selector("text=Siguiente paso sugerido")
    t = pg.inner_text("#view")
    check("Estado de" in t and "SIRE Compras" in t and "Cruce Ventas" in t, "Inicio: semáforo del mes con fuentes y cruces")
    pg.set_input_files("#inLogo", str(png)); pg.click("button:text-is('Guardar logo')"); pg.wait_for_selector("img[alt='Logo']")
    check(pg.evaluate("emp().logo&&emp().logo.startsWith('data:image/png')"), "el logo se guarda por empresa")
    pg.evaluate("A.tab('detr')"); check("Detracciones" in pg.inner_text("#subtabs") and "Renta 4.ª categoría" in pg.inner_text("#subtabs"), "Impuestos agrupa Detracciones y Renta 4.ª")
    pg.evaluate("A.tab('emp')"); st = pg.inner_text("#subtabs")
    check(all(x in st for x in ["Empresas","Plan contable y reglas","Datos maestros","Respaldo"]), "Ajustes agrupa empresas, plan, maestros, configuración y respaldo")
    # 10) un solo período para toda la suite
    pg.evaluate("A.setPer('2026-07')"); pg.evaluate("A.tab('ventas')"); pg.wait_for_selector("#cardCopiar_ventas")
    check(pg.evaluate("document.getElementById('cpPer_ventas').value")=="202607" and "sin SIRE cargado" in pg.inner_text("#cardCopiar_ventas"), "Ventas: el selector del SIRE sigue al encabezado aunque ese mes no tenga SIRE")
    pg.select_option("#cpPer_ventas", "202610"); pg.wait_for_timeout(300)
    check(pg.evaluate("document.getElementById('perG').value")=="2026-10", "Ventas: cambiar el selector del SIRE cambia el período del encabezado")
    pg.evaluate("A.setPer('2026-07')"); pg.evaluate("A.tab('cruceV')"); pg.wait_for_timeout(500)
    check("07/2026" in pg.inner_text("#view") and "no tiene el ERP y el SIRE" in pg.inner_text("#view"), "Cruce de Ventas muestra el período del encabezado")
    check(not errores, "sin errores de JavaScript: " + "; ".join(errores[:2]))
print("\nFALLOS:", len(fallos)); sys.exit(1 if fallos else 0)

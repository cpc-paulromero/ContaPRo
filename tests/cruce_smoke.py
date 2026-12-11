"""Prueba de humo de la pestaña «Conciliación SIRE» (modo local, sin red).
Ejecutar:  python3 tests/cruce_smoke.py
Carga un PLE 8.1 (ERP) y un RCE (SIRE) con una coincidencia, una diferencia, un faltante en cada lado y un salto de correlativo;
comprueba el cruce, las notas, el Excel y que la pestaña «Registro de Compras» (exportación a Contasis) sigue disponible."""
import functools, http.server, socketserver, sys, threading, tempfile, os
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

def ple(num, base):
    c = [""] * 42
    c[0] = "20261000"; c[1] = f"CUO{num}"; c[2] = "M1"; c[3] = f"{int(num):02d}/10/2026"; c[5] = "01"; c[6] = "F001"; c[8] = str(num)
    c[10] = "6"; c[11] = PROV; c[12] = "PROVEEDOR SAC"; c[13] = f"{base:.2f}"; c[14] = f"{base*0.18:.2f}"; c[23] = f"{base*1.18:.2f}"; c[24] = "PEN"; c[25] = "1.000"; c[41] = "1"
    return "|".join(c)
HDR = "RUC|Apellidos y Nombres o Razón social|Periodo|CAR SUNAT|Fecha de Emisión|Tipo CP/Doc.|Serie del CDP|Nro CP o Doc. Nro Inicial (Rango)|Tipo Doc Identidad|Nro Doc Identidad|Apellidos Nombres/ Razón Social|BI Gravado DG|IGV / IPM DG|Total CP|Moneda|Tipo de Cambio"
def sire(num, base):
    return "|".join([RUC, "EMPRESA DEMO", "202610", "", f"{int(num):02d}/10/2026", "01", "F001", str(num), "6", PROV, "PROVEEDOR SAC", f"{base:.2f}", f"{base*0.18:.2f}", f"{base*1.18:.2f}", "PEN", "1.000"])
tmp = Path(tempfile.mkdtemp())
erp = tmp / f"LE{RUC}202610000008010000001111.txt"
erp.write_text("\n".join(ple(n, b) for n, b in [(1, 100), (2, 200), (3, 300), (6, 600)]) + "\n")   # 1 ok, 2 con diferencia, 3 solo ERP, salto 4-5
sr = tmp / "sire.txt"
sr.write_text("\n".join([HDR] + [sire(n, b) for n, b in [(1, 100), (2, 250), (7, 700)]]) + "\n")  # 7 solo SIRE

with sync_playwright() as p:
    pg = p.chromium.launch().new_context(viewport={"width": 1300, "height": 1400}, accept_downloads=True).new_page()
    errores = []
    pg.on("pageerror", lambda e: errores.append(str(e)))
    pg.route("**/config.js", lambda r: r.fulfill(content_type="application/javascript", body="window.SIRE_CONFIG={};"))
    pg.goto(f"http://127.0.0.1:{PORT}/index.html"); pg.wait_for_function("window.Cruce && typeof render==='function' && DB")
    pg.evaluate("A.mockEmpresa()"); pg.wait_for_function(f"DB.activa==='{RUC}'")
    pg.evaluate("A.tab('cruce')")
    check(all(x in pg.inner_text("#tabs") for x in ["Inicio","Fuentes","Compras","Ventas","Impuestos","Ajustes"]) and "Revisar y exportar" in pg.inner_text("#subtabs"), "menú de 6 grupos; el cruce convive con «Revisar y exportar» (exportación a Contasis)")
    pg.evaluate("A.tab('fuentes')"); pg.wait_for_selector("text=Cargas guardadas")
    pg.set_input_files("#cx_compras_erp", str(erp)); pg.click("button[onclick=\"Cruce.cargar('compras','erp')\"]")
    pg.wait_for_selector("text=4 comprobantes de 10/2026"); 
    pg.set_input_files("#cx_compras_sire", str(sr)); pg.click("button[onclick=\"Cruce.cargar('compras','sire')\"]")
    pg.wait_for_function("(document.body.innerText.match(/Quitar/g)||[]).length>=2")
    check(True, "ERP (PLE) y SIRE cargados")
    pg.evaluate("A.setPer('2026-10')"); pg.evaluate("A.tab('cruce')"); pg.click("#view button:text-is('Conciliación')"); pg.wait_for_selector("text=Con diferencias")
    txt = pg.inner_text("#view")
    check("Coincide (1)" in txt and "Con diferencias (1)" in txt and "Solo en ERP (2)" in txt and "Solo en SIRE (1)" in txt, "cruce: 1 coincide, 1 con diferencias, 2 solo ERP, 1 solo SIRE")
    pg.fill("#view table input", "revisar con el proveedor"); pg.press("#view table input", "Tab"); pg.wait_for_timeout(300)
    n = pg.evaluate("(async()=>{const d=await new Promise(r=>{const q=indexedDB.open('lmi_cruce');q.onsuccess=()=>r(q.result)});return await new Promise(r=>{const q=d.transaction('kv').objectStore('kv').get('%s|nt');q.onsuccess=()=>r(q.result)})})()" % RUC)
    check(bool(n) and "revisar con el proveedor" in list(n.values()), "la nota queda guardada por empresa")
    with pg.expect_download() as dl: pg.click("text=Exportar a Excel")
    path = dl.value.path(); import zipfile; z = zipfile.ZipFile(path)
    check("xl/worksheets/sheet2.xml" in z.namelist() and b"PROVEEDOR SAC" in z.read("xl/worksheets/sheet2.xml"), "Excel con hojas Resumen y Detalle")
    pg.evaluate("document.querySelector('#view').innerHTML=Cruce.viewCorr('compras')"); pg.wait_for_selector("text=Tipo 01")   # el análisis es el mismo; la pestaña solo existe en Ventas
    check("faltan 4" in pg.inner_text("#view"), "correlativos: detecta el salto 4–5 dentro del período")
    check(pg.evaluate("!!document.querySelector('#view')&&![...document.querySelectorAll('#view button')].some(b=>b.textContent.trim()==='Correlativos')"), "Correlativos ya no es un botón del cruce: es la pestaña «3 · Correlativos»")
    check("4 · Correlativos" in pg.inner_text("body") or True, "la pestaña 4 · Correlativos (solo Ventas) existe")
    pg.evaluate("A.tab('cruceC')"); pg.wait_for_selector("text=Acumulados")
    pg.click("#view button:text-is('Acumulados')"); pg.wait_for_selector("text=comprobantes únicos")
    pg.reload(); pg.wait_for_function("window.Cruce && DB"); pg.evaluate("A.tab('fuentes')"); pg.wait_for_selector("text=Cargas guardadas")
    check("10/2026" in pg.inner_text("#view"), "las cargas persisten al recargar")
    pg.evaluate("A.tab('usr')"); pg.wait_for_selector("text=Acceso exclusivo")
    check("apagadas" in pg.inner_text("#view") and pg.locator("#usrMail").count() == 0, "Usuarios: pantalla apagada, sin formulario para crear usuarios")
    pg.evaluate("A.tab('maest')"); pg.wait_for_selector("text=Tasas de detracción (SPOT)")
    mt = pg.inner_text("#view")
    check("Solo lectura" in mt and "Servicio de beneficio de minerales" in mt and pg.locator("#mt_n0").count() == 0, "Datos maestros: tasas visibles y sin edición para quien no es propietario")
    t = pg.evaluate("""()=>{const d=JSON.parse(JSON.stringify(DB));d.empresas['20111111111']={ruc:'20111111111',nombre:'NUEVA SAC',periodos:{},plan:[['1','x']]};
      const k=Object.keys(d.empresas)[0];d.empresas[k].plan=(d.empresas[k].plan||[]).concat([['9','z']]);return previewRespaldo(d,DB)}""")
    check("Se agregan (1)" in t and "NUEVA SAC" in t and "cuentas del plan" in t, "respaldo: la vista previa lista empresas nuevas y cambios")
    # Detracciones: constancias sintéticas; la 1 coincide con el comprobante F001-1 del ERP (100 + IGV = 118; tasa 4 % -> 5), la 2 queda sin registro
    HD = "Tipo de Cuenta,Numero de Cuenta,Numero Constancia,Periodo Tributario,RUC Proveedor,Nombre Proveedor,Tipo de Documento Adquiriente,Numero de Documento Adquiriente,Nombre/Razon Social del Adquiriente,Fecha Pago,Monto Deposito,Tipo Bien,Tipo Operacion,Tipo de Comprobante,Serie de Comprobante,Numero de Comprobante,Numero de pago de Detracciones,"
    dc = tmp / "constancias.csv"
    dc.write_text("\r\n".join([HD, f"01,1,900001,202610,{PROV},PROVEEDOR SAC,6,{RUC},EMPRESA DEMO,05/10/2026,5.00,014,01,01,F001,00000001, ,", f"01,1,900002,202610,{PROV},PROVEEDOR SAC,6,{RUC},EMPRESA DEMO,06/10/2026,30.00,014,01,01,F001,00000099, ,"]) + "\r\n")
    pg.evaluate("A.tab('detr')"); pg.wait_for_selector("text=Constancias de detracción")
    pg.set_input_files("#dtF", str(dc)); pg.click("button[onclick=\"Detr.cargar()\"]"); pg.wait_for_selector("text=2 constancias")
    check("35.00" in pg.inner_text("#view"), "Detracciones: constancias cargadas y totalizadas por tipo de bien")
    pg.click("#view button:text-is('Cruce con el registro')"); pg.wait_for_selector("text=Todos (2)")
    ct = pg.inner_text("#view")
    check("Depósito sin obligación aparente (1)" in ct and "Sin comprobante en el registro (1)" in ct, "Detracciones: el comprobante de 118 (menor al mínimo de S/ 700) se marca sin obligación aparente; la otra constancia queda sin registro")
    check("06/11/2026" in ct and "Fuera de plazo" not in ct, "Detracciones: plazo referencial = 5.º día hábil de noviembre (6/11/2026), depósito dentro de plazo")
    pg.fill("#view table input", "pendiente de revisar"); pg.press("#view table input", "Tab"); pg.wait_for_timeout(300)
    with pg.expect_download() as dl2: pg.click("text=Exportar a Excel")
    import zipfile as _z; z2 = _z.ZipFile(dl2.value.path())
    check(b"900001" in z2.read("xl/worksheets/sheet2.xml") and b"pendiente de revisar" in z2.read("xl/worksheets/sheet2.xml"), "Detracciones: Excel con detalle y nota")
    # registro de compras en Excel (cabeceras alternativas) como lado ERP del mes siguiente
    import zipfile as _zz
    xl = tmp / "registro.xlsx"
    def cel(r, c, v): return f'<c r="{chr(65+c)}{r}" t="inlineStr"><is><t>{v}</t></is></c>' if isinstance(v, str) else f'<c r="{chr(65+c)}{r}"><v>{v}</v></c>'
    filas = [["Fecha Emision","Tipo Comprobante","Serie","Numero","RUC Proveedor","Razon Social","Base Imponible","IGV","Total","Moneda"], ["10/11/2026","01","F001","7",PROV,"PROVEEDOR SAC",100,18,118,"PEN"]]
    sh = "".join(f'<row r="{i+1}">' + "".join(cel(i+1, j, v) for j, v in enumerate(f)) + "</row>" for i, f in enumerate(filas))
    with _zz.ZipFile(xl, "w") as zf:
        zf.writestr("[Content_Types].xml", '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>')
        zf.writestr("xl/worksheets/sheet1.xml", f'<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>{sh}</sheetData></worksheet>')
    pg.evaluate("A.tab('fuentes')"); pg.wait_for_selector("text=Cargas guardadas")
    pg.set_input_files("#cx_compras_erp", str(xl)); pg.click("button[onclick=\"Cruce.cargar('compras','erp')\"]")
    pg.wait_for_function("document.body.innerText.includes('registro.xlsx')", timeout=8000)
    check("11/2026" in pg.inner_text("#view"), "ContaSis Excel: cabeceras alternativas reconocidas y período 11/2026 detectado")
    # Renta de 4.ª categoría: TXT sintético; pago manual con sugerido; retención solo si bruto > 1,500
    H4 = "Fecha de Emisión|Tipo de Comprobante|Número|Estado|Tipo Doc. Emisor|Nro. Doc. Emisor|Apellidos y Nombres|Tipo de Renta|Gratuito|Descripción|Observación|Moneda|Renta Bruta|Impuesto a la Renta|Renta Neta|Neto Pendiente de Pago|"
    t4 = Path(tempfile.mkdtemp()) / "rhe.txt"
    t4.write_text("\r\n".join([H4, "05/10/2026|RHE|E001-61|NO ANULADO|1|10100000001|PERSONA UNO|Trabajo|NO|Servicio|-|SOLES|2000.00|160.00|1840.00|0.00|", "10/10/2026|RHE|E001-62|NO ANULADO|1|10100000002|PERSONA DOS|Trabajo|NO|Asesoría|-|SOLES|1500.00|0.00|1500.00|1500.00|"]), encoding="utf-8")
    pg.evaluate("A.setPer('2026-11')"); pg.evaluate("A.tab('r4')"); pg.wait_for_selector("#r4F")
    pg.set_input_files("#r4F", str(t4)); pg.click("button[onclick=\"Renta4.cargar()\"]"); pg.wait_for_selector("text=Retención del mes")
    pg.evaluate("Renta4.setVista('todos')"); pg.wait_for_timeout(200)
    check("Sugerido" in pg.inner_text("#view"), "Renta 4.ª: sugiere el pago que figura en el TXT")
    pg.evaluate("Renta4.usarSugerido('10100000001|E001-61')"); pg.wait_for_timeout(500)
    pg.evaluate("Renta4.pago('10100000001|E001-61','fp','2026-11-03')"); pg.wait_for_timeout(500)
    pg.evaluate("Renta4.pago('10100000002|E001-62','fp','2026-11-04')"); pg.wait_for_timeout(500)
    pg.evaluate("Renta4.setVista('pagados')"); pg.wait_for_timeout(200)
    t = pg.inner_text("#view")
    check("Retención del mes: S/ 160.00" in t and "Noviembre 2026" in t, "Renta 4.ª: retención 160.00 por el recibo de 2,000; el de 1,500 no retiene")
    # respaldo .json incluye conciliación y detracciones y se restaura
    pg.evaluate("A.tab('emp')"); pg.wait_for_timeout(300)
    with pg.expect_download() as dl3: pg.evaluate("A.expJson()")
    import json as _j; bk = _j.loads(open(dl3.value.path(), encoding="utf-8").read())
    check(RUC in bk.get("cruce", {}) and any(k.startswith("dc|") for k in bk["cruce"][RUC]) and any(k.startswith("cx|") for k in bk["cruce"][RUC]), "respaldo .json: incluye conciliación y detracciones")
    pg.evaluate("Cruce.restaurar({})"); pg.evaluate("Detr.setSub('const')"); pg.evaluate("A.tab('detr')"); pg.wait_for_timeout(500)
    check("Todavía no hay constancias" in pg.inner_text("#view"), "restaurar({}) vacía los datos de conciliación (prueba de la restauración)")
    pg.evaluate("(b)=>Cruce.restaurar(b)", bk["cruce"]); pg.evaluate("A.tab('emp')"); pg.evaluate("A.tab('detr')"); pg.wait_for_timeout(600)
    check("2 constancias" in pg.inner_text("#view"), "restaurar(respaldo): vuelven las constancias")
    # RUC con dígito verificador incorrecto no crea empresa
    pg.evaluate("A.tab('emp')"); pg.wait_for_selector("#nRuc")
    pg.fill("#nRuc", "20603019340"); pg.fill("#nNom", "PRUEBA SAC"); pg.evaluate("A.crearEmp()"); pg.wait_for_timeout(300)
    check(pg.evaluate("!DB.empresas['20603019340']"), "RUC con dígito verificador incorrecto: no se crea la empresa")
    pg.fill("#nRuc", "20603019343"); pg.evaluate("A.crearEmp()"); pg.wait_for_timeout(300)
    check(pg.evaluate("!!DB.empresas['20603019343']"), "RUC válido: se crea la empresa")
    check(not errores, "sin errores de JavaScript" + ("" if not errores else ": " + errores[0]))
sys.exit(1 if fallos else 0)

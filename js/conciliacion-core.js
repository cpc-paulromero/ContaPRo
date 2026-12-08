/* Conciliación ERP vs. SIRE: motor puro (sin DOM ni red). Motor propio de cruce, extraído y adaptado de otra aplicación del autor.
   Se publica como window.Concil; en Node se exporta con module.exports. No toca funciones de index.html. */
(function(root){
'use strict';
/* ───────── Utilidades ───────── */
function p2(n){return (n<10?'0':'')+n}
function norm(s){return String(s==null?'':s).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]/g,'')}
function parseNum(v){
  if(typeof v==='number')return isFinite(v)?v:0;
  if(v==null)return 0;
  var s=String(v).trim();if(!s||s==='-')return 0;
  var neg=false;
  if(/^\(.*\)$/.test(s)){neg=true;s=s.slice(1,-1)}
  s=s.replace(/[^\d,.\-]/g,'');
  if(s.charAt(0)==='-'){neg=true;s=s.slice(1)}
  s=s.replace(/-/g,'');
  var lc=s.lastIndexOf(','),ld=s.lastIndexOf('.');
  if(lc>-1&&ld>-1){if(lc>ld)s=s.replace(/\./g,'').replace(',','.');else s=s.replace(/,/g,'')}
  else if(lc>-1){if(/,\d{1,2}$/.test(s)&&s.split(',').length===2)s=s.replace(',','.');else s=s.replace(/,/g,'')}
  var n=parseFloat(s);if(isNaN(n))return 0;return neg?-n:n;
}
function r2(n){return Math.round((Number(n)||0)*100)/100}
function toISO(v){
  if(v==null||v==='')return '';
  if(v instanceof Date){if(isNaN(v))return '';return v.getFullYear()+'-'+p2(v.getMonth()+1)+'-'+p2(v.getDate())}
  if(typeof v==='number'){
    if(v>20000&&v<80000){var d=new Date(Math.round((v-25569)*864e5));return d.getUTCFullYear()+'-'+p2(d.getUTCMonth()+1)+'-'+p2(d.getUTCDate())}
    return '';
  }
  var s=String(v).trim(),m;
  if((m=s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})/)))return m[3]+'-'+p2(+m[2])+'-'+p2(+m[1]);
  if((m=s.match(/^(\d{4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})/)))return m[1]+'-'+p2(+m[2])+'-'+p2(+m[3]);
  if((m=s.match(/^(\d{4})(\d{2})(\d{2})$/)))return m[1]+'-'+m[2]+'-'+m[3];
  return '';
}
function pad2(v){var s=String(v==null?'':v).trim();if(/^\d+$/.test(s))return s.length<2?'0'+s:s;return s.toUpperCase()}
function normSerie(v){var s=String(v==null?'':v).replace(/\s+/g,'').toUpperCase();if(/^\d+$/.test(s))return s.replace(/^0+/,'')||'0';return s}
function normNum(v){var s=String(v==null?'':(typeof v==='number'?Math.round(v):v)).trim().toUpperCase();if(/^\d+$/.test(s))return s.replace(/^0+/,'')||'0';return s}
function normMon(v){var s=String(v==null?'':v).trim().toUpperCase();if(!s)return 'PEN';if(/^(PEN|S\/|SOL|SOLES|1)$/.test(s))return 'PEN';if(/^(USD|US\$|\$|DOL|DOLARES|2)$/.test(s))return 'USD';return s}
function normEst(v){var s=String(v==null?'':v).trim();if(/^\d+$/.test(s))return String(parseInt(s,10));return s.toUpperCase()}
function validRUC(r){
  if(!/^(10|15|16|17|20)\d{9}$/.test(r))return false;
  var w=[5,4,3,2,7,6,5,4,3,2],s=0;
  for(var i=0;i<10;i++)s+=(+r[i])*w[i];
  var d=11-(s%11);if(d===10)d=0;else if(d===11)d=1;
  return d===+r[10];
}

/* ───────── Libros PLE ───────── */
var ESQUEMA=3; /* versión del comprobante canónico: 2 añade numFin, detr y clasif; 3 añade voucher (cuo/corr) y comprobante que se modifica (rel*) */
var LIBROS={'0801':'Registro de Compras','0802':'Registro de Compras (simplificado)','0803':'Registro de Compras (no domiciliados)','1401':'Registro de Ventas e Ingresos','1402':'Registro de Ventas e Ingresos (simplificado)','0501':'Libro Diario','0601':'Libro Mayor','0301':'Libro de Inventarios y Balances'};
var MOD={
  ventas:{id:'ventas',libro:'1401',libro6:'140100',sys:'Registro de Ventas e Ingresos ERP',sire:'RVIE SIRE',sireLong:'RVIE SIRE',par:'Cliente',nom:'Registro de Ventas e Ingresos ERP vs. RVIE SIRE'},
  compras:{id:'compras',libro:'0801',libro6:'080100',sys:'Registro de Compras ERP',sire:'RCE SIRE',sireLong:'RCE SIRE',par:'Proveedor',nom:'Registro de Compras ERP vs. RCE SIRE'}
};
/* LE + RUC(11) + AAAA + MM + DD(00) + libro(6, p. ej. 140100) + 00 + oportunidad + contenido + moneda + generado
   El código «001401» del ejemplo corresponde a DD(00) + los 4 primeros dígitos del libro (1401). */
function parsePLEName(name){
  var base=String(name||'').replace(/^.*[\\\/]/,'').replace(/\.(txt|zip)$/i,'');
  var m=base.match(/^LE(\d{11})(\d{4})(\d{2})(\d{2})(\d{6})(\d{2})(\d)(\d)(\d)(\d)$/i);
  if(!m)return null;
  return {ruc:m[1],anio:m[2],mes:m[3],periodo:m[2]+m[3],dia:m[4],libro:m[5].slice(0,4),libro6:m[5],oport:m[7],cont:m[8],mon:m[9],gen:m[10]};
}

/* ───────── Construcción de comprobantes normalizados ───────── */
function mkRec(mod,f){
  var g=function(k){return parseNum(f[k])};
  var r={
    tipo:pad2(f.tipo),serie:normSerie(f.serie),num:normNum(f.numero),
    serieRaw:String(f.serie==null?'':f.serie).trim(),numRaw:String(f.numero==null?'':(typeof f.numero==='number'?Math.round(f.numero):f.numero)).trim(),
    fecha:toISO(f.fecha),tdoc:String(f.tdoc==null?'':f.tdoc).trim(),
    ndoc:String(f.ndoc==null?'':(typeof f.ndoc==='number'?Math.round(f.ndoc):f.ndoc)).trim().toUpperCase(),
    nombre:String(f.nombre==null?'':f.nombre).trim(),moneda:normMon(f.moneda),tc:g('tc'),estado:normEst(f.estado),car:String(f.car||'')
  };
  var nf=normNum(f.numFin);
  r.numFin=(nf&&/^\d+$/.test(nf)&&/^\d+$/.test(r.num)&&+nf>=+r.num)?nf:r.num; /* fin del rango (boletas); = num si no hay rango */
  r.detr=String(f.detr==null?'':f.detr).trim();
  r.clasif=String(f.clasif==null?'':f.clasif).trim();
  r.cuo=String(f.cuo==null?'':f.cuo).trim();r.corr=String(f.corr==null?'':f.corr).trim();
  r.relTipo=f.relTipo?pad2(f.relTipo):'';r.relSerie=f.relSerie?normSerie(f.relSerie):'';r.relNum=f.relNum?normNum(f.relNum):'';r.relFecha=toISO(f.relFecha);
  if(mod==='ventas'){
    r.base=g('expo')+g('base')+g('dscBase')+g('biIvap');
    r.igv=g('igv')+g('dscIgv')+g('ivap');
    r.noGrav=g('exo')+g('ina');
  }else{
    r.base=g('biDG')+g('biDGNG')+g('biDNG')+g('base');
    r.igv=g('igvDG')+g('igvDGNG')+g('igvDNG')+g('igv');
    r.noGrav=g('noGrav');
  }
  r.otros=g('isc')+g('icbper')+g('otros');
  /* desglose original (para copiar el SIRE al Registro sin perder la clasificación DG/DGNG/DNG) */
  r.cmp=(mod==='ventas')?{expo:g('expo'),base:g('base')+g('dscBase')+g('biIvap'),igv:g('igv')+g('dscIgv')+g('ivap'),exo:g('exo'),ina:g('ina'),isc:g('isc'),icbper:g('icbper'),otros:g('otros')}
    :{biDG:g('biDG'),igvDG:g('igvDG'),biDGNG:g('biDGNG'),igvDGNG:g('igvDGNG'),biDNG:g('biDNG'),igvDNG:g('igvDNG'),noGrav:g('noGrav'),isc:g('isc'),icbper:g('icbper'),otros:g('otros')};
  var hasTot=f.total!=null&&String(f.total).trim()!=='';
  r.total=hasTot?g('total'):r.base+r.igv+r.noGrav+r.otros;
  r.totCalc=!hasTot;
  return r;
}
function keyOf(mod,r,noRuc){
  var k=r.tipo+'|'+r.serie+'|'+r.num;
  return (mod==='compras'&&!noRuc)?r.ndoc+'|'+k:k;
}

/* ───────── PLE TXT ───────── */
function parsePLE(text,mod){
  var out={rows:[],bad:0,periodos:{}},lines=text.split(/\r?\n/);
  for(var i=0;i<lines.length;i++){
    var L=lines[i];if(!L.trim())continue;
    var c=L.split('|'),f;
    if(mod==='ventas'){
      if(c.length<25){out.bad++;continue}
      f={fecha:c[3],tipo:c[5],serie:c[6],numero:c[7],numFin:c[8],cuo:c[1],corr:c[2],relFecha:c[27],relTipo:c[28],relSerie:c[29],relNum:c[30],tdoc:c[9],ndoc:c[10],nombre:c[11],expo:c[12],base:c[13],dscBase:c[14],igv:c[15],dscIgv:c[16],exo:c[17],ina:c[18],isc:c[19],biIvap:c[20],ivap:c[21],icbper:c[22],otros:c[23],total:c[24],moneda:c[25],tc:c[26],estado:c.length>34?c[34]:''};
    }else{
      if(c.length<24){out.bad++;continue}
      f={fecha:c[3],tipo:c[5],serie:c[6],numero:c[8],cuo:c[1],corr:c[2],relFecha:c[26],relTipo:c[27],relSerie:c[28],relNum:c[30],tdoc:c[10],ndoc:c[11],nombre:c[12],detr:c[32],clasif:c[34],biDG:c[13],igvDG:c[14],biDGNG:c[15],igvDGNG:c[16],biDNG:c[17],igvDNG:c[18],noGrav:c[19],isc:c[20],icbper:c[21],otros:c[22],total:c[23],moneda:c[24],tc:c[25],estado:c.length>41?c[41]:''};
    }
    if(!String(f.numero).trim()&&!String(f.serie).trim()){out.bad++;continue}
    var r=mkRec(mod,f);
    var pp=String(c[0]||'').slice(0,6);if(/^\d{6}$/.test(pp))out.periodos[pp]=(out.periodos[pp]||0)+1;
    out.rows.push(r);
  }
  return out;
}

/* ───────── SIRE (RVIE / RCE) ───────── */
var SIRE_COLS={
  common:{ruc:['ruc'],periodo:['periodo'],car:['carsunat'],fecha:['fechadeemision','fechaemision'],tipo:['tipocpdoc','tipocp'],serie:['seriedelcdp','seriecdp'],numero:['nrocpodocnroinicialrango','nrocpodoc'],numFin:['nrofinalrango'],relFecha:['fechaemisiondocmodificado'],relTipo:['tipocpmodificado'],relSerie:['seriecpmodificado'],relNum:['nrocpmodificado'],tdoc:['tipodocidentidad'],ndoc:['nrodocidentidad'],otros:['otrostributos','otrostribcargos'],isc:['isc'],icbper:['icbper'],total:['totalcp'],moneda:['moneda'],tc:['tipodecambio'],estado:['estcomp']},
  ventas:{expo:['valorfacturadoexportacion'],base:['bigravada'],dscBase:['dsctobi'],igv:['igvipm'],dscIgv:['dsctoigvipm'],exo:['mtoexonerado'],ina:['mtoinafecto'],biIvap:['bigravivap'],ivap:['ivap']},
  compras:{biDG:['bigravadodg'],igvDG:['igvipmdg'],biDGNG:['bigravadodgng'],igvDGNG:['igvipmdgng'],biDNG:['bigravadodng'],igvDNG:['igvipmdng'],noGrav:['valoradqng'],detr:['detraccion'],clasif:['clasifdebienesyservicios']}
};
function splitLine(line,d){
  var out=[],cur='',q=false;
  for(var i=0;i<line.length;i++){
    var c=line.charAt(i);
    if(q){if(c==='"'){if(line.charAt(i+1)==='"'){cur+='"';i++}else q=false}else cur+=c}
    else if(c==='"')q=true;
    else if(c===d){out.push(cur);cur=''}
    else cur+=c;
  }
  out.push(cur);return out;
}
function detectDelim(h){
  var best=',',n=0;
  ['|',',',';','\t'].forEach(function(d){var c=h.split(d).length-1;if(c>n){n=c;best=d}});
  return best;
}
/* Devuelve {rows,ruc:{},periodo:{},shape,errors:[]} */
function parseSIRE(text,mod){
  var res={rows:[],ruc:{},periodo:{},shape:null,errors:[],bad:0};
  var lines=text.replace(/^\uFEFF/,'').split(/\r?\n/);
  while(lines.length&&!lines[0].trim())lines.shift();
  if(!lines.length){res.errors.push('El archivo está vacío.');return res}
  var d=detectDelim(lines[0]);
  var hdr=splitLine(lines[0],d).map(norm);
  var isRCE=hdr.indexOf('bigravadodg')>-1,isRVIE=hdr.indexOf('bigravada')>-1;
  res.shape=isRCE?'compras':(isRVIE?'ventas':null);
  if(!res.shape){res.errors.push('No se reconoció la cabecera del archivo. Se esperaba una propuesta RVIE SIRE o RCE descargada desde SUNAT.');return res}

  if(res.shape!==mod){
    res.errors.push('El archivo corresponde a '+MOD[res.shape].sireLong+', pero este módulo espera '+MOD[mod].sireLong+'.');return res;
  }
  var cols={},defs=Object.assign({},SIRE_COLS.common,SIRE_COLS[mod]);
  Object.keys(defs).forEach(function(k){
    for(var i=0;i<defs[k].length;i++){var ix=hdr.indexOf(defs[k][i]);if(ix>-1){cols[k]=ix;break}}
  });
  var li=hdr.lastIndexOf('apellidosnombresrazonsocial');if(li>-1)cols.nombre=li;
  var miss=['tipo','serie','numero','total'].filter(function(k){return cols[k]==null});
  if(miss.length){res.errors.push('Cabecera SIRE incompleta: faltan las columnas '+miss.join(', ')+'.');return res}
  for(var i=1;i<lines.length;i++){
    if(!lines[i].trim())continue;
    var c=splitLine(lines[i],d),f={};
    if(c.length<8){res.bad++;continue}
    Object.keys(cols).forEach(function(k){f[k]=c[cols[k]]});
    if(!String(f.numero||'').trim()&&!String(f.serie||'').trim()){res.bad++;continue}
    var rr=String(f.ruc||'').trim();if(rr)res.ruc[rr]=(res.ruc[rr]||0)+1;
    var pp=String(f.periodo||'').trim().slice(0,6);if(pp)res.periodo[pp]=(res.periodo[pp]||0)+1;
    res.rows.push(mkRec(mod,f));
  }
  return res;
}

/* ───────── Excel / CSV del sistema (mapeo de columnas) ───────── */
var DEF_COMMON_TAIL=[
  {k:'cuo',ex:['cuo','voucher','nrovoucher','numerovoucher','vouchercontable','asiento','nroasiento','numeroasiento','correlativoasiento','codigounicooperacion','auxvoucher','auxiliarvoucher'],has:['voucher','asiento']},
  {k:'relTipo',ex:['tipocpmodificado','tipodocmodificado','tipodocref','tipodocumentoreferencia','tipodocreferencia']},
  {k:'relSerie',ex:['seriecpmodificado','seriedocmodificado','seriedocref','seriereferencia']},
  {k:'relNum',ex:['nrocpmodificado','numerocpmodificado','nrodocmodificado','numdocref','numeroreferencia']},
  {k:'relFecha',ex:['fechaemisiondocmodificado','fechadocmodificado','fechadocref']},
  {k:'isc',ex:['isc','impuestoselectivo']},
  {k:'icbper',ex:['icbper','impuestobolsas','icbp']},
  {k:'otros',ex:['otrostributos','otrostrib','otroscargos','otrostributoscargos','otrosimpuestos','otros'],has:['otrostrib','otroscargo']},
  {k:'total',ex:['totalcp','total','importetotal','totalcomprobante','totalventa','totalcompra','montototal','totaldoc','valortotal','importe'],has:['total'],not:['dscto','desc','gravad','base']},
  {k:'moneda',ex:['moneda','mon','codmoneda','tipomoneda','divisa']},
  {k:'tc',ex:['tipodecambio','tipocambio','tc','tcambio'],has:['tipocambio','tipodecambio']},
  {k:'estado',ex:['estcomp','estado','estadocomprobante','estadocp','situacion']}
];
var DEFS={
  ventas:[
    {k:'tdoc',ex:['tipodocidentidad','tipodocumentoidentidad','tipodoccliente','tipodocidentcliente','tdi','tipodocumentocliente'],has:['tipodocident','tipodoccli','tipodocumentoident']},
    {k:'ndoc',ex:['ruc','rucdni','nrodocidentidad','numdocidentidad','nrodoccliente','rucdnicliente','ruccliente','nrodocumentoidentidad','numerodocidentidad','documentocliente'],has:['ruccliente','nrodocident','numdocident','numerodocident']},
    {k:'nombre',ex:['cliente','razonsocial','nombrecliente','razonsocialcliente','apellidosnombresrazonsocial','apellidosynombresrazonsocial','denominacion'],has:['razonsocial','nombrecliente','apellidosnombres']},
    {k:'fecha',ex:['fechaemision','femision','fechadeemision','fecemision','fechaemi','emision','fecha'],has:['fechaemi','femision'],not:['vcto','venc','pago','modific']},
    {k:'tipo',ex:['tipocp','tipocpdoc','tipocomprobante','tipodocumento','tipodoc','tipocdp','tipocomprobantedepago','tipo','codigotipodocumento','tipocomp'],has:['tipocomp','tipodoc','tipocp'],not:['ident','modif','cambio','nota','operacion']},
    {k:'serie',ex:['serie','seriecp','seriecdp','seriedelcdp','seriecomprobante','seriedoc','nroserie'],has:['serie'],not:['modif']},
    {k:'numero',ex:['numero','nro','nrocp','numerocp','nrocomprobante','numerocomprobante','correlativo','nrocpodocnroinicialrango','nrocpodoc','nrodocumento','numerodoc','nrodoc'],has:['numerocomp','nrocomp','nrocp','numerodoc','nrodoc'],not:['final','fin','ident','modif']},
    {k:'numFin',ex:['nrofinal','numerofinal','nrofinalrango','nrohasta','numerohasta','hasta']},
    {k:'expo',ex:['valorfacturadoexportacion','exportacion','valorexportacion','valfactexp'],has:['exportacion']},
    {k:'base',ex:['bigravada','baseimponible','baseimponiblegravada','base','bi','valorventagravada','opgravada','opergravada','operaciongravada','subtotal','valorventa','basegravada'],has:['baseimp','bigrav','opgrav','opergrav'],not:['dscto','desc','ivap']},
    {k:'dscBase',ex:['dsctobi','dsctobaseimponible','descuentobi']},
    {k:'igv',ex:['igv','igvipm','igvipmventa','impuestoigv','montoigv','igv18','igvventa'],has:['igv'],not:['dscto','desc','ivap']},
    {k:'dscIgv',ex:['dsctoigvipm','dsctoigv','descuentoigv']},
    {k:'exo',ex:['mtoexonerado','exonerado','exonerada','opexonerada','operacionexonerada','importeexonerado','montoexonerado'],has:['exoner']},
    {k:'ina',ex:['mtoinafecto','inafecto','inafecta','opinafecta','operacioninafecta','importeinafecto'],has:['inafect']},
    {k:'biIvap',ex:['bigravivap','bivap','baseivap']},
    {k:'ivap',ex:['ivap']}
  ].concat(DEF_COMMON_TAIL),
  compras:[
    {k:'tdoc',ex:['tipodocidentidad','tipodocumentoidentidad','tipodocproveedor','tipodocidentproveedor','tdi'],has:['tipodocident','tipodocprov','tipodocumentoident']},
    {k:'ndoc',ex:['ruc','rucdni','nrodocidentidad','numdocidentidad','nrodocproveedor','rucproveedor','nrodocumentoidentidad','numerodocidentidad','documentoproveedor','rucdniproveedor'],has:['rucprov','nrodocident','numdocident','numerodocident']},
    {k:'nombre',ex:['proveedor','razonsocial','nombreproveedor','razonsocialproveedor','apellidosnombresrazonsocial','apellidosynombresrazonsocial','denominacion'],has:['razonsocial','nombreprov','apellidosnombres']},
    {k:'fecha',ex:['fechaemision','femision','fechadeemision','fecemision','fechaemi','emision','fecha'],has:['fechaemi','femision'],not:['vcto','venc','pago','modific']},
    {k:'tipo',ex:['tipocp','tipocpdoc','tipocomprobante','tipodocumento','tipodoc','tipocdp','tipocomprobantedepago','tipo','codigotipodocumento','tipocomp'],has:['tipocomp','tipodoc','tipocp'],not:['ident','modif','cambio','nota','operacion']},
    {k:'serie',ex:['serie','seriecp','seriecdp','seriedelcdp','seriecomprobante','seriedoc','nroserie'],has:['serie'],not:['modif']},
    {k:'numero',ex:['numero','nro','nrocp','numerocp','nrocomprobante','numerocomprobante','correlativo','nrocpodocnroinicialrango','nrocpodoc','nrodocumento','numerodoc','nrodoc'],has:['numerocomp','nrocomp','nrocp','numerodoc','nrodoc'],not:['final','fin','ident','modif']},
    {k:'biDG',ex:['bigravadodg','bidg','baseimponibledg','bgravadodg','baseimponible1']},
    {k:'igvDG',ex:['igvipmdg','igvdg','igv1']},
    {k:'biDGNG',ex:['bigravadodgng','bidgng','baseimponibledgng','baseimponible2']},
    {k:'igvDGNG',ex:['igvipmdgng','igvdgng','igv2']},
    {k:'biDNG',ex:['bigravadodng','bidng','baseimponibledng','baseimponible3']},
    {k:'igvDNG',ex:['igvipmdng','igvdng','igv3']},
    {k:'noGrav',ex:['valoradqng','valoradquisicionesnogravadas','adquisicionesnogravadas','nogravado','nogravadas','valornogravado','adqng','exonerado','inafecto','noafecto'],has:['nogravad']},
    {k:'base',ex:['baseimponible','base','bi','valoradquisicion','valoradqgravada','compragravada','subtotal','opgravada','adquisiciongravada','basegravada'],has:['baseimp','bigrav','adqgrav'],not:['dg','dng']},
    {k:'igv',ex:['igv','impuestoigv','montoigv','igvipm','igvcredito','igvcreditofiscal'],has:['igv'],not:['dg','dng']}
  ].concat(DEF_COMMON_TAIL)
};
function autoMap(hdrNorm,defs){
  var map={},used={};
  function ok(ix,d){var h=hdrNorm[ix];if(!h)return false;if(d.not)for(var i=0;i<d.not.length;i++)if(h.indexOf(d.not[i])>-1)return false;return true}
  defs.forEach(function(d){
    for(var i=0;i<hdrNorm.length;i++){if(used[i])continue;if(d.ex.indexOf(hdrNorm[i])>-1){map[d.k]=i;used[i]=1;break}}
  });
  defs.forEach(function(d){
    if(map[d.k]!=null||!d.has)return;
    for(var i=0;i<hdrNorm.length;i++){
      if(used[i]||!ok(i,d))continue;
      var hit=d.has.some(function(p){return hdrNorm[i].indexOf(p)>-1});
      if(hit){map[d.k]=i;used[i]=1;break}
    }
  });
  return map;
}
function detectHeader(aoa,mod){
  var best={row:-1,score:0,map:{}};
  var lim=Math.min(aoa.length,40);
  for(var r=0;r<lim;r++){
    var row=aoa[r]||[];
    var hn=row.map(norm);
    if(hn.filter(Boolean).length<4)continue;
    var m=autoMap(hn,DEFS[mod]);
    var sc=Object.keys(m).length+(m.numero!=null?3:0)+(m.total!=null?2:0)+(m.serie!=null?1:0);
    if(sc>best.score){best={row:r,score:sc,map:m}}
  }
  return best;
}
function rowsFromAoa(aoa,hrow,map,mod){
  var out=[],bad=0;
  for(var r=hrow+1;r<aoa.length;r++){
    var row=aoa[r]||[];
    if(!row.some(function(c){return String(c==null?'':c).trim()!==''}))continue;
    var f={};
    Object.keys(map).forEach(function(k){f[k]=row[map[k]]});
    var hasNum=String(f.numero==null?'':f.numero).trim()!=='',hasSer=String(f.serie==null?'':f.serie).trim()!=='';
    if(!hasNum&&!hasSer){bad++;continue}
    if(map.tipo!=null&&String(f.tipo==null?'':f.tipo).trim()===''){bad++;continue}
    out.push(mkRec(mod,f));
  }
  return {rows:out,bad:bad};
}
/* Importador del registro exportado del sistema contable (Excel/CSV): cabeceras flexibles por sinónimos.
   Aplica SOLO al registro del ERP; los archivos del SIRE siguen leyéndose por su cabecera oficial (parseSIRE). */
function parseTabular(aoa,mod){
  var res={rows:[],bad:0,ruc:{},periodo:{},map:{},hrow:-1,errors:[]};
  var hd=detectHeader(aoa,mod),m=hd.map;res.map=m;res.hrow=hd.row;
  if(hd.row<0){res.errors.push('No encontré la fila de cabecera del registro (busqué en las primeras 40 filas).');return res}
  var etiq={tipo:'tipo de comprobante',serie:'serie',numero:'número',total:'total'};
  var miss=['tipo','serie','numero','total'].filter(function(k){return m[k]==null}).map(function(k){return etiq[k]});
  if(miss.length){res.errors.push('No reconozco estas columnas en el archivo: '+miss.join(', ')+'. Revisa los nombres de las cabeceras.');return res}
  var rr=rowsFromAoa(aoa,hd.row,m,mod);res.rows=rr.rows;res.bad=rr.bad;
  var rc=findRucInAoa(aoa,hd.row);if(rc)res.ruc[rc]=rr.rows.length;
  rr.rows.forEach(function(r){var p=String(r.fecha||'').slice(0,7).replace('-','');if(/^\d{6}$/.test(p))res.periodo[p]=(res.periodo[p]||0)+1});
  return res;
}
/* Busca un RUC declarado en las filas previas a la cabecera (p. ej. «RUC: 20545047641») */
function findRucInAoa(aoa,upTo){
  for(var r=0;r<Math.min(upTo<=0?15:upTo,40,aoa.length);r++){
    var row=aoa[r]||[];
    for(var c=0;c<row.length;c++){
      var s=String(row[c]==null?'':row[c]);
      var m=s.match(/ruc\D{0,6}((?:10|15|16|17|20)\d{9})/i);
      if(m)return m[1];
      if(/^\s*ruc\s*:?\s*$/i.test(s)){
        for(var k=c+1;k<Math.min(c+4,row.length);k++){var t=String(row[k]==null?'':row[k]).trim();if(/^(10|15|16|17|20)\d{9}$/.test(t))return t}
      }
    }
  }
  return null;
}

/* ───────── Motor de cruce ───────── */
var FLABEL={base:'Base imponible',igv:'IGV',noGrav:'No gravado',otros:'Otros tributos',total:'Total',moneda:'Moneda',tc:'Tipo de cambio',estado:'Estado',fecha:'Fecha de emisión',ndoc:'Doc. contraparte'};
/* ───────── Clave CAR concatenada: RUC(11)-tipo(2)-serie(4)-número(10) ─────────
   Normaliza rellenos y ceros para no generar falsos negativos: serie «1» = «0001», «F1» = «F001»; número sin ceros = con ceros. */
function lpad(s,n){s=String(s);while(s.length<n)s='0'+s;return s}
function dg(s){return String(s==null?'':s).replace(/\D/g,'')}
function carSerie(v){
  var s=String(v==null?'':v).toUpperCase().replace(/[^A-Z0-9]/g,'');if(!s)return '';
  if(/^\d+$/.test(s)){var t=s.replace(/^0+/,'')||'0';return t.length<=4?lpad(t,4):t}
  var m=s.match(/^([A-Z]+)(\d+)$/);
  if(m&&s.length<4)return m[1]+lpad(m[2],4-m[1].length);
  return s.length<4?lpad(s,4):s;
}
function carNum(v){
  var s=String(v==null?'':v).toUpperCase().replace(/[^A-Z0-9]/g,'');if(!s)return '';
  if(/^\d+$/.test(s)){var t=s.replace(/^0+/,'')||'0';return lpad(t,10)}
  return lpad(s,10);
}
/* RUC del emisor: en Compras es el proveedor; en Ventas es la propia empresa. Devuelve '' si falta el RUC. */
function carKey(mod,r,empRuc){
  var ruc=dg(mod==='ventas'?empRuc:r.ndoc);if(!ruc)return '';
  ruc=lpad(ruc,11);if(ruc.length>11)ruc=ruc.slice(-11);
  var ser=carSerie(r.serieRaw||r.serie),num=carNum(r.numRaw||r.num);
  if(!ser||!num)return '';
  return ruc+'-'+pad2(r.tipo)+'-'+ser+'-'+num;
}
function vchOf(r){return String(r.cuo||r.corr||'').trim().toUpperCase()}

/* ───────── Duplicados dentro de UN mismo registro cargado ─────────
   · Duplicado: misma clave CAR e importe igual (±tolerancia). El voucher indica si es la misma fila repetida o un doble asiento.
   · Posible duplicado: misma clave CAR con importes distintos (¿registro parcial?), misma factura con distinta serie,
     o mismo RUC-serie-número con distinto tipo de comprobante (errores de digitación). */
function dupDetect(mod,rows,opt){
  opt=opt||{};var tol=opt.tol==null?0.01:opt.tol,emp=opt.empRuc||'';
  function ckOf(r){return r.ck||(r.ck=carKey(mod,r,emp))}
  function rucOf(r){return dg(mod==='ventas'?emp:r.ndoc)}
  var by={},dups=[],pos=[],seen={};
  rows.forEach(function(r){var c=ckOf(r);if(!c)return;(by[c]=by[c]||[]).push(r)});
  Object.keys(by).forEach(function(c){
    var g=by[c];if(g.length<2)return;
    var t0=Math.abs(g[0].total),same=g.every(function(r){return Math.abs(Math.abs(r.total)-t0)<=tol+1e-9});
    var vs=g.map(vchOf),uv=[];vs.forEach(function(v){if(v&&uv.indexOf(v)<0)uv.push(v)});
    if(same){
      var motivo=(uv.length===1&&vs.every(Boolean))?'Fila repetida: mismo comprobante y mismo voucher '+uv[0]
        :(uv.length>1?'Mismo comprobante registrado en '+uv.length+' asientos ('+uv.join(', ')+')':'Mismo comprobante repetido');
      dups.push({kind:'dup',ck:c,motivo:motivo,rows:g});
    }else pos.push({kind:'pos',ck:c,motivo:'Misma clave CAR con importes distintos (¿registro parcial o regularización?)',rows:g});
  });
  var idxA={},idxB={};
  rows.forEach(function(r){
    var c=ckOf(r);if(!c)return;var ruc=rucOf(r),tt=Math.round(Math.abs(r.total)*100)/100;
    if(tt>0&&r.num&&r.num!=='0'){var ka=ruc+'|'+r.tipo+'|'+r.num+'|'+tt;(idxA[ka]=idxA[ka]||[]).push(r)}
    if(r.serie&&r.num&&r.num!=='0'){var kb=ruc+'|'+r.serie+'|'+r.num;(idxB[kb]=idxB[kb]||[]).push(r)}
  });
  function addVar(g,motivo){
    var cks=[];g.forEach(function(r){var c=ckOf(r);if(cks.indexOf(c)<0)cks.push(c)});
    if(cks.length<2)return;
    var key=cks.slice().sort().join('~')+'|'+motivo.slice(0,12);if(seen[key])return;seen[key]=1;
    pos.push({kind:'pos',ck:cks[0],motivo:motivo,rows:g});
  }
  Object.keys(idxA).forEach(function(k){var g=idxA[k],ss=[];g.forEach(function(r){if(ss.indexOf(r.serieRaw||r.serie)<0)ss.push(r.serieRaw||r.serie)});if(ss.length>1)addVar(g,'Misma factura con distinta serie ('+ss.join(' vs ')+'): mismo RUC, tipo, número e importe')});
  Object.keys(idxB).forEach(function(k){var g=idxB[k],ts=[];g.forEach(function(r){if(ts.indexOf(r.tipo)<0)ts.push(r.tipo)});if(ts.length>1)addVar(g,'Mismo RUC, serie y número con distinto tipo de comprobante ('+ts.join(' vs ')+')')});
  return {dups:dups,posibles:pos};
}

/* ───────── Acumulado por empresa ─────────
   Se construye de las cargas de cada periodo (una por periodo y origen). Orden: periodo de carga ascendente; ante un comprobante
   repetido entre cargas (actualización o diferimiento) se fusiona y VIGENTE es la última información cargada; no es un duplicado. */
function acumular(mod,datasets,empRuc){
  var ds=datasets.slice().sort(function(a,b){return a.periodo<b.periodo?-1:(a.periodo>b.periodo?1:((a.loadedAt||0)-(b.loadedAt||0)))});
  var map={},order=[],cargas=[];
  ds.forEach(function(d){
    var nu=0,ac=0,seen={};
    d.rows.forEach(function(r){
      var ck=r.ck||carKey(mod,r,empRuc)||('K|'+keyOf(mod,r)),prev=map[ck],v=vchOf(r),row=Object.assign({},r);
      row.ck=ck;row.pc=d.periodo;
      if(prev){
        row.pcInicial=prev.pcInicial;row.vouchers=prev.vouchers.slice();
        if(seen[ck])row.nCargas=prev.nCargas;else{row.nCargas=prev.nCargas+1;ac++}
      }else{row.pcInicial=d.periodo;row.vouchers=[];row.nCargas=1;nu++;order.push(ck)}
      if(v&&row.vouchers.indexOf(v)<0)row.vouchers.push(v);
      seen[ck]=1;map[ck]=row;
    });
    cargas.push({periodo:d.periodo,fileName:d.fileName||'',loadedAt:d.loadedAt||0,filas:d.rows.length,nuevos:nu,actualizados:ac});
  });
  return {rows:order.map(function(k){return map[k]}),cargas:cargas};
}

/* ───────── Motor de cruce ERP vs. SIRE ─────────
   1) Llave actual (tipo|serie|número, más RUC en Compras). 2) Alternativa: clave CAR concatenada (no reemplaza la anterior).
   3) Cruce de IDA (Compras): un comprobante del ERP que no está en el SIRE del periodo se busca en el SIRE acumulado de otros periodos.
   4) Cruce de VUELTA (Compras): una nota de crédito del SIRE que no está en el ERP acumulado alerta SOLO si el comprobante que modifica sí está en el ERP. */
var FLABEL={base:'Base imponible',igv:'IGV',noGrav:'No gravado',otros:'Otros tributos',total:'Total',moneda:'Moneda',tc:'Tipo de cambio',estado:'Estado',fecha:'Fecha de emisión',ndoc:'Doc. contraparte'};
function cross(mod,erpRows,sireRows,opt){
  opt=opt||{};var tol=opt.tol==null?0.01:opt.tol,emp=opt.empRuc||'';
  var tolI=(mod==='compras'&&opt.tolIgv!=null)?Math.max(tol,opt.tolIgv):tol;  /* en Compras base + IGV = total: una diferencia de redondeo del IGV aparece también en la base y en el total */
  function ck(r){if(opt.noRuc)return '';return r.ck||(r.ck=carKey(mod,r,emp))}
  function amt(r,f){var v=r[f]||0;return (opt.absNC&&r.tipo==='07')?Math.abs(v):v}
  function compare(a,b){
    var difs=[];
    [['base',tolI],['igv',tolI],['noGrav',tol],['otros',tol],['total',tolI]].forEach(function(p){
      var x=amt(a,p[0]),y=amt(b,p[0]);if(Math.abs(x-y)>p[1]+1e-9)difs.push({f:p[0],a:x,b:y});
    });
    if(a.moneda!==b.moneda)difs.push({f:'moneda',a:a.moneda,b:b.moneda});
    if((a.moneda==='USD'||b.moneda==='USD')&&Math.abs((a.tc||0)-(b.tc||0))>0.0005)difs.push({f:'tc',a:a.tc,b:b.tc});
    if(a.estado&&b.estado&&a.estado!==b.estado)difs.push({f:'estado',a:a.estado,b:b.estado});
    if(a.fecha&&b.fecha&&a.fecha!==b.fecha)difs.push({f:'fecha',a:a.fecha,b:b.fecha});
    if(mod==='ventas'&&a.ndoc&&b.ndoc&&a.ndoc!==b.ndoc)difs.push({f:'ndoc',a:a.ndoc,b:b.ndoc});
    return difs;
  }
  function idx(rows){
    var k={},c={};
    rows.forEach(function(r){var kk=keyOf(mod,r,opt.noRuc);(k[kk]=k[kk]||[]).push(r);var cc=ck(r);if(cc)(c[cc]=c[cc]||[]).push(r)});
    return {k:k,c:c};
  }
  function first(l,used){if(l)for(var i=0;i<l.length;i++)if(!used||!used.has(l[i]))return l[i];return null}
  var out=[],used=new Set(),S1=idx(sireRows),un=[],un2=[];
  function put(a,b,extra){var d=compare(a,b),it={st:d.length?'dif':'ok',key:keyOf(mod,a,opt.noRuc),sys:a,sire:b,difs:d};for(var k in extra)it[k]=extra[k];out.push(it)}
  erpRows.forEach(function(a){
    var b=first(S1.k[keyOf(mod,a,opt.noRuc)],used);
    if(b){used.add(b);put(a,b,{via:'key'})}else un.push(a);
  });
  un.forEach(function(a){
    var c=ck(a),b=c?first(S1.c[c],used):null;
    if(b){used.add(b);put(a,b,{via:'car'})}else un2.push(a);
  });
  var H=(mod==='compras'&&opt.histSire&&opt.histSire.length)?idx(opt.histSire):null;
  un2.forEach(function(a){
    var b=null;
    if(H){b=first(H.k[keyOf(mod,a,opt.noRuc)]);if(!b){var c=ck(a);b=c?first(H.c[c]):null}}
    if(b)put(a,b,{via:'hist',hist:{pc:b.pc,lado:'sire'}});
    else out.push({st:'sys',key:keyOf(mod,a,opt.noRuc),sys:a,sire:null,difs:[]});
  });
  var eRows=(mod==='compras')?((opt.erpAcum&&opt.erpAcum.length)?opt.erpAcum:erpRows):null,E=eRows?idx(eRows):null;
  sireRows.forEach(function(b){
    if(used.has(b))return;
    var key=keyOf(mod,b,opt.noRuc);
    if(mod==='compras'&&b.tipo==='07'&&E){
      var a=first(E.k[key]);if(!a){var c=ck(b);a=c?first(E.c[c]):null}
      if(a){put(a,b,{via:'hist',hist:{pc:a.pc||opt.periodo,lado:'erp'}});return}
      var rel=null,nota='';
      if(b.relTipo&&b.relSerie&&b.relNum){
        var rr={tipo:b.relTipo,serie:b.relSerie,num:b.relNum,serieRaw:b.relSerie,numRaw:b.relNum,ndoc:b.ndoc};
        rel=first(E.k[keyOf(mod,rr,opt.noRuc)]);
        if(!rel&&!opt.noRuc){var cr=carKey(mod,rr,emp);rel=cr?first(E.c[cr]):null}
        if(!rel)nota='El comprobante que modifica ('+b.relTipo+' '+b.relSerie+'-'+b.relNum+') no está en el ERP: no genera alerta';
      }else nota='El RCE SIRE no informa el comprobante que modifica: no genera alerta';
      if(rel)out.push({st:'nc',key:key,sys:null,sire:b,difs:[],rel:rel});
      else out.push({st:'ncsin',key:key,sys:null,sire:b,difs:[],nota:nota});
      return;
    }
    if(mod==='compras'&&E){
      var a2=first(E.k[key]);if(!a2){var c2=ck(b);a2=c2?first(E.c[c2]):null}
      if(a2&&a2.pc&&a2.pc!==opt.periodo){put(a2,b,{via:'hist',hist:{pc:a2.pc,lado:'erp'}});return}
    }
    out.push({st:'sire',key:key,sys:null,sire:b,difs:[]});
  });
  var st={ok:0,dif:0,sys:0,sire:0,nc:0,ncsin:0,hist:0,car:0,n:out.length,tSys:0,tSire:0};
  out.forEach(function(x){
    st[x.st]++;if(x.via==='hist')st.hist++;if(x.via==='car')st.car++;
    if(x.sys)st.tSys+=amt(x.sys,'total');
    if(x.sire)st.tSire+=amt(x.sire,'total');
  });
  return {items:out,stats:st};
}
function previewDiff(mod,oldRows,newRows){
  var o={},nk={};(oldRows||[]).forEach(function(r){o[keyOf(mod,r)]=r});
  var n=0,ch=0,s=0;
  newRows.forEach(function(r){
    var k=keyOf(mod,r);nk[k]=1;var p=o[k];
    if(!p)n++;
    else if(Math.abs(p.total-r.total)>0.005||Math.abs(p.base-r.base)>0.005||Math.abs(p.igv-r.igv)>0.005||(p.estado&&r.estado&&p.estado!==r.estado))ch++;
    else s++;
  });
  var aus=0;Object.keys(o).forEach(function(k){if(!nk[k])aus++});
  return {nuevos:n,cambios:ch,iguales:s,ausentes:aus};
}
/* Acumular archivos dentro de un mismo periodo: solo se fusionan las filas repetidas ENTRE archivos (misma llave); gana el archivo más nuevo.
   Las repetidas dentro de un mismo archivo se conservan (para que se vean como duplicados). */
function fusionarCargas(mod,exist,nuevas,opt){
  opt=opt||{};var idx={};
  exist.forEach(function(r,i){var k=keyOf(mod,r,opt.noRuc);(idx[k]=idx[k]||[]).push(i)});
  var out=exist.slice(),used={},nu=0,ac=0;
  nuevas.forEach(function(n){
    var l=idx[keyOf(mod,n,opt.noRuc)],hit=-1;
    if(l)for(var i=0;i<l.length;i++){var j=l[i];if(!used[j]&&out[j].fid!==n.fid){hit=j;break}}
    if(hit>=0){used[hit]=1;out[hit]=n;ac++}else{out.push(n);nu++}
  });
  return {rows:out,nuevos:nu,actualizados:ac,conservados:exist.length-ac};
}

/* ───────── Correlativos ─────────
   Por tipo de comprobante y serie. Los anulados (valor cero) cuentan como parte de la secuencia. Cada comprobante se ubica en el periodo
   de su FECHA DE EMISIÓN (si falta, el de su carga). Dentro del periodo: saltos entre el primer y el último número. Entre periodos:
   el primer número del periodo debe ser el siguiente al último del periodo anterior con datos. Cada salto se contrasta con el otro origen
   (ERP vs. SIRE) y con otros periodos del mismo origen antes de declararse faltante. Los rangos (boletas) se tratan como intervalos. */
function corrNum(v){var s=String(v==null?'':v).trim();return /^\d{1,15}$/.test(s)?parseInt(s,10):null}
function corrPer(r){var f=r.fecha||'';return f.length>=7?f.slice(0,4)+f.slice(5,7):(r.pc||'')}
function corrAnul(r){return (Math.abs(r.total||0)<0.005&&Math.abs(r.base||0)<0.005)||r.estado==='2'}
function corrFusion(iv){
  iv=iv.slice().sort(function(x,y){return x[0]-y[0]||x[1]-y[1]});
  var runs=[],sol=[];
  iv.forEach(function(v){
    var c=runs[runs.length-1];
    if(!c)runs.push([v[0],v[1]]);
    else if(v[0]<=c[1]){sol.push([v[0],Math.min(c[1],v[1])]);if(v[1]>c[1])c[1]=v[1]}
    else if(v[0]===c[1]+1)c[1]=v[1];
    else runs.push([v[0],v[1]]);
  });
  return {runs:runs,solapes:sol};
}
function corrResta(g,runs){
  var cub=[];
  runs.forEach(function(r){if(r[1]<g[0]||r[0]>g[1])return;cub.push([Math.max(r[0],g[0]),Math.min(r[1],g[1])])});
  cub.sort(function(p,q){return p[0]-q[0]});
  var falta=[],cur=g[0];
  cub.forEach(function(x){if(x[0]>cur)falta.push([cur,x[0]-1]);cur=Math.max(cur,x[1]+1)});
  if(cur<=g[1])falta.push([cur,g[1]]);
  return {cub:cub,falta:falta};
}
function corrMeses(p1,p2){
  var out=[],y=+p1.slice(0,4),m=+p1.slice(4);
  for(var i=0;i<600;i++){m++;if(m>12){m=1;y++}var k=y+(m<10?'0':'')+m;if(k>=p2)break;out.push(k)}
  return out;
}
function corrAnalizar(A,B){
  var out={series:[],noNum:0,sinFecha:0},allPers={};
  function agrupar(rows,count){
    var g={};
    rows.forEach(function(r){
      var a=corrNum(r.num),b=corrNum(r.numFin);
      if(a==null){if(count)out.noNum++;return}
      if(b==null||b<a)b=a;
      var per=corrPer(r);
      if(count){if(!r.fecha)out.sinFecha++;allPers[per]=1}
      var k=r.tipo+'|'+r.serie,s=g[k]||(g[k]={tipo:r.tipo,serie:r.serieRaw||r.serie,filas:[]});
      s.filas.push({a:a,b:b,per:per,anul:corrAnul(r)});
    });
    return g;
  }
  var GA=agrupar(A,true),GB=B?agrupar(B,false):{};
  Object.keys(GA).sort().forEach(function(k){
    var s=GA[k],runsB=corrFusion(((GB[k]||{filas:[]}).filas).map(function(f){return [f.a,f.b]})).runs;
    function clasif(g,per){
      var otros=[];s.filas.forEach(function(f){if(f.per!==per)otros.push([f.a,f.b])});
      var runsO=corrFusion(otros).runs,rb=corrResta(g,runsB),ro=corrResta(g,runsO),falta=[];
      rb.falta.forEach(function(seg){corrResta(seg,runsO).falta.forEach(function(x){falta.push(x)})});
      return {enOtro:rb.cub,enOtroPer:ro.cub,falta:falta};
    }
    var porPer={};s.filas.forEach(function(f){(porPer[f.per]=porPer[f.per]||[]).push(f)});
    var pers=Object.keys(porPer).sort(),res=[],prev=null;
    pers.forEach(function(per){
      var fl=porPer[per],fu=corrFusion(fl.map(function(f){return [f.a,f.b]})),runs=fu.runs;
      var min=runs[0][0],max=runs[runs.length-1][1],huecos=[];
      for(var i=0;i<runs.length-1;i++){
        var g=[runs[i][1]+1,runs[i+1][0]-1],cl=clasif(g,per);
        huecos.push({a:g[0],b:g[1],n:g[1]-g[0]+1,enOtro:cl.enOtro,enOtroPer:cl.enOtroPer,falta:cl.falta});
      }
      var cont;
      if(!prev)cont=min===1?{estado:'inicio',detalle:'La serie inicia en 1'}:{estado:'sinhist',detalle:'Primer periodo con datos de la serie (inicia en '+min+'): no hay histórico para verificar'};
      else{
        var exp=prev.max+1;
        if(min===exp)cont={estado:'ok',detalle:'Continúa desde '+prev.per+' (último '+prev.max+')'};
        else if(min>exp){
          var sd=corrMeses(prev.per,per).filter(function(m){return !allPers[m]}),g2=[exp,min-1],c2=clasif(g2,per);
          cont={estado:(c2.falta.length===0)?'cubierto':(sd.length?'incierto':'salto'),detalle:'Faltan '+exp+' a '+(min-1)+' entre '+prev.per+' y '+per,rango:g2,enOtro:c2.enOtro,enOtroPer:c2.enOtroPer,falta:c2.falta,mesesSinDatos:sd};
        }else cont={estado:'repite',detalle:'Inicia en '+min+' pero '+prev.per+' llegó hasta '+prev.max+': se repite o retrocede',rango:[min,Math.min(prev.max,max)]};
      }
      res.push({per:per,n:fl.length,anul:fl.filter(function(f){return f.anul}).length,min:min,max:max,cob:runs.reduce(function(t,r){return t+r[1]-r[0]+1},0),huecos:huecos,solapes:fu.solapes,cont:cont});
      prev={per:per,max:max};
    });
    out.series.push({tipo:s.tipo,serie:s.serie,periodos:res});
  });
  return out;
}
var API={normSerie,normNum,norm,parseNum,r2,toISO,pad2,validRUC,ESQUEMA,LIBROS,MOD,parsePLEName,mkRec,keyOf,parsePLE,parseSIRE,SIRE_COLS,DEFS,autoMap,detectHeader,rowsFromAoa,parseTabular,findRucInAoa,carKey,carSerie,carNum,dg,lpad,vchOf,dupDetect,acumular,cross,previewDiff,fusionarCargas,corrAnalizar};
if(typeof module!=='undefined'&&module.exports)module.exports=API;
else root.Concil=API;
})(typeof globalThis!=='undefined'?globalThis:this);

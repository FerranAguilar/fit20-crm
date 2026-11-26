'use strict';
/* =====================================================================
   fit20 Plaza Molina · CRM
   Datos guardados en el propio dispositivo (localStorage).
   ===================================================================== */

const KEY = 'fit20pm-crm';
const PLANES = ['DUO', 'FLEX', 'SOLO'];

/* ---------------- Utilidades ---------------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const pad = (n, l = 2) => String(n).padStart(l, '0');
const round2 = x => Math.round((Number(x) + Number.EPSILON) * 100) / 100;
const num = s => { if (typeof s === 'number') return s; const v = parseFloat(String(s ?? '').replace(/\s/g, '').replace(',', '.')); return isFinite(v) ? v : 0; };
const eurFmt = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2 });
const eur = x => eurFmt.format(x || 0);
const dec = x => (Math.round((x || 0) * 100) / 100).toFixed(2).replace('.', ',');

const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => ymd(new Date());
const toDate = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const mkOf = s => s.slice(0, 7);
const mIdx = mk => { const [y, m] = mk.split('-').map(Number); return y * 12 + (m - 1); };
const mkFromIdx = i => `${Math.floor(i / 12)}-${pad((i % 12) + 1)}`;
const addM = (mk, n) => mkFromIdx(mIdx(mk) + n);
const daysIn = (y, m) => new Date(y, m, 0).getDate();
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const mesNombre = mk => { const [y, m] = mk.split('-').map(Number); return cap(new Date(y, m - 1, 1).toLocaleDateString('es-ES', { month: 'long', year: 'numeric' })); };
const mesCorto = mk => { const [y, m] = mk.split('-').map(Number); return new Date(y, m - 1, 1).toLocaleDateString('es-ES', { month: 'short', year: '2-digit' }); };
const fFecha = s => s ? toDate(s).toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '';
const nombreCompleto = c => `${c.nombre || ''} ${c.apellidos || ''}`.trim();
const iniciales = c => ((c.nombre || '?')[0] + ((c.apellidos || '')[0] || '')).toUpperCase();
const byName = (a, b) => (a.apellidos + a.nombre).localeCompare(b.apellidos + b.nombre, 'es');

/* ---------------- Estado y persistencia ---------------- */
function defaults() {
  return {
    version: 1,
    seq: 1,
    ultimaCopia: null,
    settings: {
      precios: { DUO: 75, FLEX: 85, SOLO: 125 },
      matricula: 0,
      prefijo: 'FIT20PM',
      secuencia: 'RCUR',
      acreedor: { nombre: '', iban: '', bic: '', cid: '' }
    },
    clientes: [],
    tpv: [],
    remesas: []
  };
}
function merge(d) {
  const b = defaults(); const s = d.settings || {};
  return {
    ...b, ...d,
    settings: { ...b.settings, ...s, precios: { ...b.settings.precios, ...(s.precios || {}) }, acreedor: { ...b.settings.acreedor, ...(s.acreedor || {}) } },
    clientes: d.clientes || [], tpv: d.tpv || [], remesas: d.remesas || []
  };
}
function load() {
  try { const r = localStorage.getItem(KEY); if (r) return merge(JSON.parse(r)); } catch (e) { console.error(e); }
  return defaults();
}
let S = load();
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(S)); }
  catch (e) { alert('No se han podido guardar los datos en este dispositivo: ' + e.message); }
}

/* ---------------- Reglas de negocio ---------------- */
const precioPlan = p => num(S.settings.precios[p]);

/* Descuento: se aplica al prorrateo del mes de alta y a las N cuotas
   mensuales completas siguientes (o indefinidamente). */
function pctDesc(c, mk) {
  const d = c.descuento;
  if (!d || d.tipo === 'ninguno' || !(num(d.pct) > 0)) return 0;
  const i = mIdx(mk) - mIdx(mkOf(c.fechaAlta));
  if (i < 0) return 0;
  if (d.tipo === 'indefinido' || i === 0) return num(d.pct);
  return i <= (d.meses || 0) ? num(d.pct) : 0;
}
const esGratis = (c, mk) => (c.mesesGratis || []).some(g => g.mes === mk);
const cuota = (c, mk) => esGratis(c, mk) ? 0 : round2(precioPlan(c.plan) * (1 - pctDesc(c, mk) / 100));

/* ---------------- Programa de referidos ----------------
   Cuando un cliente referido cumple 3 meses desde el alta (y sigue activo),
   su referente gana una cuota mensual gratis. */
function sumarMeses(s, n) {
  const [y, m, d] = s.split('-').map(Number);
  const t = new Date(y, m - 1 + n, 1);
  return ymd(new Date(t.getFullYear(), t.getMonth(), Math.min(d, daysIn(t.getFullYear(), t.getMonth() + 1))));
}
const fechaTresMeses = c => sumarMeses(c.fechaAlta, 3);
const referenteDe = c => c.referido && c.referido.referenteId ? S.clientes.find(x => x.id === c.referido.referenteId) : null;
const nombreReferente = c => { const r = referenteDe(c); return r ? nombreCompleto(r) : (c.referido?.referenteNombre || ''); };
/* espera · listo · aplicado · descartado · nocumple */
function estadoReferido(c) {
  const r = c.referido;
  if (!r || !r.aplica) return null;
  if (r.estado === 'aplicado' || r.estado === 'descartado') return r.estado;
  const f = fechaTresMeses(c);
  if (c.estado === 'baja' && c.fechaBaja && c.fechaBaja < f) return 'nocumple';
  return today() >= f ? 'listo' : 'espera';
}
const referidosListos = () => S.clientes.filter(c => estadoReferido(c) === 'listo').sort((a, b) => a.fechaAlta.localeCompare(b.fechaAlta));
const referidosEnCurso = () => S.clientes.filter(c => estadoReferido(c) === 'espera').sort((a, b) => a.fechaAlta.localeCompare(b.fechaAlta));

function prorrateo(c) {
  const [y, m, d] = c.fechaAlta.split('-').map(Number);
  const total = daysIn(y, m);
  const dias = total - d + 1;
  const bruto = round2(precioPlan(c.plan) * dias / total);
  const pct = pctDesc(c, mkOf(c.fechaAlta));
  const neto = round2(bruto * (1 - pct / 100));
  const mat = c.matricula && c.matricula.aplica ? round2(num(c.matricula.importe)) : 0;
  return { dias, total, bruto, pct, desc: round2(bruto - neto), neto, mat, totalCobro: round2(neto + mat) };
}

/* ¿Debe pagar cuota mensual completa en el mes mk? (el mes de alta se cobra prorrateado por TPV) */
function activoEn(c, mk) {
  if (mIdx(mk) <= mIdx(mkOf(c.fechaAlta))) return false;
  if (c.estado === 'baja') return !!c.fechaBaja && mk <= mkOf(c.fechaBaja);
  return true;
}
const activoHoy = c => c.estado !== 'baja' || (c.fechaBaja && c.fechaBaja >= today());

function descTexto(c) {
  const d = c.descuento;
  if (!d || d.tipo === 'ninguno' || !(num(d.pct) > 0)) return '';
  if (d.tipo === 'indefinido') return `−${num(d.pct)}% indefinido`;
  return `−${num(d.pct)}% hasta ${mesCorto(addM(mkOf(c.fechaAlta), d.meses || 0))}`;
}

/* ---------------- IBAN / Identificador de acreedor ---------------- */
function mod97(str) {
  let r = 0;
  for (const ch of str) {
    const v = /[A-Z]/.test(ch) ? String(ch.charCodeAt(0) - 55) : ch;
    for (const dg of v) r = (r * 10 + Number(dg)) % 97;
  }
  return r;
}
const ibanClean = s => String(s || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
function ibanOk(s) {
  s = ibanClean(s);
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(s)) return false;
  if (s.startsWith('ES') && s.length !== 24) return false;
  return mod97(s.slice(4) + s.slice(0, 4)) === 1;
}
const ibanFmt = s => ibanClean(s).replace(/(.{4})(?=.)/g, '$1 ');
function cidOk(s) {
  s = ibanClean(s);
  const m = /^([A-Z]{2})(\d{2})([A-Z0-9]{3})([A-Z0-9]{1,28})$/.exec(s);
  if (!m) return false;
  return pad(98 - mod97(m[4] + m[1] + '00')) === m[2];
}
const bicOk = s => !s || /^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(ibanClean(s));
function acreedorOk() {
  const a = S.settings.acreedor;
  return !!(a.nombre.trim() && ibanOk(a.iban) && cidOk(a.cid) && bicOk(a.bic));
}

/* ---------------- UI: estado de vista ---------------- */
const ui = {
  view: 'clientes',
  q: '', fEstado: 'activos', fPago: 'todos',
  remesaMes: null, remesaFecha: null, rs: null,
  tpvMes: mkOf(today()), tpvFiltro: 'pendientes'
};

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), 2600);
}
function openModal(html, cls = '') {
  $('#modal-root').innerHTML = `<div class="sheet-bg" data-action="bg-close"><div class="sheet ${cls}" role="dialog" aria-modal="true">${html}</div></div>`;
  document.body.classList.add('noscroll');
}
function closeModal() { $('#modal-root').innerHTML = ''; document.body.classList.remove('noscroll'); }

const seg = (name, opts, val) => `<div class="seg">${opts.map(([v, l, sub]) =>
  `<label><input type="radio" name="${name}" value="${v}" ${v === val ? 'checked' : ''}><span>${l}${sub ? `<small>${sub}</small>` : ''}</span></label>`).join('')}</div>`;
const sw = (name, checked, label) => `<label class="switch"><input type="checkbox" name="${name}" ${checked ? 'checked' : ''}><span class="track"></span><span>${label}</span></label>`;
const monthPick = (k, mk) => `<div class="monthpick"><button class="icon-btn" data-action="mes" data-k="${k}" data-d="-1" aria-label="Mes anterior">‹</button><b>${mesNombre(mk)}</b><button class="icon-btn" data-action="mes" data-k="${k}" data-d="1" aria-label="Mes siguiente">›</button></div>`;

function render() {
  const v = { clientes: vClientes, remesa: vRemesa, tpv: vTPV, ajustes: vAjustes }[ui.view];
  $('#view').innerHTML = v();
  if (ui.view === 'remesa') actualizarTotalRemesa();
  $$('#tabbar button').forEach(b => b.classList.toggle('on', b.dataset.v === ui.view));
  const pend = S.tpv.filter(t => t.estado === 'pendiente').length;
  const tb = $('#tabbar [data-v="tpv"]');
  tb.querySelector('.dot')?.remove();
  if (pend) tb.insertAdjacentHTML('afterbegin', `<span class="dot">${pend}</span>`);
  const nRef = referidosListos().length;
  const tc = $('#tabbar [data-v="clientes"]');
  tc.querySelector('.dot')?.remove();
  if (nRef) tc.insertAdjacentHTML('afterbegin', `<span class="dot">${nRef}</span>`);
}

/* =====================================================================
   CLIENTES
   ===================================================================== */
function vClientes() {
  const next = addM(mkOf(today()), 1);
  const act = S.clientes.filter(activoHoy);
  const dom = act.filter(c => c.pago === 'domiciliacion');
  const tar = act.filter(c => c.pago === 'tarjeta');
  const prev = a => round2(a.reduce((s, c) => s + (activoEn(c, next) ? cuota(c, next) : 0), 0));
  const porPlan = PLANES.map(p => `${p} ${act.filter(c => c.plan === p).length}`).join(' · ');

  let aviso = '';
  const dias = S.ultimaCopia ? (Date.now() - new Date(S.ultimaCopia).getTime()) / 864e5 : Infinity;
  if (S.clientes.length && dias > 14) {
    aviso = `<div class="banner warn">Los datos solo están guardados en este iPad. ${S.ultimaCopia ? 'Última copia de seguridad hace ' + Math.floor(dias) + ' días.' : 'Aún no has hecho ninguna copia de seguridad.'}
      <button class="btn sm" data-action="exportar">Hacer copia</button></div>`;
  }

  const chip = (k, v, l) => `<button class="chip ${ui[k] === v ? 'on' : ''}" data-action="filtro" data-k="${k}" data-v="${v}">${l}</button>`;
  return `${aviso}${tarjetaReferidos()}
  <section class="stats">
    <div class="stat"><div class="k">Clientes activos</div><div class="v num">${act.length}</div><div class="s">${porPlan}</div></div>
    <div class="stat"><div class="k">Domiciliados</div><div class="v num">${dom.length}</div><div class="s">${eur(prev(dom))} previstos en ${mesNombre(next).toLowerCase()}</div></div>
    <div class="stat"><div class="k">Pago con tarjeta</div><div class="v num">${tar.length}</div><div class="s">${eur(prev(tar))} previstos en ${mesNombre(next).toLowerCase()}</div></div>
  </section>
  <div class="toolbar">
    <input type="search" id="q" placeholder="Buscar por nombre, teléfono o email" value="${esc(ui.q)}" autocomplete="off" enterkeyhint="search">
  </div>
  <div class="toolbar">
    <div class="chips">${chip('fEstado', 'activos', 'Activos')}${chip('fEstado', 'bajas', 'Bajas')}${chip('fEstado', 'todos', 'Todos')}</div>
    <div class="chips">${chip('fPago', 'todos', 'Cualquier pago')}${chip('fPago', 'domiciliacion', 'Domiciliación')}${chip('fPago', 'tarjeta', 'Tarjeta')}</div>
  </div>
  <div id="lista">${listaClientes()}</div>`;
}

function tarjetaReferidos() {
  const listos = referidosListos(), curso = referidosEnCurso();
  if (!listos.length && !curso.length) return '';
  const filas = listos.map(c => {
    const ref = referenteDe(c);
    return `<div class="item">
      <div class="main">
        <div class="name">${esc(nombreReferente(c))} gana un mes gratis</div>
        <div class="sub">Su referido ${esc(nombreCompleto(c))} cumplió 3 meses el ${fFecha(fechaTresMeses(c))}${ref ? '' : ' · no está registrado como cliente'}</div>
      </div>
      <div class="end row-flex" style="gap:8px">
        <button class="btn sm primary" data-action="ref-aplicar" data-id="${c.id}">${ref ? 'Aplicar mes gratis' : 'Marcar entregado'}</button>
        <button class="btn sm" data-action="ref-descartar" data-id="${c.id}">Descartar</button>
      </div>
    </div>`;
  }).join('');
  const prox = curso[0];
  return `<div class="card stack" style="margin-bottom:16px;${listos.length ? 'border:2px solid var(--accent)' : ''}">
    <div class="row-flex"><h3 style="flex:1">🎁 Programa de referidos${listos.length ? ` · ${listos.length} mes${listos.length === 1 ? '' : 'es'} gratis por aplicar` : ''}</h3>
      ${curso.length ? `<span class="small muted">${curso.length} en curso · próximo: ${esc(nombreReferente(prox))} el ${fFecha(fechaTresMeses(prox))}</span>` : ''}</div>
    ${filas ? `<div class="list">${filas}</div>` : ''}
  </div>`;
}

function listaClientes() {
  const q = ui.q.trim().toLowerCase();
  const next = addM(mkOf(today()), 1);
  const qDigits = q.replace(/\D/g, '');
  const l = S.clientes.filter(c => {
    if (ui.fEstado === 'activos' && !activoHoy(c)) return false;
    if (ui.fEstado === 'bajas' && activoHoy(c)) return false;
    if (ui.fPago !== 'todos' && c.pago !== ui.fPago) return false;
    if (!q) return true;
    return nombreCompleto(c).toLowerCase().includes(q) || (c.email || '').toLowerCase().includes(q) ||
      (qDigits.length >= 3 && (c.telefono || '').replace(/\D/g, '').includes(qDigits));
  }).sort(byName);
  if (!l.length) return `<div class="list"><div class="empty">${S.clientes.length ? 'No hay clientes que coincidan.' : 'Todavía no hay clientes. Pulsa <b>Alta cliente</b> para empezar.'}</div></div>`;
  return `<div class="list">${l.map(c => {
    const baja = c.estado === 'baja';
    const d = descTexto(c);
    return `<button class="item" data-action="editar" data-id="${c.id}">
      <div class="avatar ${c.plan}">${esc(iniciales(c))}</div>
      <div class="main">
        <div class="name">${esc(nombreCompleto(c))}</div>
        <div class="sub">${esc(c.telefono || '')}${c.email ? ' · ' + esc(c.email) : ''}</div>
        <div class="row-flex" style="gap:6px;margin-top:4px">
          <span class="badge ${c.plan}">${c.plan}</span>
          <span class="badge">${c.pago === 'tarjeta' ? 'Tarjeta' : 'Domiciliación'}</span>
          ${d ? `<span class="badge accent">${d}</span>` : ''}
          ${esGratis(c, next) ? `<span class="badge ok">Mes gratis ${mesCorto(next)}</span>` : ''}
          ${c.referido?.aplica ? `<span class="badge">Referido por ${esc(nombreReferente(c))}</span>` : ''}
          ${baja ? `<span class="badge danger">Baja ${c.fechaBaja ? fFecha(c.fechaBaja) : ''}</span>` : ''}
          ${c.pago === 'domiciliacion' && !ibanOk(c.iban) ? '<span class="badge warn">IBAN no válido</span>' : ''}
        </div>
      </div>
      <div class="end"><div class="amount num">${eur(cuota(c, next))}</div><div class="small muted">al mes</div></div>
    </button>`;
  }).join('')}</div>`;
}

/* ---------------- Formulario de alta / edición ---------------- */
function nuevoCliente() {
  return {
    id: null, nombre: '', apellidos: '', telefono: '', email: '', fechaAlta: today(), plan: 'DUO',
    matricula: { aplica: num(S.settings.matricula) > 0, importe: num(S.settings.matricula) },
    pago: 'domiciliacion', iban: '', titular: '', mandatoId: '', mandatoFecha: '',
    descuento: { pct: '', tipo: 'ninguno', meses: 3 }, estado: 'activo', fechaBaja: '', notas: ''
  };
}

function openCliente(id) {
  const c = id ? S.clientes.find(x => x.id === id) : nuevoCliente();
  const isNew = !id;
  const ibanP = ibanClean(c.iban).slice(0, 2) || 'ES';
  const ibanR = ibanFmt(ibanClean(c.iban).slice(2));
  const precios = PLANES.map(p => [p, p, eur(precioPlan(p)) + '/mes']);
  const hayRemesas = !isNew && S.remesas.some(r => r.items.some(i => i.clientId === c.id));

  openModal(`
  <form id="fcliente" data-id="${c.id || ''}" novalidate>
    <div class="sheet-head">
      <button type="button" class="btn ghost" data-action="cerrar">Cancelar</button>
      <h2>${isNew ? 'Alta de cliente' : esc(nombreCompleto(c))}</h2>
      <button type="submit" class="btn primary">${isNew ? 'Dar de alta' : 'Guardar'}</button>
    </div>
    <div class="sheet-body">
      <div class="card"><fieldset><legend>Datos personales</legend>
        <div class="grid">
          <label class="field"><span>Nombre *</span><input name="nombre" value="${esc(c.nombre)}" autocomplete="off" autocapitalize="words" enterkeyhint="next" required></label>
          <label class="field"><span>Apellido/s *</span><input name="apellidos" value="${esc(c.apellidos)}" autocomplete="off" autocapitalize="words" enterkeyhint="next" required></label>
        </div>
        <div class="grid">
          <label class="field"><span>Teléfono *</span><input name="telefono" type="tel" inputmode="tel" value="${esc(c.telefono)}" autocomplete="off" placeholder="600 000 000" enterkeyhint="next"></label>
          <label class="field"><span>E-mail</span><input name="email" type="email" inputmode="email" value="${esc(c.email)}" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" placeholder="nombre@correo.com" enterkeyhint="next"></label>
        </div>
      </fieldset></div>

      <div class="card"><fieldset><legend>Plan de afiliación</legend>
        <label class="field"><span>Fecha de alta</span><input name="fechaAlta" type="date" value="${c.fechaAlta}" required></label>
        ${seg('plan', precios, c.plan)}
        <div class="grid" style="align-items:end">
          ${sw('matAplica', c.matricula?.aplica, 'Cobrar matrícula')}
          <label class="field" data-show="mat"><span>Importe matrícula</span>
            <div class="affix"><input name="matImporte" inputmode="decimal" value="${dec(c.matricula?.importe)}" autocomplete="off"><span class="suf">€</span></div>
          </label>
        </div>
      </fieldset></div>

      ${seccionReferido(c, isNew)}

      <div class="card"><fieldset><legend>Descuento</legend>
        ${seg('descTipo', [['ninguno', 'Sin descuento'], ['meses', 'Durante X meses'], ['indefinido', 'Indefinido']], c.descuento?.tipo || 'ninguno')}
        <div class="grid" data-show="desc">
          <label class="field"><span>Porcentaje</span>
            <div class="affix"><input name="descPct" inputmode="decimal" value="${esc(c.descuento?.pct ?? '')}" placeholder="10" autocomplete="off"><span class="suf">%</span></div>
          </label>
          <label class="field" data-show="descMeses"><span>Nº de cuotas mensuales con descuento</span>
            <input name="descMeses" type="text" inputmode="numeric" pattern="[0-9]*" value="${esc(c.descuento?.meses ?? 3)}" autocomplete="off">
          </label>
        </div>
        <div class="hint small muted" data-show="desc">El descuento se aplica también al cobro prorrateado del mes de alta.</div>
      </fieldset></div>

      <div class="card"><fieldset><legend>Método de pago de las cuotas</legend>
        ${seg('pago', [['domiciliacion', 'Domiciliación', 'Remesa SEPA'], ['tarjeta', 'Tarjeta', 'TPV en el centro']], c.pago)}
        <div data-show="dom" class="stack">
          <label class="field"><span>Titular de la cuenta *</span><input name="titular" value="${esc(c.titular)}" autocomplete="off" autocapitalize="words" placeholder="Igual que el cliente si se deja vacío"></label>
          <div class="field"><span>IBAN *</span>
            <div class="iban">
              <input name="ibanPais" value="${esc(ibanP)}" maxlength="2" autocapitalize="characters" autocorrect="off" spellcheck="false" aria-label="País IBAN" autocomplete="off">
              <input name="ibanResto" value="${esc(ibanR)}" inputmode="${ibanP === 'ES' ? 'numeric' : 'text'}" autocapitalize="characters" autocorrect="off" spellcheck="false" placeholder="00 0000 0000 00 0000000000" aria-label="Número IBAN" autocomplete="off">
            </div>
            <div class="hint" id="ibanMsg"></div>
          </div>
          <div class="grid">
            <label class="field"><span>Referencia del mandato</span><input name="mandatoId" value="${esc(c.mandatoId)}" placeholder="Se asigna automáticamente" autocapitalize="characters" autocomplete="off"></label>
            <label class="field"><span>Fecha firma del mandato</span><input name="mandatoFecha" type="date" value="${esc(c.mandatoFecha || c.fechaAlta)}" ${isNew ? 'data-auto="1"' : ''}></label>
          </div>
        </div>
        <div class="hint small muted">El primer cobro (parte proporcional del mes${isNew ? ' + matrícula' : ''}) se cobra siempre por TPV.</div>
      </fieldset></div>

      <div class="card"><fieldset><legend>Resumen de cobros</legend><div id="resumen"></div></fieldset></div>

      ${isNew ? '' : `
      <div class="card"><fieldset><legend>Estado</legend>
        ${seg('estado', [['activo', 'Activo'], ['baja', 'Baja']], c.estado)}
        <label class="field" data-show="baja"><span>Último día de servicio</span><input name="fechaBaja" type="date" value="${esc(c.fechaBaja || today())}"></label>
        <div class="hint small muted" data-show="baja">Se seguirá cobrando la cuota del mes que contiene esta fecha.</div>
      </fieldset></div>`}

      <div class="card"><fieldset><legend>Notas</legend>
        <textarea name="notas" placeholder="Observaciones">${esc(c.notas)}</textarea>
      </fieldset></div>

      ${isNew ? '' : `<button type="button" class="btn danger" data-action="borrar-cliente" data-id="${c.id}" ${hayRemesas ? 'disabled' : ''}>Eliminar cliente</button>
      ${hayRemesas ? '<div class="small muted">No se puede eliminar porque aparece en remesas enviadas. Márcalo como baja.</div>' : ''}`}
    </div>
  </form>`);
  refreshForm();
}

function seccionReferido(c, isNew) {
  const ref = c.referido || {};
  const otros = S.clientes.filter(x => x.id !== c.id).sort(byName);
  const selOtro = ref.aplica && !ref.referenteId && ref.referenteNombre;
  const opts = otros.map(x => `<option value="${x.id}" ${x.id === ref.referenteId ? 'selected' : ''}>${esc(nombreCompleto(x))}${activoHoy(x) ? '' : ' (baja)'}</option>`).join('');
  const est = estadoReferido(c);
  const bloqueado = est === 'aplicado';
  // Lo que este cliente ha conseguido como referente
  const referidos = isNew ? [] : S.clientes.filter(x => x.referido?.aplica && x.referido.referenteId === c.id);
  const txtEst = { espera: 'en curso', listo: 'mes gratis pendiente de aplicar', aplicado: 'mes gratis aplicado', descartado: 'descartado', nocumple: 'se dio de baja antes de 3 meses' };
  const gratis = (c.mesesGratis || []).slice().sort((a, b) => a.mes.localeCompare(b.mes));
  return `<div class="card"><fieldset><legend>Programa de referidos</legend>
    ${bloqueado ? `<div class="banner info" style="margin:0">Referido por <b>${esc(nombreReferente(c))}</b> · mes gratis ${ref.mesAplicado ? 'aplicado en ' + mesNombre(ref.mesAplicado).toLowerCase() : 'entregado'}.</div>
      <input type="hidden" name="refLock" value="1">`
    : `${sw('refAplica', ref.aplica, 'Viene referido por otra persona')}
    <div data-show="ref" class="stack">
      <label class="field"><span>¿Quién lo ha referido?</span>
        <select name="refId"><option value="">— Elige un cliente —</option>${opts}<option value="__otro" ${selOtro ? 'selected' : ''}>Otra persona (no está en la lista)</option></select></label>
      <label class="field" data-show="refOtro"><span>Nombre del referente</span><input name="refNombre" value="${esc(selOtro ? ref.referenteNombre : '')}" autocapitalize="words" autocomplete="off"></label>
      <div class="hint" id="refMsg"></div>
    </div>`}
    ${referidos.length ? `<div class="summary"><div class="small muted" style="margin-bottom:4px">Ha referido a</div>${referidos.map(x => `<div class="line"><span>${esc(nombreCompleto(x))} · alta ${fFecha(x.fechaAlta)}</span><span class="small">${txtEst[estadoReferido(x)]}</span></div>`).join('')}</div>` : ''}
    ${gratis.length ? `<div class="summary"><div class="small muted" style="margin-bottom:4px">Meses gratis ganados</div>${gratis.map(g => `<div class="line"><span>${mesNombre(g.mes)} <span class="small muted">· ${esc(g.motivo || '')}</span></span><button type="button" class="btn sm danger" data-action="gratis-quitar" data-id="${c.id}" data-v="${g.mes}">Quitar</button></div>`).join('')}</div>` : ''}
  </fieldset></div>`;
}

function readForm(f) {
  const fd = new FormData(f);
  const g = k => (fd.get(k) ?? '').toString().trim();
  const pais = ibanClean(g('ibanPais')).slice(0, 2);
  return {
    nombre: g('nombre'), apellidos: g('apellidos'), telefono: g('telefono'), email: g('email'),
    fechaAlta: g('fechaAlta') || today(), plan: g('plan') || 'DUO',
    matricula: { aplica: fd.get('matAplica') === 'on', importe: round2(num(g('matImporte'))) },
    pago: g('pago') || 'domiciliacion',
    iban: ibanClean(pais + g('ibanResto')), titular: g('titular'),
    mandatoId: g('mandatoId').toUpperCase(), mandatoFecha: g('mandatoFecha'),
    descuento: { tipo: g('descTipo') || 'ninguno', pct: g('descPct') === '' ? '' : round2(num(g('descPct'))), meses: parseInt(g('descMeses'), 10) || 0 },
    estado: g('estado') || 'activo', fechaBaja: g('fechaBaja'), notas: g('notas'),
    referido: g('refLock') ? null : {
      aplica: fd.get('refAplica') === 'on',
      referenteId: g('refId') === '__otro' ? '' : g('refId'),
      referenteNombre: g('refId') === '__otro' ? g('refNombre') : ''
    },
    _refOtro: g('refId') === '__otro'
  };
}

function refreshForm() {
  const f = $('#fcliente'); if (!f) return;
  const d = readForm(f);
  const show = (k, on) => $$(`[data-show="${k}"]`, f).forEach(el => el.classList.toggle('hidden', !on));
  show('mat', d.matricula.aplica);
  show('desc', d.descuento.tipo !== 'ninguno');
  show('descMeses', d.descuento.tipo === 'meses');
  show('dom', d.pago === 'domiciliacion');
  show('baja', d.estado === 'baja');
  if (d.referido) {
    show('ref', d.referido.aplica);
    show('refOtro', d._refOtro);
    const nom = d.referido.referenteId ? nombreCompleto(S.clientes.find(x => x.id === d.referido.referenteId)) : d.referido.referenteNombre;
    const rm = $('#refMsg');
    if (rm) rm.textContent = d.referido.aplica && nom
      ? `El ${fFecha(sumarMeses(d.fechaAlta, 3))} (3 meses desde el alta) aparecerá un aviso para dar un mes gratis a ${nom}.` : '';
  }

  // IBAN
  const pais = ibanClean(f.ibanPais.value).slice(0, 2);
  f.ibanResto.setAttribute('inputmode', pais === 'ES' ? 'numeric' : 'text');
  const msg = $('#ibanMsg');
  const raw = ibanClean(f.ibanResto.value);
  f.ibanResto.classList.remove('valid', 'invalid');
  if (!raw) { msg.textContent = pais === 'ES' ? 'IBAN español: 22 dígitos después de "ES".' : ''; msg.className = 'hint'; }
  else if (ibanOk(d.iban)) { f.ibanResto.classList.add('valid'); msg.textContent = '✓ IBAN válido'; msg.className = 'hint'; msg.style.color = 'var(--ok)'; }
  else {
    const falta = pais === 'ES' ? 22 - raw.length : 0;
    msg.style.color = '';
    if (falta > 0) { msg.textContent = `Faltan ${falta} dígitos`; msg.className = 'hint'; }
    else { f.ibanResto.classList.add('invalid'); msg.textContent = 'IBAN no válido: revisa los dígitos'; msg.className = 'err'; }
  }

  // Resumen
  const p = prorrateo(d);
  const mkAlta = mkOf(d.fechaAlta);
  const sig = addM(mkAlta, 1);
  const lines = [
    `<div class="line"><span>Plan ${d.plan} · ${fFecha(d.fechaAlta)} → ${p.dias} de ${p.total} días</span><span class="num">${eur(p.bruto)}</span></div>`,
    p.pct ? `<div class="line neg"><span>Descuento ${p.pct}%</span><span class="num">−${eur(p.desc)}</span></div>` : '',
    p.mat ? `<div class="line"><span>Matrícula</span><span class="num">${eur(p.mat)}</span></div>` : '',
    `<div class="line total"><span>Primer cobro por TPV</span><span class="num">${eur(p.totalCobro)}</span></div>`
  ];
  const meses = [0, 1, 2, 3].map(i => addM(sig, i));
  d.mesesGratis = f.dataset.id ? (S.clientes.find(x => x.id === f.dataset.id)?.mesesGratis || []) : [];
  const cuotas = meses.map(mk => `<div class="line"><span>${mesNombre(mk)}${esGratis(d, mk) ? ' <span class="badge ok">Gratis</span>' : ''}${pctDesc(d, mk) ? ` <span class="badge accent">−${pctDesc(d, mk)}%</span>` : ''}</span><span class="num">${eur(cuota(d, mk))}</span></div>`).join('');
  $('#resumen').innerHTML = `<div class="summary">${lines.join('')}</div>
    <div class="summary" style="margin-top:10px"><div class="small muted" style="margin-bottom:4px">Próximas cuotas (${d.pago === 'tarjeta' ? 'TPV' : 'remesa SEPA'})</div>${cuotas}</div>`;
}

function guardarCliente(f) {
  const id = f.dataset.id || null;
  const d = readForm(f);
  const errs = [];
  if (!d.nombre) errs.push('el nombre');
  if (!d.apellidos) errs.push('los apellidos');
  if (d.telefono.replace(/\D/g, '').length < 9) errs.push('un teléfono válido');
  if (d.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email)) errs.push('un e-mail válido');
  if (d.matricula.aplica && !(d.matricula.importe > 0)) errs.push('el importe de matrícula');
  if (d.descuento.tipo !== 'ninguno') {
    if (!(d.descuento.pct > 0 && d.descuento.pct <= 100)) errs.push('el porcentaje de descuento (1–100)');
    if (d.descuento.tipo === 'meses' && !(d.descuento.meses > 0)) errs.push('el nº de meses de descuento');
  }
  if (d.pago === 'domiciliacion') {
    if (!ibanOk(d.iban)) errs.push('un IBAN válido');
    if (!d.titular) d.titular = `${d.nombre} ${d.apellidos}`.trim();
  }
  if (d.referido && d.referido.aplica && !d.referido.referenteId && !d.referido.referenteNombre) errs.push('quién lo ha referido');
  if (errs.length) { alert('Falta indicar ' + errs.join(', ') + '.'); return; }
  delete d._refOtro; delete d.mesesGratis;
  const prevRef = id ? S.clientes.find(x => x.id === id).referido : null;
  if (!d.referido) delete d.referido; // referido ya aplicado: no se toca
  else if (!d.referido.aplica) d.referido = { aplica: false };
  else d.referido = { ...d.referido, estado: prevRef?.aplica ? (prevRef.estado || 'pendiente') : 'pendiente' };
  if (d.descuento.tipo === 'ninguno') d.descuento.pct = '';
  if (d.estado !== 'baja') d.fechaBaja = '';
  if (!d.mandatoFecha) d.mandatoFecha = d.fechaAlta;
  if (d.mandatoId && S.clientes.some(c => c.id !== id && c.mandatoId === d.mandatoId)) { alert('Esa referencia de mandato ya la usa otro cliente.'); return; }

  let c;
  if (id) {
    c = S.clientes.find(x => x.id === id);
    Object.assign(c, d);
    if (!c.mandatoId) c.mandatoId = `${S.settings.prefijo}-${pad(c.num, 5)}`;
    // Si el cobro de alta sigue pendiente, se recalcula
    const alta = S.tpv.find(t => t.clientId === c.id && t.tipo === 'alta' && t.estado === 'pendiente');
    if (alta) Object.assign(alta, cargoAlta(c));
  } else {
    c = { id: uid(), num: S.seq++, creado: new Date().toISOString(), sepaPrevio: false, ...d };
    if (!c.mandatoId) c.mandatoId = `${S.settings.prefijo}-${pad(c.num, 5)}`;
    S.clientes.push(c);
    S.tpv.push({ id: uid(), clientId: c.id, estado: 'pendiente', creado: today(), ...cargoAlta(c) });
  }
  save(); closeModal(); render();
  if (!id) dialogoCobroAlta(c); else toast('Cliente guardado');
}

function cargoAlta(c) {
  const p = prorrateo(c);
  return {
    tipo: 'alta', mes: mkOf(c.fechaAlta), nombre: nombreCompleto(c), importe: p.totalCobro,
    concepto: `Alta ${c.plan} · ${p.dias}/${p.total} días${p.pct ? ` (−${p.pct}%)` : ''}${p.mat ? ' + matrícula' : ''}`
  };
}

function dialogoCobroAlta(c) {
  const t = S.tpv.find(x => x.clientId === c.id && x.tipo === 'alta');
  const p = prorrateo(c);
  openModal(`
    <div class="sheet-head"><h2>Cliente dado de alta</h2></div>
    <div class="sheet-body">
      <p style="margin:0"><b>${esc(nombreCompleto(c))}</b> · Plan ${c.plan}</p>
      <div class="summary">
        <div class="line"><span>Parte proporcional (${p.dias}/${p.total} días)</span><span class="num">${eur(p.bruto)}</span></div>
        ${p.pct ? `<div class="line neg"><span>Descuento ${p.pct}%</span><span class="num">−${eur(p.desc)}</span></div>` : ''}
        ${p.mat ? `<div class="line"><span>Matrícula</span><span class="num">${eur(p.mat)}</span></div>` : ''}
        <div class="line total"><span>Cobrar ahora por TPV</span><span class="num">${eur(p.totalCobro)}</span></div>
      </div>
      <button class="btn primary" data-action="tpv-cobrar" data-id="${t.id}" data-close="1">Marcar como cobrado por TPV</button>
      <button class="btn" data-action="cerrar">Cobrar más tarde (queda pendiente)</button>
    </div>`, 'narrow');
}

/* =====================================================================
   REMESA SEPA
   ===================================================================== */
function fechaCobroDefecto(mk) {
  const min = new Date(); min.setHours(0, 0, 0, 0); min.setDate(min.getDate() + 2);
  let d = toDate(mk + '-01'); if (d < min) d = min;
  while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() + 1);
  return ymd(d);
}
const remesasDelMes = mk => S.remesas.filter(r => r.mes === mk);
function yaIncluido(clientId, mk) {
  for (const r of remesasDelMes(mk)) if (r.items.some(i => i.clientId === clientId)) return r;
  return null;
}
const elegibles = mk => S.clientes.filter(c => c.pago === 'domiciliacion' && activoEn(c, mk)).sort(byName);

function initRemesa(mk) {
  ui.remesaMes = mk;
  ui.remesaFecha = fechaCobroDefecto(mk);
  const sel = {}, imp = {};
  for (const c of elegibles(mk)) {
    imp[c.id] = cuota(c, mk);
    sel[c.id] = ibanOk(c.iban) && !yaIncluido(c.id, mk) && imp[c.id] > 0;
  }
  ui.rs = { mk, sel, imp };
}

function vRemesa() {
  if (!ui.remesaMes) {
    const cur = mkOf(today());
    initRemesa(remesasDelMes(cur).length || new Date().getDate() >= 20 ? addM(cur, 1) : cur);
  }
  const mk = ui.remesaMes;
  const l = elegibles(mk);
  const a = S.settings.acreedor;
  const okA = acreedorOk();

  const rows = l.map(c => {
    const inc = yaIncluido(c.id, mk);
    const iok = ibanOk(c.iban);
    const d = pctDesc(c, mk);
    const checked = ui.rs.sel[c.id];
    return `<label class="rrow ${checked ? '' : 'off'}">
      <input type="checkbox" class="rs-sel" data-id="${c.id}" ${checked ? 'checked' : ''} ${iok ? '' : 'disabled'}>
      <div class="main">
        <div class="name" style="font-weight:650">${esc(nombreCompleto(c))}</div>
        <div class="small muted">${ibanFmt(c.iban).replace(/^(.{4}).*(.{4})$/, '$1 •••• $2')} · ${esc(c.mandatoId)}</div>
        <div class="row-flex" style="gap:6px;margin-top:4px">
          <span class="badge ${c.plan}">${c.plan} ${eur(precioPlan(c.plan))}</span>
          ${d ? `<span class="badge accent">−${d}%</span>` : ''}
          ${esGratis(c, mk) ? '<span class="badge ok">Mes gratis (referido)</span>' : ''}
          ${!iok ? '<span class="badge danger">IBAN no válido</span>' : ''}
          ${inc ? `<span class="badge warn">Ya en remesa del ${fFecha(inc.creado.slice(0, 10))}</span>` : ''}
          ${c.estado === 'baja' ? `<span class="badge danger">Baja ${fFecha(c.fechaBaja)}</span>` : ''}
        </div>
      </div>
      <div class="affix"><input class="rs-imp amt" data-id="${c.id}" inputmode="decimal" value="${dec(ui.rs.imp[c.id])}" autocomplete="off" aria-label="Importe"><span class="suf">€</span></div>
    </label>`;
  }).join('');

  const hist = S.remesas.slice(0, 24).map(r => `
    <div class="item">
      <div class="main">
        <div class="name">${mesNombre(r.mes)} <span class="small muted">· cargo ${fFecha(r.fecha)}</span></div>
        <div class="sub">${r.items.length} recibos · generada ${new Date(r.creado).toLocaleString('es-ES', { dateStyle: 'short', timeStyle: 'short' })}${r.items.some(i => i.devuelto) ? ` · <b style="color:var(--danger)">${r.items.filter(i => i.devuelto).length} devueltos</b>` : ''}</div>
      </div>
      <div class="end row-flex" style="gap:8px">
        <b class="num" style="margin-right:6px">${eur(r.total)}</b>
        <button class="btn sm" data-action="remesa-detalle" data-id="${r.id}">Detalle</button>
        <button class="btn sm" data-action="remesa-xml" data-id="${r.id}">XML</button>
      </div>
    </div>`).join('');

  return `
  ${okA ? '' : `<div class="banner warn">Antes de generar remesas completa los datos del acreedor SEPA (nombre, IBAN y Identificador de acreedor).<button class="btn sm" data-action="tab" data-v="ajustes">Ir a Ajustes</button></div>`}
  <div class="card stack">
    <div class="row-flex" style="justify-content:space-between">
      <div><h2>Remesa de domiciliaciones</h2><div class="small muted">Cuotas del mes seleccionado para clientes con pago domiciliado</div></div>
      ${monthPick('remesaMes', mk)}
    </div>
    <div class="grid">
      <label class="field"><span>Fecha de cargo en cuenta</span><input type="date" id="rs-fecha" value="${ui.remesaFecha}" min="${today()}"></label>
      <div class="field"><span>Acreedor</span><div style="min-height:52px;display:flex;align-items:center" class="small">${okA ? `${esc(a.nombre)}<br>${ibanFmt(a.iban)}` : '<span class="muted">Sin configurar</span>'}</div></div>
    </div>
  </div>

  <div class="section-title"><h2>${l.length} cliente${l.length === 1 ? '' : 's'} domiciliado${l.length === 1 ? '' : 's'}</h2>
    ${l.length ? `<button class="btn sm" data-action="rs-todos" data-v="1">Todos</button><button class="btn sm" data-action="rs-todos" data-v="0">Ninguno</button>` : ''}
  </div>
  <div class="list">${rows || '<div class="empty">No hay clientes domiciliados con cuota en este mes.<br><span class="small">Los clientes dados de alta este mes pagan el prorrateo por TPV y entran en la remesa del mes siguiente.</span></div>'}</div>

  <div class="sticky-foot">
    <div class="tot" id="rs-tot"></div>
    <button class="btn primary" data-action="generar-remesa" ${okA ? '' : 'disabled'}>Generar XML SEPA</button>
  </div>

  <div class="section-title"><h2>Remesas generadas</h2></div>
  <div class="list">${hist || '<div class="empty">Aún no se ha generado ninguna remesa.</div>'}</div>`;
}

function actualizarTotalRemesa() {
  const el = $('#rs-tot'); if (!el) return;
  const ids = Object.keys(ui.rs.sel).filter(id => ui.rs.sel[id]);
  const tot = round2(ids.reduce((s, id) => s + num(ui.rs.imp[id]), 0));
  el.innerHTML = `${ids.length} recibo${ids.length === 1 ? '' : 's'} seleccionado${ids.length === 1 ? '' : 's'}<b class="num">${eur(tot)}</b>`;
  const b = $('[data-action="generar-remesa"]'); if (b) b.disabled = !ids.length || !acreedorOk();
}

function generarRemesa() {
  const mk = ui.remesaMes;
  const fecha = $('#rs-fecha').value || ui.remesaFecha;
  if (!acreedorOk()) { alert('Completa los datos del acreedor en Ajustes.'); return; }
  if (fecha < today()) { alert('La fecha de cargo no puede ser anterior a hoy.'); return; }
  const ids = Object.keys(ui.rs.sel).filter(id => ui.rs.sel[id]);
  if (!ids.length) return;
  const repetidos = ids.filter(id => yaIncluido(id, mk));
  if (repetidos.length && !confirm(`${repetidos.length} cliente(s) ya estaban en otra remesa de ${mesNombre(mk)}. ¿Incluirlos de nuevo?`)) return;

  const now = new Date();
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const msgId = `${sepaId(S.settings.prefijo)}-${stamp}`.slice(0, 35);
  const items = [];
  for (const id of ids) {
    const c = S.clientes.find(x => x.id === id);
    const importe = round2(num(ui.rs.imp[id]));
    if (!(importe > 0)) { alert(`El importe de ${nombreCompleto(c)} no es válido.`); return; }
    const pct = pctDesc(c, mk);
    items.push({
      clientId: c.id, nombre: c.titular || nombreCompleto(c), cliente: nombreCompleto(c), iban: ibanClean(c.iban),
      mandatoId: c.mandatoId, mandatoFecha: c.mandatoFecha || c.fechaAlta, importe, plan: c.plan,
      seq: S.settings.secuencia === 'AUTO' && !c.sepaPrevio ? 'FRST' : 'RCUR',
      e2e: `${mk.replace('-', '')}-${c.mandatoId}`.slice(0, 35),
      concepto: `fit20 Plaza Molina - Cuota ${c.plan} ${mesNombre(mk)}${pct ? ` (dto. ${pct} por ciento)` : ''}`
    });
  }
  const r = {
    id: uid(), msgId, creado: now.toISOString(), mes: mk, fecha, items,
    total: round2(items.reduce((s, i) => s + i.importe, 0)),
    acreedor: { ...S.settings.acreedor }
  };
  S.remesas.unshift(r);
  items.forEach(i => { const c = S.clientes.find(x => x.id === i.clientId); if (c) c.sepaPrevio = true; });
  save();
  initRemesa(mk);
  render();
  descargarRemesa(r);
}

/* ---- XML pain.008.001.02 (SEPA Core Direct Debit) ---- */
function sepaTxt(s, max) {
  return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9/\-?:().,'+ ]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max).trim();
}
function sepaId(s) {
  const t = sepaTxt(s, 35).replace(/ /g, '').replace(/\/{2,}/g, '/').replace(/^\/+|\/+$/g, '');
  return t || 'NOTPROVIDED';
}
function buildXML(r) {
  const a = r.acreedor;
  const x = esc;
  const amt = v => Number(v).toFixed(2);
  const sum = arr => round2(arr.reduce((s, i) => s + i.importe, 0));
  const cid = ibanClean(a.cid);
  const creDt = r.creado.slice(0, 19);
  const grupos = {};
  r.items.forEach(i => (grupos[i.seq] = grupos[i.seq] || []).push(i));

  const tx = i => `
      <DrctDbtTxInf>
        <PmtId><EndToEndId>${x(sepaId(i.e2e))}</EndToEndId></PmtId>
        <InstdAmt Ccy="EUR">${amt(i.importe)}</InstdAmt>
        <DrctDbtTx><MndtRltdInf><MndtId>${x(sepaId(i.mandatoId))}</MndtId><DtOfSgntr>${i.mandatoFecha}</DtOfSgntr></MndtRltdInf></DrctDbtTx>
        <DbtrAgt><FinInstnId><Othr><Id>NOTPROVIDED</Id></Othr></FinInstnId></DbtrAgt>
        <Dbtr><Nm>${x(sepaTxt(i.nombre, 70))}</Nm></Dbtr>
        <DbtrAcct><Id><IBAN>${i.iban}</IBAN></Id></DbtrAcct>
        <RmtInf><Ustrd>${x(sepaTxt(i.concepto, 140))}</Ustrd></RmtInf>
      </DrctDbtTxInf>`;

  const pmt = Object.entries(grupos).map(([seq, its]) => `
    <PmtInf>
      <PmtInfId>${x(sepaId(`${r.msgId}-${seq}`))}</PmtInfId>
      <PmtMtd>DD</PmtMtd>
      <BtchBookg>true</BtchBookg>
      <NbOfTxs>${its.length}</NbOfTxs>
      <CtrlSum>${amt(sum(its))}</CtrlSum>
      <PmtTpInf><SvcLvl><Cd>SEPA</Cd></SvcLvl><LclInstrm><Cd>CORE</Cd></LclInstrm><SeqTp>${seq}</SeqTp></PmtTpInf>
      <ReqdColltnDt>${r.fecha}</ReqdColltnDt>
      <Cdtr><Nm>${x(sepaTxt(a.nombre, 70))}</Nm></Cdtr>
      <CdtrAcct><Id><IBAN>${ibanClean(a.iban)}</IBAN></Id></CdtrAcct>
      <CdtrAgt><FinInstnId>${a.bic ? `<BIC>${ibanClean(a.bic)}</BIC>` : '<Othr><Id>NOTPROVIDED</Id></Othr>'}</FinInstnId></CdtrAgt>
      <ChrgBr>SLEV</ChrgBr>
      <CdtrSchmeId><Id><PrvtId><Othr><Id>${cid}</Id><SchmeNm><Prtry>SEPA</Prtry></SchmeNm></Othr></PrvtId></Id></CdtrSchmeId>${its.map(tx).join('')}
    </PmtInf>`).join('');

  return `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:pain.008.001.02" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <CstmrDrctDbtInitn>
    <GrpHdr>
      <MsgId>${x(sepaId(r.msgId))}</MsgId>
      <CreDtTm>${creDt}</CreDtTm>
      <NbOfTxs>${r.items.length}</NbOfTxs>
      <CtrlSum>${amt(r.total)}</CtrlSum>
      <InitgPty><Nm>${x(sepaTxt(a.nombre, 70))}</Nm><Id><OrgId><Othr><Id>${cid}</Id></Othr></OrgId></Id></InitgPty>
    </GrpHdr>${pmt}
  </CstmrDrctDbtInitn>
</Document>
`;
}
function descargarRemesa(r) {
  entregarArchivo(`remesa-SEPA-${r.mes}-${r.fecha}.xml`, buildXML(r), 'application/xml');
}

function remesaDetalle(id) {
  const r = S.remesas.find(x => x.id === id);
  openModal(`
    <div class="sheet-head">
      <button class="btn ghost" data-action="cerrar">Cerrar</button>
      <h2>Remesa ${mesNombre(r.mes)}</h2>
      <button class="btn primary" data-action="remesa-xml" data-id="${r.id}">XML</button>
    </div>
    <div class="sheet-body">
      <div class="summary">
        <div class="line"><span>Fecha de cargo</span><span>${fFecha(r.fecha)}</span></div>
        <div class="line"><span>Identificador</span><span class="small">${esc(r.msgId)}</span></div>
        <div class="line total"><span>${r.items.length} recibos</span><span class="num">${eur(r.total)}</span></div>
      </div>
      <div class="small muted">Si el banco devuelve algún recibo, márcalo como devuelto: se creará un cobro pendiente en TPV.</div>
      <div class="list">${r.items.map((i, k) => `
        <div class="item">
          <div class="main"><div class="name">${esc(i.cliente || i.nombre)}</div><div class="sub">${esc(i.mandatoId)} · ${i.seq} · ${ibanFmt(i.iban)}</div></div>
          <div class="end row-flex" style="gap:10px"><b class="num">${eur(i.importe)}</b>
            <button class="btn sm ${i.devuelto ? 'danger' : ''}" data-action="devuelto" data-id="${r.id}" data-k="${k}">${i.devuelto ? 'Devuelto ✕' : 'Marcar devuelto'}</button>
          </div>
        </div>`).join('')}</div>
      <button class="btn danger" data-action="remesa-borrar" data-id="${r.id}">Eliminar remesa (no enviada al banco)</button>
    </div>`);
}

function toggleDevuelto(rid, k) {
  const r = S.remesas.find(x => x.id === rid); const i = r.items[k];
  const ref = `${rid}:${k}`;
  if (!i.devuelto) {
    i.devuelto = true;
    S.tpv.push({ id: uid(), clientId: i.clientId, nombre: i.cliente || i.nombre, tipo: 'devolucion', mes: r.mes, importe: i.importe, estado: 'pendiente', creado: today(), ref, concepto: `Recibo devuelto · ${mesNombre(r.mes)}` });
    toast('Recibo marcado como devuelto · cobro pendiente creado en TPV');
  } else {
    const t = S.tpv.find(t => t.ref === ref);
    if (t && t.estado === 'cobrado' && !confirm('El recibo devuelto ya se cobró por TPV. ¿Quitar la marca de devuelto y eliminar ese cobro?')) return;
    i.devuelto = false;
    S.tpv = S.tpv.filter(t => t.ref !== ref);
  }
  save(); remesaDetalle(rid); render();
}

/* ---------------- Aplicar mes gratis por referido ---------------- */
function yaCobrado(r, mk) {
  if (r.pago === 'domiciliacion') return !!yaIncluido(r.id, mk);
  return S.tpv.some(t => t.clientId === r.id && t.tipo === 'cuota' && t.mes === mk && t.estado === 'cobrado');
}
function dialogoReferido(id) {
  const c = S.clientes.find(x => x.id === id);
  const r = referenteDe(c);
  if (!r) {
    openModal(`
      <div class="sheet-head"><button class="btn ghost" data-action="cerrar">Cancelar</button><h2>Mes gratis</h2><span style="min-width:104px"></span></div>
      <div class="sheet-body">
        <p style="margin:0"><b>${esc(nombreReferente(c))}</b> no está registrado como cliente, así que no hay cuota que descontar automáticamente.</p>
        <p class="muted" style="margin:0">Marca el mes gratis como entregado cuando se lo hayas comunicado o compensado.</p>
        <button class="btn primary" data-action="ref-confirmar" data-id="${c.id}">Marcar como entregado</button>
      </div>`, 'narrow');
    return;
  }
  const base = mkOf(today());
  const meses = [0, 1, 2, 3, 4, 5].map(i => addM(base, i)).filter(mk => activoEn(r, mk) || mk === base);
  const libre = meses.find(mk => mk > base && activoEn(r, mk) && !esGratis(r, mk) && !yaCobrado(r, mk)) || meses.find(mk => !esGratis(r, mk)) || meses[0];
  const opts = meses.map(mk => {
    const sub = esGratis(r, mk) ? 'ya es gratis' : yaCobrado(r, mk) ? 'ya cobrado' : !activoEn(r, mk) ? 'sin cuota' : eur(cuota(r, mk));
    return [mk, cap(mesCorto(mk).replace('.', '')), sub];
  });
  openModal(`
    <div class="sheet-head"><button class="btn ghost" data-action="cerrar">Cancelar</button><h2>Mes gratis</h2><span style="min-width:104px"></span></div>
    <div class="sheet-body">
      <p style="margin:0"><b>${esc(nombreCompleto(r))}</b> (${r.plan}, ${r.pago === 'tarjeta' ? 'tarjeta' : 'domiciliación'}) ha ganado un mes gratis porque <b>${esc(nombreCompleto(c))}</b> ha cumplido 3 meses como cliente.</p>
      <div class="field"><span>¿Qué cuota no se le cobra?</span><div id="ref-mes">${seg('refMes', opts, libre)}</div></div>
      <div class="hint small muted">Esa cuota pasará a 0 €: no entrará en la remesa SEPA ni en las cuotas de TPV de ese mes.</div>
      <button class="btn primary" data-action="ref-confirmar" data-id="${c.id}">Aplicar mes gratis</button>
    </div>`, 'narrow');
}
function confirmarReferido(id) {
  const c = S.clientes.find(x => x.id === id);
  const r = referenteDe(c);
  if (r) {
    const mk = ($('#ref-mes input:checked') || {}).value;
    if (!mk) return;
    if (esGratis(r, mk)) { alert('Ese mes ya es gratis para este cliente. Elige otro.'); return; }
    if (yaCobrado(r, mk) && !confirm(`La cuota de ${mesNombre(mk).toLowerCase()} de ${nombreCompleto(r)} ya está cobrada o incluida en una remesa. ¿Aplicarlo igualmente? (tendrás que devolverle el importe)`)) return;
    r.mesesGratis = [...(r.mesesGratis || []), { mes: mk, refId: c.id, motivo: `Referido: ${nombreCompleto(c)}`, fecha: today() }];
    S.tpv = S.tpv.filter(t => !(t.clientId === r.id && t.tipo === 'cuota' && t.mes === mk && t.estado === 'pendiente'));
    c.referido.mesAplicado = mk;
    if (ui.rs && ui.rs.mk === mk) initRemesa(mk);
    toast(`Mes gratis aplicado a ${nombreCompleto(r)} en ${mesNombre(mk).toLowerCase()}`);
  } else toast('Mes gratis marcado como entregado');
  c.referido.estado = 'aplicado';
  c.referido.fechaAplicado = today();
  save(); closeModal(); render();
}

/* =====================================================================
   COBROS TPV
   ===================================================================== */
const tipoTPV = { alta: 'Alta', cuota: 'Cuota', devolucion: 'Devolución', otro: 'Otro' };

function tarjetaSinCuota(mk) {
  return S.clientes.filter(c => c.pago === 'tarjeta' && activoEn(c, mk) && cuota(c, mk) > 0 && !S.tpv.some(t => t.clientId === c.id && t.tipo === 'cuota' && t.mes === mk));
}

function vTPV() {
  const mk = ui.tpvMes;
  const pend = S.tpv.filter(t => t.estado === 'pendiente');
  const cobradosMes = S.tpv.filter(t => t.estado === 'cobrado' && mkOf(t.fechaCobro) === mk);
  const totalPend = round2(pend.reduce((s, t) => s + t.importe, 0));
  const totalCob = round2(cobradosMes.reduce((s, t) => s + t.importe, 0));
  const faltan = tarjetaSinCuota(mk);

  let lista;
  if (ui.tpvFiltro === 'pendientes') lista = pend.slice().sort((a, b) => (a.mes + a.creado).localeCompare(b.mes + b.creado));
  else lista = S.tpv.filter(t => t.estado === 'cobrado' ? mkOf(t.fechaCobro) === mk : t.mes === mk)
    .sort((a, b) => (b.fechaCobro || '9').localeCompare(a.fechaCobro || '9'));

  const rows = lista.map(t => `
    <div class="item">
      <div class="main">
        <div class="name">${esc(t.nombre || 'Sin cliente')}</div>
        <div class="sub">${esc(t.concepto)}</div>
        <div class="row-flex" style="gap:6px;margin-top:4px">
          <span class="badge">${tipoTPV[t.tipo] || t.tipo}</span>
          <span class="badge">${mesNombre(t.mes)}</span>
          ${t.estado === 'cobrado' ? `<span class="badge ok">Cobrado ${fFecha(t.fechaCobro)}</span>` : '<span class="badge warn">Pendiente</span>'}
        </div>
      </div>
      <div class="end row-flex" style="gap:8px">
        <b class="num amount" style="margin-right:4px">${eur(t.importe)}</b>
        ${t.estado === 'pendiente'
          ? `<button class="btn sm primary" data-action="tpv-cobrar" data-id="${t.id}">Cobrar</button>
             <button class="btn sm danger" data-action="tpv-borrar" data-id="${t.id}" aria-label="Eliminar">✕</button>`
          : `<button class="btn sm" data-action="tpv-deshacer" data-id="${t.id}">Deshacer</button>`}
      </div>
    </div>`).join('');

  const chip = (v, l) => `<button class="chip ${ui.tpvFiltro === v ? 'on' : ''}" data-action="tpv-filtro" data-v="${v}">${l}</button>`;
  return `
  <section class="stats">
    <div class="stat"><div class="k">Pendiente de cobro</div><div class="v num">${eur(totalPend)}</div><div class="s">${pend.length} cobro${pend.length === 1 ? '' : 's'}</div></div>
    <div class="stat"><div class="k">Cobrado TPV · ${mesNombre(mk)}</div><div class="v num">${eur(totalCob)}</div><div class="s">${cobradosMes.length} operaciones</div></div>
  </section>
  <div class="card stack">
    <div class="row-flex" style="justify-content:space-between">
      <div><h2>Cuotas con tarjeta</h2><div class="small muted">Genera los cobros pendientes de los clientes que pagan en el centro</div></div>
      ${monthPick('tpvMes', mk)}
    </div>
    <div class="row-flex">
      <button class="btn primary" data-action="tpv-generar" ${faltan.length ? '' : 'disabled'}>Generar ${faltan.length} cuota${faltan.length === 1 ? '' : 's'} de ${mesNombre(mk).toLowerCase()}</button>
      <button class="btn" data-action="tpv-manual">+ Cobro manual</button>
    </div>
  </div>
  <div class="section-title"><h2>Movimientos</h2><div class="chips">${chip('pendientes', 'Pendientes')}${chip('mes', mesNombre(mk))}</div></div>
  <div class="list">${rows || `<div class="empty">${ui.tpvFiltro === 'pendientes' ? 'No hay cobros pendientes.' : 'No hay movimientos en este mes.'}</div>`}</div>`;
}

function tpvManual() {
  const opts = S.clientes.slice().sort(byName).map(c => `<option value="${c.id}">${esc(nombreCompleto(c))}</option>`).join('');
  openModal(`
  <form id="ftpv" novalidate>
    <div class="sheet-head">
      <button type="button" class="btn ghost" data-action="cerrar">Cancelar</button>
      <h2>Cobro manual</h2>
      <button type="submit" class="btn primary">Guardar</button>
    </div>
    <div class="sheet-body">
      <label class="field"><span>Cliente</span><select name="cliente"><option value="">— Sin cliente —</option>${opts}</select></label>
      <label class="field"><span>Concepto</span><input name="concepto" placeholder="p. ej. Cuota, producto…" autocomplete="off"></label>
      <div class="grid">
        <label class="field"><span>Importe</span><div class="affix"><input name="importe" inputmode="decimal" autocomplete="off" placeholder="0,00"><span class="suf">€</span></div></label>
        <label class="field"><span>Fecha</span><input name="fecha" type="date" value="${today()}"></label>
      </div>
      ${sw('cobrado', true, 'Ya cobrado por TPV')}
    </div>
  </form>`, 'narrow');
}
function guardarTpvManual(f) {
  const fd = new FormData(f);
  const importe = round2(num(fd.get('importe')));
  if (!(importe > 0)) { alert('Indica un importe válido.'); return; }
  const c = S.clientes.find(x => x.id === fd.get('cliente'));
  const fecha = fd.get('fecha') || today();
  const cobrado = fd.get('cobrado') === 'on';
  S.tpv.push({
    id: uid(), clientId: c?.id || null, nombre: c ? nombreCompleto(c) : '', tipo: 'otro', mes: mkOf(fecha), importe,
    concepto: (fd.get('concepto') || '').toString().trim() || 'Cobro manual', creado: today(),
    estado: cobrado ? 'cobrado' : 'pendiente', fechaCobro: cobrado ? fecha : null
  });
  save(); closeModal(); render(); toast('Cobro registrado');
}

/* =====================================================================
   AJUSTES
   ===================================================================== */
function vAjustes() {
  const s = S.settings, a = s.acreedor;
  const v = (ok, val) => val ? (ok ? 'valid' : 'invalid') : '';
  return `
  <div class="stack">
    <div class="card"><fieldset><legend>Precios de los planes (mensual)</legend>
      <div class="grid">
        ${PLANES.map(p => `<label class="field"><span>${p}</span><div class="affix"><input data-set="precios.${p}" data-type="num" inputmode="decimal" value="${dec(s.precios[p])}"><span class="suf">€</span></div></label>`).join('')}
      </div>
      <div class="grid">
        <label class="field"><span>Matrícula por defecto</span><div class="affix"><input data-set="matricula" data-type="num" inputmode="decimal" value="${dec(s.matricula)}"><span class="suf">€</span></div>
          <span class="hint">Pon 0 para que por defecto no se cobre. En cada alta se puede activar o cambiar.</span></label>
      </div>
    </fieldset></div>

    <div class="card"><fieldset><legend>Acreedor SEPA (datos del centro)</legend>
      <div class="grid">
        <label class="field"><span>Nombre / Razón social *</span><input data-set="acreedor.nombre" value="${esc(a.nombre)}" autocapitalize="characters" autocomplete="off"></label>
        <label class="field"><span>Identificador de acreedor (CID) *</span><input data-set="acreedor.cid" data-check="cid" class="${v(cidOk(a.cid), a.cid)}" value="${esc(a.cid)}" placeholder="ES00000B12345678" autocapitalize="characters" autocorrect="off" spellcheck="false" autocomplete="off">
          <span class="hint">Lo facilita el banco: ES + 2 dígitos + sufijo (normalmente 000) + NIF/CIF.</span></label>
      </div>
      <div class="grid">
        <label class="field"><span>IBAN de abono *</span><input data-set="acreedor.iban" data-check="iban" class="${v(ibanOk(a.iban), a.iban)}" value="${esc(ibanFmt(a.iban))}" placeholder="ES00 0000 0000 0000 0000 0000" autocapitalize="characters" autocorrect="off" spellcheck="false" autocomplete="off"></label>
        <label class="field"><span>BIC (opcional)</span><input data-set="acreedor.bic" data-check="bic" class="${v(bicOk(a.bic), a.bic)}" value="${esc(a.bic)}" placeholder="CAIXESBBXXX" autocapitalize="characters" autocorrect="off" spellcheck="false" autocomplete="off"></label>
      </div>
    </fieldset></div>

    <div class="card"><fieldset><legend>Mandatos y secuencia</legend>
      <div class="grid">
        <label class="field"><span>Prefijo de referencia de mandato</span><input data-set="prefijo" value="${esc(s.prefijo)}" autocapitalize="characters" autocomplete="off">
          <span class="hint">Las nuevas altas tendrán referencias tipo ${esc(s.prefijo)}-00001.</span></label>
      </div>
      <div class="field"><span>Tipo de secuencia SEPA</span>
        <div class="seg" id="seq-seg">
          <label><input type="radio" name="secuencia" value="RCUR" ${s.secuencia === 'RCUR' ? 'checked' : ''}><span>Siempre RCUR<small>Recomendado</small></span></label>
          <label><input type="radio" name="secuencia" value="AUTO" ${s.secuencia === 'AUTO' ? 'checked' : ''}><span>FRST en el primer cobro<small>Si tu banco lo exige</small></span></label>
        </div>
      </div>
    </fieldset></div>

    <div class="card"><fieldset><legend>Copia de seguridad</legend>
      <div class="small muted">Los datos se guardan solo en este dispositivo. Haz copias periódicas (guárdalas en Archivos/iCloud) para no perderlos. ${S.ultimaCopia ? 'Última copia: ' + new Date(S.ultimaCopia).toLocaleString('es-ES', { dateStyle: 'medium', timeStyle: 'short' }) + '.' : 'Aún no se ha hecho ninguna copia.'}</div>
      <div class="row-flex">
        <button class="btn primary" data-action="exportar">Exportar copia (.json)</button>
        <button class="btn" data-action="importar">Restaurar copia</button>
        <button class="btn" data-action="csv">Exportar clientes (.csv)</button>
      </div>
      <div class="small muted">${S.clientes.length} clientes · ${S.tpv.length} cobros TPV · ${S.remesas.length} remesas</div>
    </fieldset></div>
  </div>`;
}

function setSetting(path, val) {
  const ks = path.split('.'); let o = S.settings;
  while (ks.length > 1) o = o[ks.shift()];
  o[ks[0]] = val;
  save();
}

/* ---------------- Archivos ---------------- */
async function entregarArchivo(nombre, contenido, tipo) {
  const blob = new Blob([contenido], { type: tipo });
  const tactil = matchMedia('(pointer: coarse)').matches;
  if (tactil && navigator.canShare) {
    try {
      const file = new File([blob], nombre, { type: tipo });
      if (navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: nombre }); return true; }
    } catch (e) { if (e.name === 'AbortError') return false; }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = nombre;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return true;
}
async function exportar() {
  const ok = await entregarArchivo(`fit20-plaza-molina-copia-${today()}.json`, JSON.stringify(S, null, 2), 'application/json');
  if (ok !== false) { S.ultimaCopia = new Date().toISOString(); save(); render(); toast('Copia de seguridad exportada'); }
}
function exportarCSV() {
  const cols = ['Nº', 'Nombre', 'Apellidos', 'Teléfono', 'Email', 'Fecha alta', 'Plan', 'Cuota base', 'Método pago', 'Titular', 'IBAN', 'Mandato', 'Descuento %', 'Tipo descuento', 'Meses descuento', 'Estado', 'Fecha baja', 'Referido por', 'Meses gratis', 'Notas'];
  const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = S.clientes.slice().sort(byName).map(c => [c.num, c.nombre, c.apellidos, c.telefono, c.email, c.fechaAlta, c.plan, dec(precioPlan(c.plan)),
    c.pago, c.titular, ibanFmt(c.iban), c.mandatoId, c.descuento?.pct, c.descuento?.tipo, c.descuento?.tipo === 'meses' ? c.descuento.meses : '', c.estado, c.fechaBaja, c.referido?.aplica ? nombreReferente(c) : '', (c.mesesGratis || []).map(g => g.mes).join(' '), c.notas].map(q).join(';'));
  entregarArchivo(`clientes-fit20-${today()}.csv`, '﻿' + [cols.map(q).join(';'), ...rows].join('\r\n'), 'text/csv');
}
function importar(file) {
  const r = new FileReader();
  r.onload = () => {
    try {
      const d = JSON.parse(r.result);
      if (!d || !Array.isArray(d.clientes)) throw new Error('El archivo no es una copia válida');
      if (!confirm(`Se sustituirán los datos actuales por la copia (${d.clientes.length} clientes). ¿Continuar?`)) return;
      S = merge(d); save(); ui.remesaMes = null; render(); toast('Copia restaurada');
    } catch (e) { alert('No se pudo restaurar: ' + e.message); }
  };
  r.readAsText(file);
}

/* =====================================================================
   EVENTOS
   ===================================================================== */
document.addEventListener('click', e => {
  const el = e.target.closest('[data-action]'); if (!el) return;
  const a = el.dataset.action, id = el.dataset.id;
  if (a === 'bg-close') { if (e.target === el) closeModal(); return; }
  switch (a) {
    case 'tab': ui.view = el.dataset.v; closeModal(); render(); scrollTo(0, 0); break;
    case 'nuevo': openCliente(); break;
    case 'editar': openCliente(id); break;
    case 'cerrar': closeModal(); break;
    case 'filtro': ui[el.dataset.k] = el.dataset.v; render(); break;
    case 'mes': {
      const k = el.dataset.k, nmk = addM(ui[k], Number(el.dataset.d));
      if (k === 'remesaMes') initRemesa(nmk); else ui[k] = nmk;
      render(); break;
    }
    case 'borrar-cliente': {
      const c = S.clientes.find(x => x.id === id);
      if (!confirm(`¿Eliminar definitivamente a ${nombreCompleto(c)}? Se borrarán también sus cobros TPV pendientes.`)) return;
      S.clientes = S.clientes.filter(x => x.id !== id);
      S.tpv = S.tpv.filter(t => !(t.clientId === id && t.estado === 'pendiente'));
      save(); closeModal(); render(); toast('Cliente eliminado'); break;
    }
    case 'rs-todos':
      for (const c of elegibles(ui.remesaMes)) if (ibanOk(c.iban)) ui.rs.sel[c.id] = el.dataset.v === '1';
      render(); break;
    case 'generar-remesa': generarRemesa(); break;
    case 'remesa-xml': descargarRemesa(S.remesas.find(r => r.id === id)); break;
    case 'remesa-detalle': remesaDetalle(id); break;
    case 'remesa-borrar': {
      if (!confirm('¿Eliminar esta remesa del historial? Hazlo solo si NO se ha enviado al banco.')) return;
      S.remesas = S.remesas.filter(r => r.id !== id);
      S.tpv = S.tpv.filter(t => !(t.ref && t.ref.startsWith(id + ':') && t.estado === 'pendiente'));
      save(); closeModal(); initRemesa(ui.remesaMes); render(); break;
    }
    case 'devuelto': toggleDevuelto(id, Number(el.dataset.k)); break;
    case 'tpv-filtro': ui.tpvFiltro = el.dataset.v; render(); break;
    case 'tpv-cobrar': {
      const t = S.tpv.find(x => x.id === id); t.estado = 'cobrado'; t.fechaCobro = today();
      save(); if (el.dataset.close) closeModal(); render(); toast(`Cobrado ${eur(t.importe)}`); break;
    }
    case 'tpv-deshacer': { const t = S.tpv.find(x => x.id === id); t.estado = 'pendiente'; t.fechaCobro = null; save(); render(); break; }
    case 'tpv-borrar': {
      const t = S.tpv.find(x => x.id === id);
      if (!confirm(`¿Eliminar el cobro pendiente "${t.concepto}" de ${eur(t.importe)}?`)) return;
      S.tpv = S.tpv.filter(x => x.id !== id); save(); render(); break;
    }
    case 'tpv-generar': {
      const mk = ui.tpvMes; const l = tarjetaSinCuota(mk);
      l.forEach(c => S.tpv.push({ id: uid(), clientId: c.id, nombre: nombreCompleto(c), tipo: 'cuota', mes: mk, importe: cuota(c, mk), estado: 'pendiente', creado: today(), concepto: `Cuota ${c.plan} ${mesNombre(mk)}${pctDesc(c, mk) ? ` (−${pctDesc(c, mk)}%)` : ''}` }));
      save(); ui.tpvFiltro = 'pendientes'; render(); toast(l.length === 1 ? '1 cuota añadida como pendiente' : `${l.length} cuotas añadidas como pendientes`); break;
    }
    case 'tpv-manual': tpvManual(); break;
    case 'ref-aplicar': dialogoReferido(id); break;
    case 'ref-confirmar': confirmarReferido(id); break;
    case 'ref-descartar': {
      const c = S.clientes.find(x => x.id === id);
      if (!confirm(`¿Descartar el mes gratis de ${nombreReferente(c)} por el referido ${nombreCompleto(c)}?`)) return;
      c.referido.estado = 'descartado'; save(); render(); break;
    }
    case 'gratis-quitar': {
      const r = S.clientes.find(x => x.id === id); const mes = el.dataset.v;
      const g = (r.mesesGratis || []).find(x => x.mes === mes);
      if (!confirm(`¿Quitar el mes gratis de ${mesNombre(mes).toLowerCase()}? El aviso del referido volverá a aparecer.`)) return;
      r.mesesGratis = r.mesesGratis.filter(x => x.mes !== mes);
      const c = g && S.clientes.find(x => x.id === g.refId);
      if (c && c.referido) { c.referido.estado = 'pendiente'; delete c.referido.mesAplicado; }
      if (ui.rs && ui.rs.mk === mes) initRemesa(mes);
      save(); openCliente(id); render(); break;
    }
    case 'exportar': exportar(); break;
    case 'importar': $('#import-file').click(); break;
    case 'csv': exportarCSV(); break;
  }
});

document.addEventListener('submit', e => {
  e.preventDefault();
  if (e.target.id === 'fcliente') guardarCliente(e.target);
  if (e.target.id === 'ftpv') guardarTpvManual(e.target);
});

document.addEventListener('input', e => {
  const t = e.target;
  if (t.id === 'q') { ui.q = t.value; $('#lista').innerHTML = listaClientes(); return; }
  if (t.closest('#fcliente')) {
    if (t.name === 'fechaAlta' && t.form.mandatoFecha.dataset.auto) t.form.mandatoFecha.value = t.value;
    refreshForm(); return;
  }
  if (t.classList.contains('rs-imp')) { ui.rs.imp[t.dataset.id] = round2(num(t.value)); actualizarTotalRemesa(); return; }
  if (t.dataset.check) {
    const fn = { iban: ibanOk, cid: cidOk, bic: bicOk }[t.dataset.check];
    t.classList.toggle('valid', !!t.value && fn(t.value)); t.classList.toggle('invalid', !!t.value && !fn(t.value));
  }
});

document.addEventListener('change', e => {
  const t = e.target;
  if (t.id === 'import-file') { if (t.files[0]) importar(t.files[0]); t.value = ''; return; }
  if (t.closest('#fcliente')) {
    if (t.name === 'ibanResto') t.value = ibanFmt(t.value);
    if (t.name === 'ibanPais') t.value = ibanClean(t.value).slice(0, 2);
    if (t.name === 'mandatoFecha') delete t.dataset.auto;
    refreshForm(); return;
  }
  if (t.classList.contains('rs-sel')) { ui.rs.sel[t.dataset.id] = t.checked; t.closest('.rrow').classList.toggle('off', !t.checked); actualizarTotalRemesa(); return; }
  if (t.classList.contains('rs-imp')) { t.value = dec(num(t.value)); return; }
  if (t.id === 'rs-fecha') { ui.remesaFecha = t.value; return; }
  if (t.name === 'secuencia' && t.closest('#seq-seg')) { setSetting('secuencia', t.value); toast('Guardado'); return; }
  if (t.dataset.set) {
    let v = t.value.trim();
    if (t.dataset.type === 'num') { v = round2(num(v)); t.value = dec(v); }
    if (t.dataset.check === 'iban') { v = ibanClean(v); t.value = ibanFmt(v); }
    if (t.dataset.check === 'cid' || t.dataset.check === 'bic') { v = ibanClean(v); t.value = v; }
    if (t.dataset.set === 'prefijo') { v = sepaId(v.toUpperCase()); t.value = v; }
    setSetting(t.dataset.set, v); toast('Guardado');
  }
});

// Tecla "siguiente" del teclado: pasa al siguiente campo en lugar de enviar el formulario
document.addEventListener('keydown', e => {
  if (e.key !== 'Enter') return;
  const t = e.target;
  if (t.tagName !== 'INPUT' || !t.form) return;
  e.preventDefault();
  const fields = $$('input:not([type=hidden]):not([type=radio]):not([type=checkbox]),select,textarea', t.form).filter(x => x.offsetParent !== null);
  const i = fields.indexOf(t);
  if (fields[i + 1]) fields[i + 1].focus(); else t.blur();
});

/* ---------------- Arranque ---------------- */
render();
if (referidosListos().length) setTimeout(() => toast(`🎁 Tienes ${referidosListos().length} mes(es) gratis por referidos pendientes de aplicar`), 600);
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

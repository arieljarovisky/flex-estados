import { GRUPOS, PERIODOS, dia } from './logica.js';

const $ = (id) => document.getElementById(id);
const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const UNO = { por_salir: 'Por salir', en_camino: 'En camino', problema: 'Con problema', entregado: 'Entregado', cancelado: 'Cancelado' };
const f = { estado: '', periodo: 'hoy', vendedor: '', q: '', limite: 200 };
let pedido = 0, aQuitar = null;

async function api(ruta, metodo = 'GET', datos) {
  if (globalThis.API_DEMO) return globalThis.API_DEMO(ruta, metodo, datos);
  let r;
  try {
    r = await fetch('/api' + ruta, { method: metodo, headers: metodo === 'GET' ? {} : { 'Content-Type': 'application/json' }, body: metodo === 'GET' ? undefined : JSON.stringify(datos ?? {}) });
  } catch { throw new Error('Sin conexión. Los datos pueden no estar al día.'); }
  const d = await r.json().catch(() => ({}));
  if (r.status === 401 && ruta !== '/entrar') mostrarEntrar();
  if (!r.ok) throw Object.assign(new Error(d.error ?? 'Algo falló. Probá de nuevo.'), { status: r.status });
  return d;
}

const mostrarEntrar = () => { $('app').hidden = true; $('entrar').hidden = false; };
const hora = (t) => new Date(t).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'America/Argentina/Buenos_Aires' });
const fecha = (ymd) => {
  const dif = Math.round((Date.parse(ymd) - Date.parse(dia(new Date()))) / 864e5);
  return { '-1': 'Ayer', 0: 'Hoy', 1: 'Mañana' }[dif] ?? new Date(ymd + 'T12:00:00Z').toLocaleDateString('es-AR', { weekday: 'short', day: 'numeric', month: 'numeric', timeZone: 'UTC' });
};

const fila = (p) => `<li>
  <span class="sello" data-g="${p.grupo}">${esc(p.grupo === 'problema' ? p.detalle : UNO[p.grupo])}</span>
  <div><strong>${esc(p.cliente)}</strong><small>${esc(p.direccion || 'Mercado Libre todavía no muestra la dirección')}</small></div>
  <div>${esc(p.vendedor)}<small>Venta ${esc(p.venta)} · ${p.unidades} ${p.unidades === 1 ? 'unidad' : 'unidades'}</small></div>
  <div class="entrega"><span class="${p.atrasado ? 'tarde' : ''}">${p.atrasado ? 'Atrasado, era ' + fecha(p.dia).toLowerCase() : fecha(p.dia)}</span>${p.grupo !== 'problema' && p.detalle ? `<small>${esc(p.detalle)}</small>` : ''}</div>
</li>`;

function pintarFiltros(c) {
  $('estados').innerHTML = [['', 'Todos'], ...GRUPOS].map(([g, n]) =>
    `<button data-g="${g}" aria-pressed="${f.estado === g}"><b>${c ? c[g || 'todos'] : '–'}</b>${n}</button>`).join('');
  $('periodos').innerHTML = PERIODOS.map(([p, n]) => `<button data-p="${p}" aria-pressed="${!f.q && f.periodo === p}">${n}</button>`).join('');
  document.querySelector('.filtros').classList.toggle('buscando', Boolean(f.q));
}

async function cargar() {
  const n = ++pedido, foco = document.activeElement?.dataset ?? {};
  try {
    const d = await api('/pedidos?' + new URLSearchParams(f));
    if (n !== pedido) return; // Llegó tarde: ya se pidió otra cosa.
    $('entrar').hidden = true; $('app').hidden = false;
    pintarFiltros(d.cantidades);
    if (foco.g != null) $('estados').querySelector(`[data-g="${foco.g}"]`)?.focus();
    if (foco.p) $('periodos').querySelector(`[data-p="${foco.p}"]`)?.focus();
    const sel = $('vendedor');
    sel.innerHTML = '<option value="">Todos los vendedores</option>' + d.vendedores.map((v) => `<option value="${v.id}">${esc(v.nombre)}</option>`).join('');
    sel.value = f.vendedor;
    if (sel.value !== f.vendedor) { f.vendedor = ''; return cargar(); }
    $('lista').innerHTML = d.pedidos.map(fila).join('') || `<li class="vacio">${d.vendedores.length ? 'No hay pedidos con estos filtros.' : 'Todavía no hay vendedores conectados. Agregá el primero en Vendedores.'}</li>`;
    $('mas').hidden = d.total <= d.pedidos.length;
    $('resumen').textContent = `${d.total} ${d.total === 1 ? 'pedido' : 'pedidos'}${d.sincronizado ? ` · datos de las ${hora(d.sincronizado)}` : ''}`;
    $('aviso').hidden = !d.conError.length;
    $('aviso').textContent = d.conError.length ? `Puede faltar información de ${d.conError.join(', ')}. Mirá el motivo en Vendedores.` : '';
  } catch (e) {
    if (n !== pedido || e.status === 401) return;
    if ($('app').hidden) { $('app').hidden = false; pintarFiltros(); }
    $('aviso').hidden = false; $('aviso').textContent = e.message;
  }
}

async function cargarVendedores() {
  let vs;
  try { vs = await api('/vendedores'); } catch (e) { $('e-vendedor').textContent = e.message; return; }
  $('vendedores').innerHTML = vs.map((v) => {
    const estado = v.error ? `<small class="error">${esc(v.error)}</small>`
      : v.conectado ? `<small>Conectado como ${esc(v.ml_nick)} · ${v.sincronizado ? 'datos de las ' + hora(v.sincronizado) : 'trayendo pedidos…'}</small>`
      : '<small>Falta que conecte su cuenta</small>';
    return `<li data-id="${v.id}" data-nombre="${esc(v.nombre)}"><div><strong>${esc(v.nombre)}</strong>${estado}</div>
      ${v.link ? '<button class="boton claro" data-a="copiar">Copiar link</button>' : ''}
      ${v.error || (v.link && v.conectado) ? '<button class="tenue" data-a="link">Generar link nuevo</button>' : ''}
      <button class="tenue" data-a="quitar">Quitar</button>
      ${v.link ? `<input readonly value="${esc(v.link)}" aria-label="Link para ${esc(v.nombre)}">` : ''}</li>`;
  }).join('');
}

function ver(vista) {
  for (const v of ['pedidos', 'vendedores']) {
    $('v-' + v).hidden = v !== vista;
    if (v === vista) $('n-' + v).setAttribute('aria-current', 'page'); else $('n-' + v).removeAttribute('aria-current');
  }
  vista === 'pedidos' ? cargar() : cargarVendedores();
}

$('estados').onclick = (e) => { const b = e.target.closest('button'); if (b) { f.estado = b.dataset.g; f.limite = 200; cargar(); } };
$('periodos').onclick = (e) => { const b = e.target.closest('button'); if (b) { f.periodo = b.dataset.p; f.q = $('q').value = ''; f.limite = 200; cargar(); } };
$('vendedor').onchange = (e) => { f.vendedor = e.target.value; f.limite = 200; cargar(); };
let tecleo;
$('q').oninput = (e) => { clearTimeout(tecleo); tecleo = setTimeout(() => { f.q = e.target.value.trim(); f.limite = 200; cargar(); }, 250); };
$('mas').onclick = () => { f.limite += 200; cargar(); };
$('actualizar').onclick = cargar;
$('n-pedidos').onclick = () => ver('pedidos');
$('n-vendedores').onclick = () => ver('vendedores');
$('salir').onclick = async () => { try { await api('/salir', 'POST'); mostrarEntrar(); } catch (e) { $('aviso').hidden = false; $('aviso').textContent = e.message; } };
$('f-entrar').onsubmit = async (e) => {
  e.preventDefault();
  $('e-entrar').textContent = '';
  try { await api('/entrar', 'POST', { usuario: $('usuario').value.trim(), clave: $('clave').value }); $('clave').value = ''; ver('pedidos'); } catch (err) { $('e-entrar').textContent = err.message; }
};
$('f-vendedor').onsubmit = async (e) => {
  e.preventDefault();
  $('e-vendedor').textContent = '';
  try { await api('/vendedores', 'POST', { nombre: $('nombre').value }); $('nombre').value = ''; await cargarVendedores(); } catch (err) { $('e-vendedor').textContent = err.message; }
};
$('vendedores').onclick = async (e) => {
  const b = e.target.closest('button'), li = e.target.closest('li');
  if (!b) { if (e.target.matches('input')) e.target.select(); return; }
  if (b.dataset.a === 'copiar') {
    try { await navigator.clipboard.writeText(li.querySelector('input').value); b.textContent = 'Copiado'; } catch { li.querySelector('input').select(); b.textContent = 'Copialo de abajo'; }
    setTimeout(() => { b.textContent = 'Copiar link'; }, 2000);
  } else if (b.dataset.a === 'link') {
    try { await api(`/vendedores/${li.dataset.id}/link`, 'POST'); await cargarVendedores(); } catch (err) { $('e-vendedor').textContent = err.message; }
  } else {
    aQuitar = li.dataset.id;
    $('q-titulo').textContent = `¿Quitar a ${li.dataset.nombre}?`;
    $('quitar').showModal();
  }
};
$('q-no').onclick = () => $('quitar').close();
$('q-si').onclick = async () => {
  $('quitar').close();
  try { await api('/vendedores/' + aQuitar, 'DELETE'); await cargarVendedores(); } catch (err) { $('e-vendedor').textContent = err.message; }
};
// Instalación como app
const instalada = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
const esIos = /iPhone|iPad/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
let invitacion = null;
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); invitacion = e; $('instalar').hidden = false; });
addEventListener('appinstalled', () => { $('instalar').hidden = true; });
$('i-cerrar').onclick = () => $('instalar-ios').close();
$('instalar').onclick = () => {
  if (!invitacion) return $('instalar-ios').showModal();
  invitacion.prompt();
  invitacion = null; // El navegador deja usarla una sola vez.
  $('instalar').hidden = true;
};
if (!globalThis.API_DEMO) {
  if (esIos && !instalada) $('instalar').hidden = false;
  navigator.serviceWorker?.register('/sw.js').catch((e) => console.warn('No se pudo preparar la app sin conexión', e));
}
addEventListener('online', () => refrescar());

const refrescar = () => { if (!document.hidden && !$('app').hidden && !$('v-pedidos').hidden) cargar(); };
setInterval(refrescar, 60000);
document.addEventListener('visibilitychange', refrescar);
cargar();

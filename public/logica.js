// Reglas de estados y filtros. Lo usan el servidor y la pantalla; no toca red ni base.

export const GRUPOS = [
  ['por_salir', 'Por salir'],
  ['en_camino', 'En camino'],
  ['problema', 'Con problema'],
  ['entregado', 'Entregados'],
  ['cancelado', 'Cancelados'],
];

export const PERIODOS = [
  ['hoy', 'Hoy'],
  ['proximos', 'Próximos'],
  ['7', 'Últimos 7 días'],
  ['30', 'Últimos 30 días'],
];

const PROBLEMAS = {
  receiver_absent: 'Comprador ausente',
  rejected_by_receiver: 'Rechazado por el comprador',
  refused_delivery: 'Rechazado por el comprador',
  bad_address: 'Dirección incorrecta',
  incorrect_address: 'Dirección incorrecta',
  buyer_not_found: 'No se encontró al comprador',
  not_accessible: 'Domicilio inaccesible',
  dangerous_area: 'Zona peligrosa',
  delivery_failed: 'Entrega fallida',
  to_be_agreed: 'A reprogramar',
  buyer_rescheduled: 'Reprogramado por el comprador',
  returning_to_sender: 'Volviendo al vendedor',
  returning_to_warehouse: 'Volviendo al depósito',
  returned_to_warehouse: 'Devuelto al depósito',
  returned: 'Devuelto',
  stolen: 'Robado',
  lost: 'Extraviado',
  damaged: 'Dañado',
  detained: 'Retenido',
};

const EN_CAMINO = new Set([
  'picked_up', 'dropped_off', 'in_hub', 'in_packing_list', 'authorized_by_carrier', 'in_transit',
  'in_carriage', 'out_for_delivery', 'on_route', 'delivery_in_progress', 'soon_deliver',
]);

const DETALLES = {
  buffered: 'Etiqueta aún no disponible',
  invoice_pending: 'Falta la factura',
  ready_to_print: 'Etiqueta sin imprimir',
  printed: 'Etiqueta impresa',
  ready_for_pickup: 'Listo para retirar',
  packed: 'Empaquetado',
  picked_up: 'Retirado',
  out_for_delivery: 'En reparto',
  on_route: 'En reparto',
  delivery_in_progress: 'En reparto',
  soon_deliver: 'Por llegar',
  in_hub: 'En depósito',
  delayed: 'Demorado',
};

const norm = (v) => String(v ?? '').trim().toLowerCase();
const legible = (v) => { const t = v.replaceAll('_', ' '); return t.charAt(0).toUpperCase() + t.slice(1); };

/** Pasa el estado de Mercado Libre a uno de los cinco grupos, con su detalle. */
export function clasificar(status, substatus) {
  const s = norm(status), sub = norm(substatus);
  if (s === 'delivered') return { grupo: 'entregado', detalle: '' };
  if (s === 'cancelled') return { grupo: 'cancelado', detalle: '' };
  if (PROBLEMAS[sub]) return { grupo: 'problema', detalle: PROBLEMAS[sub] };
  if (s === 'not_delivered') return { grupo: 'problema', detalle: sub ? legible(sub) : 'No entregado' };
  // Un subestado que no conocemos se muestra tal cual, no se adivina.
  const detalle = DETALLES[sub] ?? (sub ? legible(sub) : '');
  if (s === 'shipped' || EN_CAMINO.has(sub)) return { grupo: 'en_camino', detalle };
  return { grupo: 'por_salir', detalle };
}

/** Terminó: Mercado Libre ya no lo va a mover. */
export const terminado = (status) => ['delivered', 'cancelled', 'not_delivered'].includes(norm(status));

/** Mercado Libre entrega la etiqueta solo mientras el envío está listo para despachar. */
export const etiqueta = (p) => (norm(p.status) !== 'ready_to_ship' ? null : { ready_to_print: 'sin_imprimir', printed: 'impresa' }[norm(p.substatus)] ?? null);

const fmtDia = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires', year: 'numeric', month: '2-digit', day: '2-digit' });
export const dia = (fecha) => {
  const d = new Date(fecha ?? NaN);
  return Number.isNaN(d.getTime()) ? null : fmtDia.format(d);
};
const restarDias = (ymd, n) => new Date(Date.parse(ymd + 'T12:00:00Z') - n * 864e5).toISOString().slice(0, 10);

/** Día en que hay que entregarlo; si Mercado Libre no lo informó, el de la venta. */
export const diaEntrega = (p) => dia(p.promesa) ?? dia(p.vendido);
export const atrasado = (p, ahora = new Date()) => !terminado(p.status) && diaEntrega(p) < dia(ahora);

function enPeriodo(p, periodo, ahora) {
  const hoy = dia(ahora), d = diaEntrega(p);
  if (periodo === 'proximos') return d > hoy;
  // Lo atrasado sigue a la vista hasta que se resuelve.
  if (atrasado(p, ahora)) return true;
  if (periodo === 'hoy') return d === hoy || (terminado(p.status) && dia(p.cambio) === hoy);
  return d <= hoy && d > restarDias(hoy, Number(periodo));
}

const sinAcentos = (t) => norm(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '');

/** Filtra y ordena. Las cantidades por estado respetan los demás filtros. */
export function filtrar(pedidos, f = {}, ahora = new Date()) {
  const q = sinAcentos(f.q).replace(/^#/, '');
  const periodo = PERIODOS.some(([id]) => id === f.periodo) ? f.periodo : 'hoy';
  const base = [];
  for (const p of pedidos) {
    if (f.vendedor && String(p.vendedor_id) !== String(f.vendedor)) continue;
    // Al buscar se mira todo, sin importar el período elegido.
    if (q ? !sinAcentos([p.cliente, p.venta, p.envio, p.direccion, p.vendedor].join(' ')).includes(q) : !enPeriodo(p, periodo, ahora)) continue;
    base.push({ ...p, ...clasificar(p.status, p.substatus), etiqueta: etiqueta(p), atrasado: atrasado(p, ahora), dia: diaEntrega(p) });
  }
  const cantidades = { todos: base.length };
  for (const [g] of GRUPOS) cantidades[g] = base.filter((p) => p.grupo === g).length;
  const orden = { problema: 0, por_salir: 1, en_camino: 2, entregado: 3, cancelado: 4 };
  const lista = base
    .filter((p) => !f.estado || p.grupo === f.estado)
    .sort((a, b) => b.atrasado - a.atrasado || orden[a.grupo] - orden[b.grupo] || (orden[a.grupo] < 3 ? 1 : -1) * String(a.dia).localeCompare(String(b.dia)) || String(a.vendido).localeCompare(String(b.vendido)));
  // Las pendientes de imprimir siguen los mismos filtros, aunque no entren en la página.
  const sinImprimir = lista.filter((p) => p.etiqueta === 'sin_imprimir').map((p) => p.envio);
  return { cantidades, sinImprimir, total: lista.length, pedidos: lista.slice(0, Number(f.limite) || 200) };
}

import test from 'node:test';
import assert from 'node:assert/strict';
import { clasificar, filtrar } from '../public/logica.js';

const ahora = new Date('2026-12-30T13:00:00-03:00');
const p = (envio, status, substatus, promesa, x = {}) => ({ envio, venta: envio, vendedor_id: 1, vendedor: 'Zapatería', cliente: 'José Pérez', direccion: 'Gurruchaga 1', status, substatus, promesa, vendido: '2026-12-29T15:00:00Z', cambio: promesa, unidades: 1, ...x });

test('estados de Mercado Libre', () => {
  const g = (...a) => clasificar(...a).grupo;
  assert.equal(g('pending', 'buffered'), 'por_salir');
  assert.equal(g('ready_to_ship', 'printed'), 'por_salir');
  assert.equal(g('ready_to_ship', 'picked_up'), 'en_camino');
  assert.equal(g('shipped', null), 'en_camino');
  assert.deepEqual(clasificar('shipped', 'receiver_absent'), { grupo: 'problema', detalle: 'Comprador ausente' });
  assert.equal(g('not_delivered', 'returned'), 'problema');
  assert.equal(g('delivered', 'receiver_absent'), 'entregado');
  assert.equal(g('cancelled'), 'cancelado');
  assert.deepEqual(clasificar('shipped', 'algo_nuevo'), { grupo: 'en_camino', detalle: 'Algo nuevo' });
});

test('hoy: lo de hoy, lo atrasado abierto y lo que se cerró hoy', () => {
  const lista = [
    p('hoy', 'ready_to_ship', 'printed', '2026-12-30T21:00:00-03:00'),
    p('manana', 'ready_to_ship', 'printed', '2026-12-31T21:00:00-03:00'),
    p('atrasado', 'shipped', null, '2026-12-28T21:00:00-03:00'),
    p('viejo', 'delivered', null, '2026-12-28T21:00:00-03:00'),
    p('recuperado', 'delivered', null, '2026-12-28T21:00:00-03:00', { cambio: '2026-12-30T10:00:00-03:00' }),
  ];
  const ids = (f) => filtrar(lista, f, ahora).pedidos.map((x) => x.envio);
  assert.deepEqual(ids({ periodo: 'hoy' }), ['atrasado', 'hoy', 'recuperado']);
  assert.deepEqual(ids({ periodo: 'proximos' }), ['manana']);
  assert.deepEqual(new Set(ids({ periodo: '7' })), new Set(['atrasado', 'hoy', 'viejo', 'recuperado']));
});

test('el día se cuenta en hora argentina', () => {
  const r = filtrar([p('a', 'ready_to_ship', 'printed', '2026-12-31T02:00:00Z')], { periodo: 'hoy' }, ahora);
  assert.equal(r.total, 1);
});

test('buscar ignora acentos y período; las cantidades respetan los otros filtros', () => {
  const lista = [p('1', 'delivered', null, '2026-12-10T12:00:00Z'), p('2', 'shipped', null, '2026-12-30T12:00:00Z', { cliente: 'Ana', vendedor_id: 2 })];
  assert.equal(filtrar(lista, { q: 'perez' }, ahora).total, 1);
  const r = filtrar(lista, { periodo: '30', estado: 'entregado' }, ahora);
  assert.equal(r.total, 1); assert.equal(r.cantidades.todos, 2); assert.equal(r.cantidades.en_camino, 1);
  assert.equal(filtrar(lista, { periodo: '30', vendedor: '2' }, ahora).cantidades.todos, 1);
});

// Reemplaza al servidor en la demo: mismos filtros, datos inventados.
const alAzar = (() => { let s = 7; return () => (s = (s * 16807) % 2147483647) / 2147483647; })();
const de = (l) => l[Math.floor(alAzar() * l.length)];
const vend = [[1, 'Calzados Rivera'], [2, 'Bazar del Sur'], [3, 'Mundo Mascota'], [4, 'Deco Palermo']].map(([id, nombre]) => ({ id, nombre, conectado: 1, ml_nick: nombre.toUpperCase().replaceAll(' ', ''), sincronizado: new Date().toISOString(), error: null, link: null }));
vend.push({ id: 5, nombre: 'Librería Norte', conectado: 0, ml_nick: null, sincronizado: null, error: null, link: 'https://tu-agencia.example/conectar/ejemplo-de-link' });
const nombres = ['Lucía', 'Martín', 'Sofía', 'Diego', 'Carla', 'Julián', 'Paula', 'Nicolás', 'Valeria', 'Tomás'], apellidos = ['Gómez', 'Fernández', 'Sosa', 'Benítez', 'Acosta', 'Medina', 'Ríos', 'Herrera', 'Molina'];
const calles = [['Gurruchaga', 'Palermo, CABA'], ['Av. Rivadavia', 'Caballito, CABA'], ['Thames', 'Villa Crespo, CABA'], ['Av. Maipú', 'Vicente López'], ['Mitre', 'Avellaneda'], ['Moreno', 'Quilmes'], ['Av. Cabildo', 'Belgrano, CABA'], ['Alsina', 'Lanús']];
const pedidosDemo = Array.from({ length: 96 }, (_, i) => {
  const d = i < 42 ? 0 : i < 54 ? 1 : i < 57 ? -1 : -2 - Math.floor(alAzar() * 24);
  const [status, substatus] = d === 0 ? i === 9 ? ['shipped', 'receiver_absent'] : i === 21 ? ['shipped', 'rejected_by_receiver'] : i === 30 ? ['cancelled', null] : de([['ready_to_ship', 'printed'], ['ready_to_ship', 'ready_to_print'], ['shipped', 'out_for_delivery'], ['shipped', 'out_for_delivery'], ['shipped', null], ['delivered', null], ['delivered', null]])
    : d === 1 ? ['ready_to_ship', de(['ready_to_print', 'printed'])] : i < 57 ? [['shipped', 'receiver_absent'], ['shipped', 'bad_address'], ['ready_to_ship', 'printed']][i - 54] : de([['delivered', null], ['delivered', null], ['delivered', null], ['delivered', null], ['not_delivered', 'returned'], ['cancelled', null]]);
  const c = de(calles), v = vend[Math.floor(alAzar() * 4)], promesa = new Date(Date.now() + d * 864e5).toISOString();
  return { envio: String(44100000000 + i * 7919), venta: String(2000009000000000 + i * 104729), vendedor_id: v.id, status, substatus, cliente: `${de(nombres)} ${de(apellidos)}`, direccion: `${c[0]} ${100 + Math.floor(alAzar() * 4800)}, ${c[1]}`, promesa, cambio: promesa, vendido: new Date(Date.now() + (d - 1) * 864e5).toISOString(), unidades: de([1, 1, 1, 2, 3]) };
});
globalThis.API_DEMO = async (ruta, metodo, datos) => {
  const u = new URL(ruta, 'http://x'), id = Number(u.pathname.split('/')[2]);
  if (u.pathname === '/pedidos') {
    const vs = vend.filter((v) => v.conectado);
    return { ...filtrar(pedidosDemo.filter((p) => vs.some((v) => v.id === p.vendedor_id)).map((p) => ({ ...p, vendedor: vend.find((v) => v.id === p.vendedor_id).nombre })), Object.fromEntries(u.searchParams)), vendedores: vs, sincronizado: new Date().toISOString(), conError: [] };
  }
  if (metodo === 'DELETE') vend.splice(vend.findIndex((v) => v.id === id), 1);
  if (u.pathname === '/vendedores' && metodo === 'POST') vend.push({ id: Date.now(), nombre: datos.nombre.trim(), conectado: 0, link: 'https://tu-agencia.example/conectar/' + Math.random().toString(36).slice(2, 14) });
  return u.pathname === '/vendedores' && metodo === 'GET' ? structuredClone(vend) : { ok: true };
};

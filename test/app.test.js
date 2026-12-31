// Prueba de punta a punta contra un Mercado Libre de mentira.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { PDFDocument } from 'pdf-lib';
import { crearApp } from '../server.js';

const escuchar = (s) => new Promise((r) => s.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${s.address().port}`)));
const hoy = new Date().toISOString();

async function preparar(t, extra = {}) {
  const m = { envios: {}, ordenes: [], tokens: 0, vigente: '', caido: false, rechazaRefresh: false, usuario: 77, revocado: false };
  const falso = createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x');
    const j = (d, c = 200) => { res.writeHead(c, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(d)); };
    let b = ''; for await (const c of req) b += c;
    if (u.pathname === '/oauth/token') {
      const d = new URLSearchParams(b);
      if (d.get('grant_type') === 'refresh_token' && m.rechazaRefresh) return j({ error: 'invalid_grant' }, 400);
      if (d.get('grant_type') === 'authorization_code') assert.ok(d.get('code_verifier'));
      m.vigente = 'tok' + ++m.tokens;
      return j({ access_token: m.vigente, refresh_token: 'r' + m.tokens, expires_in: 21600, user_id: m.usuario });
    }
    if (req.headers.authorization !== `Bearer ${m.vigente}`) return j({}, 401);
    if (m.caido) return j({}, 503);
    if (req.method === 'DELETE') { m.revocado = true; return j({}); }
    if (u.pathname === '/users/77') return j({ nickname: 'TIENDA77' });
    if (u.pathname === '/orders/search') { const o = Number(u.searchParams.get('offset')); return j({ results: m.ordenes.slice(o, o + 50) }); }
    if (u.pathname === '/shipment_labels') {
      const ids = u.searchParams.get('shipment_ids').split(',');
      m.pedidosPdf = (m.pedidosPdf ?? 0) + 1;
      if (ids.some((x) => m.envios[x].status !== 'ready_to_ship')) return j({ message: 'not_printable' }, 400);
      const pdf = await PDFDocument.create();
      for (const x of ids) { pdf.addPage([283, 425]); m.envios[x].substatus = 'printed'; }
      res.writeHead(200, { 'Content-Type': 'application/pdf' });
      return res.end(Buffer.from(await pdf.save()));
    }
    const id = u.pathname.split('/')[2];
    if (u.pathname.endsWith('/lead_time')) return j({ estimated_delivery_time: { date: hoy } });
    if (u.pathname.startsWith('/orders/')) { const o = m.ordenes.find((x) => String(x.id) === id); return o ? j(o) : j({}, 404); }
    return m.envios[id] ? j({ id: Number(id), ...m.envios[id] }) : j({}, 404);
  });
  const api = await escuchar(falso);
  const app = crearApp({ url: 'http://agencia.test', secreto: 's', usuario: 'motos', clave: 'buena', agencia: 'Motos <b>', base: ':memory:', appId: 'app', appSecret: 'sec', ml: { api, auth: 'http://auth.test', pausa: 1, log: { warn() {} } }, ...extra });
  const base = await escuchar(app.servidor);
  t.after(() => { falso.close(); app.servidor.close(); falso.closeAllConnections(); app.servidor.closeAllConnections(); });
  let cookie = '';
  const pedir = async (ruta, metodo = 'GET', datos) => {
    const r = await fetch(base + ruta, { method: metodo, redirect: 'manual', headers: { cookie, ...(metodo === 'GET' ? {} : { 'Content-Type': 'application/json' }) }, body: metodo === 'GET' ? undefined : JSON.stringify(datos ?? {}) });
    return r;
  };
  const entrar = async () => { cookie = (await pedir('/api/entrar', 'POST', { usuario: 'motos', clave: 'buena' })).headers.get('set-cookie').split(';')[0]; };
  const conectar = async (link) => {
    const ida = await pedir(new URL(link).pathname + '/ir');
    const estado = new URL(ida.headers.get('location')).searchParams.get('state');
    return fetch(`${base}/conectar/listo?code=abc&state=${estado}`, { headers: { cookie: ida.headers.get('set-cookie').split(';')[0] } });
  };
  return { m, app, base, pedir, entrar, conectar };
}
const orden = (id, envio, x = {}) => ({ id, status: 'paid', date_created: hoy, buyer: { nickname: 'COMPRA' + id }, shipping: { id: envio }, order_items: [{ quantity: 2 }], ...x });
const flex = (status, substatus) => ({ status, substatus, logistic: { type: 'self_service' }, last_updated: hoy, destination: { receiver_name: 'Ana Gómez', shipping_address: { address_line: 'Thames 100', city: { name: 'CABA' } } } });
const listo = async (app, id) => { await app.ml.sincronizar(id); };

test('sin sesión no se ve nada y la clave mala no entra', async (t) => {
  const { pedir } = await preparar(t);
  for (const r of ['/api/pedidos', '/api/vendedores']) assert.equal((await pedir(r)).status, 401);
  assert.equal((await pedir('/api/entrar', 'POST', { usuario: 'motos', clave: 'mala' })).status, 401);
  assert.match(await (await pedir('/')).text(), /Motos &#60;b&#62;/);
});

test('alta, conexión, sincronización, aviso, filtro y baja', async (t) => {
  const { m, app, pedir, entrar, conectar } = await preparar(t);
  await entrar();
  const { id } = await (await pedir('/api/vendedores', 'POST', { nombre: 'Zapatería' })).json();
  const { link } = (await (await pedir('/api/vendedores')).json())[0];
  // Dos órdenes del mismo carrito son un solo envío; el 902 no es Flex.
  m.ordenes = [orden(1, 901, { pack_id: 555 }), orden(2, 901, { pack_id: 555 }), orden(3, 902), orden(4, 903)];
  m.envios = { 901: flex('ready_to_ship', 'printed'), 902: { status: 'shipped', logistic: { type: 'cross_docking' } }, 903: flex('shipped', 'receiver_absent') };
  const r = await conectar(link);
  assert.equal(r.status, 200); assert.match(await r.text(), /TIENDA77/);
  await listo(app, id);
  let d = await (await pedir('/api/pedidos?periodo=hoy')).json();
  assert.equal(d.total, 2);
  assert.equal(d.cantidades.problema, 1);
  const uno = d.pedidos.find((x) => x.envio === '901');
  assert.equal(uno.unidades, 4); assert.equal(uno.venta, '555'); assert.equal(uno.cliente, 'Ana Gómez');
  assert.ok(!JSON.stringify(d).includes('tok'));
  assert.ok(!app.db.vendedor(id).token.includes('tok'), 'el acceso se guarda cifrado');

  m.envios[901] = flex('delivered');
  await app.ml.aviso({ topic: 'shipments', resource: '/shipments/901', user_id: 77 });
  d = await (await pedir('/api/pedidos?estado=entregado')).json();
  assert.equal(d.total, 1);

  assert.equal((await pedir(new URL(link).pathname)).status, 404, 'el link sirve una sola vez');
  assert.equal((await pedir('/api/vendedores/' + id, 'DELETE')).status, 200);
  assert.ok(m.revocado);
  assert.equal((await (await pedir('/api/pedidos')).json()).total, 0);
});

test('token vencido se renueva; rechazado pide reconectar; una caída no', async (t) => {
  const { m, app, pedir, entrar, conectar } = await preparar(t);
  await entrar();
  const { id } = await (await pedir('/api/vendedores', 'POST', { nombre: 'A' })).json();
  await conectar((await (await pedir('/api/vendedores')).json())[0].link);
  await listo(app, id);
  m.ordenes = [orden(1, 901)]; m.envios = { 901: flex('shipped') };
  m.vigente = 'otro';
  await listo(app, id);
  assert.equal(app.db.vendedor(id).error, null);
  assert.equal((await (await pedir('/api/pedidos')).json()).total, 1);
  m.caido = true; await listo(app, id);
  assert.match(app.db.vendedor(id).error, /se reintenta solo/);
  m.caido = false; await listo(app, id);
  assert.equal(app.db.vendedor(id).error, null);
  m.vigente = 'otro'; m.rechazaRefresh = true; await listo(app, id);
  assert.match(app.db.vendedor(id).error, /volver a conectar/);
  // Reconectar con el link nuevo conserva los pedidos.
  await pedir(`/api/vendedores/${id}/link`, 'POST');
  m.rechazaRefresh = false;
  assert.equal((await conectar((await (await pedir('/api/vendedores')).json())[0].link)).status, 200);
  await listo(app, id);
  assert.equal((await (await pedir('/api/pedidos')).json()).total, 1);
});

test('no se conecta desde otro navegador ni la misma cuenta dos veces', async (t) => {
  const { base, pedir, entrar, conectar } = await preparar(t);
  await entrar();
  for (const nombre of ['A', 'B']) await pedir('/api/vendedores', 'POST', { nombre });
  const [a, b] = await (await pedir('/api/vendedores')).json();
  const ida = await pedir(new URL(a.link).pathname + '/ir');
  const estado = new URL(ida.headers.get('location')).searchParams.get('state');
  assert.equal((await fetch(`${base}/conectar/listo?code=x&state=${estado}`)).status, 400);
  assert.equal((await conectar(a.link)).status, 200);
  const r = await conectar(b.link);
  assert.equal(r.status, 400); assert.match(await r.text(), /ya está conectada/);
});

test('trae todas las páginas y si un envío falla lo reintenta', async (t) => {
  const { m, app, pedir, entrar, conectar } = await preparar(t);
  await entrar();
  const { id } = await (await pedir('/api/vendedores', 'POST', { nombre: 'A' })).json();
  m.ordenes = Array.from({ length: 120 }, (_, i) => orden(i + 1, 1000 + i));
  for (let i = 0; i < 119; i++) m.envios[1000 + i] = flex('shipped');
  await conectar((await (await pedir('/api/vendedores')).json())[0].link);
  await listo(app, id);
  assert.equal((await (await pedir('/api/pedidos')).json()).total, 119);
  assert.match(app.db.vendedor(id).error, /1 envíos/);
  m.envios[1119] = flex('shipped');
  await listo(app, id);
  assert.equal((await (await pedir('/api/pedidos')).json()).total, 120);
  assert.equal(app.db.vendedor(id).error, null);
});

test('se puede instalar: manifiesto, íconos y modo sin conexión', async (t) => {
  const { base } = await preparar(t);
  const r = await fetch(base + '/manifest.webmanifest');
  assert.match(r.headers.get('content-type'), /manifest\+json/);
  const m = await r.json();
  assert.equal(m.name, 'Motos <b>'); assert.equal(m.display, 'standalone');
  for (const i of m.icons) assert.equal((await fetch(base + i.src)).headers.get('content-type'), 'image/png');
  const sw = await (await fetch(base + '/sw.js')).text();
  for (const ruta of sw.match(/'\/[^']*'/g).map((x) => x.slice(1, -1))) assert.equal((await fetch(base + ruta)).status, 200, ruta);
});

test('sin la app de Mercado Libre configurada, el link lo explica', async (t) => {
  const app = crearApp({ url: 'http://x.test', secreto: 's', usuario: 'a', clave: 'b', agencia: 'M', base: ':memory:' });
  const base = await escuchar(app.servidor);
  t.after(() => { app.servidor.close(); app.servidor.closeAllConnections(); });
  app.db.crearVendedor('A');
  const r = await fetch(`${base}/conectar/${app.db.vendedores()[0].invitacion}/ir`);
  assert.equal(r.status, 503); assert.match(await r.text(), /Todavía no está lista/);
});

test('la demo es pública y no toca datos reales', async (t) => {
  const { base } = await preparar(t);
  const r = await fetch(base + '/demo');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-security-policy'), /default-src 'none'/);
  assert.match(await r.text(), /API_DEMO/);
});

test('con la app compartida, quitar un vendedor no le revoca el permiso', async (t) => {
  const { m, app, pedir, entrar, conectar } = await preparar(t, { appCompartida: true });
  await entrar();
  const { id } = await (await pedir('/api/vendedores', 'POST', { nombre: 'A' })).json();
  await conectar((await (await pedir('/api/vendedores')).json())[0].link);
  await listo(app, id);
  assert.equal((await pedir('/api/vendedores/' + id, 'DELETE')).status, 200);
  assert.equal(m.revocado, false);
  assert.equal(app.db.vendedor(id), undefined);
});

test('conecta y recibe avisos por las direcciones heredadas de Posta', async (t) => {
  const redirect = 'http://agencia.test/api/auth/mercadolibre/callback';
  const { m, app, base, pedir, entrar } = await preparar(t, { redirect });
  await entrar();
  const { id } = await (await pedir('/api/vendedores', 'POST', { nombre: 'A' })).json();
  m.ordenes = [orden(1, 901)]; m.envios = { 901: flex('ready_to_ship', 'printed') };
  const ida = await pedir(new URL((await (await pedir('/api/vendedores')).json())[0].link).pathname + '/ir');
  const auth = new URL(ida.headers.get('location'));
  assert.equal(auth.searchParams.get('redirect_uri'), redirect);
  const vuelta = await fetch(`${base}/api/auth/mercadolibre/callback?code=abc&state=${auth.searchParams.get('state')}&otro=x`, { redirect: 'manual' });
  const destino = new URL(vuelta.headers.get('location'));
  assert.equal(destino.origin + destino.pathname, 'http://agencia.test/conectar/listo');
  assert.equal(destino.searchParams.has('otro'), false);
  const fin = await fetch(base + destino.pathname + destino.search, { headers: { cookie: ida.headers.get('set-cookie').split(';')[0] } });
  assert.equal(fin.status, 200);
  await listo(app, id);
  m.envios[901] = flex('delivered');
  await pedir('/api/integrations/mercadolibre/notifications', 'POST', { topic: 'shipments', resource: '/shipments/901', user_id: 77 });
  for (let i = 0; i < 50 && app.db.envio(901).status !== 'delivered'; i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(app.db.envio(901).status, 'delivered');
});

test('etiquetas: junta varias, aparta la que ya salió y actualiza el estado', async (t) => {
  const { m, app, base, pedir, entrar, conectar } = await preparar(t);
  assert.equal((await fetch(base + '/api/etiquetas', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"envios":["901"]}' })).status, 401);
  await entrar();
  const { id } = await (await pedir('/api/vendedores', 'POST', { nombre: 'A' })).json();
  m.ordenes = [901, 902, 903, 904].map((e, i) => orden(i + 1, e));
  m.envios = { 901: flex('ready_to_ship', 'ready_to_print'), 902: flex('ready_to_ship', 'printed'), 903: flex('ready_to_ship', 'ready_to_print'), 904: flex('shipped') };
  await conectar((await (await pedir('/api/vendedores')).json())[0].link);
  await listo(app, id);
  assert.deepEqual((await (await pedir('/api/pedidos')).json()).sinImprimir.sort(), ['901', '903']);
  m.envios[903] = flex('shipped'); // Salió después de la última lectura.
  const r = await pedir('/api/etiquetas', 'POST', { envios: ['901', '902', '903', '904', '999'] });
  assert.equal(r.status, 200); assert.equal(r.headers.get('content-type'), 'application/pdf');
  assert.equal(r.headers.get('x-fallidas'), '3');
  assert.equal((await PDFDocument.load(await r.arrayBuffer())).getPageCount(), 2);
  assert.deepEqual((await (await pedir('/api/pedidos')).json()).sinImprimir, []);
  assert.equal(app.db.envio('903').status, 'shipped');
  assert.equal((await pedir('/api/etiquetas', 'POST', { envios: ['904'] })).status, 409);
  assert.equal((await pedir('/api/etiquetas', 'POST', { envios: ['1/../users'] })).status, 400);
});

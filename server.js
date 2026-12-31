import { createServer } from 'node:http';
import { createHmac, timingSafeEqual, createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { abrirBase } from './lib/db.js';
import { crearML, ErrorConexion } from './lib/ml.js';
import { filtrar } from './public/logica.js';

const esc = (t) => String(t).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const archivo = (n) => readFileSync(new URL(`./public/${n}`, import.meta.url), 'utf8');
const TIPOS = { html: 'text/html', js: 'text/javascript', css: 'text/css' };

export function crearApp(cfg) {
  const url = cfg.url.replace(/\/$/, '');
  const db = abrirBase(cfg.base, cfg.secreto);
  const ml = crearML({ db, appId: cfg.appId, appSecret: cfg.appSecret, redirect: cfg.redirect || `${url}/conectar/listo`, compartida: cfg.appCompartida, ...cfg.ml });
  const segura = url.startsWith('https') ? '; Secure' : '';

  // Cambiar la clave cierra todas las sesiones abiertas.
  const firma = (t) => createHmac('sha256', `${cfg.secreto}:${cfg.usuario}:${cfg.clave}`).update(t).digest('base64url');
  const igual = (a, b) => timingSafeEqual(createHash('sha256').update(String(a)).digest(), createHash('sha256').update(String(b)).digest());
  const cookies = (req) => Object.fromEntries((req.headers.cookie ?? '').split(/;\s*/).map((c) => [c.slice(0, c.indexOf('=')), c.slice(c.indexOf('=') + 1)]));
  const conSesion = (req) => {
    const [vence, f] = (cookies(req).sesion ?? '').split('.');
    return Boolean(f) && Number(vence) > Date.now() && igual(f, firma(vence));
  };
  let intentos = [];

  const estaticos = {};
  for (const n of ['index.html', 'app.js', 'logica.js', 'sw.js', 'estilo.css']) estaticos['/' + n] = [TIPOS[n.split('.').pop()], archivo(n).replaceAll('{{AGENCIA}}', () => esc(cfg.agencia))];
  estaticos['/'] = estaticos['/index.html'];
  const binario = (n) => readFileSync(new URL(`./public/${n}`, import.meta.url));
  estaticos['/archivo.woff2'] = ['font/woff2', binario('archivo.woff2')];
  for (const n of [180, 192, 512]) estaticos[`/icono-${n}.png`] = ['image/png', binario(`icono-${n}.png`)];
  estaticos['/manifest.webmanifest'] = ['application/manifest+json', JSON.stringify({
    id: '/', name: cfg.agencia, short_name: cfg.agencia, lang: 'es-AR', start_url: '/', scope: '/', display: 'standalone',
    background_color: '#0e0e0e', theme_color: '#0e0e0e',
    icons: [192, 512].flatMap((n) => ['any', 'maskable'].map((purpose) => ({ src: `/icono-${n}.png`, sizes: `${n}x${n}`, type: 'image/png', purpose }))),
  })];

  // Demo pública con pedidos inventados: no lee la base ni usa la sesión.
  const demo = readFileSync(new URL('./demo/demo.html', import.meta.url));

  const cartel = (titulo, texto, boton = '') => `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(titulo)}</title><link rel="stylesheet" href="/estilo.css"></head><body><main class="puerta"><p class="marca">${esc(cfg.agencia)}</p><h1>${esc(titulo)}</h1><p>${esc(texto)}</p>${boton}</main></body></html>`;

  async function cuerpo(req) {
    if (!(req.headers['content-type'] ?? '').startsWith('application/json')) throw Object.assign(new Error('Formato inválido'), { codigo: 415 });
    let t = '';
    for await (const c of req) { t += c; if (t.length > 1e5) throw Object.assign(new Error('Demasiado grande'), { codigo: 413 }); }
    try { return JSON.parse(t || '{}') ?? {}; } catch { throw Object.assign(new Error('Formato inválido'), { codigo: 400 }); }
  }

  async function atender(req, res) {
    const u = new URL(req.url, 'http://x'), ruta = u.pathname, metodo = req.method;
    const enviar = (codigo, tipo, dato, extra = {}) => { res.writeHead(codigo, { 'Content-Type': /^(image|font|application\/pdf)/.test(tipo) ? tipo : `${tipo}; charset=utf-8`, 'Cache-Control': 'no-store', ...extra }); res.end(dato); };
    const json = (d, codigo = 200, extra) => enviar(codigo, 'application/json', JSON.stringify(d), extra);
    const html = (d, codigo = 200) => enviar(codigo, 'text/html', d);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; base-uri 'none'");

    if (ruta === '/salud') return json({ ok: true });
    if (metodo === 'GET' && ruta === '/demo') return enviar(200, 'text/html', demo, {
      'Content-Security-Policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; sandbox allow-scripts allow-forms allow-modals",
    });
    if (metodo === 'GET' && estaticos[ruta]) return enviar(200, ...estaticos[ruta], { 'Cache-Control': 'no-cache' });

    // Direcciones que la app de Mercado Libre de Envíos Posta ya tiene autorizadas.
    if (ruta === '/api/auth/mercadolibre/callback' && metodo === 'GET') {
      const q = new URLSearchParams(['code', 'state', 'error'].flatMap((k) => (u.searchParams.has(k) ? [[k, u.searchParams.get(k)]] : [])));
      res.writeHead(302, { Location: `${url}/conectar/listo?${q}`, 'Cache-Control': 'no-store' });
      return res.end();
    }
    if (['/ml/avisos', '/api/integrations/mercadolibre/notifications'].includes(ruta) && metodo === 'POST') {
      const a = await cuerpo(req);
      json({ ok: true });
      void ml.aviso(a);
      return;
    }

    if (ruta === '/conectar/listo') {
      const estado = u.searchParams.get('state') ?? '';
      if (!estado || cookies(req).conexion !== estado) return html(cartel('No se pudo conectar', 'Abrí de nuevo el link que te mandó la agencia, en este mismo navegador.'), 400);
      if (!u.searchParams.get('code')) return html(cartel('No se conectó la cuenta', 'No diste el permiso en Mercado Libre. Podés abrir el link otra vez cuando quieras.'), 400);
      try {
        const v = await ml.completarAutorizacion(estado, u.searchParams.get('code'));
        void ml.sincronizar(v.id);
        return html(cartel('Cuenta conectada', `Listo, ${v.ml_nick}. ${cfg.agencia} ya puede ver el estado de tus envíos Flex. Podés cerrar esta página.`));
      } catch (e) {
        if (!(e instanceof ErrorConexion)) console.error('[conectar]', e.message);
        return html(cartel('No se pudo conectar', e instanceof ErrorConexion ? e.message : 'Mercado Libre no respondió. Abrí el link otra vez en unos minutos.'), 400);
      }
    }
    const inv = /^\/conectar\/([\w-]{10,40})(\/ir)?$/.exec(ruta);
    if (inv && metodo === 'GET') {
      const v = db.porInvitacion(inv[1]);
      if (!v) return html(cartel('Este link ya no sirve', 'La cuenta ya está conectada o el link fue reemplazado. Pedile uno nuevo a la agencia si hace falta.'), 404);
      if (!cfg.appId || !cfg.appSecret) return html(cartel('Todavía no está lista', 'Falta terminar de configurar la conexión con Mercado Libre. Probá más tarde con este mismo link.'), 503);
      if (!inv[2]) return html(cartel('Conectá tu Mercado Libre', `${cfg.agencia} va a ver tus envíos Flex: estado, comprador, dirección y número de venta. También va a poder imprimir las etiquetas de esos envíos. No toca tus publicaciones ni tus ventas.`, `<a class="boton" href="/conectar/${inv[1]}/ir">Conectar cuenta de ${esc(v.nombre)}</a>`));
      const l = ml.linkAutorizacion(inv[1]);
      res.writeHead(302, { Location: l.url, 'Set-Cookie': `conexion=${l.estado}; Path=/conectar; HttpOnly; SameSite=Lax; Max-Age=900${segura}` });
      return res.end();
    }

    if (ruta === '/api/entrar' && metodo === 'POST') {
      intentos = intentos.filter((t) => t > Date.now() - 10 * 60e3);
      if (intentos.length >= 20) return json({ error: 'Demasiados intentos. Probá en 10 minutos.' }, 429);
      const d = await cuerpo(req);
      if (!(igual(d.usuario ?? '', cfg.usuario) & igual(d.clave ?? '', cfg.clave))) { intentos.push(Date.now()); return json({ error: 'Usuario o clave incorrectos' }, 401); }
      const vence = String(Date.now() + 30 * 864e5);
      return json({ ok: true }, 200, { 'Set-Cookie': `sesion=${vence}.${firma(vence)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${30 * 86400}${segura}` });
    }
    if (ruta === '/api/salir' && metodo === 'POST') return json({ ok: true }, 200, { 'Set-Cookie': `sesion=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${segura}` });

    if (!ruta.startsWith('/api/')) return html(cartel('No existe esta página', 'Revisá el link.'), 404);
    if (!conSesion(req)) return json({ error: 'Hay que ingresar' }, 401);

    if (ruta === '/api/pedidos' && metodo === 'GET') {
      const desde = new Date(Date.now() - 45 * 864e5).toISOString();
      const vs = db.vendedores().filter((v) => v.conectado);
      // La hora que se muestra es la del vendedor más desactualizado.
      const fechas = vs.map((v) => v.sincronizado).filter(Boolean).sort();
      return json({
        ...filtrar(db.pedidos(desde), Object.fromEntries(u.searchParams)),
        vendedores: vs.map(({ id, nombre }) => ({ id, nombre })), sincronizado: fechas[0] ?? null, conError: vs.filter((v) => v.error).map((v) => v.nombre),
      });
    }
    if (ruta === '/api/etiquetas' && metodo === 'POST') {
      const { envios } = await cuerpo(req);
      if (!Array.isArray(envios) || !envios.length || envios.length > 200 || !envios.every((x) => /^\d{1,20}$/.test(x))) return json({ error: 'Elegí entre 1 y 200 etiquetas' }, 400);
      const r = await ml.etiquetas(envios);
      if (!r.pdf) return json({ error: 'Mercado Libre no entregó la etiqueta. Puede que el envío ya haya salido o se haya cancelado.' }, 409);
      return enviar(200, 'application/pdf', r.pdf, { 'X-Fallidas': String(r.fallidas.length) });
    }
    if (ruta === '/api/vendedores' && metodo === 'GET') {
      return json(db.vendedores().map(({ invitacion, ...v }) => ({ ...v, link: invitacion && `${url}/conectar/${invitacion}` })));
    }
    if (ruta === '/api/vendedores' && metodo === 'POST') {
      const nombre = String((await cuerpo(req)).nombre ?? '').trim().slice(0, 80);
      if (!nombre) return json({ error: 'Falta el nombre' }, 400);
      return json({ id: Number(db.crearVendedor(nombre)) }, 201);
    }
    const uno = /^\/api\/vendedores\/(\d+)(\/link)?$/.exec(ruta);
    if (uno) {
      const id = Number(uno[1]);
      if (!db.vendedor(id)) return json({ error: 'No existe ese vendedor' }, 404);
      if (uno[2] && metodo === 'POST') { await cuerpo(req); db.renovarInvitacion(id); return json({ ok: true }); }
      if (!uno[2] && metodo === 'DELETE') { await ml.desvincular(id); db.borrarVendedor(id); return json({ ok: true }); }
    }
    return json({ error: 'No existe' }, 404);
  }

  const servidor = createServer((req, res) => atender(req, res).catch((e) => {
    if (!e.codigo) console.error('[error]', e);
    if (!res.headersSent) res.writeHead(e.codigo ?? 500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: e.codigo ? e.message : 'Algo falló. Probá de nuevo.' }));
  }));
  return { servidor, db, ml };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const e = process.env;
  const faltan = ['URL_PUBLICA', 'SECRETO', 'USUARIO', 'CLAVE'].filter((k) => !e[k]);
  if (faltan.length) { console.error('Faltan variables: ' + faltan.join(', ')); process.exit(1); }
  if (!e.ML_APP_ID || !e.ML_APP_SECRET) console.warn('Falta ML_APP_ID o ML_APP_SECRET: todavía no se pueden conectar vendedores');
  const { servidor, db, ml } = crearApp({
    url: e.URL_PUBLICA, secreto: e.SECRETO, usuario: e.USUARIO, clave: e.CLAVE, agencia: e.AGENCIA || 'Estados Flex',
    base: e.BASE || './data/flex.db', appId: e.ML_APP_ID, appSecret: e.ML_APP_SECRET, redirect: e.ML_REDIRECT_URI, appCompartida: e.ML_APP_COMPARTIDA === '1',
  });
  servidor.listen(Number(e.PORT) || 3000, () => console.log('Lista en el puerto ' + (e.PORT || 3000)));
  // Respaldo por si se pierde algún aviso de Mercado Libre.
  const ciclo = async () => {
    try { await ml.sincronizarTodos(); db.limpiar(new Date(Date.now() - 60 * 864e5).toISOString()); } catch (err) { console.error('[ciclo]', err); }
    setTimeout(ciclo, 3 * 60e3);
  };
  void ciclo();
  process.on('SIGTERM', () => { servidor.close(); servidor.closeAllConnections(); db.cerrar(); process.exit(0); });
}

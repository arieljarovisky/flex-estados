// Conexión con Mercado Libre y sincronización de envíos Flex.
import { createHash, randomBytes } from 'node:crypto';
import { PDFDocument } from 'pdf-lib';
import { etiqueta } from '../public/logica.js';

const DIA = 864e5;
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
/** Todas las fechas se guardan en UTC para poder compararlas. */
const iso = (f) => { const d = new Date(f ?? NaN); return Number.isNaN(d.getTime()) ? null : d.toISOString(); };
/** Mercado Libre tapa datos con XXXX hasta que corresponde mostrarlos. */
const visible = (t) => { const s = String(t ?? '').trim(); return /^[Xx\s*]+$/.test(s) ? '' : s; };

export class ErrorConexion extends Error {}

export function normalizarEnvio(s) {
  const dir = s.destination?.shipping_address ?? s.receiver_address ?? {};
  const calle = visible(dir.address_line) || [visible(dir.street_name), visible(dir.street_number)].filter(Boolean).join(' ');
  const barrio = visible(dir.neighborhood?.name), ciudad = visible(dir.city?.name);
  const tipo = s.logistic?.type ?? s.logistic_type;
  const h = s.status_history ?? {};
  return {
    id: String(s.id),
    // Sin tipo todavía puede resultar Flex: queda en duda y se vuelve a mirar.
    flex: tipo ? Number(tipo === 'self_service') : null,
    status: s.status ?? '',
    substatus: s.substatus ?? null,
    cliente: visible(s.destination?.receiver_name ?? dir.receiver_name),
    direccion: [...new Set([calle, barrio, ciudad].filter(Boolean))].join(', '),
    promesa: iso(s.lead_time?.estimated_delivery_time?.date),
    cambio: iso(h[`date_${s.status}`] ?? s.last_updated),
  };
}

export function crearML({ db, appId, appSecret, redirect, api = 'https://api.mercadolibre.com', auth = 'https://auth.mercadolibre.com.ar', pausa = 800, compartida = false, log = console }) {
  const renovando = new Map();

  async function pedirToken(datos) {
    const r = await fetch(`${api}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({ client_id: appId, client_secret: appSecret, ...datos }),
      signal: AbortSignal.timeout(20000),
    });
    // Solo un rechazo de Mercado Libre obliga a reconectar; una caída suya, no.
    if (r.status === 400 || r.status === 401) throw new ErrorConexion('Hay que volver a conectar la cuenta');
    if (!r.ok) throw new Error(`Mercado Libre respondió ${r.status}`);
    const t = await r.json();
    return { token: t.access_token, refresh: t.refresh_token ?? null, vence: Date.now() + (t.expires_in ?? 21600) * 1000, mlId: t.user_id };
  }

  async function tokenValido(id, rechazado) {
    const v = db.vendedor(id);
    if (!v?.token) throw new ErrorConexion('Cuenta sin conectar');
    const actual = db.accesos(v);
    if (v.vence > Date.now() + 5 * 60e3 && actual.token !== rechazado) return actual.token;
    // El permiso de renovación sirve una sola vez: nunca dos renovaciones juntas.
    if (!renovando.has(id)) {
      renovando.set(id, (async () => {
        if (!actual.refresh) throw new ErrorConexion('Hay que volver a conectar la cuenta');
        const n = await pedirToken({ grant_type: 'refresh_token', refresh_token: actual.refresh });
        db.guardarToken(id, { ...n, refresh: n.refresh ?? actual.refresh });
        return n.token;
      })().finally(() => renovando.delete(id)));
    }
    return renovando.get(id);
  }

  async function leer(id, ruta, binario = false) {
    let rechazado;
    for (let i = 0; i < 4; i++) {
      const token = await tokenValido(id, rechazado);
      const r = await fetch(api + ruta, { headers: { Authorization: `Bearer ${token}`, ...(binario ? {} : { 'x-format-new': 'true' }) }, signal: AbortSignal.timeout(30000) });
      if (r.ok) return binario ? Buffer.from(await r.arrayBuffer()) : r.json();
      if (r.status === 401 && !rechazado) { rechazado = token; continue; }
      if (r.status === 429 || r.status >= 500) { await espera(pausa * (i + 1)); continue; }
      throw Object.assign(new Error(`Mercado Libre respondió ${r.status}`), { status: r.status });
    }
    throw new Error('Mercado Libre no responde');
  }

  async function enTandas(lista, fn) {
    let i = 0;
    await Promise.all(Array.from({ length: 5 }, async () => { while (i < lista.length) await fn(lista[i++]); }));
  }

  async function traerEnvio(vid, envioId) {
    const e = normalizarEnvio(await leer(vid, `/shipments/${envioId}`));
    const previo = db.envio(e.id);
    if (e.flex === 1 && !e.promesa) {
      e.promesa = previo?.promesa ?? null;
      if (!e.promesa || previo.substatus !== e.substatus) {
        try {
          e.promesa = iso((await leer(vid, `/shipments/${envioId}/lead_time`))?.estimated_delivery_time?.date) ?? e.promesa;
        } catch (err) {
          if (err.status !== 404) throw err;
        }
      }
    }
    db.guardarEnvio({ ...e, vendedor_id: vid, cliente: e.cliente || previo?.cliente || '', direccion: e.direccion || previo?.direccion || '' });
  }

  async function guardarOrden(vid, o) {
    let envio = o.shipping?.id;
    if (!envio && !(o.tags ?? []).includes('no_shipping')) envio = (await leer(vid, `/orders/${o.id}`)).shipping?.id;
    if (!envio) return null;
    db.guardarOrden({
      id: String(o.id), vendedor_id: vid, envio: String(envio), venta: String(o.pack_id ?? o.id),
      unidades: (o.order_items ?? []).reduce((n, i) => n + (Number(i.quantity) || 0), 0) || 1,
      vendido: iso(o.date_created) ?? new Date().toISOString(), comprador: visible(o.buyer?.nickname) || null,
    });
    return String(envio);
  }

  const enCurso = new Map();
  function sincronizar(vid) {
    if (!enCurso.has(vid)) enCurso.set(vid, hacerSync(vid).finally(() => enCurso.delete(vid)));
    return enCurso.get(vid);
  }

  async function hacerSync(vid) {
    const v = db.vendedor(vid);
    if (!v?.token) return;
    const inicio = new Date();
    try {
      // Primera vez: 30 días. Después, solo lo que cambió desde la última pasada completa.
      const filtro = v.sincronizado
        ? { 'order.date_last_updated.from': new Date(Date.parse(v.sincronizado) - 15 * 60e3).toISOString() }
        : { 'order.date_created.from': new Date(inicio - 30 * DIA).toISOString() };
      const porMirar = new Set(db.abiertos(vid, new Date(inicio - 30 * DIA).toISOString()));
      let fallas = 0;
      const vistas = new Set();
      for (let offset = 0; ; offset += 50) {
        const p = new URLSearchParams({ seller: v.ml_id, 'order.status': 'paid', sort: 'date_desc', limit: '50', offset: String(offset), ...filtro });
        const lote = (await leer(vid, `/orders/search?${p}`)).results ?? [];
        await enTandas(lote.filter((o) => !vistas.has(o.id)), async (o) => {
          vistas.add(o.id);
          try {
            const envio = await guardarOrden(vid, o);
            if (envio && db.envio(envio)?.flex !== 0) porMirar.add(envio);
          } catch (err) { if (err instanceof ErrorConexion) throw err; fallas++; }
        });
        if (lote.length < 50) break;
      }
      await enTandas([...porMirar], async (id) => {
        try { await traerEnvio(vid, id); } catch (err) { if (err instanceof ErrorConexion) throw err; fallas++; }
      });
      // Si algo falló no se avanza la marca: la próxima pasada lo vuelve a buscar.
      if (fallas) db.marcarError(vid, `No se pudieron leer ${fallas} envíos; se reintenta solo`);
      else db.marcarSync(vid, inicio.toISOString());
    } catch (err) {
      log.warn(`[sync] vendedor ${vid}: ${err.message}`);
      if (db.vendedor(vid)) db.marcarError(vid, err instanceof ErrorConexion ? err.message : 'Mercado Libre no respondió; se reintenta solo');
    }
  }

  /** Junta en un PDF las etiquetas pedidas, de uno o varios vendedores. */
  async function etiquetas(ids) {
    const salida = await PDFDocument.create(), listas = [], fallidas = [], porVendedor = new Map();
    for (const id of new Set(ids)) {
      const e = db.envio(id);
      if (e?.flex !== 1 || !etiqueta(e)) { fallidas.push(id); continue; }
      porVendedor.set(e.vendedor_id, [...(porVendedor.get(e.vendedor_id) ?? []), id]);
    }
    const pedir = async (vid, grupo) => {
      const pdf = await PDFDocument.load(await leer(vid, `/shipment_labels?shipment_ids=${grupo.join(',')}&response_type=pdf`, true));
      for (const hoja of await salida.copyPages(pdf, pdf.getPageIndices())) salida.addPage(hoja);
      listas.push(...grupo);
    };
    for (const [vid, todos] of porVendedor) {
      for (let i = 0; i < todos.length; i += 50) {
        const grupo = todos.slice(i, i + 50);
        try { await pedir(vid, grupo); } catch (err) {
          log.warn(`[etiquetas] vendedor ${vid}: ${err.message}`);
          // Una sola que ya salió hace rechazar a todo el grupo: se piden de a una.
          if (grupo.length === 1 || ![400, 404].includes(err.status)) { fallidas.push(...grupo); continue; }
          for (const id of grupo) { try { await pedir(vid, [id]); } catch { fallidas.push(id); } }
        }
      }
      // Mercado Libre las marca como impresas, y las que fallaron seguramente cambiaron de estado.
      await enTandas(todos, async (id) => { try { await traerEnvio(vid, id); } catch { /* lo trae la próxima pasada */ } });
    }
    return { pdf: listas.length ? Buffer.from(await salida.save()) : null, listas, fallidas };
  }

  const avisos = new Set();
  return {
    sincronizar,
    etiquetas,
    sincronizarTodos: async () => { for (const v of db.conectados()) await sincronizar(v.id); },

    linkAutorizacion(invitacion) {
      const estado = randomBytes(24).toString('base64url'), verificador = randomBytes(32).toString('base64url');
      db.crearOauth(estado, invitacion, verificador);
      const p = new URLSearchParams({
        response_type: 'code', client_id: appId, redirect_uri: redirect, state: estado,
        code_challenge: createHash('sha256').update(verificador).digest('base64url'), code_challenge_method: 'S256',
      });
      return { estado, url: `${auth}/authorization?${p}` };
    },

    async completarAutorizacion(estado, codigo) {
      const o = db.tomarOauth(estado);
      const v = o && db.porInvitacion(o.invitacion);
      if (!v) throw new ErrorConexion('El link venció o ya se usó. Pedile uno nuevo a la agencia.');
      const t = await pedirToken({ grant_type: 'authorization_code', code: codigo, redirect_uri: redirect, code_verifier: o.verificador });
      const otro = db.porMl(t.mlId);
      if (otro && otro.id !== v.id) throw new ErrorConexion('Esa cuenta de Mercado Libre ya está conectada con otro vendedor de la agencia.');
      if (v.ml_id && v.ml_id !== String(t.mlId)) throw new ErrorConexion(`Entraste con otra cuenta. Para reconectar usá ${v.ml_nick}.`);
      const u = await fetch(`${api}/users/${t.mlId}`, { headers: { Authorization: `Bearer ${t.token}` }, signal: AbortSignal.timeout(20000) }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
      db.conectar(v.id, { ...t, nick: u?.nickname ?? String(t.mlId) });
      return db.vendedor(v.id);
    },

    async desvincular(id) {
      const v = db.vendedor(id);
      // El permiso es por aplicación: si otro sistema usa la misma, revocarlo lo desconectaría también de ahí.
      if (!v?.token || compartida) return;
      try {
        const token = await tokenValido(id);
        await fetch(`${api}/users/${v.ml_id}/applications/${appId}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20000) });
      } catch (err) { log.warn(`[ml] no se pudo revocar el permiso: ${err.message}`); }
    },

    /** Aviso de Mercado Libre: solo dice qué mirar, el dato se lee siempre de la API. */
    async aviso({ topic, resource, user_id } = {}) {
      const id = /^\/(?:orders|shipments)\/(\d{1,20})$/.exec(String(resource ?? ''))?.[1];
      const v = id && ['orders_v2', 'shipments'].includes(topic) ? db.porMl(user_id) : null;
      const clave = `${v?.id}:${resource}`;
      if (!v?.token || avisos.has(clave) || avisos.size > 500) return;
      // Un envío que no conocemos llega con su orden.
      if (topic === 'shipments' && (!db.envio(id) || db.envio(id).vendedor_id !== v.id || db.envio(id).flex === 0)) return;
      avisos.add(clave);
      try {
        const envio = topic === 'shipments' ? id : await (async () => {
          const o = await leer(v.id, `/orders/${id}`);
          return o.status === 'paid' || db.envio(o.shipping?.id) ? guardarOrden(v.id, o) : null;
        })();
        if (envio) await traerEnvio(v.id, envio);
      } catch (err) { log.warn(`[aviso] ${resource}: ${err.message}`); }
      finally { avisos.delete(clave); }
    },
  };
}

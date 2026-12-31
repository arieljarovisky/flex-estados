import { DatabaseSync } from 'node:sqlite';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export function abrirBase(ruta, secreto) {
  if (ruta !== ':memory:') mkdirSync(dirname(ruta), { recursive: true });
  const db = new DatabaseSync(ruta);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS vendedores (
      id INTEGER PRIMARY KEY,
      nombre TEXT NOT NULL,
      invitacion TEXT UNIQUE,
      ml_id TEXT UNIQUE,
      ml_nick TEXT,
      token TEXT,
      refresh TEXT,
      vence INTEGER,
      error TEXT,
      sincronizado TEXT
    );
    CREATE TABLE IF NOT EXISTS ordenes (
      id TEXT PRIMARY KEY,
      vendedor_id INTEGER NOT NULL REFERENCES vendedores(id) ON DELETE CASCADE,
      envio TEXT NOT NULL,
      venta TEXT NOT NULL,
      unidades INTEGER NOT NULL,
      vendido TEXT NOT NULL,
      comprador TEXT
    );
    CREATE INDEX IF NOT EXISTS ordenes_envio ON ordenes(envio);
    CREATE TABLE IF NOT EXISTS envios (
      id TEXT PRIMARY KEY,
      vendedor_id INTEGER NOT NULL REFERENCES vendedores(id) ON DELETE CASCADE,
      flex INTEGER,
      status TEXT, substatus TEXT,
      cliente TEXT, direccion TEXT,
      promesa TEXT, cambio TEXT
    );
    CREATE TABLE IF NOT EXISTS oauth (estado TEXT PRIMARY KEY, invitacion TEXT NOT NULL, verificador TEXT NOT NULL, creado INTEGER NOT NULL);
  `);

  // Los accesos a Mercado Libre se guardan cifrados.
  const clave = createHash('sha256').update('tokens:' + secreto).digest();
  const cifrar = (t) => {
    const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', clave, iv);
    const datos = Buffer.concat([c.update(t, 'utf8'), c.final()]);
    return Buffer.concat([iv, c.getAuthTag(), datos]).toString('base64');
  };
  const descifrar = (t) => {
    const b = Buffer.from(t, 'base64'), d = createDecipheriv('aes-256-gcm', clave, b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
  };

  const q = (sql) => db.prepare(sql);
  return {
    cerrar: () => db.close(),
    vendedores: () => q('SELECT id, nombre, invitacion, ml_nick, error, sincronizado, ml_id IS NOT NULL AS conectado FROM vendedores ORDER BY nombre COLLATE NOCASE').all(),
    vendedor: (id) => q('SELECT * FROM vendedores WHERE id = ?').get(id),
    porMl: (mlId) => q('SELECT * FROM vendedores WHERE ml_id = ?').get(String(mlId)),
    porInvitacion: (inv) => q('SELECT * FROM vendedores WHERE invitacion = ?').get(inv),
    conectados: () => q('SELECT * FROM vendedores WHERE token IS NOT NULL').all(),
    crearVendedor: (nombre) => q('INSERT INTO vendedores (nombre, invitacion) VALUES (?, ?)').run(nombre, randomBytes(18).toString('base64url')).lastInsertRowid,
    renovarInvitacion: (id) => q('UPDATE vendedores SET invitacion = ? WHERE id = ?').run(randomBytes(18).toString('base64url'), id),
    borrarVendedor: (id) => q('DELETE FROM vendedores WHERE id = ?').run(id),
    conectar: (id, { mlId, nick, token, refresh, vence }) =>
      q('UPDATE vendedores SET ml_id=?, ml_nick=?, token=?, refresh=?, vence=?, error=NULL, invitacion=NULL WHERE id=?').run(String(mlId), nick, cifrar(token), refresh ? cifrar(refresh) : null, vence, id),
    guardarToken: (id, { token, refresh, vence }) => q('UPDATE vendedores SET token=?, refresh=?, vence=?, error=NULL WHERE id=?').run(cifrar(token), cifrar(refresh), vence, id),
    accesos: (v) => ({ token: descifrar(v.token), refresh: v.refresh ? descifrar(v.refresh) : null }),
    marcarError: (id, error) => q('UPDATE vendedores SET error=? WHERE id=?').run(error, id),
    marcarSync: (id, fecha) => q('UPDATE vendedores SET sincronizado=?, error=NULL WHERE id=?').run(fecha, id),
    crearOauth: (estado, invitacion, verificador) => {
      q('DELETE FROM oauth WHERE creado < ?').run(Date.now() - 15 * 60e3);
      q('INSERT INTO oauth VALUES (?,?,?,?)').run(estado, invitacion, verificador, Date.now());
    },
    tomarOauth: (estado) => q('DELETE FROM oauth WHERE estado = ? AND creado >= ? RETURNING *').get(estado, Date.now() - 15 * 60e3),
    guardarOrden: (o) => q(`INSERT INTO ordenes VALUES (?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET envio=excluded.envio, venta=excluded.venta, unidades=excluded.unidades, comprador=excluded.comprador`)
      .run(o.id, o.vendedor_id, o.envio, o.venta, o.unidades, o.vendido, o.comprador),
    envio: (id) => q('SELECT * FROM envios WHERE id = ?').get(String(id)),
    guardarEnvio: (e) => q(`INSERT INTO envios VALUES (?,?,?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET flex=excluded.flex, status=excluded.status, substatus=excluded.substatus, cliente=excluded.cliente,
        direccion=excluded.direccion, promesa=excluded.promesa, cambio=excluded.cambio`)
      .run(e.id, e.vendedor_id, e.flex, e.status, e.substatus, e.cliente, e.direccion, e.promesa, e.cambio),
    abiertos: (vendedorId, desde) => q(`SELECT DISTINCT e.id FROM envios e JOIN ordenes o ON o.envio = e.id
      WHERE e.vendedor_id = ? AND (e.flex = 1 OR e.flex IS NULL) AND e.status NOT IN ('delivered','cancelled') AND o.vendido >= ?`).all(vendedorId, desde).map((r) => r.id),
    pedidos: (desde) => q(`SELECT e.id AS envio, e.vendedor_id, v.nombre AS vendedor, e.status, e.substatus,
        COALESCE(NULLIF(e.cliente,''), MIN(o.comprador), 'Sin nombre') AS cliente, e.direccion, e.promesa, e.cambio,
        MIN(o.venta) AS venta, SUM(o.unidades) AS unidades, MIN(o.vendido) AS vendido
      FROM envios e JOIN ordenes o ON o.envio = e.id JOIN vendedores v ON v.id = e.vendedor_id
      WHERE e.flex = 1 GROUP BY e.id HAVING MIN(o.vendido) >= ?`).all(desde),
    limpiar: (antes) => {
      q('DELETE FROM ordenes WHERE vendido < ?').run(antes);
      q('DELETE FROM envios WHERE id NOT IN (SELECT envio FROM ordenes)').run();
    },
  };
}

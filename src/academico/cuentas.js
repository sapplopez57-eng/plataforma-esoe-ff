'use strict';

const crypto = require('node:crypto');
const express = require('express');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CORREO = /^[^@\s]{1,64}@[^@\s]+\.[^@\s]{2,}$/;
const ROLES = Object.freeze({ ESTUDIANTE: 'estudiantes', CATEDRATICO: 'catedraticos', ADMIN: null });
const ALFABETO = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';

function claveTemporal() {
  const bytes = crypto.randomBytes(18);
  const cuerpo = Array.from(bytes, (b) => ALFABETO[b % ALFABETO.length]).join('');
  return `${cuerpo.slice(0, 6)}-${cuerpo.slice(6, 12)}-${cuerpo.slice(12)}`;
}

function yaPermitido(error) {
  const errores = (error && error.errors) || [];
  return errores.some((e) => /duplicate|exists/i.test(String(e.code || '')));
}

async function permitirAltaTemporal(cliente, correo) {
  try {
    const permiso = await cliente.allowlistIdentifiers.createAllowlistIdentifier({ identifier: correo, notify: false });
    return permiso.id;
  } catch (error) {
    if (yaPermitido(error)) return null;
    throw error;
  }
}

function proveedorClerk(auth) {
  return {
    async crear({ correo, nombres, apellidos, clave, rol }) {
      if (!auth.cliente) throw Object.assign(new Error('El inicio de sesion no esta configurado.'), { status: 503 });
      const permiso = await permitirAltaTemporal(auth.cliente, correo);
      try {
        const cuenta = await auth.cliente.users.createUser({
          emailAddress: [correo], password: clave, firstName: nombres, lastName: apellidos,
          publicMetadata: { rol }, skipPasswordChecks: false
        });
        return { id: cuenta.id };
      } finally {
        if (permiso) await auth.cliente.allowlistIdentifiers.deleteAllowlistIdentifier(permiso).catch(() => {});
      }
    },
    async eliminar(id) {
      if (auth.cliente) await auth.cliente.users.deleteUser(id);
    },
    async cambiarClave(id, clave) {
      if (!auth.cliente) throw Object.assign(new Error('El inicio de sesion no esta configurado.'), { status: 503 });
      await auth.cliente.users.updateUser(id, { password: clave, signOutOfOtherSessions: true });
    },
    async bloquear(id, bloqueado) {
      if (!auth.cliente) return;
      if (bloqueado) await auth.cliente.users.banUser(id);
      else await auth.cliente.users.unbanUser(id);
    }
  };
}

function correoRepetido(error) {
  const errores = (error && error.errors) || [];
  return errores.some((e) => e.code === 'form_identifier_exists');
}

function crearRutasDeCuentas({ auth, db, permisos, proveedorDeCuentas }) {
  const rutas = express.Router();
  if (!db) return rutas;
  const proveedor = proveedorDeCuentas || proveedorClerk(auth);
  const soloAdministracion = [auth.exigirRol('ADMIN'), permisos.resolverVinculo];

  rutas.get('/cuentas', ...soloAdministracion, async (req, res, next) => {
    try {
      const { rows } = await db.consultar(
        `SELECT id, username AS correo, rol, nombre_completo, referencia_id, activo, es_root, ultimo_acceso, creado_en
           FROM usuarios WHERE institucion_id = $1 ORDER BY rol, nombre_completo`, [req.vinculo.institucionId]);
      res.set('Cache-Control', 'no-store');
      res.json({ cuentas: rows });
    } catch (error) {
      next(error);
    }
  });

  rutas.post('/cuentas', ...soloAdministracion, async (req, res, next) => {
    const cuerpo = req.body || {};
    const rol = String(cuerpo.rol || '').toUpperCase();
    const correo = String(cuerpo.correo || '').trim().toLowerCase();
    const campos = {};
    if (!Object.prototype.hasOwnProperty.call(ROLES, rol)) campos.rol = 'Elija estudiante, catedratico o administracion.';
    if (!CORREO.test(correo) || correo.length > 60) campos.correo = 'Indique un correo valido de hasta 60 caracteres.';
    const tabla = ROLES[rol];
    if (tabla && !UUID.test(String(cuerpo.referencia_id || ''))) campos.referencia_id = 'Elija el expediente de la persona.';
    if (!tabla && !String(cuerpo.nombre || '').trim()) campos.nombre = 'Indique el nombre de la persona.';
    if (Object.keys(campos).length) return res.status(422).json({ error: 'Hay datos que corregir.', campos });

    try {
      let nombres = String(cuerpo.nombre || '').trim().slice(0, 75);
      let apellidos = '';
      if (tabla) {
        const { rows } = await db.consultar(
          `SELECT nombres, apellidos FROM ${tabla} WHERE id = $1 AND institucion_id = $2`,
          [cuerpo.referencia_id, req.vinculo.institucionId]);
        if (!rows.length) return res.status(404).json({ error: 'Expediente no encontrado en esta institucion.' });
        ({ nombres, apellidos } = rows[0]);
        const ya = await db.consultar(
          'SELECT 1 FROM usuarios WHERE referencia_id = $1 AND institucion_id = $2', [cuerpo.referencia_id, req.vinculo.institucionId]);
        if (ya.rows.length) return res.status(409).json({ error: 'Esa persona ya tiene una cuenta de acceso.', codigo: 'YA_TIENE_CUENTA' });
      }
      const existe = await db.consultar('SELECT 1 FROM usuarios WHERE username = $1', [correo]);
      if (existe.rows.length) return res.status(409).json({ error: 'Ese correo ya tiene una cuenta.', campos: { correo: 'Ya existe.' } });

      const clave = claveTemporal();
      let cuenta;
      try {
        cuenta = await proveedor.crear({ correo, nombres, apellidos, clave, rol });
      } catch (error) {
        if (correoRepetido(error)) return res.status(409).json({ error: 'Ese correo ya tiene una cuenta.', campos: { correo: 'Ya existe.' } });
        throw error;
      }
      try {
        const { rows } = await db.consultar(
          `INSERT INTO usuarios (username, proveedor_id, rol, nombre_completo, institucion_id, referencia_id, activo)
           VALUES ($1, $2, $3, $4, $5, $6, TRUE)
           RETURNING id, username AS correo, rol, nombre_completo, referencia_id, activo`,
          [correo, cuenta.id, rol, `${nombres} ${apellidos}`.trim().slice(0, 150), req.vinculo.institucionId, tabla ? cuerpo.referencia_id : null]);
        res.status(201).json({ cuenta: rows[0], claveTemporal: clave });
      } catch (error) {
        await proveedor.eliminar(cuenta.id).catch(() => {});
        throw error;
      }
    } catch (error) {
      next(error);
    }
  });

  async function cuentaAjena(req, res) {
    if (!UUID.test(req.params.id)) { res.status(404).json({ error: 'Cuenta no encontrada.' }); return null; }
    const { rows } = await db.consultar(
      'SELECT id, proveedor_id, es_root FROM usuarios WHERE id = $1 AND institucion_id = $2', [req.params.id, req.vinculo.institucionId]);
    if (!rows.length) { res.status(404).json({ error: 'Cuenta no encontrada.' }); return null; }
    if (rows[0].id === req.vinculo.usuarioLocalId || rows[0].es_root) {
      res.status(403).json({ error: 'Esta cuenta no se puede modificar desde aqui.', codigo: 'CUENTA_PROTEGIDA' });
      return null;
    }
    return rows[0];
  }

  rutas.patch('/cuentas/:id/estado', ...soloAdministracion, async (req, res, next) => {
    try {
      if (typeof (req.body || {}).activo !== 'boolean') return res.status(422).json({ error: 'Indique si la cuenta queda activa.' });
      const cuenta = await cuentaAjena(req, res);
      if (!cuenta) return;
      await proveedor.bloquear(cuenta.proveedor_id, !req.body.activo);
      await db.consultar('UPDATE usuarios SET activo = $1 WHERE id = $2', [req.body.activo, cuenta.id]);
      res.json({ activo: req.body.activo });
    } catch (error) {
      next(error);
    }
  });

  rutas.post('/cuentas/:id/clave', ...soloAdministracion, async (req, res, next) => {
    try {
      const cuenta = await cuentaAjena(req, res);
      if (!cuenta) return;
      const clave = claveTemporal();
      await proveedor.cambiarClave(cuenta.proveedor_id, clave);
      res.json({ claveTemporal: clave });
    } catch (error) {
      next(error);
    }
  });

  return rutas;
}

module.exports = { crearRutasDeCuentas, claveTemporal, proveedorClerk };

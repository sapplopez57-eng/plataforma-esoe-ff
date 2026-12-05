'use strict';

const express = require('express');
const { esUuid } = require('../permisos');
const { crearActorAuditado } = require('../actor-auditado');
const { conTope, avisarSiTopa } = require('../tope-de-listado');

const CATEGORIAS = Object.freeze(['ACCESO', 'CALIFICACIONES', 'ASISTENCIA', 'AULA_VIRTUAL', 'PLATAFORMAS', 'OTRO']);
const ESTADOS = Object.freeze(['ABIERTA', 'EN_PROCESO', 'RESUELTA', 'CERRADA']);
const ORIGENES = Object.freeze(['PLATAFORMA', 'ASISTENTE', 'CONTROL_ASISTENCIA']);
const ESTADOS_ASISTENCIA = Object.freeze(['PRESENTE', 'AUSENTE', 'TARDANZA', 'EXCUSA']);
const MAXIMO_ABIERTAS = 10;
const LIMITE_LISTADO = 200;
const LIMITE_MENSAJES = 500;

const TRANSICIONES_DE_QUIEN_ATIENDE = Object.freeze({
  ABIERTA: ['EN_PROCESO', 'RESUELTA'],
  EN_PROCESO: ['RESUELTA'],
  RESUELTA: ['EN_PROCESO', 'CERRADA'],
  CERRADA: []
});
const TRANSICIONES_DE_QUIEN_SOLICITA = Object.freeze({
  ABIERTA: ['CERRADA'],
  EN_PROCESO: ['CERRADA'],
  RESUELTA: ['CERRADA'],
  CERRADA: []
});
const NOMBRE_DE_ESTADO = Object.freeze({
  ABIERTA: 'abierta', EN_PROCESO: 'en proceso', RESUELTA: 'resuelta', CERRADA: 'cerrada'
});

const NO_EXISTE = 'Solicitud no encontrada.';
const privado = (res) => res.set('Cache-Control', 'no-store');
const rechazar = (res, campos) => res.status(422).json({ error: 'Hay datos que corregir.', campos });

function textoLimpio(valor, maximo, campo, campos, { obligatorio = true } = {}) {
  if (valor === undefined || valor === null || valor === '') {
    if (obligatorio) campos[campo] = 'Es obligatorio.';
    return null;
  }
  if (typeof valor !== 'string') {
    campos[campo] = 'Debe ser texto.';
    return null;
  }
  const limpio = valor.replace(/\r\n/g, '\n').trim();
  if (!limpio) {
    if (obligatorio) campos[campo] = 'Es obligatorio.';
    return null;
  }
  if (limpio.length > maximo) {
    campos[campo] = `Admite hasta ${maximo} caracteres.`;
    return null;
  }
  return limpio;
}

function validarSolicitud(cuerpo) {
  const datos = {};
  const campos = {};
  const c = cuerpo && typeof cuerpo === 'object' && !Array.isArray(cuerpo) ? cuerpo : {};
  datos.asunto = textoLimpio(c.asunto, 150, 'asunto', campos);
  datos.descripcion = textoLimpio(c.descripcion, 4000, 'descripcion', campos);
  if (c.origen === undefined) datos.origen = 'PLATAFORMA';
  else if (ORIGENES.includes(c.origen)) datos.origen = c.origen;
  else campos.origen = `Valor no admitido. Use: ${ORIGENES.join(', ')}.`;
  if (c.reclamo !== undefined && c.reclamo !== null) {
    const r = c.reclamo;
    if (typeof r !== 'object' || Array.isArray(r)) {
      campos.reclamo = 'Debe indicar la sesion y el estado que corresponde.';
    } else {
      if (!esUuid(r.sesionId)) campos['reclamo.sesionId'] = 'Debe ser un identificador valido.';
      if (!ESTADOS_ASISTENCIA.includes(r.estadoReclamado)) {
        campos['reclamo.estadoReclamado'] = `Valor no admitido. Use: ${ESTADOS_ASISTENCIA.join(', ')}.`;
      }
      datos.reclamo = { sesionId: r.sesionId, estadoReclamado: r.estadoReclamado };
    }
    if (c.categoria !== undefined && c.categoria !== 'ASISTENCIA') {
      campos.categoria = 'Un reclamo de asistencia va en la categoria ASISTENCIA.';
    }
    datos.categoria = 'ASISTENCIA';
  } else if (CATEGORIAS.includes(c.categoria)) {
    datos.categoria = c.categoria;
  } else {
    campos.categoria = `Valor no admitido. Use: ${CATEGORIAS.join(', ')}.`;
  }
  return { datos, campos };
}

const LECTURA = `s.id, s.folio::int AS folio, s.categoria, s.origen, s.asunto, s.descripcion, s.estado,
  s.rol_solicitante, s.solicitante_id, u.nombre_completo AS solicitante_nombre,
  s.clase_id, c.codigo_clase, m.nombre AS materia_nombre, c.catedratico_id,
  s.detalle_asistencia_id, to_char(sa.fecha, 'YYYY-MM-DD') AS fecha_sesion, sa.id AS sesion_id,
  s.estado_asistencia_registrado, s.estado_asistencia_reclamado, d.estado AS estado_asistencia_actual,
  s.correccion_aplicada, s.atendida_por, a.nombre_completo AS atendida_por_nombre,
  s.creada_en, s.actualizada_en, s.resuelta_en,
  (SELECT count(*)::int FROM mensajes_soporte ms WHERE ms.solicitud_id = s.id AND NOT ms.del_sistema) AS mensajes`;

const DESDE = `FROM solicitudes_soporte s
  JOIN usuarios u ON u.id = s.solicitante_id
  LEFT JOIN usuarios a ON a.id = s.atendida_por
  LEFT JOIN clases c ON c.id = s.clase_id
  LEFT JOIN materias m ON m.id = c.materia_id
  LEFT JOIN detalle_asistencia d ON d.id = s.detalle_asistencia_id
  LEFT JOIN sesiones_asistencia sa ON sa.id = d.sesion_id`;

function filtroDeVisibilidad(req, parametros) {
  const { rol } = req.identidad;
  parametros.push(req.vinculo.institucionId);
  const condiciones = [`s.institucion_id = $${parametros.length}`];
  if (rol === 'ADMIN') return condiciones;
  parametros.push(req.vinculo.usuarioLocalId);
  const propio = `s.solicitante_id = $${parametros.length}`;
  if (rol === 'CATEDRATICO' && esUuid(req.vinculo.referenciaId)) {
    parametros.push(req.vinculo.referenciaId);
    condiciones.push(`(${propio} OR (s.categoria = 'ASISTENCIA' AND c.catedratico_id = $${parametros.length}))`);
  } else {
    condiciones.push(propio);
  }
  return condiciones;
}

function papelEn(req, fila) {
  const solicita = fila.solicitante_id === req.vinculo.usuarioLocalId;
  const atiende = req.identidad.rol === 'ADMIN'
    || (req.identidad.rol === 'CATEDRATICO' && fila.categoria === 'ASISTENCIA' && fila.clase_id
      && fila.catedratico_id === req.vinculo.referenciaId && !solicita);
  return { solicita, atiende };
}

function transicionesPermitidas(fila, { solicita, atiende }) {
  const posibles = new Set([
    ...(atiende ? TRANSICIONES_DE_QUIEN_ATIENDE[fila.estado] : []),
    ...(solicita ? TRANSICIONES_DE_QUIEN_SOLICITA[fila.estado] : [])
  ]);
  if (fila.correccion_aplicada) posibles.delete('EN_PROCESO');
  return posibles;
}

function presentar(req, fila) {
  const { solicita, atiende } = papelEn(req, fila);
  const visible = { ...fila };
  delete visible.catedratico_id;
  const transiciones = transicionesPermitidas(fila, { solicita, atiende });
  return {
    ...visible,
    puede: {
      atender: atiende,
      responder: fila.estado !== 'CERRADA' && (atiende || solicita),
      cambiarA: [...transiciones],
      corregirAsistencia: atiende && Boolean(fila.detalle_asistencia_id) && !fila.correccion_aplicada
        && fila.estado !== 'CERRADA'
        && fila.estado_asistencia_actual === fila.estado_asistencia_registrado
    }
  };
}

function crearRutasDeSoporte({ auth, db, permisos, registro }) {
  const rutas = express.Router();
  if (!db) return rutas;

  const { resolverVinculo } = permisos;
  const conSesion = [auth.exigirSesion, resolverVinculo];
  const comoUsuario = crearActorAuditado(db);

  async function leerVisible(req, id, consultar = db.consultar.bind(db), { bloquear = false } = {}) {
    const parametros = [id];
    const condiciones = filtroDeVisibilidad(req, parametros);
    const { rows } = await consultar(
      `SELECT ${LECTURA} ${DESDE} WHERE s.id = $1 AND ${condiciones.join(' AND ')}
       ${bloquear ? 'FOR UPDATE OF s' : ''}`, parametros);
    return rows[0] || null;
  }

  async function nombreDe(consultar, usuarioLocalId) {
    const { rows } = await consultar('SELECT nombre_completo FROM usuarios WHERE id = $1', [usuarioLocalId]);
    return rows[0] ? rows[0].nombre_completo : 'Usuario';
  }

  async function anotar(consultar, req, solicitud, cuerpo, { delSistema }) {
    await consultar(
      `INSERT INTO mensajes_soporte (institucion_id, solicitud_id, autor_id, autor_nombre, autor_rol, cuerpo, del_sistema)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [req.vinculo.institucionId, solicitud.id, req.vinculo.usuarioLocalId,
        await nombreDe(consultar, req.vinculo.usuarioLocalId), req.identidad.rol, cuerpo, delSistema]);
  }

  rutas.get('/soporte/solicitudes', ...conSesion, async (req, res, next) => {
    try {
      const parametros = [];
      const condiciones = filtroDeVisibilidad(req, parametros);
      const { estado, categoria, clase_id: claseId } = req.query;
      if (estado !== undefined) {
        if (estado === 'PENDIENTES') condiciones.push("s.estado IN ('ABIERTA', 'EN_PROCESO')");
        else if (ESTADOS.includes(estado)) {
          parametros.push(estado);
          condiciones.push(`s.estado = $${parametros.length}`);
        } else return rechazar(res, { estado: `Valor no admitido. Use: PENDIENTES, ${ESTADOS.join(', ')}.` });
      }
      if (categoria !== undefined) {
        if (!CATEGORIAS.includes(categoria)) return rechazar(res, { categoria: `Valor no admitido. Use: ${CATEGORIAS.join(', ')}.` });
        parametros.push(categoria);
        condiciones.push(`s.categoria = $${parametros.length}`);
      }
      if (claseId !== undefined) {
        if (!esUuid(claseId)) return rechazar(res, { clase_id: 'Debe ser un identificador valido.' });
        parametros.push(claseId);
        condiciones.push(`s.clase_id = $${parametros.length}`);
      }
      const { rows } = await db.consultar(conTope(
        `SELECT ${LECTURA} ${DESDE} WHERE ${condiciones.join(' AND ')}
          ORDER BY (s.estado IN ('ABIERTA', 'EN_PROCESO')) DESC, s.actualizada_en DESC`, LIMITE_LISTADO), parametros);
      avisarSiTopa(req.registro || registro, rows, 'solicitudes_soporte', LIMITE_LISTADO);
      privado(res).json({ solicitudes: rows.map((f) => presentar(req, f)) });
    } catch (error) {
      next(error);
    }
  });

  rutas.get('/soporte/solicitudes/:id', ...conSesion, async (req, res, next) => {
    if (!esUuid(req.params.id)) return res.status(404).json({ error: NO_EXISTE });
    try {
      const fila = await leerVisible(req, req.params.id);
      if (!fila) return res.status(404).json({ error: NO_EXISTE });
      const { rows: mensajes } = await db.consultar(conTope(
        `SELECT id, autor_nombre, autor_rol, cuerpo, del_sistema, creado_en,
                (autor_id = $2) AS propio
           FROM mensajes_soporte WHERE solicitud_id = $1 ORDER BY creado_en, id`, LIMITE_MENSAJES),
      [fila.id, req.vinculo.usuarioLocalId]);
      privado(res).json({ solicitud: presentar(req, fila), mensajes });
    } catch (error) {
      next(error);
    }
  });

  rutas.post('/soporte/solicitudes', ...conSesion, async (req, res, next) => {
    const { datos, campos } = validarSolicitud(req.body);
    if (Object.keys(campos).length) return rechazar(res, campos);
    if (!esUuid(req.vinculo.usuarioLocalId)) return res.status(403).json({ error: 'Su cuenta no puede abrir solicitudes.' });
    try {
      let reclamo = null;
      if (datos.reclamo) {
        if (req.identidad.rol !== 'ESTUDIANTE' || !esUuid(req.vinculo.referenciaId)) {
          return res.status(403).json({ error: 'Solo el estudiante puede reclamar su propio registro de asistencia.', codigo: 'NO_ES_SUYO' });
        }
        const { rows } = await db.consultar(
          `SELECT d.id AS detalle_id, d.estado, s.clase_id
             FROM detalle_asistencia d
             JOIN sesiones_asistencia s ON s.id = d.sesion_id
             JOIN clases c ON c.id = s.clase_id
            WHERE s.id = $1 AND d.estudiante_id = $2 AND c.institucion_id = $3`,
          [datos.reclamo.sesionId, req.vinculo.referenciaId, req.vinculo.institucionId]);
        if (!rows.length) return res.status(404).json({ error: 'No hay un registro de asistencia suyo en esa sesion.' });
        reclamo = rows[0];
        if (reclamo.estado === datos.reclamo.estadoReclamado) {
          return rechazar(res, { 'reclamo.estadoReclamado': 'Es el mismo estado que ya tiene registrado.' });
        }
      }
      const creada = await comoUsuario(req, async (consultar) => {
        await consultar('SELECT pg_advisory_xact_lock(hashtext($1))', [`soporte:${req.vinculo.usuarioLocalId}`]);
        const { rows: [{ abiertas }] } = await consultar(
          `SELECT count(*)::int AS abiertas FROM solicitudes_soporte
            WHERE solicitante_id = $1 AND estado IN ('ABIERTA', 'EN_PROCESO')`, [req.vinculo.usuarioLocalId]);
        if (abiertas >= MAXIMO_ABIERTAS) return { tope: true };
        const { rows: [fila] } = await consultar(
          `INSERT INTO solicitudes_soporte
             (institucion_id, solicitante_id, rol_solicitante, categoria, origen, asunto, descripcion,
              clase_id, detalle_asistencia_id, estado_asistencia_registrado, estado_asistencia_reclamado)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
          [req.vinculo.institucionId, req.vinculo.usuarioLocalId, req.identidad.rol, datos.categoria, datos.origen,
            datos.asunto, datos.descripcion, reclamo ? reclamo.clase_id : null, reclamo ? reclamo.detalle_id : null,
            reclamo ? reclamo.estado : null, reclamo ? datos.reclamo.estadoReclamado : null]);
        return { fila };
      });
      if (creada.tope) {
        return res.status(429).json({
          error: `Tiene ${MAXIMO_ABIERTAS} solicitudes pendientes. Espere a que se atiendan o cierre alguna antes de abrir otra.`,
          codigo: 'DEMASIADAS_ABIERTAS'
        });
      }
      const fila = await leerVisible(req, creada.fila.id);
      privado(res).status(201).json({ solicitud: presentar(req, fila) });
    } catch (error) {
      if (error && error.code === '23505' && String(error.constraint) === 'solicitudes_soporte_un_reclamo_abierto') {
        return res.status(409).json({ error: 'Ya tiene un reclamo pendiente sobre ese registro de asistencia.', codigo: 'RECLAMO_PENDIENTE' });
      }
      next(error);
    }
  });

  rutas.post('/soporte/solicitudes/:id/mensajes', ...conSesion, async (req, res, next) => {
    if (!esUuid(req.params.id)) return res.status(404).json({ error: NO_EXISTE });
    const campos = {};
    const cuerpo = textoLimpio(req.body && req.body.cuerpo, 4000, 'cuerpo', campos);
    if (Object.keys(campos).length) return rechazar(res, campos);
    try {
      const resultado = await comoUsuario(req, async (consultar) => {
        const fila = await leerVisible(req, req.params.id, consultar, { bloquear: true });
        if (!fila) return { estado: 404 };
        const { solicita, atiende } = papelEn(req, fila);
        if (!solicita && !atiende) return { estado: 403 };
        if (fila.estado === 'CERRADA') return { estado: 409 };
        await anotar(consultar, req, fila, cuerpo, { delSistema: false });
        if (atiende && !solicita && fila.estado === 'ABIERTA') {
          await consultar(
            "UPDATE solicitudes_soporte SET estado = 'EN_PROCESO', atendida_por = $2 WHERE id = $1",
            [fila.id, req.vinculo.usuarioLocalId]);
        } else if (solicita && fila.estado === 'RESUELTA' && !fila.correccion_aplicada) {
          await consultar(
            "UPDATE solicitudes_soporte SET estado = 'ABIERTA', resuelta_en = NULL WHERE id = $1", [fila.id]);
          await anotar(consultar, req, fila, 'La solicitud se reabrio con una nueva respuesta de quien la presento.', { delSistema: true });
        } else {
          await consultar('UPDATE solicitudes_soporte SET actualizada_en = CURRENT_TIMESTAMP WHERE id = $1', [fila.id]);
        }
        return { estado: 201 };
      });
      if (resultado.estado === 404) return res.status(404).json({ error: NO_EXISTE });
      if (resultado.estado === 403) return res.status(403).json({ error: 'No participa en esta solicitud.', codigo: 'NO_ES_SUYO' });
      if (resultado.estado === 409) return res.status(409).json({ error: 'La solicitud esta cerrada.', codigo: 'SOLICITUD_CERRADA' });
      const fila = await leerVisible(req, req.params.id);
      privado(res).status(201).json({ solicitud: presentar(req, fila) });
    } catch (error) {
      next(error);
    }
  });

  rutas.put('/soporte/solicitudes/:id/estado', ...conSesion, async (req, res, next) => {
    if (!esUuid(req.params.id)) return res.status(404).json({ error: NO_EXISTE });
    const c = req.body && typeof req.body === 'object' ? req.body : {};
    const campos = {};
    if (!ESTADOS.includes(c.estado)) campos.estado = `Valor no admitido. Use: ${ESTADOS.join(', ')}.`;
    if (c.aplicarCorreccion !== undefined && typeof c.aplicarCorreccion !== 'boolean') {
      campos.aplicarCorreccion = 'Debe ser verdadero o falso.';
    }
    const nota = textoLimpio(c.nota, 4000, 'nota', campos, { obligatorio: false });
    if (c.aplicarCorreccion === true && c.estado !== 'RESUELTA') {
      campos.aplicarCorreccion = 'La correccion de asistencia se aplica al resolver la solicitud.';
    }
    if (Object.keys(campos).length) return rechazar(res, campos);
    try {
      const resultado = await comoUsuario(req, async (consultar) => {
        const fila = await leerVisible(req, req.params.id, consultar, { bloquear: true });
        if (!fila) return { estado: 404 };
        const { solicita, atiende } = papelEn(req, fila);
        const permitidas = transicionesPermitidas(fila, { solicita, atiende });
        if (!solicita && !atiende) return { estado: 403, error: 'No participa en esta solicitud.' };
        if (!permitidas.has(c.estado)) {
          return { estado: 409, error: `No se puede pasar de ${NOMBRE_DE_ESTADO[fila.estado]} a ${NOMBRE_DE_ESTADO[c.estado]}.` };
        }
        let corregida = false;
        if (c.aplicarCorreccion === true) {
          if (!atiende || !fila.detalle_asistencia_id) {
            return { estado: 409, error: 'Esta solicitud no tiene un registro de asistencia que corregir.' };
          }
          if (fila.correccion_aplicada) return { estado: 409, error: 'La correccion ya se aplico.' };
          const { rowCount } = await consultar(
            `UPDATE detalle_asistencia
                SET estado = $2, observacion = left($4, 255)
              WHERE id = $1 AND estado = $3`,
            [fila.detalle_asistencia_id, fila.estado_asistencia_reclamado, fila.estado_asistencia_registrado,
              `Corregida por la solicitud de soporte ${fila.folio}`]);
          if (rowCount !== 1) {
            return { estado: 409, error: 'El registro de asistencia cambio desde que se presento el reclamo. Reviselo antes de corregir.', codigo: 'ASISTENCIA_CAMBIO' };
          }
          corregida = true;
        }
        const cierra = c.estado === 'RESUELTA' || c.estado === 'CERRADA';
        await consultar(
          `UPDATE solicitudes_soporte
              SET estado = $2,
                  resuelta_en = CASE WHEN $3 THEN COALESCE(resuelta_en, CURRENT_TIMESTAMP) ELSE NULL END,
                  correccion_aplicada = correccion_aplicada OR $4,
                  atendida_por = CASE WHEN $5 THEN $6::uuid ELSE atendida_por END
            WHERE id = $1`,
          [fila.id, c.estado, cierra, corregida, atiende && !solicita, req.vinculo.usuarioLocalId]);
        const partes = [`Estado: ${NOMBRE_DE_ESTADO[fila.estado]} a ${NOMBRE_DE_ESTADO[c.estado]}.`];
        if (corregida) {
          partes.push(`Asistencia del ${fila.fecha_sesion} corregida de ${fila.estado_asistencia_registrado} a ${fila.estado_asistencia_reclamado}.`);
        }
        await anotar(consultar, req, fila, partes.join(' '), { delSistema: true });
        if (nota) await anotar(consultar, req, fila, nota, { delSistema: false });
        return { estado: 200 };
      });
      if (resultado.estado === 404) return res.status(404).json({ error: NO_EXISTE });
      if (resultado.estado !== 200) {
        return res.status(resultado.estado).json({ error: resultado.error, ...(resultado.codigo ? { codigo: resultado.codigo } : {}) });
      }
      const fila = await leerVisible(req, req.params.id);
      privado(res).json({ solicitud: presentar(req, fila) });
    } catch (error) {
      next(error);
    }
  });

  return rutas;
}

module.exports = { crearRutasDeSoporte, validarSolicitud, CATEGORIAS, ESTADOS, MAXIMO_ABIERTAS };

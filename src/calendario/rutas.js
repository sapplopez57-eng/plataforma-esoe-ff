'use strict';

const express = require('express');
const { esUuid } = require('../permisos');
const { crearActorAuditado } = require('../actor-auditado');
const { conTope, avisarSiTopa } = require('../tope-de-listado');

const ALCANCES = Object.freeze(['PERSONAL', 'CLASE', 'INSTITUCION']);
const TIPOS = Object.freeze(['CLASE', 'EXAMEN', 'ENTREGA', 'REUNION', 'ACTIVIDAD', 'FERIADO', 'RECORDATORIO']);
const ANTICIPACIONES = Object.freeze([0, 5, 10, 15, 30, 60, 120, 1440, 2880, 10080]);
const MAXIMO_RECORDATORIOS = 5;
const MAXIMO_DIAS_CONSULTA = 100;
const MAXIMO_DIAS_EXPORTACION = 400;
const LIMITE_ELEMENTOS = 1000;
const ZONA_HORARIA = 'America/Tegucigalpa';
const ISO_CON_ZONA = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/;
const DIA = 86400000;

const NO_EXISTE = 'Evento no encontrado.';
const privado = (res) => res.set('Cache-Control', 'no-store');
const rechazar = (res, campos) => res.status(422).json({ error: 'Hay datos que corregir.', campos });

function instante(valor) {
  if (typeof valor !== 'string' || !ISO_CON_ZONA.test(valor)) return null;
  const fecha = new Date(valor);
  return Number.isNaN(fecha.getTime()) ? null : fecha;
}

function texto(valor, maximo, campo, campos, { obligatorio }) {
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

function validarEvento(cuerpo, { parcial = false } = {}) {
  const c = cuerpo && typeof cuerpo === 'object' && !Array.isArray(cuerpo) ? cuerpo : {};
  const datos = {};
  const campos = {};
  const presente = (k) => Object.prototype.hasOwnProperty.call(c, k);
  if (!parcial || presente('titulo')) datos.titulo = texto(c.titulo, 150, 'titulo', campos, { obligatorio: true });
  if (presente('descripcion')) datos.descripcion = texto(c.descripcion, 2000, 'descripcion', campos, { obligatorio: false });
  if (presente('lugar')) datos.lugar = texto(c.lugar, 150, 'lugar', campos, { obligatorio: false });
  if (!parcial || presente('tipo')) {
    if (c.tipo === undefined && !parcial) datos.tipo = 'ACTIVIDAD';
    else if (TIPOS.includes(c.tipo)) datos.tipo = c.tipo;
    else campos.tipo = `Valor no admitido. Use: ${TIPOS.join(', ')}.`;
  }
  if (!parcial) {
    datos.alcance = c.alcance === undefined ? 'PERSONAL' : c.alcance;
    if (!ALCANCES.includes(datos.alcance)) campos.alcance = `Valor no admitido. Use: ${ALCANCES.join(', ')}.`;
    if (datos.alcance === 'CLASE') {
      if (!esUuid(c.clase_id)) campos.clase_id = 'Indique la clase del evento.';
      else datos.clase_id = c.clase_id;
    } else if (c.clase_id !== undefined && c.clase_id !== null) {
      campos.clase_id = 'Solo los eventos de clase llevan clase.';
    }
  } else if (presente('alcance') || presente('clase_id')) {
    campos.alcance = 'El alcance de un evento no cambia; elimine el evento y cree otro.';
  }
  if (!parcial || presente('inicia_en')) {
    datos.inicia_en = instante(c.inicia_en);
    if (!datos.inicia_en) campos.inicia_en = 'Debe ser una fecha y hora ISO 8601 con zona.';
  }
  if (presente('termina_en')) {
    if (c.termina_en === null) datos.termina_en = null;
    else {
      datos.termina_en = instante(c.termina_en);
      if (!datos.termina_en) campos.termina_en = 'Debe ser una fecha y hora ISO 8601 con zona.';
    }
  }
  if (presente('todo_el_dia')) {
    if (typeof c.todo_el_dia !== 'boolean') campos.todo_el_dia = 'Debe ser verdadero o falso.';
    else datos.todo_el_dia = c.todo_el_dia;
  }
  if (datos.inicia_en && datos.termina_en) {
    if (datos.termina_en < datos.inicia_en) campos.termina_en = 'Debe ser igual o posterior al inicio.';
    else if (datos.termina_en - datos.inicia_en > 31 * DIA) campos.termina_en = 'Un evento dura como maximo 31 dias.';
  }
  if (!parcial && c.recordatorios !== undefined) {
    if (!Array.isArray(c.recordatorios) || c.recordatorios.length > MAXIMO_RECORDATORIOS
      || !c.recordatorios.every((m) => ANTICIPACIONES.includes(m)) || new Set(c.recordatorios).size !== c.recordatorios.length) {
      campos.recordatorios = `Hasta ${MAXIMO_RECORDATORIOS} anticipaciones distintas, en minutos: ${ANTICIPACIONES.join(', ')}.`;
    } else datos.recordatorios = c.recordatorios;
  }
  if (parcial && !Object.keys(datos).length && !Object.keys(campos).length) campos._cuerpo = 'No hay nada que cambiar.';
  return { datos, campos };
}

function rango(desde, hasta, maximoDias) {
  const inicio = instante(desde);
  const fin = instante(hasta);
  const campos = {};
  if (!inicio) campos.desde = 'Debe ser una fecha y hora ISO 8601 con zona.';
  if (!fin) campos.hasta = 'Debe ser una fecha y hora ISO 8601 con zona.';
  if (inicio && fin) {
    if (fin <= inicio) campos.hasta = 'Debe ser posterior a desde.';
    else if (fin - inicio > maximoDias * DIA) campos.hasta = `El rango admite como maximo ${maximoDias} dias.`;
  }
  return { inicio, fin, campos };
}

function crearMarcador(parametros) {
  return (valor) => {
    parametros.push(valor);
    return `$${parametros.length}`;
  };
}

function claseVisible(req, p) {
  const { rol } = req.identidad;
  if (rol === 'ADMIN') return 'TRUE';
  if (!esUuid(req.vinculo.referenciaId)) return 'FALSE';
  if (rol === 'CATEDRATICO') return `c.catedratico_id = ${p(req.vinculo.referenciaId)}`;
  return `(c.activa AND EXISTS (SELECT 1 FROM estudiantes es WHERE es.id = ${p(req.vinculo.referenciaId)}
            AND es.promocion_id = c.promocion_id AND es.estado <> 'BAJA'))`;
}

function eventoVisible(req, p) {
  return `e.institucion_id = ${p(req.vinculo.institucionId)} AND (
    e.alcance = 'INSTITUCION'
    OR (e.alcance = 'PERSONAL' AND e.creado_por = ${p(req.vinculo.usuarioLocalId)})
    OR (e.alcance = 'CLASE' AND ${claseVisible(req, p)}))`;
}

const LECTURA_EVENTO = `e.id, e.alcance, e.clase_id, e.tipo, e.titulo, e.descripcion, e.lugar, e.inicia_en, e.termina_en,
  e.todo_el_dia, e.creado_por, u.nombre_completo AS creado_por_nombre, c.codigo_clase, m.nombre AS materia_nombre,
  c.catedratico_id, e.creado_en, e.actualizado_en`;
const DESDE_EVENTO = `FROM eventos_calendario e
  JOIN usuarios u ON u.id = e.creado_por
  LEFT JOIN clases c ON c.id = e.clase_id
  LEFT JOIN materias m ON m.id = c.materia_id`;

function puedeEditar(req, fila) {
  if (fila.creado_por === req.vinculo.usuarioLocalId) return true;
  if (fila.alcance === 'PERSONAL') return false;
  if (req.identidad.rol === 'ADMIN') return true;
  return fila.alcance === 'CLASE' && req.identidad.rol === 'CATEDRATICO' && fila.catedratico_id === req.vinculo.referenciaId;
}

function presentarEvento(req, fila, recordatorios) {
  const visible = { ...fila };
  delete visible.catedratico_id;
  delete visible.creado_por;
  return {
    ...visible,
    fuente: 'EVENTO',
    propio: fila.creado_por === req.vinculo.usuarioLocalId,
    puede_editar: puedeEditar(req, fila),
    recordatorios: recordatorios.filter((r) => r.evento_id === fila.id).map(({ id, minutos_antes, avisar_en, descartado_en }) =>
      ({ id, minutos_antes, avisar_en, descartado_en }))
  };
}

function presentarTarea(fila, recordatorios) {
  return {
    id: fila.id,
    fuente: 'TAREA',
    tipo: 'ENTREGA',
    alcance: 'CLASE',
    clase_id: fila.clase_id,
    codigo_clase: fila.codigo_clase,
    materia_nombre: fila.materia_nombre,
    titulo: fila.titulo,
    descripcion: fila.curso_titulo ? `Entrega del curso ${fila.curso_titulo}` : null,
    lugar: null,
    inicia_en: fila.fecha_entrega,
    termina_en: null,
    todo_el_dia: false,
    propio: false,
    puede_editar: false,
    recordatorios: recordatorios.filter((r) => r.tarea_id === fila.id).map(({ id, minutos_antes, avisar_en, descartado_en }) =>
      ({ id, minutos_antes, avisar_en, descartado_en }))
  };
}

function presentarExamen(fila, recordatorios) {
  return {
    id: fila.id,
    fuente: 'EXAMEN',
    tipo: 'EXAMEN',
    alcance: 'CLASE',
    clase_id: fila.clase_id,
    codigo_clase: fila.codigo_clase,
    materia_nombre: fila.materia_nombre,
    titulo: fila.titulo,
    descripcion: `Examen en linea de ${fila.duracion_minutos} minutos.`,
    lugar: null,
    inicia_en: fila.disponible_desde,
    termina_en: null,
    disponible_hasta: fila.disponible_hasta,
    todo_el_dia: false,
    propio: false,
    puede_editar: false,
    recordatorios: recordatorios.filter((r) => r.examen_id === fila.id).map(({ id, minutos_antes, avisar_en, descartado_en }) =>
      ({ id, minutos_antes, avisar_en, descartado_en }))
  };
}

function textoIcs(valor) {
  return String(valor || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

function plegar(linea) {
  const bytes = Buffer.from(linea, 'utf8');
  if (bytes.length <= 75) return linea;
  const partes = [];
  let actual = '';
  for (const caracter of linea) {
    const limite = partes.length ? 74 : 75;
    if (Buffer.byteLength(actual + caracter, 'utf8') > limite) {
      partes.push(actual);
      actual = caracter;
    } else actual += caracter;
  }
  partes.push(actual);
  return partes.join('\r\n ');
}

const sello = (fecha) => fecha.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
const fechaLocal = (fecha) => new Intl.DateTimeFormat('en-CA', { timeZone: ZONA_HORARIA, year: 'numeric', month: '2-digit', day: '2-digit' })
  .format(fecha).replace(/-/g, '');

function calendarioIcs(elementos, dominio) {
  const ahora = sello(new Date());
  const lineas = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Plataforma academica//Calendario//ES', 'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH', 'X-WR-CALNAME:Calendario academico', `X-WR-TIMEZONE:${ZONA_HORARIA}`];
  for (const e of elementos) {
    const inicio = new Date(e.inicia_en);
    const fin = e.termina_en ? new Date(e.termina_en) : null;
    lineas.push('BEGIN:VEVENT', `UID:${e.fuente.toLowerCase()}-${e.id}@${dominio}`, `DTSTAMP:${ahora}`);
    if (e.todo_el_dia) {
      const ultimo = fin || inicio;
      lineas.push(`DTSTART;VALUE=DATE:${fechaLocal(inicio)}`, `DTEND;VALUE=DATE:${fechaLocal(new Date(ultimo.getTime() + DIA))}`);
    } else {
      lineas.push(`DTSTART:${sello(inicio)}`);
      if (fin && fin > inicio) lineas.push(`DTEND:${sello(fin)}`);
    }
    const prefijo = e.codigo_clase ? `${e.codigo_clase} · ` : '';
    lineas.push(`SUMMARY:${textoIcs(prefijo + e.titulo)}`, `CATEGORIES:${textoIcs(e.tipo)}`);
    if (e.descripcion) lineas.push(`DESCRIPTION:${textoIcs(e.descripcion)}`);
    if (e.lugar) lineas.push(`LOCATION:${textoIcs(e.lugar)}`);
    for (const r of e.recordatorios) {
      lineas.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${textoIcs(e.titulo)}`,
        `TRIGGER:${r.minutos_antes ? `-PT${r.minutos_antes}M` : 'PT0M'}`, 'END:VALARM');
    }
    lineas.push('END:VEVENT');
  }
  lineas.push('END:VCALENDAR');
  return `${lineas.map(plegar).join('\r\n')}\r\n`;
}

function crearRutasDeCalendario({ auth, db, permisos, registro }) {
  const rutas = express.Router();
  if (!db) return rutas;

  const { resolverVinculo, imparteLaClase, esDeLaInstitucion } = permisos;
  const conSesion = [auth.exigirSesion, resolverVinculo];
  const comoUsuario = crearActorAuditado(db);

  async function leerEvento(req, id, consultar = db.consultar.bind(db)) {
    const parametros = [id];
    const p = crearMarcador(parametros);
    const { rows } = await consultar(
      `SELECT ${LECTURA_EVENTO} ${DESDE_EVENTO} WHERE e.id = $1 AND ${eventoVisible(req, p)}`, parametros);
    return rows[0] || null;
  }

  async function recordatoriosPropios(req, eventos, tareas, examenes) {
    if (!eventos.length && !tareas.length && !examenes.length) return [];
    const { rows } = await db.consultar(
      `SELECT id, evento_id, tarea_id, examen_id, minutos_antes, avisar_en, descartado_en FROM recordatorios_calendario
        WHERE usuario_id = $1 AND (evento_id = ANY($2::uuid[]) OR tarea_id = ANY($3::uuid[]) OR examen_id = ANY($4::uuid[]))
        ORDER BY minutos_antes DESC`, [req.vinculo.usuarioLocalId, eventos, tareas, examenes]);
    return rows;
  }

  async function elementosEntre(req, inicio, fin) {
    const pe = [];
    const p = crearMarcador(pe);
    const { rows: eventos } = await db.consultar(conTope(
      `SELECT ${LECTURA_EVENTO} ${DESDE_EVENTO}
        WHERE ${eventoVisible(req, p)}
          AND e.inicia_en < ${p(fin.toISOString())}::timestamptz
          AND COALESCE(e.termina_en, e.inicia_en) >= ${p(inicio.toISOString())}::timestamptz
        ORDER BY e.inicia_en, e.titulo`, LIMITE_ELEMENTOS), pe);
    const pt = [];
    const q = crearMarcador(pt);
    const soloPublicadas = req.identidad.rol === 'ESTUDIANTE' ? 'AND t.publicada AND cu.publicado' : '';
    const { rows: tareas } = await db.consultar(conTope(
      `SELECT t.id, t.titulo, t.fecha_entrega, cu.titulo AS curso_titulo, c.id AS clase_id, c.codigo_clase, m.nombre AS materia_nombre
         FROM tareas t
         JOIN cursos cu ON cu.id = t.curso_id
         JOIN clases c ON c.id = cu.clase_id
         LEFT JOIN materias m ON m.id = c.materia_id
        WHERE t.institucion_id = ${q(req.vinculo.institucionId)} AND ${claseVisible(req, q)} ${soloPublicadas}
          AND t.fecha_entrega >= ${q(inicio.toISOString())}::timestamptz AND t.fecha_entrega < ${q(fin.toISOString())}::timestamptz
        ORDER BY t.fecha_entrega`, LIMITE_ELEMENTOS), pt);
    const px = [];
    const x = crearMarcador(px);
    const soloPublicados = req.identidad.rol === 'ESTUDIANTE' ? 'AND ex.publicado' : '';
    const { rows: examenes } = await db.consultar(conTope(
      `SELECT ex.id, ex.titulo, ex.disponible_desde, ex.disponible_hasta, ex.duracion_minutos,
              c.id AS clase_id, c.codigo_clase, m.nombre AS materia_nombre
         FROM examenes ex
         JOIN clases c ON c.id = ex.clase_id
         LEFT JOIN materias m ON m.id = c.materia_id
        WHERE ex.institucion_id = ${x(req.vinculo.institucionId)} AND ${claseVisible(req, x)} ${soloPublicados}
          AND ex.disponible_desde >= ${x(inicio.toISOString())}::timestamptz AND ex.disponible_desde < ${x(fin.toISOString())}::timestamptz
        ORDER BY ex.disponible_desde`, LIMITE_ELEMENTOS), px);
    avisarSiTopa(req.registro || registro, eventos, 'eventos_calendario', LIMITE_ELEMENTOS);
    avisarSiTopa(req.registro || registro, tareas, 'tareas_calendario', LIMITE_ELEMENTOS);
    avisarSiTopa(req.registro || registro, examenes, 'examenes_calendario', LIMITE_ELEMENTOS);
    const recordatorios = await recordatoriosPropios(req, eventos.map((e) => e.id), tareas.map((t) => t.id), examenes.map((e) => e.id));
    return [...eventos.map((e) => presentarEvento(req, e, recordatorios)), ...tareas.map((t) => presentarTarea(t, recordatorios)),
      ...examenes.map((e) => presentarExamen(e, recordatorios))]
      .sort((a, b) => new Date(a.inicia_en) - new Date(b.inicia_en) || a.titulo.localeCompare(b.titulo, 'es'));
  }

  async function puedeCrear(req, datos) {
    const { rol } = req.identidad;
    if (datos.alcance === 'PERSONAL') return null;
    if (datos.alcance === 'INSTITUCION') return rol === 'ADMIN' ? null : 'Solo la administracion publica eventos para toda la institucion.';
    if (!await esDeLaInstitucion('clases', datos.clase_id, req.vinculo.institucionId)) return 'NO_CLASE';
    if (rol === 'ADMIN') return null;
    if (rol === 'CATEDRATICO' && await imparteLaClase(req.vinculo.referenciaId, datos.clase_id)) return null;
    return 'Solo el catedratico titular o la administracion publican eventos de la clase.';
  }

  rutas.get('/calendario', ...conSesion, async (req, res, next) => {
    const { inicio, fin, campos } = rango(req.query.desde, req.query.hasta, MAXIMO_DIAS_CONSULTA);
    if (Object.keys(campos).length) return rechazar(res, campos);
    try {
      privado(res).json({ elementos: await elementosEntre(req, inicio, fin) });
    } catch (error) {
      next(error);
    }
  });

  rutas.get('/calendario/exportar.ics', ...conSesion, async (req, res, next) => {
    const ahora = Date.now();
    const desde = req.query.desde || new Date(ahora - 30 * DIA).toISOString();
    const hasta = req.query.hasta || new Date(ahora + 180 * DIA).toISOString();
    const { inicio, fin, campos } = rango(desde, hasta, MAXIMO_DIAS_EXPORTACION);
    if (Object.keys(campos).length) return rechazar(res, campos);
    try {
      const elementos = await elementosEntre(req, inicio, fin);
      privado(res)
        .type('text/calendar; charset=utf-8')
        .set('Content-Disposition', 'attachment; filename="calendario-academico.ics"')
        .send(calendarioIcs(elementos, req.hostname || 'plataforma'));
    } catch (error) {
      next(error);
    }
  });

  rutas.post('/calendario/eventos', ...conSesion, async (req, res, next) => {
    const { datos, campos } = validarEvento(req.body);
    if (Object.keys(campos).length) return rechazar(res, campos);
    if (!esUuid(req.vinculo.usuarioLocalId)) return res.status(403).json({ error: 'Su cuenta no puede crear eventos.' });
    try {
      const motivo = await puedeCrear(req, datos);
      if (motivo === 'NO_CLASE') return res.status(404).json({ error: 'Clase no encontrada.' });
      if (motivo) return res.status(403).json({ error: motivo, codigo: 'NO_ES_SUYO' });
      const id = await comoUsuario(req, async (consultar) => {
        const { rows: [fila] } = await consultar(
          `INSERT INTO eventos_calendario
             (institucion_id, creado_por, alcance, clase_id, tipo, titulo, descripcion, lugar, inicia_en, termina_en, todo_el_dia)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
          [req.vinculo.institucionId, req.vinculo.usuarioLocalId, datos.alcance, datos.clase_id || null, datos.tipo,
            datos.titulo, datos.descripcion ?? null, datos.lugar ?? null, datos.inicia_en.toISOString(),
            datos.termina_en ? datos.termina_en.toISOString() : null, datos.todo_el_dia === true]);
        for (const minutos of datos.recordatorios || []) {
          await consultar(
            `INSERT INTO recordatorios_calendario (institucion_id, usuario_id, evento_id, minutos_antes, avisar_en)
             VALUES ($1, $2, $3, $4, CURRENT_TIMESTAMP)`,
            [req.vinculo.institucionId, req.vinculo.usuarioLocalId, fila.id, minutos]);
        }
        return fila.id;
      });
      const fila = await leerEvento(req, id);
      const recordatorios = await recordatoriosPropios(req, [id], []);
      privado(res).status(201).json({ evento: presentarEvento(req, fila, recordatorios) });
    } catch (error) {
      next(error);
    }
  });

  rutas.put('/calendario/eventos/:id', ...conSesion, async (req, res, next) => {
    if (!esUuid(req.params.id)) return res.status(404).json({ error: NO_EXISTE });
    const { datos, campos } = validarEvento(req.body, { parcial: true });
    if (Object.keys(campos).length) return rechazar(res, campos);
    try {
      const actual = await leerEvento(req, req.params.id);
      if (!actual) return res.status(404).json({ error: NO_EXISTE });
      if (!puedeEditar(req, actual)) return res.status(403).json({ error: 'No puede modificar este evento.', codigo: 'NO_ES_SUYO' });
      const inicio = datos.inicia_en || new Date(actual.inicia_en);
      const fin = Object.prototype.hasOwnProperty.call(datos, 'termina_en') ? datos.termina_en
        : (actual.termina_en ? new Date(actual.termina_en) : null);
      if (fin && fin < inicio) return rechazar(res, { termina_en: 'Debe ser igual o posterior al inicio.' });
      if (fin && fin - inicio > 31 * DIA) return rechazar(res, { termina_en: 'Un evento dura como maximo 31 dias.' });
      const columnas = ['titulo', 'descripcion', 'lugar', 'tipo', 'inicia_en', 'termina_en', 'todo_el_dia']
        .filter((k) => Object.prototype.hasOwnProperty.call(datos, k));
      const valor = (k) => (datos[k] instanceof Date ? datos[k].toISOString() : datos[k]);
      await comoUsuario(req, (consultar) => consultar(
        `UPDATE eventos_calendario SET ${columnas.map((k, i) => `${k} = $${i + 2}`).join(', ')} WHERE id = $1`,
        [actual.id, ...columnas.map(valor)]));
      const fila = await leerEvento(req, actual.id);
      privado(res).json({ evento: presentarEvento(req, fila, await recordatoriosPropios(req, [actual.id], [])) });
    } catch (error) {
      next(error);
    }
  });

  rutas.delete('/calendario/eventos/:id', ...conSesion, async (req, res, next) => {
    if (!esUuid(req.params.id)) return res.status(404).json({ error: NO_EXISTE });
    try {
      const actual = await leerEvento(req, req.params.id);
      if (!actual) return res.status(404).json({ error: NO_EXISTE });
      if (!puedeEditar(req, actual)) return res.status(403).json({ error: 'No puede eliminar este evento.', codigo: 'NO_ES_SUYO' });
      await comoUsuario(req, (consultar) => consultar('DELETE FROM eventos_calendario WHERE id = $1', [actual.id]));
      res.status(204).end();
    } catch (error) {
      next(error);
    }
  });

  rutas.post('/calendario/recordatorios', ...conSesion, async (req, res, next) => {
    const c = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const campos = {};
    const conEvento = c.eventoId !== undefined;
    const conTarea = c.tareaId !== undefined;
    const conExamen = c.examenId !== undefined;
    if ([conEvento, conTarea, conExamen].filter(Boolean).length !== 1) campos._cuerpo = 'Indique eventoId, tareaId o examenId, solo uno.';
    else if (conEvento && !esUuid(c.eventoId)) campos.eventoId = 'Debe ser un identificador valido.';
    else if (conTarea && !esUuid(c.tareaId)) campos.tareaId = 'Debe ser un identificador valido.';
    else if (conExamen && !esUuid(c.examenId)) campos.examenId = 'Debe ser un identificador valido.';
    if (!ANTICIPACIONES.includes(c.minutosAntes)) campos.minutosAntes = `Use una de estas anticipaciones en minutos: ${ANTICIPACIONES.join(', ')}.`;
    if (Object.keys(campos).length) return rechazar(res, campos);
    try {
      let visible;
      if (conEvento) visible = Boolean(await leerEvento(req, c.eventoId));
      else if (conExamen) {
        const parametros = [c.examenId];
        const p = crearMarcador(parametros);
        const soloPublicados = req.identidad.rol === 'ESTUDIANTE' ? 'AND ex.publicado' : '';
        const { rows } = await db.consultar(
          `SELECT 1 FROM examenes ex JOIN clases c ON c.id = ex.clase_id
            WHERE ex.id = $1 AND ex.institucion_id = ${p(req.vinculo.institucionId)} AND ${claseVisible(req, p)} ${soloPublicados}`, parametros);
        visible = rows.length > 0;
      } else {
        const parametros = [c.tareaId];
        const p = crearMarcador(parametros);
        const soloPublicadas = req.identidad.rol === 'ESTUDIANTE' ? 'AND t.publicada AND cu.publicado' : '';
        const { rows } = await db.consultar(
          `SELECT 1 FROM tareas t JOIN cursos cu ON cu.id = t.curso_id JOIN clases c ON c.id = cu.clase_id
            WHERE t.id = $1 AND t.institucion_id = ${p(req.vinculo.institucionId)} AND ${claseVisible(req, p)} ${soloPublicadas}`, parametros);
        visible = rows.length > 0;
      }
      if (!visible) return res.status(404).json({ error: conEvento ? NO_EXISTE : conTarea ? 'Tarea no encontrada.' : 'Examen no encontrado.' });
      const examenId = conExamen ? c.examenId : null;
      const resultado = await comoUsuario(req, async (consultar) => {
        const { rows: [{ total }] } = await consultar(
          `SELECT count(*)::int AS total FROM recordatorios_calendario
            WHERE usuario_id = $1 AND (evento_id = $2 OR tarea_id = $3 OR examen_id = $4)`,
          [req.vinculo.usuarioLocalId, conEvento ? c.eventoId : null, conTarea ? c.tareaId : null, examenId]);
        if (total >= MAXIMO_RECORDATORIOS) return { tope: true };
        const { rows } = await consultar(
          `INSERT INTO recordatorios_calendario (institucion_id, usuario_id, evento_id, tarea_id, examen_id, minutos_antes, avisar_en)
           VALUES ($1, $2, $3, $4, $5, $6, CURRENT_TIMESTAMP)
           ON CONFLICT DO NOTHING
           RETURNING id, evento_id, tarea_id, examen_id, minutos_antes, avisar_en, descartado_en`,
          [req.vinculo.institucionId, req.vinculo.usuarioLocalId, conEvento ? c.eventoId : null, conTarea ? c.tareaId : null, examenId, c.minutosAntes]);
        return { fila: rows[0] };
      });
      if (resultado.tope) return res.status(409).json({ error: `Admite hasta ${MAXIMO_RECORDATORIOS} recordatorios por elemento.`, codigo: 'DEMASIADOS_RECORDATORIOS' });
      if (!resultado.fila) return res.status(409).json({ error: 'Ya tiene un recordatorio con esa anticipacion.', codigo: 'RECORDATORIO_REPETIDO' });
      privado(res).status(201).json({ recordatorio: resultado.fila });
    } catch (error) {
      next(error);
    }
  });

  rutas.delete('/calendario/recordatorios/:id', ...conSesion, async (req, res, next) => {
    if (!esUuid(req.params.id)) return res.status(404).json({ error: 'Recordatorio no encontrado.' });
    try {
      const { rowCount } = await db.consultar(
        'DELETE FROM recordatorios_calendario WHERE id = $1 AND usuario_id = $2', [req.params.id, req.vinculo.usuarioLocalId]);
      if (!rowCount) return res.status(404).json({ error: 'Recordatorio no encontrado.' });
      res.status(204).end();
    } catch (error) {
      next(error);
    }
  });

  rutas.post('/calendario/recordatorios/:id/descartar', ...conSesion, async (req, res, next) => {
    if (!esUuid(req.params.id)) return res.status(404).json({ error: 'Recordatorio no encontrado.' });
    try {
      const { rowCount } = await db.consultar(
        `UPDATE recordatorios_calendario SET descartado_en = CURRENT_TIMESTAMP
          WHERE id = $1 AND usuario_id = $2 AND descartado_en IS NULL`, [req.params.id, req.vinculo.usuarioLocalId]);
      if (!rowCount) return res.status(404).json({ error: 'Recordatorio no encontrado o ya descartado.' });
      res.status(204).end();
    } catch (error) {
      next(error);
    }
  });

  rutas.get('/calendario/avisos', ...conSesion, async (req, res, next) => {
    try {
      const { rows } = await db.consultar(conTope(
        `SELECT r.id, r.minutos_antes, r.avisar_en, r.evento_id, r.tarea_id, r.examen_id,
                COALESCE(e.titulo, t.titulo, ex.titulo) AS titulo, COALESCE(e.inicia_en, t.fecha_entrega, ex.disponible_desde) AS inicia_en,
                COALESCE(e.tipo::text, CASE WHEN ex.id IS NOT NULL THEN 'EXAMEN' END, 'ENTREGA') AS tipo,
                COALESCE(ce.codigo_clase, ct.codigo_clase, cx.codigo_clase) AS codigo_clase,
                (r.avisar_en <= CURRENT_TIMESTAMP) AS vencido
           FROM recordatorios_calendario r
           LEFT JOIN eventos_calendario e ON e.id = r.evento_id
           LEFT JOIN clases ce ON ce.id = e.clase_id
           LEFT JOIN tareas t ON t.id = r.tarea_id
           LEFT JOIN cursos cu ON cu.id = t.curso_id
           LEFT JOIN clases ct ON ct.id = cu.clase_id
           LEFT JOIN examenes ex ON ex.id = r.examen_id
           LEFT JOIN clases cx ON cx.id = ex.clase_id
          WHERE r.usuario_id = $1 AND r.institucion_id = $2 AND r.descartado_en IS NULL
            AND r.avisar_en <= CURRENT_TIMESTAMP + interval '24 hours'
            AND COALESCE(e.termina_en, e.inicia_en, t.fecha_entrega, ex.disponible_hasta) >= CURRENT_TIMESTAMP - interval '1 day'
          ORDER BY r.avisar_en`, 100), [req.vinculo.usuarioLocalId, req.vinculo.institucionId]);
      privado(res).json({
        pendientes: rows.filter((r) => r.vencido),
        proximos: rows.filter((r) => !r.vencido)
      });
    } catch (error) {
      next(error);
    }
  });

  return rutas;
}

module.exports = { crearRutasDeCalendario, validarEvento, calendarioIcs, ANTICIPACIONES, TIPOS, ALCANCES };

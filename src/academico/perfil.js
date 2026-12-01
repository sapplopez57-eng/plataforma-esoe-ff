'use strict';

const express = require('express');

const CONSULTAS_DE_EXPEDIENTE = Object.freeze({
  ESTUDIANTE: `SELECT e.codigo_alumno, e.nombres, e.apellidos, e.condicion, e.grado, e.estado,
                      p.codigo AS promocion_codigo, p.nombre AS promocion_nombre
                 FROM estudiantes e
                 LEFT JOIN promociones p ON p.id = e.promocion_id AND p.institucion_id = e.institucion_id
                WHERE e.id = $1 AND e.institucion_id = $2`,
  CATEDRATICO: `SELECT nombres, apellidos, condicion, grado, titulo
                  FROM catedraticos WHERE id = $1 AND institucion_id = $2`
});

function crearRutasDePerfil({ auth, db, permisos }) {
  const rutas = express.Router();
  if (!db) return rutas;

  rutas.get('/mi-perfil', auth.exigirSesion, permisos.resolverVinculo, async (req, res, next) => {
    try {
      const { rows } = await db.consultar(
        `SELECT u.username AS correo, u.rol, u.nombre_completo, u.es_root, u.ultimo_acceso,
                i.codigo AS institucion_codigo, i.nombre AS institucion_nombre
           FROM usuarios u
           JOIN instituciones i ON i.id = u.institucion_id
          WHERE u.id = $1`, [req.vinculo.usuarioLocalId]);
      if (!rows.length) return res.status(404).json({ error: 'Cuenta no encontrada.' });
      const cuenta = rows[0];
      let expediente = null;
      const consulta = CONSULTAS_DE_EXPEDIENTE[cuenta.rol];
      if (consulta && req.vinculo.referenciaId) {
        const resultado = await db.consultar(consulta, [req.vinculo.referenciaId, req.vinculo.institucionPropiaId]);
        expediente = resultado.rows[0] || null;
      }
      res.set('Cache-Control', 'no-store');
      res.json({
        cuenta: {
          correo: cuenta.correo,
          rol: cuenta.rol,
          nombre: cuenta.nombre_completo,
          root: cuenta.es_root === true,
          ultimoAcceso: cuenta.ultimo_acceso,
          institucion: { codigo: cuenta.institucion_codigo, nombre: cuenta.institucion_nombre }
        },
        expediente
      });
    } catch (error) {
      next(error);
    }
  });

  return rutas;
}

module.exports = { crearRutasDePerfil };

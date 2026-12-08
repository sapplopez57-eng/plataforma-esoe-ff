const NIVELES_INDICE = {
  EXCELENCIA: ['Excelencia académica', 'badge-olive'],
  DISTINCION: ['Distinción', 'badge-olive'],
  SATISFACTORIO: ['Satisfactorio', 'badge-neutral'],
  EN_RIESGO: ['En riesgo académico', 'badge-rust']
};

const indiceUI = {
  promocionId: '', periodoId: '', estudianteId: '', cuadro: null, detalle: null, cargando: false, error: ''
};

const PASOS_DEL_INDICE = [
  { clave: 'periodos', vista: 'estructura', titulo: 'Periodo lectivo', accion: 'Crear periodo', soloAdmin: true },
  { clave: 'promociones', vista: 'estructura', titulo: 'Promoción', accion: 'Crear promoción', soloAdmin: true },
  { clave: 'materias', vista: 'clases', titulo: 'Asignaturas con unidades valorativas', accion: 'Registrar asignaturas', soloAdmin: true },
  { clave: 'clases', vista: 'clases', titulo: 'Clases abiertas en el periodo', accion: 'Abrir clases', soloAdmin: true },
  { clave: 'estudiantes', vista: 'estudiantes', titulo: 'Estudiantes matriculados', accion: 'Registrar estudiantes', soloAdmin: false },
  { clave: 'notas', vista: 'calificaciones', titulo: 'Notas finales registradas', accion: 'Registrar notas', soloAdmin: false }
];

function conteosDelIndice(resumen) {
  const cuenta = (lista) => (Array.isArray(lista) ? lista.length : 0);
  return {
    periodos: cuenta(store.periodos),
    promociones: cuenta(store.promociones),
    materias: cuenta(store.materias),
    clases: cuenta(store.clases),
    estudiantes: resumen ? resumen.estudiantes : cuenta(store.estudiantes),
    notas: resumen ? resumen.con_indice : 0
  };
}

function guiaDelIndice(resumen) {
  const conteos = conteosDelIndice(resumen);
  const esAdmin = appState.currentRole === 'ADMIN';
  let pendienteMarcado = false;
  const pasos = PASOS_DEL_INDICE.map((paso, i) => {
    const total = conteos[paso.clave];
    const listo = total > 0;
    const siguiente = !listo && !pendienteMarcado;
    if (siguiente) pendienteMarcado = true;
    const puede = esAdmin || !paso.soloAdmin;
    const boton = !listo && puede
      ? `<button type="button" class="btn ${siguiente ? 'btn-primary' : 'btn-outline'} btn-sm" data-vista="${esc(paso.vista)}" data-on-click="navigateTo(this.dataset.vista)">${esc(paso.accion)}</button>`
      : '';
    const estado = listo ? `${total} registrado${total === 1 ? '' : 's'}` : (puede ? 'Pendiente' : 'Pendiente · lo registra la administración');
    return `<li class="indice-paso${listo ? ' indice-paso-listo' : ''}${siguiente ? ' indice-paso-siguiente' : ''}">
        <span class="indice-paso-numero" aria-hidden="true">${listo ? '✓' : i + 1}</span>
        <div class="indice-paso-texto"><strong>${esc(paso.titulo)}</strong><span>${esc(estado)}</span></div>
        ${boton}
      </li>`;
  }).join('');
  const listos = PASOS_DEL_INDICE.filter((p) => conteos[p.clave] > 0).length;
  const porcentaje = String(Math.round((listos / PASOS_DEL_INDICE.length) * 100));
  return `<div class="indice-guia">
      <div class="indice-guia-cabecera">
        <h3>El índice se calcula solo cuando hay notas finales</h3>
        <p>Ningún estudiante tiene todavía calificaciones registradas, por eso no hay posiciones que mostrar. Complete estos pasos y el cuadro se llenará automáticamente con los datos reales.</p>
        <div class="indice-progreso" role="progressbar" aria-valuemin="0" aria-valuemax="${PASOS_DEL_INDICE.length}" aria-valuenow="${listos}" aria-label="Pasos completados">
          <span style="width:${esc(porcentaje)}%"></span>
        </div>
        <p class="agenda-meta">${listos} de ${PASOS_DEL_INDICE.length} pasos completados</p>
      </div>
      <ol class="indice-pasos">${pasos}</ol>
    </div>`;
}

function vistaSinExpedienteVinculado() {
  return `<section class="panel"><div class="panel-body">
      <div class="indice-guia"><div class="indice-guia-cabecera">
        <h3>Su cuenta aún no está vinculada a un expediente</h3>
        <p>Para ver su índice académico, la administración debe asociar esta cuenta a su expediente de estudiante. Puede solicitarlo desde la Mesa de Soporte.</p>
      </div>
      <div class="toolbar"><button type="button" class="btn btn-primary btn-sm" data-on-click="navigateTo('soporte')">Ir a la Mesa de Soporte</button></div></div>
    </div></section>`;
}

function renderIndiceView() {
  return '<div id="indice"></div>';
}

function cifra(valor) {
  return valor === null || valor === undefined ? '—' : Number(valor).toFixed(2);
}

function insigniaDeNivel(nivel) {
  if (!nivel) return '<span class="badge badge-neutral">Sin calificaciones</span>';
  const [texto, clase] = NIVELES_INDICE[nivel] || [nivel, 'badge-neutral'];
  return `<span class="badge ${esc(clase)}">${esc(texto)}</span>`;
}

async function cargarIndice() {
  indiceUI.error = '';
  indiceUI.cargando = true;
  pintarIndice();
  if (appState.currentRole === 'ESTUDIANTE') {
    indiceUI.estudianteId = appState.selectedEstudianteId;
    await cargarDetalleDeIndice();
  } else {
    await cargarCuadroDeIndices();
    if (indiceUI.estudianteId) await cargarDetalleDeIndice();
  }
  indiceUI.cargando = false;
  pintarIndice();
}

async function cargarCuadroDeIndices() {
  const filtros = new URLSearchParams();
  if (indiceUI.promocionId) filtros.set('promocion_id', indiceUI.promocionId);
  if (indiceUI.periodoId) filtros.set('periodo_id', indiceUI.periodoId);
  const consulta = filtros.toString();
  try {
    indiceUI.cuadro = await api(`/indices${consulta ? `?${consulta}` : ''}`);
  } catch (error) {
    indiceUI.cuadro = null;
    indiceUI.error = motivoDelServidor(error);
  }
}

async function cargarDetalleDeIndice() {
  if (!indiceUI.estudianteId) { indiceUI.detalle = null; return; }
  try {
    indiceUI.detalle = await api(`/estudiantes/${encodeURIComponent(indiceUI.estudianteId)}/indice`);
  } catch (error) {
    indiceUI.detalle = null;
    indiceUI.error = motivoDelServidor(error);
  }
}

async function filtrarIndices(campo, valor) {
  if (!['promocionId', 'periodoId'].includes(campo)) return;
  indiceUI[campo] = String(valor || '');
  indiceUI.cargando = true;
  pintarIndice();
  await cargarCuadroDeIndices();
  indiceUI.cargando = false;
  pintarIndice();
}

async function verIndiceDe(estudianteId) {
  indiceUI.estudianteId = String(estudianteId || '');
  await cargarDetalleDeIndice();
  pintarIndice();
  const panel = document.getElementById('indice-detalle');
  if (panel) panel.scrollIntoView({ block: 'start', behavior: 'smooth' });
}

function verIndiceDeEstudiante(estudianteId) {
  indiceUI.estudianteId = String(estudianteId || '');
  navigateTo('indice');
}

function tarjetaDeIndice(titulo, valor, pie) {
  return `<div class="soporte-indicador"><span>${esc(titulo)}</span><strong>${esc(valor)}</strong>${pie ? `<span>${esc(pie)}</span>` : ''}</div>`;
}

function vistaDetalleDeIndice() {
  const datos = indiceUI.detalle;
  if (!datos) return '';
  const { estudiante, global, periodos } = datos;
  const nombre = `${estudiante.apellidos}, ${estudiante.nombres}`;
  const provisional = global.en_curso ? 'Incluye un periodo en curso: el índice puede cambiar.' : 'Periodos cerrados.';
  const tarjetas = [
    tarjetaDeIndice('Índice académico global', cifra(global.indice), provisional),
    tarjetaDeIndice('Unidades valorativas aprobadas', `${global.uv_aprobadas} de ${global.uv_cursadas}`, ''),
    tarjetaDeIndice('Clases aprobadas', `${global.aprobadas} de ${global.clases}`, global.reprobadas ? `${global.reprobadas} reprobadas` : 'Ninguna reprobada')
  ].join('');
  const nivel = insigniaDeNivel(global.nivel);
  const bloques = periodos.map((p) => {
    const filas = p.detalle.map((c) => `<tr>
        <th scope="row">${esc(c.materia_codigo)} · ${esc(c.materia_nombre)}<div class="agenda-meta">${esc(c.codigo_clase)}</div></th>
        <td>${esc(String(c.unidades_valorativas))}</td>
        <td>${esc(cifra(c.nota_final))}</td>
        <td><span class="badge ${c.aprobado ? 'badge-olive' : 'badge-rust'}">${c.aprobado ? 'Aprobada' : 'Reprobada'}</span></td>
      </tr>`).join('');
    const estado = p.en_curso ? ' · en curso' : '';
    return `<section class="indice-periodo">
        <h3>${esc(p.nombre)} <span class="agenda-meta">${esc(p.codigo)}${esc(estado)}</span></h3>
        <p class="agenda-meta">Índice del periodo <strong>${esc(cifra(p.indice))}</strong> · acumulado <strong>${esc(cifra(p.indice_acumulado))}</strong> · ${esc(String(p.uv_aprobadas))} de ${esc(String(p.uv_cursadas))} UV aprobadas</p>
        <div class="table-responsive"><table class="data-table">
          <thead><tr><th scope="col">Asignatura</th><th scope="col">UV</th><th scope="col">Nota final</th><th scope="col">Estado</th></tr></thead>
          <tbody>${filas}</tbody></table></div>
      </section>`;
  }).join('');
  const contenido = bloques || emptyState('Todavía no hay calificaciones registradas.');
  return `<section class="panel" id="indice-detalle">
      <div class="panel-header"><div class="panel-title"><h2>${esc(nombre)}</h2>
        <p>${esc(estudiante.codigo_alumno)} · ${esc(estudiante.promocion_nombre)}</p></div>${nivel}</div>
      <div class="panel-body">
        <div class="soporte-indicadores">${tarjetas}</div>
        <p class="agenda-meta">El índice pondera la nota final de cada asignatura por sus unidades valorativas (UV): Σ(nota × UV) ÷ Σ UV. Se aprueba con ${esc(String(datos.nota_minima))}.</p>
        ${contenido}
      </div>
    </section>`;
}

function vistaCuadroDeIndices() {
  const cuadro = indiceUI.cuadro;
  const promociones = (store.promociones || []).map((p) =>
    `<option value="${esc(p.id)}"${p.id === indiceUI.promocionId ? ' selected' : ''}>${esc(p.codigo)} · ${esc(p.nombre)}</option>`).join('');
  const periodos = (store.periodos || []).map((p) =>
    `<option value="${esc(p.id)}"${p.id === indiceUI.periodoId ? ' selected' : ''}>${esc(p.codigo)} · ${esc(p.nombre)}</option>`).join('');
  const filtros = `<div class="agenda-campos">
      <label class="campo-plan"><span>Promoción</span><select id="indice-promocion" class="form-control" data-on-change="filtrarIndices('promocionId', this.value)">
        <option value="">Todas</option>${promociones}</select></label>
      <label class="campo-plan"><span>Ordenar por</span><select id="indice-periodo" class="form-control" data-on-change="filtrarIndices('periodoId', this.value)">
        <option value="">Índice global</option>${periodos}</select></label>
    </div>`;
  let cuerpo = emptyState('Cargando índices…');
  if (cuadro) {
    const porPeriodo = Boolean(indiceUI.periodoId);
    const filas = cuadro.indices.map((f) => {
      const e = f.estudiante;
      const nombre = `${e.apellidos}, ${e.nombres}`;
      const delPeriodo = porPeriodo ? `<td>${esc(cifra(f.periodo && f.periodo.indice))}</td>` : '';
      const posicion = f.posicion === null ? '—' : `${f.posicion}`;
      const nivel = insigniaDeNivel(porPeriodo ? f.periodo && f.periodo.nivel : f.global.nivel);
      return `<tr${e.id === indiceUI.estudianteId ? ' class="soporte-activa"' : ''}>
          <td>${esc(posicion)}</td>
          <th scope="row">${esc(nombre)}<div class="agenda-meta">${esc(e.codigo_alumno)} · ${esc(e.promocion_codigo)}</div></th>
          ${delPeriodo}
          <td>${esc(cifra(f.global.indice))}</td>
          <td>${esc(String(f.global.uv_aprobadas))} / ${esc(String(f.global.uv_cursadas))}</td>
          <td>${nivel}</td>
          <td><button type="button" class="btn btn-outline btn-sm" data-id="${esc(e.id)}" data-on-click="verIndiceDe(this.dataset.id)">Detalle</button></td>
        </tr>`;
    }).join('');
    const cabeceraPeriodo = porPeriodo ? '<th scope="col">Índice del periodo</th>' : '';
    const r = cuadro.resumen;
    const tarjetas = [
      tarjetaDeIndice('Estudiantes', String(r.estudiantes), `${r.con_indice} con calificaciones`),
      tarjetaDeIndice('Índice promedio', cifra(r.promedio), ''),
      tarjetaDeIndice('Excelencia (≥ 90)', String(r.excelencia), ''),
      tarjetaDeIndice('En riesgo (< 70)', String(r.en_riesgo), '')
    ].join('');
    const sinNotas = r.con_indice === 0;
    const tabla = sinNotas ? guiaDelIndice(r) : filas
      ? `<div class="table-responsive"><table class="data-table"><thead><tr><th scope="col">Puesto</th><th scope="col">Estudiante</th>${cabeceraPeriodo}<th scope="col">Índice global</th><th scope="col">UV aprobadas</th><th scope="col">Nivel</th><th scope="col"></th></tr></thead><tbody>${filas}</tbody></table></div>`
      : emptyState('No hay estudiantes en este filtro.');
    cuerpo = sinNotas ? tabla : `<div class="soporte-indicadores">${tarjetas}</div>${tabla}`;
  }
  return `<section class="panel">
      <div class="panel-header agenda-barra"><div class="panel-title"><h2>Cuadro de índices</h2></div>
        <button type="button" class="btn btn-outline btn-sm" data-on-click="imprimirPagina()">Imprimir</button></div>
      <div class="panel-body">${filtros}${cuerpo}</div>
    </section>`;
}

function pintarIndice() {
  const contenedor = document.getElementById('indice');
  if (!contenedor) return;
  const error = indiceUI.error ? `<div class="soporte-aviso" role="alert">${esc(indiceUI.error)}</div>` : '';
  if (appState.currentRole === 'ESTUDIANTE') {
    const detalle = vistaDetalleDeIndice();
    let vacio = '';
    if (indiceUI.cargando) vacio = emptyState('Calculando su índice…');
    else if (!indiceUI.estudianteId) vacio = vistaSinExpedienteVinculado();
    contenedor.innerHTML = `${error}${detalle || vacio}`;
    return;
  }
  const cuadro = vistaCuadroDeIndices();
  const detalle = vistaDetalleDeIndice();
  contenedor.innerHTML = `${error}${cuadro}${detalle}`;
}

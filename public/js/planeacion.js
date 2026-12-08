const planeacionVista = { claseId: '', cargando: false, datos: undefined, error: '' };
const NIVELES_PLAN = [['PREGRADO', 'Pregrado'], ['ESPECIALIZACION', 'Especialización'], ['MAESTRIA', 'Maestría'], ['DIPLOMADO', 'Diplomado']];
const MODALIDADES_PLAN = [['PRESENCIAL', 'Presencial'], ['VIRTUAL', 'Virtual'], ['HIBRIDA', 'Híbrida']];

function planeacionEditable() {
  return appState.currentRole !== 'ESTUDIANTE';
}

function etiquetaDeClase(clase) {
  const materia = store.materias.find((m) => m.id === clase.materiaId);
  const promocion = store.promociones.find((p) => p.id === clase.promocionId);
  const partes = [materia ? materia.nombre : clase.codigoClase];
  if (promocion) partes.push(promocion.nombre);
  partes.push(clase.codigoClase);
  return partes.join(' · ');
}

function renderPlaneacionView() {
  return '<div id="planeacion"></div>';
}

function opcionesSelect(lista, actual) {
  return lista.map(([valor, texto]) => `<option value="${esc(valor)}"${valor === actual ? ' selected' : ''}>${esc(texto)}</option>`).join('');
}

function pintarPlaneacion() {
  const contenedor = document.getElementById('planeacion');
  if (!contenedor) return;
  const clases = store.clases;
  if (!clases.length) {
    const contenido = appState.currentRole === 'ADMIN'
      ? `<p>La planeación se arma sobre una clase (materia, promoción y catedrático). Cree primero la carga académica.</p>
         <button type="button" class="btn btn-primary" data-on-click="navigateTo('clases')">Ir a crear una clase</button>`
      : '<p>Cuando la administración registre su clase, aquí podrá preparar o consultar su planeación.</p>';
    contenedor.innerHTML = `<section class="panel"><div class="panel-body planeacion-vacio">
      <h2>Aún no hay clases para planear</h2>${contenido}</div></section>`;
    return;
  }
  if (!planeacionVista.claseId || !clases.some((c) => c.id === planeacionVista.claseId)) {
    planeacionVista.claseId = clases[0].id;
  }
  const opciones = clases.map((c) => `<option value="${esc(c.id)}"${c.id === planeacionVista.claseId ? ' selected' : ''}>${esc(etiquetaDeClase(c))}</option>`).join('');
  contenedor.innerHTML = `
    <section class="panel">
      <div class="panel-header">
        <div class="panel-title"><h2>Clase</h2><p>Elija la clase cuya planeación quiere ${planeacionEditable() ? 'preparar' : 'consultar'}.</p></div>
        <select class="form-control" style="max-width:420px" aria-label="Clase de la planeación" data-on-change="elegirClasePlaneacion(this.value)">${opciones}</select>
      </div>
    </section>
    <div id="planeacion-cuerpo"></div>`;
  cargarPlaneacion();
}

function elegirClasePlaneacion(valor) {
  planeacionVista.claseId = valor;
  cargarPlaneacion();
}

async function cargarPlaneacion() {
  const cuerpo = document.getElementById('planeacion-cuerpo');
  if (!cuerpo) return;
  cuerpo.innerHTML = emptyState('Cargando la planeación…');
  planeacionVista.error = '';
  try {
    planeacionVista.datos = await api(`/clases/${encodeURIComponent(planeacionVista.claseId)}/planeacion`);
  } catch (error) {
    if (error && error.estado === 404) planeacionVista.datos = null;
    else planeacionVista.error = motivoDelServidor(error);
  }
  pintarCuerpoPlaneacion();
}

function campoTexto(id, etiqueta, valor, filas) {
  return `<label class="campo-plan"><span>${esc(etiqueta)}</span>
    <textarea id="${esc(id)}" class="form-control" rows="${esc(String(filas))}">${esc(valor || '')}</textarea></label>`;
}

function filaSesionLectura(sesion) {
  const peso = sesion.ponderacion === null || sesion.ponderacion === undefined ? '—' : `${esc(String(sesion.ponderacion))} %`;
  return `<tr>
    <td>${esc(String(sesion.orden))}</td><td>${esc(String(sesion.semana))}</td>
    <td>${esc(sesion.tema)}</td><td>${esc(sesion.resultado_esperado || '')}</td>
    <td>${esc(String(sesion.horas))}</td><td>${esc(sesion.evaluacion || '')}</td><td>${peso}</td></tr>`;
}

function filaSesionEdicion(sesion) {
  const id = esc(sesion.id);
  return `<tr>
    <td><input id="ses-${id}-orden" class="form-control" type="number" min="1" max="200" value="${esc(String(sesion.orden))}" style="width:5rem"></td>
    <td><input id="ses-${id}-semana" class="form-control" type="number" min="1" max="80" value="${esc(String(sesion.semana))}" style="width:5rem"></td>
    <td><input id="ses-${id}-tema" class="form-control" value="${esc(sesion.tema)}"></td>
    <td><input id="ses-${id}-horas" class="form-control" type="number" min="1" max="40" value="${esc(String(sesion.horas))}" style="width:5rem"></td>
    <td><input id="ses-${id}-evaluacion" class="form-control" value="${esc(sesion.evaluacion || '')}"></td>
    <td><input id="ses-${id}-ponderacion" class="form-control" type="number" min="0" max="100" step="0.01" value="${esc(sesion.ponderacion === null || sesion.ponderacion === undefined ? '' : String(sesion.ponderacion))}" style="width:6rem"></td>
    <td class="acciones-plan">
      <button type="button" class="btn btn-secondary" data-on-click="guardarSesion('${id}')">Guardar</button>
      <button type="button" class="btn btn-peligro" data-on-click="borrarSesion('${id}')">Borrar</button></td></tr>`;
}

function pintarCuerpoPlaneacion() {
  const cuerpo = document.getElementById('planeacion-cuerpo');
  if (!cuerpo) return;
  if (planeacionVista.error) { cuerpo.innerHTML = emptyState(esc(planeacionVista.error)); return; }
  const editable = planeacionEditable();
  const plan = planeacionVista.datos && planeacionVista.datos.planeacion;
  const sesiones = (planeacionVista.datos && planeacionVista.datos.sesiones) || [];

  if (!plan && !editable) { cuerpo.innerHTML = emptyState('Aún no hay una planeación publicada para esta clase.'); return; }

  const total = sesiones.reduce((suma, s) => suma + (Number(s.ponderacion) || 0), 0);
  const encabezado = editable ? bloqueFormularioPlan(plan) : bloqueLecturaPlan(plan);
  const cabecerasTabla = ['Sesión', 'Semana', 'Tema', 'Resultado esperado', 'Horas', 'Evaluación', 'Ponderación'];
  const columnasEdicion = ['Sesión', 'Semana', 'Tema', 'Horas', 'Evaluación', 'Ponderación', 'Acciones'];
  const lista = (editable ? columnasEdicion : cabecerasTabla).map((t) => `<th>${esc(t)}</th>`).join('');
  const filas = editable
    ? sesiones.map(filaSesionEdicion).join('') + filaSesionNueva()
    : sesiones.map(filaSesionLectura).join('');
  const contenido = (plan || editable) ? `
    <section class="panel">
      <div class="panel-header"><div class="panel-title"><h2>Calendario de sesiones</h2>
        <p>Ponderación acumulada: ${esc(total.toFixed(2))} %.</p></div></div>
      <div class="panel-body tabla-scroll"><table class="tabla"><thead><tr>${lista}</tr></thead><tbody>${filas}</tbody></table></div>
    </section>` : '';
  cuerpo.innerHTML = encabezado + contenido;
}

function bloqueLecturaPlan(plan) {
  const nivel = (NIVELES_PLAN.find((n) => n[0] === plan.nivel) || [plan.nivel, plan.nivel])[1];
  const modalidad = (MODALIDADES_PLAN.find((m) => m[0] === plan.modalidad) || [plan.modalidad, plan.modalidad])[1];
  const parrafos = [
    ['Propósito', plan.proposito], ['Competencias', plan.competencias],
    ['Resultados de aprendizaje', plan.resultados_aprendizaje], ['Metodología', plan.metodologia],
    ['Evaluación', plan.politica_evaluacion], ['Bibliografía básica', plan.bibliografia_basica],
    ['Bibliografía complementaria', plan.bibliografia_complementaria]
  ].filter((p) => p[1]);
  const secciones = parrafos.map((p) => `<div class="perfil-dato"><dt>${esc(p[0])}</dt><dd>${esc(p[1])}</dd></div>`).join('');
  return `<section class="panel">
    <div class="panel-header"><div class="panel-title"><h2>Programa de la asignatura</h2>
      <p>${esc(nivel)} · ${esc(modalidad)} · ${esc(String(plan.total_horas))} horas · ${esc(String(plan.creditos))} créditos</p></div></div>
    <div class="panel-body"><dl class="perfil-datos">${secciones}</dl></div></section>`;
}

function bloqueFormularioPlan(plan) {
  const actual = plan || { nivel: 'PREGRADO', modalidad: 'PRESENCIAL', total_horas: 1, creditos: 0, publicada: false };
  return `<section class="panel">
    <div class="panel-header"><div class="panel-title"><h2>Programa de la asignatura</h2>
      <p>Datos generales y fundamento del curso.</p></div>
      <div class="acciones-plan">
        ${plan ? '<button type="button" class="btn btn-peligro" data-on-click="borrarPlaneacion()">Borrar planeación</button>' : ''}
        <button type="button" class="btn btn-primary" data-on-click="guardarPlaneacion()">Guardar planeación</button></div></div>
    <div class="panel-body planeacion-grid">
      <label class="campo-plan"><span>Nivel</span><select id="plan-nivel" class="form-control">${opcionesSelect(NIVELES_PLAN, actual.nivel)}</select></label>
      <label class="campo-plan"><span>Modalidad</span><select id="plan-modalidad" class="form-control">${opcionesSelect(MODALIDADES_PLAN, actual.modalidad)}</select></label>
      <label class="campo-plan"><span>Horas totales</span><input id="plan-horas" class="form-control" type="number" min="1" max="2000" value="${esc(String(actual.total_horas))}"></label>
      <label class="campo-plan"><span>Créditos</span><input id="plan-creditos" class="form-control" type="number" min="0" max="60" value="${esc(String(actual.creditos))}"></label>
      ${campoTexto('plan-proposito', 'Propósito', actual.proposito, 2)}
      ${campoTexto('plan-competencias', 'Competencias', actual.competencias, 2)}
      ${campoTexto('plan-resultados', 'Resultados de aprendizaje', actual.resultados_aprendizaje, 2)}
      ${campoTexto('plan-metodologia', 'Metodología', actual.metodologia, 2)}
      ${campoTexto('plan-evaluacion', 'Política de evaluación', actual.politica_evaluacion, 2)}
      ${campoTexto('plan-biblio-basica', 'Bibliografía básica', actual.bibliografia_basica, 2)}
      ${campoTexto('plan-biblio-comp', 'Bibliografía complementaria', actual.bibliografia_complementaria, 2)}
      <label class="campo-plan campo-plan-ancho"><span>Publicada para los estudiantes</span>
        <input id="plan-publicada" type="checkbox"${actual.publicada ? ' checked' : ''}></label>
    </div></section>`;
}

function filaSesionNueva() {
  return `<tr class="sesion-nueva">
    <td><input id="ses-nueva-orden" class="form-control" aria-label="Orden de la sesión" type="number" min="1" max="200" placeholder="#" style="width:5rem"></td>
    <td><input id="ses-nueva-semana" class="form-control" aria-label="Semana" type="number" min="1" max="80" placeholder="Sem" style="width:5rem"></td>
    <td><input id="ses-nueva-tema" class="form-control" aria-label="Tema de la sesión" placeholder="Tema de la sesión"></td>
    <td><input id="ses-nueva-horas" class="form-control" aria-label="Horas" type="number" min="1" max="40" value="1" style="width:5rem"></td>
    <td><input id="ses-nueva-evaluacion" class="form-control" aria-label="Evaluación" placeholder="Evaluación"></td>
    <td><input id="ses-nueva-ponderacion" class="form-control" aria-label="Ponderación en porcentaje" type="number" min="0" max="100" step="0.01" placeholder="%" style="width:6rem"></td>
    <td class="acciones-plan"><button type="button" class="btn btn-primary" data-on-click="agregarSesion()">Agregar</button></td></tr>`;
}

function valorCampo(id) {
  const el = document.getElementById(id);
  return el ? el.value.trim() : '';
}

function enteroCampo(id) {
  const texto = valorCampo(id);
  return texto === '' ? undefined : Number(texto);
}

function textoOpcional(id) {
  const texto = valorCampo(id);
  return texto === '' ? undefined : texto;
}

function cuerpoDeSesion(prefijo) {
  const cuerpo = {
    orden: enteroCampo(`${prefijo}-orden`), semana: enteroCampo(`${prefijo}-semana`),
    tema: valorCampo(`${prefijo}-tema`), horas: enteroCampo(`${prefijo}-horas`),
    evaluacion: textoOpcional(`${prefijo}-evaluacion`)
  };
  const peso = valorCampo(`${prefijo}-ponderacion`);
  if (peso !== '') cuerpo.ponderacion = Number(peso);
  return cuerpo;
}

async function guardarPlaneacion() {
  const cuerpo = {
    nivel: valorCampo('plan-nivel'), modalidad: valorCampo('plan-modalidad'),
    total_horas: enteroCampo('plan-horas'), creditos: enteroCampo('plan-creditos'),
    proposito: textoOpcional('plan-proposito'), competencias: textoOpcional('plan-competencias'),
    resultados_aprendizaje: textoOpcional('plan-resultados'), metodologia: textoOpcional('plan-metodologia'),
    politica_evaluacion: textoOpcional('plan-evaluacion'), bibliografia_basica: textoOpcional('plan-biblio-basica'),
    bibliografia_complementaria: textoOpcional('plan-biblio-comp'),
    publicada: document.getElementById('plan-publicada').checked
  };
  await accionDePlaneacion(`/clases/${encodeURIComponent(planeacionVista.claseId)}/planeacion`, 'PUT', cuerpo, 'Planeación guardada.');
}

async function borrarPlaneacion() {
  if (typeof confirm === 'function' && !confirm('¿Borrar la planeación completa de esta clase? También se eliminan sus sesiones y no se puede deshacer.')) return;
  await accionDePlaneacion(`/clases/${encodeURIComponent(planeacionVista.claseId)}/planeacion`, 'DELETE', undefined, 'Planeación eliminada.');
}

async function agregarSesion() {
  await accionDePlaneacion(`/clases/${encodeURIComponent(planeacionVista.claseId)}/planeacion/sesiones`, 'POST', cuerpoDeSesion('ses-nueva'), 'Sesión agregada.');
}

async function guardarSesion(id) {
  await accionDePlaneacion(`/planeacion-sesiones/${encodeURIComponent(id)}`, 'PUT', cuerpoDeSesion(`ses-${id}`), 'Sesión actualizada.');
}

async function borrarSesion(id) {
  await accionDePlaneacion(`/planeacion-sesiones/${encodeURIComponent(id)}`, 'DELETE', undefined, 'Sesión eliminada.');
}

async function accionDePlaneacion(ruta, metodo, cuerpo, aviso) {
  try {
    await api(ruta, { metodo, cuerpo });
    showToast(aviso);
    await cargarPlaneacion();
  } catch (error) {
    showToast(motivoDelServidor(error));
  }
}

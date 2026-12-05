'use strict';

(function iniciarAsistente() {
  const contenedor = document.createElement('aside');
  contenedor.className = 'asistente';
  contenedor.setAttribute('aria-label', 'Asistente ESOE');
  contenedor.innerHTML = `
    <button type="button" class="btn asistente-abrir" aria-expanded="false" aria-controls="asistente-panel">Asistente ESOE</button>
    <section id="asistente-panel" class="asistente-panel" aria-labelledby="asistente-titulo" hidden>
      <header class="asistente-cabecera">
        <img src="img/escudo-esoe.svg" alt="" width="48" height="52">
        <div><h2 id="asistente-titulo">Asistente ESOE</h2><p>Orientación de la plataforma</p></div>
        <button type="button" class="btn btn-outline asistente-cerrar" aria-label="Cerrar asistente">×</button>
      </header>
      <p>Buenas, le atiende el Asistente ESOE. ¿De qué institución nos visita?</p>
      <label for="asistente-institucion">Institución</label>
      <select id="asistente-institucion">
        <option value="">Seleccione una institución</option>
        <option>ESOE</option><option>UDH</option><option>INFOP</option><option>COPECO</option>
      </select>
      <div class="asistente-opciones" role="group" aria-label="Consultar orientación">
        <button type="button" class="btn btn-outline" data-consulta="acceso">Iniciar sesión</button>
        <button type="button" class="btn btn-outline" data-consulta="notas">Calificaciones</button>
        <button type="button" class="btn btn-outline" data-consulta="asistencia">Asistencia</button>
        <button type="button" class="btn btn-outline" data-consulta="plataformas">Otras plataformas</button>
        <button type="button" class="btn btn-outline" data-consulta="soporte">Solicitar soporte</button>
      </div>
      <p id="asistente-respuesta" role="status" aria-live="polite">Seleccione su institución y el tema que necesita consultar.</p>
      <form class="asistente-soporte" hidden>
        <label for="asistente-tema">Tema de la solicitud</label>
        <select id="asistente-tema">
          <option value="ACCESO">Acceso e inicio de sesión</option>
          <option value="CALIFICACIONES">Calificaciones</option>
          <option value="ASISTENCIA">Asistencia</option>
          <option value="AULA_VIRTUAL">Aula virtual</option>
          <option value="PLATAFORMAS">Otras plataformas</option>
          <option value="OTRO">Otro tema</option>
        </select>
        <label for="asistente-asunto">Asunto</label>
        <input id="asistente-asunto" maxlength="150" autocomplete="off">
        <label for="asistente-detalle">Detalle</label>
        <textarea id="asistente-detalle" rows="3" maxlength="4000"></textarea>
        <div class="asistente-opciones">
          <button type="submit" class="btn">Enviar solicitud</button>
          <button type="button" class="btn btn-outline asistente-mis-solicitudes">Ver mis solicitudes</button>
        </div>
      </form>
      <button type="button" class="btn asistente-escuchar">Escuchar respuesta</button>
      <button type="button" class="btn btn-outline asistente-detener" hidden>Detener voz</button>
      <p class="asistente-nota">La institución seleccionada orienta la ayuda. Sus permisos dependen de su cuenta. La lectura usa la voz disponible en su navegador.</p>
    </section>`;
  document.body.append(contenedor);
  const abrir = contenedor.querySelector('.asistente-abrir');
  const panel = contenedor.querySelector('section');
  const cerrar = contenedor.querySelector('.asistente-cerrar');
  const institucion = contenedor.querySelector('select');
  const respuesta = contenedor.querySelector('#asistente-respuesta');
  const escuchar = contenedor.querySelector('.asistente-escuchar');
  const detener = contenedor.querySelector('.asistente-detener');
  const formulario = contenedor.querySelector('.asistente-soporte');
  const tema = contenedor.querySelector('#asistente-tema');
  const asunto = contenedor.querySelector('#asistente-asunto');
  const detalle = contenedor.querySelector('#asistente-detalle');
  const misSolicitudes = contenedor.querySelector('.asistente-mis-solicitudes');
  const TEMA_DE_CONSULTA = { acceso: 'ACCESO', notas: 'CALIFICACIONES', asistencia: 'ASISTENCIA', plataformas: 'PLATAFORMAS' };
  let ultimoTema = 'OTRO';
  let enviando = false;
  const consultas = {
    acceso: 'En la pantalla de acceso, inicie sesión con su cuenta institucional. Su perfil lo asigna la administración. Si el acceso no está disponible, contacte a su institución.',
    notas: 'Después de iniciar sesión, abra Boletín y Expediente para consultar sus calificaciones. El personal autorizado registra las notas en Libro de Calificaciones.',
    asistencia: 'Después de iniciar sesión, abra Control de Asistencia. Cada cuenta puede consultar o registrar información según su perfil y sus clases.',
    plataformas: 'Después de iniciar sesión, abra Otras Plataformas para revisar las conexiones disponibles. Vincule únicamente su propia cuenta.',
    soporte: 'Inicie sesión con su cuenta institucional para abrir una solicitud de soporte. La atiende la administración, o el catedrático titular si es un reclamo de asistencia.'
  };
  function conSesion() {
    return typeof sesionReal !== 'undefined' && sesionReal.activa && !sesionReal.sinServidor
      && typeof api === 'function' && typeof appState !== 'undefined' && Boolean(appState.currentRole);
  }
  function resumenDeAsistencia() {
    if (!conSesion() || appState.currentRole !== 'ESTUDIANTE' || typeof store === 'undefined') return '';
    const propio = appState.selectedEstudianteId;
    const conRegistro = store.clases.map((clase) => {
      const sesiones = store.asistencias.filter((s) => s.claseId === clase.id && !String(s.id).startsWith('borrador-'));
      const registros = sesiones.map((s) => s.registros.find((r) => r.estudianteId === propio)).filter(Boolean);
      if (!registros.length) return null;
      const ausencias = registros.filter((r) => r.estado === 'AUSENTE').length;
      const tardanzas = registros.filter((r) => r.estado === 'TARDANZA').length;
      const porcentaje = typeof calcularPorcentajeAsistencia === 'function' ? calcularPorcentajeAsistencia(clase.id, propio) : null;
      const nombre = typeof getMateria === 'function' ? getMateria(clase.materiaId).nombre : clase.codigoClase;
      return `${nombre}: ${porcentaje}% de asistencia, ${ausencias} ausencia${ausencias === 1 ? '' : 's'} y ${tardanzas} tardanza${tardanzas === 1 ? '' : 's'}`;
    }).filter(Boolean);
    if (!conRegistro.length) return 'Aún no hay sesiones de asistencia registradas en sus clases.';
    return `Su asistencia registrada: ${conRegistro.join('; ')}. Si un registro no es correcto, abra Control de Asistencia y use Reclamar en esa sesión: el reclamo llega al catedrático titular.`;
  }
  function mostrarFormulario(visible) {
    formulario.hidden = !visible;
    if (visible) {
      tema.value = ultimoTema;
      asunto.focus();
    }
  }
  const vozDisponible = 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;
  let lecturaActiva = null;
  let reanudar = null;
  let voces = [];
  function cargarVoces() {
    if (vozDisponible) voces = window.speechSynthesis.getVoices();
  }
  if (vozDisponible) {
    cargarVoces();
    if (typeof window.speechSynthesis.addEventListener === 'function') window.speechSynthesis.addEventListener('voiceschanged', cargarVoces);
  }
  function vozEnEspanol() {
    const lista = voces.length ? voces : (vozDisponible ? window.speechSynthesis.getVoices() : []);
    return lista.find((voz) => voz.lang.toLowerCase() === 'es-hn')
      || lista.find((voz) => voz.lang.toLowerCase().startsWith('es-419'))
      || lista.find((voz) => voz.lang.toLowerCase().startsWith('es')) || null;
  }
  function parar() {
    lecturaActiva = null;
    clearInterval(reanudar);
    reanudar = null;
    if (vozDisponible && (window.speechSynthesis.speaking || window.speechSynthesis.pending)) window.speechSynthesis.cancel();
    detener.hidden = true;
  }
  function ocultar() {
    parar();
    panel.hidden = true;
    abrir.setAttribute('aria-expanded', 'false');
    abrir.focus();
  }
  abrir.addEventListener('click', () => {
    if (!panel.hidden) return ocultar();
    panel.hidden = false;
    abrir.setAttribute('aria-expanded', 'true');
    cerrar.focus();
  });
  cerrar.addEventListener('click', ocultar);
  panel.addEventListener('keydown', (evento) => {
    if (evento.key === 'Escape') ocultar();
  });
  institucion.addEventListener('change', () => {
    parar();
    respuesta.textContent = institucion.value
      ? `Bienvenido a la orientación para ${institucion.value}. ¿Necesita ayuda con el acceso, las calificaciones, la asistencia u otras plataformas?`
      : 'Seleccione su institución y el tema que necesita consultar.';
  });
  contenedor.querySelectorAll('[data-consulta]').forEach((boton) => {
    boton.addEventListener('click', () => {
      parar();
      const consulta = boton.dataset.consulta;
      if (TEMA_DE_CONSULTA[consulta]) ultimoTema = TEMA_DE_CONSULTA[consulta];
      if (!institucion.value) {
        mostrarFormulario(false);
        respuesta.textContent = 'Primero seleccione su institución.';
        institucion.focus();
        return;
      }
      if (consulta === 'soporte' && conSesion()) {
        respuesta.textContent = `${institucion.value}: Cuéntenos qué necesita. Su solicitud queda registrada y le responderán en Mesa de Soporte.`;
        mostrarFormulario(true);
        return;
      }
      mostrarFormulario(false);
      const real = consulta === 'asistencia' ? resumenDeAsistencia() : '';
      respuesta.textContent = `${institucion.value}: ${real || consultas[consulta]}`;
    });
  });
  formulario.addEventListener('submit', async (evento) => {
    evento.preventDefault();
    if (enviando || !conSesion()) return;
    if (!asunto.value.trim() || !detalle.value.trim()) {
      respuesta.textContent = 'Escriba el asunto y el detalle de su solicitud.';
      (asunto.value.trim() ? detalle : asunto).focus();
      return;
    }
    enviando = true;
    try {
      const { solicitud } = await api('/soporte/solicitudes', {
        metodo: 'POST',
        cuerpo: { categoria: tema.value, asunto: asunto.value, descripcion: detalle.value, origen: 'ASISTENTE' }
      });
      asunto.value = '';
      detalle.value = '';
      formulario.hidden = true;
      respuesta.textContent = `Su solicitud quedó registrada con el folio N.º ${solicitud.folio}. Puede seguirla en Mesa de Soporte.`;
    } catch (error) {
      respuesta.textContent = typeof motivoDelServidor === 'function' ? motivoDelServidor(error) : 'No se pudo enviar la solicitud.';
    } finally {
      enviando = false;
    }
  });
  misSolicitudes.addEventListener('click', () => {
    if (typeof navigateTo !== 'function') return;
    ocultar();
    navigateTo('soporte');
  });
  if (!vozDisponible) {
    escuchar.disabled = true;
    escuchar.textContent = 'Lectura por voz no disponible';
  }
  escuchar.addEventListener('click', () => {
    parar();
    const texto = respuesta.textContent.trim();
    if (!texto) return;
    const lectura = new SpeechSynthesisUtterance(texto);
    const voz = vozEnEspanol();
    lectura.lang = voz ? voz.lang : 'es-ES';
    if (voz) lectura.voice = voz;
    lectura.rate = 1;
    lecturaActiva = lectura;
    const terminar = () => {
      if (lecturaActiva !== lectura) return;
      lecturaActiva = null;
      clearInterval(reanudar);
      reanudar = null;
      detener.hidden = true;
    };
    lectura.onend = terminar;
    lectura.onerror = (evento) => {
      if (lecturaActiva !== lectura) return;
      terminar();
      if (['canceled', 'interrupted'].includes(evento.error)) return;
      contenedor.querySelector('.asistente-nota').textContent = 'No se pudo reproducir la voz. Puede leer la respuesta en este panel.';
    };
    detener.hidden = false;
    setTimeout(() => {
      if (lecturaActiva !== lectura) return;
      if (typeof window.speechSynthesis.resume === 'function') window.speechSynthesis.resume();
      window.speechSynthesis.speak(lectura);
      reanudar = setInterval(() => {
        if (lecturaActiva !== lectura) return;
        if (typeof window.speechSynthesis.pause === 'function' && window.speechSynthesis.speaking && !window.speechSynthesis.paused) {
          window.speechSynthesis.pause();
          window.speechSynthesis.resume();
        }
      }, 10000);
    }, 80);
  });
  detener.addEventListener('click', parar);
  document.addEventListener('visibilitychange', () => { if (document.hidden) parar(); });
})();

ALTER FUNCTION public.auditar_asistencia() SET search_path = public, pg_temp;
ALTER FUNCTION public.auditar_calificacion() SET search_path = public, pg_temp;
ALTER FUNCTION public.auditar_entrega() SET search_path = public, pg_temp;
ALTER FUNCTION public.auditar_puntaje_tarea() SET search_path = public, pg_temp;
ALTER FUNCTION public.auditoria_autor() SET search_path = public, pg_temp;
ALTER FUNCTION public.auditoria_inmutable() SET search_path = public, pg_temp;
ALTER FUNCTION public.auditoria_usuario() SET search_path = public, pg_temp;
ALTER FUNCTION public.exigir_entrega_de_la_promocion() SET search_path = public, pg_temp;
ALTER FUNCTION public.exigir_misma_institucion() SET search_path = public, pg_temp;
ALTER FUNCTION public.exigir_nota_dentro_del_puntaje() SET search_path = public, pg_temp;
ALTER FUNCTION public.exigir_puntaje_sobre_las_notas() SET search_path = public, pg_temp;
ALTER FUNCTION public.exigir_tarea_de_la_unidad() SET search_path = public, pg_temp;
ALTER FUNCTION public.institucion_predeterminada() SET search_path = public, pg_temp;
ALTER FUNCTION public.tocar_curso() SET search_path = public, pg_temp;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

DO $$
DECLARE
  rol text;
BEGIN
  FOREACH rol IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = rol) THEN
      EXECUTE format('REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM %I', rol);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'esoe_app') THEN
    GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO esoe_app;
  END IF;
END
$$;

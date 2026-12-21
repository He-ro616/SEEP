-- Hide drafted/stopped exams from student exam and question queries, including
-- direct PostgREST requests. Exam metadata for published, scheduled exams stays
-- visible, but questions require a currently active live exam.
ALTER TABLE public.exams
ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

DROP POLICY IF EXISTS exams_select ON public.exams;
CREATE POLICY exams_select ON public.exams
FOR SELECT TO authenticated
USING (
  public.is_super_admin()
  OR public.can_manage_exam(id)
  OR (
    public.is_org_member(organization_id, ARRAY['student'])
    AND (publish_at IS NULL OR publish_at <= now())
    AND (
      (
        exam_status = 'scheduled'
        AND status = 'draft'
        AND (start_at IS NULL OR start_at > now())
        AND (close_at IS NULL OR close_at > now())
      )
      OR (
        exam_status = 'live'
        AND status = 'active'
        AND (start_at IS NULL OR start_at <= now())
        AND (close_at IS NULL OR close_at > now())
      )
      OR (
        exam_status = 'closed'
        AND close_at IS NOT NULL
        AND close_at <= now()
      )
    )
  )
);

DROP POLICY IF EXISTS questions_select ON public.questions;
CREATE POLICY questions_select ON public.questions
FOR SELECT TO authenticated
USING (
  public.can_manage_exam(exam_id)
  OR EXISTS (
    SELECT 1
    FROM public.exams e
    WHERE e.id = questions.exam_id
      AND public.is_org_member(e.organization_id, ARRAY['student'])
      AND e.status = 'active'
      AND e.exam_status = 'live'
      AND (e.publish_at IS NULL OR e.publish_at <= now())
      AND (e.start_at IS NULL OR e.start_at <= now())
      AND (e.close_at IS NULL OR e.close_at > now())
  )
);

CREATE OR REPLACE FUNCTION public.start_exam(p_exam_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_exam public.exams%ROWTYPE;
  v_attempt public.exam_attempts%ROWTYPE;
  v_attempt_count INTEGER;
  v_deadline TIMESTAMPTZ;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  PERFORM public.sync_exam_statuses();
  PERFORM public.finalize_expired_attempts();

  SELECT * INTO v_exam FROM public.exams WHERE id = p_exam_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Exam not found'; END IF;

  IF v_exam.organization_id IS NULL
     OR (
       NOT public.is_org_member(v_exam.organization_id, ARRAY['student'])
       AND NOT public.is_super_admin()
     )
  THEN
    RAISE EXCEPTION 'Exam does not belong to your organization';
  END IF;

  IF v_exam.publish_at IS NOT NULL AND now() < v_exam.publish_at THEN
    RAISE EXCEPTION 'Exam is not published';
  END IF;
  IF v_exam.start_at IS NOT NULL AND now() < v_exam.start_at THEN
    RAISE EXCEPTION 'Exam has not started';
  END IF;
  IF v_exam.close_at IS NOT NULL AND now() >= v_exam.close_at THEN
    RAISE EXCEPTION 'Exam is closed';
  END IF;
  IF v_exam.exam_status IS DISTINCT FROM 'live'
     OR v_exam.status IS DISTINCT FROM 'active'
  THEN
    RAISE EXCEPTION 'Exam is not live';
  END IF;

  SELECT * INTO v_attempt
  FROM public.exam_attempts
  WHERE exam_id = p_exam_id
    AND user_id = auth.uid()
    AND status = 'in_progress'
  ORDER BY started_at DESC
  LIMIT 1
  FOR UPDATE;

  IF FOUND THEN
    v_deadline := LEAST(
      v_attempt.started_at + make_interval(mins => v_exam.duration),
      COALESCE(v_exam.close_at, v_attempt.started_at + make_interval(mins => v_exam.duration))
    );
  ELSE
    SELECT count(*) INTO v_attempt_count
    FROM public.exam_attempts
    WHERE exam_id = p_exam_id AND user_id = auth.uid();

    IF v_attempt_count >= v_exam.max_attempts THEN
      RAISE EXCEPTION 'Maximum attempts reached';
    END IF;

    v_deadline := LEAST(
      now() + make_interval(mins => v_exam.duration),
      COALESCE(v_exam.close_at, now() + make_interval(mins => v_exam.duration))
    );

    INSERT INTO public.exam_attempts (
      exam_id, user_id, started_at, deadline_at, status, last_activity_at
    ) VALUES (
      p_exam_id, auth.uid(), now(), v_deadline, 'in_progress', now()
    ) RETURNING * INTO v_attempt;
  END IF;

  IF now() >= v_deadline THEN
    RAISE EXCEPTION 'Attempt deadline has passed';
  END IF;

  RETURN jsonb_build_object(
    'attempt_id', v_attempt.id,
    'started_at', v_attempt.started_at,
    'deadline_at', v_deadline,
    'server_time', now()
  );
END;
$$;

REVOKE ALL ON FUNCTION public.start_exam(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.start_exam(UUID) TO authenticated;

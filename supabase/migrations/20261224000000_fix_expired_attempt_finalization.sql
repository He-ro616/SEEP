-- Fix deadline references in the server-side finalizer. The deadline is a
-- computed SELECT value, not a column on exam_attempts.
CREATE OR REPLACE FUNCTION public.finalize_expired_attempts()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_attempt RECORD;
  v_deadline TIMESTAMPTZ;
  v_result_count INTEGER := 0;
BEGIN
  PERFORM public.sync_exam_statuses();

  FOR v_attempt IN
    SELECT
      ea.*,
      e.duration,
      e.total_points,
      LEAST(
        COALESCE(ea.deadline_at, ea.started_at + make_interval(mins => e.duration)),
        COALESCE(e.close_at, now() + interval '100 years')
      ) AS effective_deadline
    FROM public.exam_attempts ea
    JOIN public.exams e ON e.id = ea.exam_id
    WHERE ea.status = 'in_progress'
      AND now() >= LEAST(
        COALESCE(ea.deadline_at, ea.started_at + make_interval(mins => e.duration)),
        COALESCE(e.close_at, now() + interval '100 years')
      )
  LOOP
    v_deadline := v_attempt.effective_deadline;

    UPDATE public.exam_attempts
    SET status = 'timed_out',
        completed_at = v_deadline,
        submitted_at = v_deadline,
        last_activity_at = v_deadline
    WHERE id = v_attempt.id
      AND status = 'in_progress';

    IF NOT EXISTS (
      SELECT 1
      FROM public.user_results
      WHERE attempt_id = v_attempt.id
    ) THEN
      INSERT INTO public.user_results (
        attempt_id,
        exam_id,
        user_id,
        score,
        total_points,
        percentage,
        time_taken,
        completed_at,
        status,
        answers
      ) VALUES (
        v_attempt.id,
        v_attempt.exam_id,
        v_attempt.user_id,
        0,
        v_attempt.total_points,
        0,
        GREATEST(0, EXTRACT(EPOCH FROM (v_deadline - v_attempt.started_at))::INTEGER),
        v_deadline,
        'failed',
        COALESCE(v_attempt.answers, '[]'::jsonb)
      );
      v_result_count := v_result_count + 1;
    END IF;
  END LOOP;

  RETURN v_result_count;
END;
$$;

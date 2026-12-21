-- Students may retrieve question content and answer details only through an
-- authenticated result they own. This supports persistent review after logout
-- without granting general question-answer table access.
CREATE OR REPLACE FUNCTION public.get_user_result_review(p_result_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_review JSONB;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT jsonb_build_object(
    'id', r.id,
    'exam_id', r.exam_id,
    'exam_title', e.title,
    'score', r.score,
    'total_points', r.total_points,
    'percentage', r.percentage,
    'time_taken', r.time_taken,
    'completed_at', r.completed_at,
    'status', r.status,
    'answers', COALESCE(r.answers, '[]'::jsonb),
    'questions', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'id', q.id,
          'question', q.question,
          'options', q.options,
          'points', q.points,
          'type', q.type
        )
        ORDER BY q.created_at, q.id
      )
      FROM public.questions q
      WHERE q.exam_id = r.exam_id
    ), '[]'::jsonb)
  )
  INTO v_review
  FROM public.user_results r
  JOIN public.exams e ON e.id = r.exam_id
  WHERE r.id = p_result_id
    AND r.user_id = auth.uid();

  IF v_review IS NULL THEN
    RAISE EXCEPTION 'Result not found';
  END IF;

  RETURN v_review;
END;
$$;

REVOKE ALL ON FUNCTION public.get_user_result_review(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_user_result_review(UUID) TO authenticated;

-- Coding practice and assessment tables for SEEP.
CREATE TABLE IF NOT EXISTS public.coding_questions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID REFERENCES public.organizations(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  slug TEXT,
  description TEXT NOT NULL,
  difficulty TEXT NOT NULL CHECK (difficulty IN ('Easy', 'Medium', 'Hard')),
  constraints TEXT,
  examples JSONB NOT NULL DEFAULT '[]'::jsonb,
  starter_code JSONB NOT NULL DEFAULT '{}'::jsonb,
  marks INTEGER NOT NULL DEFAULT 100 CHECK (marks >= 0),
  time_limit_ms INTEGER NOT NULL DEFAULT 2000 CHECK (time_limit_ms BETWEEN 100 AND 30000),
  memory_limit_mb INTEGER NOT NULL DEFAULT 256 CHECK (memory_limit_mb BETWEEN 16 AND 2048),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'archived')),
  created_by UUID REFERENCES public.profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS coding_questions_slug_unique
  ON public.coding_questions(slug) WHERE slug IS NOT NULL;
CREATE INDEX IF NOT EXISTS coding_questions_org_status_idx
  ON public.coding_questions(organization_id, status, difficulty);

CREATE TABLE IF NOT EXISTS public.coding_test_cases (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  question_id UUID NOT NULL REFERENCES public.coding_questions(id) ON DELETE CASCADE,
  input TEXT NOT NULL DEFAULT '',
  expected_output TEXT NOT NULL,
  is_hidden BOOLEAN NOT NULL DEFAULT false,
  weight INTEGER NOT NULL DEFAULT 1 CHECK (weight > 0),
  order_index INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS coding_test_cases_question_idx
  ON public.coding_test_cases(question_id, order_index);

CREATE TABLE IF NOT EXISTS public.coding_exam_questions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  exam_id UUID NOT NULL REFERENCES public.exams(id) ON DELETE CASCADE,
  question_id UUID NOT NULL REFERENCES public.coding_questions(id) ON DELETE CASCADE,
  marks INTEGER,
  time_limit_ms INTEGER,
  memory_limit_mb INTEGER,
  order_index INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(exam_id, question_id)
);

CREATE TABLE IF NOT EXISTS public.coding_submissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  question_id UUID REFERENCES public.coding_questions(id) ON DELETE SET NULL,
  exam_id UUID REFERENCES public.exams(id) ON DELETE SET NULL,
  exam_attempt_id UUID REFERENCES public.exam_attempts(id) ON DELETE SET NULL,
  language_id INTEGER NOT NULL,
  source_code TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN (
    'Accepted', 'Wrong Answer', 'Compilation Error', 'Runtime Error',
    'Time Limit Exceeded', 'Memory Limit Exceeded', 'Partial Accepted'
  )),
  score INTEGER NOT NULL DEFAULT 0 CHECK (score >= 0),
  max_score INTEGER NOT NULL DEFAULT 0 CHECK (max_score >= 0),
  test_cases_total INTEGER NOT NULL DEFAULT 0,
  test_cases_passed INTEGER NOT NULL DEFAULT 0,
  runtime_ms INTEGER,
  memory_kb INTEGER,
  feedback JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_practice BOOLEAN NOT NULL DEFAULT false,
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS coding_submissions_user_question_idx
  ON public.coding_submissions(user_id, question_id, submitted_at DESC);
CREATE INDEX IF NOT EXISTS coding_submissions_exam_attempt_idx
  ON public.coding_submissions(exam_id, exam_attempt_id, submitted_at DESC);

CREATE TABLE IF NOT EXISTS public.coding_practice_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  question_id UUID REFERENCES public.coding_questions(id) ON DELETE SET NULL,
  language_id INTEGER NOT NULL,
  source_code TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(user_id, question_id, language_id)
);

CREATE TABLE IF NOT EXISTS public.coding_execution_tokens (
  token TEXT PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '10 minutes')
);

CREATE INDEX IF NOT EXISTS coding_execution_tokens_user_idx
  ON public.coding_execution_tokens(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.coding_rate_limits (
  key TEXT PRIMARY KEY,
  window_started_at TIMESTAMPTZ NOT NULL,
  request_count INTEGER NOT NULL DEFAULT 0
);

CREATE OR REPLACE FUNCTION public.consume_coding_quota(
  p_key TEXT,
  p_limit INTEGER,
  p_window_seconds INTEGER
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_record public.coding_rate_limits%ROWTYPE;
BEGIN
  INSERT INTO public.coding_rate_limits(key, window_started_at, request_count)
  VALUES (p_key, now(), 1)
  ON CONFLICT (key) DO UPDATE
    SET window_started_at = CASE
      WHEN public.coding_rate_limits.window_started_at + make_interval(secs => p_window_seconds) <= now()
      THEN now()
      ELSE public.coding_rate_limits.window_started_at
    END,
    request_count = CASE
      WHEN public.coding_rate_limits.window_started_at + make_interval(secs => p_window_seconds) <= now()
      THEN 1
      ELSE public.coding_rate_limits.request_count + 1
    END
  RETURNING * INTO v_record;

  RETURN v_record.request_count <= p_limit;
END;
$$;

REVOKE ALL ON FUNCTION public.consume_coding_quota(TEXT, INTEGER, INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.consume_coding_quota(TEXT, INTEGER, INTEGER) TO service_role;

CREATE OR REPLACE FUNCTION public.can_manage_coding_organization(p_organization_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_super_admin()
    OR (
      p_organization_id IS NOT NULL
      AND EXISTS (
        SELECT 1
        FROM public.organization_members om
        WHERE om.organization_id = p_organization_id
          AND om.user_id = auth.uid()
          AND om.active
          AND om.role IN ('organization_admin', 'teacher')
      )
    );
$$;

REVOKE ALL ON FUNCTION public.can_manage_coding_organization(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_manage_coding_organization(UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.can_manage_coding_question(p_question_id UUID DEFAULT NULL)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_super_admin()
    OR EXISTS (
      SELECT 1
      FROM public.coding_questions cq
      JOIN public.organization_members om ON om.organization_id = cq.organization_id
      WHERE (p_question_id IS NULL OR cq.id = p_question_id)
        AND om.user_id = auth.uid()
        AND om.active
        AND om.role IN ('organization_admin', 'teacher')
    );
$$;

ALTER TABLE public.coding_questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coding_test_cases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coding_exam_questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coding_submissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coding_practice_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coding_execution_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coding_rate_limits ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS coding_questions_read ON public.coding_questions;
CREATE POLICY coding_questions_read ON public.coding_questions
FOR SELECT TO authenticated
USING (
  status = 'active'
  OR public.is_super_admin()
  OR public.can_manage_coding_question(id)
);

DROP POLICY IF EXISTS coding_questions_manage ON public.coding_questions;
CREATE POLICY coding_questions_manage ON public.coding_questions
FOR ALL TO authenticated
USING (public.is_super_admin() OR public.can_manage_coding_question(id))
WITH CHECK (public.is_super_admin() OR public.can_manage_coding_organization(organization_id));

DROP POLICY IF EXISTS coding_test_cases_admin_only ON public.coding_test_cases;
CREATE POLICY coding_test_cases_admin_only ON public.coding_test_cases
FOR ALL TO authenticated
USING (
  public.is_super_admin()
  OR public.can_manage_coding_question(question_id)
)
WITH CHECK (
  public.is_super_admin()
  OR public.can_manage_coding_question(question_id)
);

DROP POLICY IF EXISTS coding_exam_questions_read_manage ON public.coding_exam_questions;
CREATE POLICY coding_exam_questions_read_manage ON public.coding_exam_questions
FOR ALL TO authenticated
USING (
  public.is_super_admin()
  OR public.can_manage_exam(exam_id)
  OR EXISTS (
    SELECT 1 FROM public.exams e
    WHERE e.id = coding_exam_questions.exam_id
      AND e.status = 'active'
      AND e.exam_status = 'live'
      AND public.is_org_member(e.organization_id, ARRAY['student'])
  )
)
WITH CHECK (
  public.is_super_admin()
  OR public.can_manage_exam(exam_id)
);

DROP POLICY IF EXISTS coding_submissions_own_read ON public.coding_submissions;
CREATE POLICY coding_submissions_own_read ON public.coding_submissions
FOR SELECT TO authenticated
USING (
  user_id = auth.uid()
  OR public.is_super_admin()
  OR (
    exam_id IS NOT NULL
    AND public.can_manage_exam(exam_id)
  )
);

DROP POLICY IF EXISTS coding_practice_history_own ON public.coding_practice_history;
CREATE POLICY coding_practice_history_own ON public.coding_practice_history
FOR ALL TO authenticated
USING (user_id = auth.uid())
WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS coding_execution_tokens_own ON public.coding_execution_tokens;
CREATE POLICY coding_execution_tokens_own ON public.coding_execution_tokens
FOR SELECT TO authenticated USING (user_id = auth.uid());

REVOKE ALL ON TABLE public.coding_submissions FROM authenticated;
REVOKE ALL ON TABLE public.coding_execution_tokens FROM authenticated;
REVOKE ALL ON TABLE public.coding_rate_limits FROM authenticated;

-- Include coding question maxima and one highest-score submission per coding
-- question when the existing exam submission RPC creates the final result.
CREATE OR REPLACE FUNCTION public.submit_exam(
  p_exam_id UUID,
  p_answers JSONB,
  p_time_taken INTEGER
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_exam public.exams%ROWTYPE;
  v_attempt public.exam_attempts%ROWTYPE;
  v_result_id UUID;
  v_score NUMERIC := 0;
  v_total_points NUMERIC := 0;
  v_percentage NUMERIC := 0;
  v_status TEXT;
  v_final_answers JSONB := '[]'::jsonb;
  v_q RECORD;
  v_answer_index INTEGER;
  v_is_correct BOOLEAN;
  v_deadline TIMESTAMPTZ;
  v_coding RECORD;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  PERFORM public.sync_exam_statuses();

  SELECT * INTO v_exam FROM public.exams WHERE id = p_exam_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Exam not found'; END IF;
  IF NOT public.is_org_member(v_exam.organization_id, ARRAY['student'])
     AND NOT public.is_super_admin()
  THEN RAISE EXCEPTION 'Exam does not belong to your organization'; END IF;

  SELECT * INTO v_attempt
  FROM public.exam_attempts
  WHERE exam_id = p_exam_id
    AND user_id = auth.uid()
    AND status = 'in_progress'
  ORDER BY started_at DESC
  LIMIT 1
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'No active attempt'; END IF;

  v_deadline := LEAST(
    v_attempt.started_at + make_interval(mins => v_exam.duration),
    COALESCE(v_exam.close_at, v_attempt.started_at + make_interval(mins => v_exam.duration))
  );
  IF now() >= v_deadline THEN
    UPDATE public.exam_attempts
    SET status = 'timed_out', completed_at = v_deadline,
        submitted_at = v_deadline, last_activity_at = v_deadline
    WHERE id = v_attempt.id;
    RAISE EXCEPTION 'Submission deadline passed';
  END IF;

  FOR v_q IN
    SELECT q.id, q.type, q.points
    FROM public.questions q
    WHERE q.exam_id = p_exam_id
  LOOP
    v_total_points := v_total_points + COALESCE(v_q.points, 0);
    v_is_correct := FALSE;
    v_answer_index := NULL;
    BEGIN
      v_answer_index := (p_answers->>(v_q.id::TEXT))::INTEGER;
    EXCEPTION WHEN others THEN
      v_answer_index := NULL;
    END;

    IF v_q.type = 'mcq' THEN
      IF EXISTS (
        SELECT 1 FROM public.question_answers qa
        WHERE qa.question_id = v_q.id
          AND qa.correct_answer IS NOT NULL
          AND qa.correct_answer = v_answer_index
      ) THEN
        v_is_correct := TRUE;
        v_score := v_score + COALESCE(v_q.points, 0);
      ELSIF v_answer_index IS NOT NULL THEN
        v_score := v_score - COALESCE(v_exam.negative_marking, 0);
      END IF;
    END IF;

    v_final_answers := v_final_answers || jsonb_build_object(
      'question_id', v_q.id,
      'answer', v_answer_index,
      'is_correct', v_is_correct,
      'points', CASE WHEN v_is_correct THEN v_q.points ELSE 0 END
    );
  END LOOP;

  FOR v_coding IN
    SELECT
      ceq.question_id,
      COALESCE(ceq.marks, cq.marks, 0) AS max_score,
      COALESCE((
        SELECT cs.score
        FROM public.coding_submissions cs
        WHERE cs.exam_id = p_exam_id
          AND cs.exam_attempt_id = v_attempt.id
          AND cs.question_id = ceq.question_id
        ORDER BY cs.score DESC, cs.submitted_at DESC
        LIMIT 1
      ), 0) AS best_score,
      (
        SELECT cs.status
        FROM public.coding_submissions cs
        WHERE cs.exam_id = p_exam_id
          AND cs.exam_attempt_id = v_attempt.id
          AND cs.question_id = ceq.question_id
        ORDER BY cs.score DESC, cs.submitted_at DESC
        LIMIT 1
      ) AS status
    FROM public.coding_exam_questions ceq
    JOIN public.coding_questions cq ON cq.id = ceq.question_id
    WHERE ceq.exam_id = p_exam_id
  LOOP
    v_total_points := v_total_points + v_coding.max_score;
    v_score := v_score + v_coding.best_score;
    v_final_answers := v_final_answers || jsonb_build_object(
      'question_id', v_coding.question_id,
      'coding', true,
      'status', v_coding.status,
      'points', v_coding.best_score,
      'max_points', v_coding.max_score
    );
  END LOOP;

  IF v_score < 0 THEN v_score := 0; END IF;
  IF v_total_points > 0 THEN
    v_percentage := ROUND((v_score / v_total_points) * 100, 2);
  END IF;
  v_status := CASE WHEN v_percentage >= 40 THEN 'passed' ELSE 'failed' END;

  UPDATE public.exam_attempts
  SET status = 'completed',
      completed_at = now(),
      submitted_at = now(),
      last_activity_at = now(),
      answers = p_answers
  WHERE id = v_attempt.id;

  INSERT INTO public.user_results (
    attempt_id, exam_id, user_id, score, total_points, percentage,
    time_taken, completed_at, status, answers
  ) VALUES (
    v_attempt.id, p_exam_id, auth.uid(), v_score::INTEGER, v_total_points::INTEGER,
    v_percentage, GREATEST(0, p_time_taken), now(), v_status, v_final_answers
  )
  ON CONFLICT (attempt_id) DO UPDATE
  SET score = EXCLUDED.score,
      total_points = EXCLUDED.total_points,
      percentage = EXCLUDED.percentage,
      time_taken = EXCLUDED.time_taken,
      completed_at = EXCLUDED.completed_at,
      status = EXCLUDED.status,
      answers = EXCLUDED.answers
  RETURNING id INTO v_result_id;

  RETURN jsonb_build_object(
    'result_id', v_result_id,
    'score', v_score::INTEGER,
    'total_points', v_total_points::INTEGER,
    'percentage', v_percentage,
    'status', v_status,
    'detailed_answers', v_final_answers
  );
END;
$$;

REVOKE ALL ON FUNCTION public.submit_exam(UUID, JSONB, INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_exam(UUID, JSONB, INTEGER) TO authenticated;

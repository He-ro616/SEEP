-- SEEP multi-organization migration.
-- This migration is additive and preserves legacy `profiles.role` and `exams.status`
-- values so existing installations can upgrade safely.

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Bootstrap only missing core tables. Existing SEEP data and table definitions
-- are not replaced; this also supports partially initialized Supabase projects.
CREATE TABLE IF NOT EXISTS profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name TEXT,
  avatar_url TEXT,
  role TEXT DEFAULT 'user' CHECK (role IN ('user', 'admin')),
  updated_at TIMESTAMPTZ DEFAULT now(),
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS exams (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  description TEXT,
  category TEXT NOT NULL CHECK (category IN ('MCQ', 'DSA')),
  duration INTEGER NOT NULL,
  total_questions INTEGER NOT NULL DEFAULT 0,
  total_points INTEGER NOT NULL DEFAULT 0,
  difficulty TEXT NOT NULL CHECK (difficulty IN ('Easy', 'Medium', 'Hard')),
  max_attempts INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL CHECK (status IN ('active', 'draft', 'archived')) DEFAULT 'draft',
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS questions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  exam_id UUID REFERENCES exams(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('mcq', 'dsa')),
  question TEXT NOT NULL,
  options JSONB,
  points INTEGER NOT NULL DEFAULT 1,
  code_template TEXT,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS question_answers (
  question_id UUID PRIMARY KEY REFERENCES questions(id) ON DELETE CASCADE,
  correct_answer INTEGER,
  test_cases JSONB,
  explanation TEXT,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS exam_attempts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  exam_id UUID REFERENCES exams(id) ON DELETE CASCADE,
  user_id UUID REFERENCES profiles(id) ON DELETE CASCADE,
  started_at TIMESTAMPTZ DEFAULT now(),
  completed_at TIMESTAMPTZ,
  status TEXT DEFAULT 'in_progress'
    CHECK (status IN ('in_progress', 'completed', 'timed_out')),
  UNIQUE (user_id, exam_id, started_at)
);

CREATE TABLE IF NOT EXISTS user_results (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  attempt_id UUID REFERENCES exam_attempts(id) ON DELETE CASCADE,
  exam_id UUID REFERENCES exams(id) ON DELETE CASCADE,
  user_id UUID REFERENCES profiles(id) ON DELETE CASCADE,
  score INTEGER NOT NULL,
  total_points INTEGER NOT NULL,
  percentage FLOAT NOT NULL,
  time_taken INTEGER NOT NULL,
  completed_at TIMESTAMPTZ DEFAULT now(),
  status TEXT NOT NULL CHECK (status IN ('passed', 'failed')),
  answers JSONB
);

CREATE TABLE IF NOT EXISTS organizations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  code TEXT NOT NULL UNIQUE,
  organization_type TEXT NOT NULL DEFAULT 'Other'
    CHECK (organization_type IN ('College', 'School', 'Institute', 'Other')),
  email TEXT,
  contact_info TEXT,
  logo_url TEXT,
  timezone TEXT NOT NULL DEFAULT 'UTC',
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'inactive')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE organizations DROP CONSTRAINT IF EXISTS organizations_code_key;
ALTER TABLE organizations ADD CONSTRAINT organizations_code_key UNIQUE (code);

-- Some deployed SEEP schemas do not include the legacy role column.
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS role TEXT DEFAULT 'user';
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS email TEXT;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS platform_role TEXT;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS active BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS phone TEXT;

UPDATE profiles
SET email = COALESCE(profiles.email, u.email)
FROM auth.users u
WHERE profiles.id = u.id;

UPDATE profiles
SET platform_role = CASE
  WHEN role = 'admin' THEN 'super_admin'
  ELSE 'student'
END
WHERE platform_role IS NULL;

-- Backward-compatible organization memberships.
CREATE TABLE IF NOT EXISTS organization_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('organization_admin', 'teacher', 'student')),
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (organization_id, user_id)
);

CREATE TABLE IF NOT EXISTS exam_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  exam_id UUID NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  permission TEXT NOT NULL DEFAULT 'manage'
    CHECK (permission IN ('manage', 'view')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (exam_id, user_id)
);

ALTER TABLE exams ADD COLUMN IF NOT EXISTS organization_id UUID REFERENCES organizations(id);
ALTER TABLE exams ADD COLUMN IF NOT EXISTS created_by UUID REFERENCES profiles(id);
ALTER TABLE exams ADD COLUMN IF NOT EXISTS publish_at TIMESTAMPTZ;
ALTER TABLE exams ADD COLUMN IF NOT EXISTS start_at TIMESTAMPTZ;
ALTER TABLE exams ADD COLUMN IF NOT EXISTS close_at TIMESTAMPTZ;
ALTER TABLE exams ADD COLUMN IF NOT EXISTS exam_status TEXT;
ALTER TABLE exams ADD COLUMN IF NOT EXISTS negative_marking NUMERIC(5,2) NOT NULL DEFAULT 0;
ALTER TABLE exams ADD COLUMN IF NOT EXISTS results_released BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE exams ADD COLUMN IF NOT EXISTS timezone TEXT NOT NULL DEFAULT 'UTC';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'exams_timing_order_check'
      AND conrelid = 'public.exams'::regclass
  ) THEN
    ALTER TABLE exams ADD CONSTRAINT exams_timing_order_check CHECK (
      publish_at IS NULL OR start_at IS NULL OR publish_at <= start_at
    );
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'exams_close_after_start_check'
      AND conrelid = 'public.exams'::regclass
  ) THEN
    ALTER TABLE exams ADD CONSTRAINT exams_close_after_start_check CHECK (
      start_at IS NULL OR close_at IS NULL OR start_at < close_at
    );
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'exams_exam_status_check'
      AND conrelid = 'public.exams'::regclass
  ) THEN
    ALTER TABLE exams ADD CONSTRAINT exams_exam_status_check CHECK (
      exam_status IS NULL OR exam_status IN ('draft', 'scheduled', 'live', 'closed', 'archived')
    );
  END IF;
END $$;

ALTER TABLE exam_attempts ADD COLUMN IF NOT EXISTS deadline_at TIMESTAMPTZ;
ALTER TABLE exam_attempts ADD COLUMN IF NOT EXISTS last_activity_at TIMESTAMPTZ NOT NULL DEFAULT now();
ALTER TABLE exam_attempts ADD COLUMN IF NOT EXISTS answers JSONB;
ALTER TABLE exam_attempts ADD COLUMN IF NOT EXISTS submitted_at TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'exam_attempts_status_check'
      AND conrelid = 'public.exam_attempts'::regclass
  ) THEN
    ALTER TABLE exam_attempts DROP CONSTRAINT IF EXISTS exam_attempts_status_check;
    ALTER TABLE exam_attempts ADD CONSTRAINT exam_attempts_status_check
      CHECK (status IN ('in_progress', 'completed', 'timed_out', 'submitted', 'cancelled'));
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS user_results_attempt_unique ON user_results(attempt_id);
CREATE INDEX IF NOT EXISTS exams_org_status_idx ON exams(organization_id, exam_status, publish_at, start_at, close_at);
CREATE INDEX IF NOT EXISTS exams_org_status_legacy_idx ON exams(organization_id, status);
CREATE INDEX IF NOT EXISTS organization_members_user_idx ON organization_members(user_id, organization_id, active);
CREATE INDEX IF NOT EXISTS exam_attempts_exam_user_status_idx ON exam_attempts(exam_id, user_id, status);
CREATE INDEX IF NOT EXISTS exam_attempts_deadline_idx ON exam_attempts(deadline_at) WHERE status = 'in_progress';

-- Create a legacy organization and assign legacy exams/users without making
-- them cross-organization visible. Existing admins become platform super admins.
INSERT INTO organizations (name, code, organization_type, timezone, status)
VALUES ('Legacy Organization', 'LEGACY', 'Other', 'UTC', 'active')
ON CONFLICT (code) DO NOTHING;

UPDATE exams e
SET organization_id = o.id,
    timezone = COALESCE(e.timezone, 'UTC'),
    exam_status = CASE
      WHEN e.status = 'draft' THEN 'draft'
      WHEN e.status = 'archived' THEN 'archived'
      ELSE 'live'
    END
FROM organizations o
WHERE e.organization_id IS NULL AND o.code = 'LEGACY';

UPDATE profiles
SET platform_role = 'super_admin'
WHERE role = 'admin';

INSERT INTO organization_members (organization_id, user_id, role, active)
SELECT o.id, p.id,
       CASE WHEN p.platform_role IN ('organization_admin', 'teacher') THEN p.platform_role ELSE 'student' END,
       p.active
FROM organizations o
CROSS JOIN profiles p
WHERE o.code = 'LEGACY'
  AND p.platform_role = 'student'
ON CONFLICT (organization_id, user_id) DO NOTHING;

-- Helper functions used by RLS and RPCs. SECURITY DEFINER avoids RLS recursion.
CREATE OR REPLACE FUNCTION public.is_super_admin()
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM profiles
    WHERE id = auth.uid()
      AND (platform_role = 'super_admin' OR role = 'admin')
      AND active
  );
$$;

CREATE OR REPLACE FUNCTION public.is_org_member(p_organization_id UUID, p_roles TEXT[] DEFAULT NULL)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT is_super_admin() OR EXISTS (
    SELECT 1
    FROM organization_members om
    JOIN organizations o ON o.id = om.organization_id
    WHERE om.user_id = auth.uid()
      AND om.organization_id = p_organization_id
      AND om.active
      AND o.status = 'active'
      AND (p_roles IS NULL OR om.role = ANY(p_roles))
  );
$$;

CREATE OR REPLACE FUNCTION public.can_manage_exam(p_exam_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT
    is_super_admin()
    OR EXISTS (
      SELECT 1
      FROM exams e
      JOIN organization_members om ON om.organization_id = e.organization_id
      WHERE e.id = p_exam_id
        AND om.user_id = auth.uid()
        AND om.active
        AND om.role IN ('organization_admin', 'teacher')
        AND (
          om.role = 'organization_admin'
          OR EXISTS (
            SELECT 1 FROM exam_assignments ea
            WHERE ea.exam_id = e.id
              AND ea.user_id = auth.uid()
              AND ea.permission = 'manage'
          )
        )
    );
$$;

CREATE OR REPLACE FUNCTION public.sync_exam_statuses()
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_updated INTEGER;
BEGIN
  UPDATE exams
  SET exam_status =
        CASE
          WHEN exam_status = 'archived' THEN 'archived'
          WHEN exam_status = 'draft' AND status = 'draft' THEN 'draft'
          WHEN publish_at IS NOT NULL AND now() < publish_at THEN 'scheduled'
          WHEN close_at IS NOT NULL AND now() >= close_at THEN 'closed'
          WHEN start_at IS NOT NULL AND now() >= start_at THEN 'live'
          WHEN publish_at IS NOT NULL THEN 'scheduled'
          ELSE exam_status
        END,
      status =
        CASE
          WHEN exam_status = 'archived' THEN 'archived'
          WHEN exam_status = 'draft' AND status = 'draft' THEN 'draft'
          WHEN publish_at IS NOT NULL AND now() < publish_at THEN 'draft'
          WHEN close_at IS NOT NULL AND now() >= close_at THEN 'archived'
          WHEN start_at IS NOT NULL AND now() >= start_at THEN 'active'
          ELSE status
        END,
      updated_at = now()
  WHERE exam_status IS DISTINCT FROM 'archived';
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated;
END;
$$;

CREATE OR REPLACE FUNCTION public.finalize_expired_attempts()
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_attempt RECORD;
DECLARE v_result_count INTEGER := 0;
BEGIN
  PERFORM sync_exam_statuses();
  FOR v_attempt IN
    SELECT ea.*, e.duration, e.total_points,
           LEAST(COALESCE(ea.deadline_at, ea.started_at + make_interval(mins => e.duration)),
                 COALESCE((SELECT close_at FROM exams WHERE id = ea.exam_id), now() + interval '100 years')) AS effective_deadline
    FROM exam_attempts ea
    JOIN exams e ON e.id = ea.exam_id
    WHERE ea.status = 'in_progress'
      AND now() >= LEAST(
        COALESCE(ea.deadline_at, ea.started_at + make_interval(mins => e.duration)),
        COALESCE(e.close_at, now() + interval '100 years')
      )
  LOOP
    UPDATE exam_attempts
    SET status = 'timed_out',
        completed_at = effective_deadline,
        submitted_at = effective_deadline,
        last_activity_at = effective_deadline
    WHERE id = v_attempt.id
      AND status = 'in_progress';

    IF NOT EXISTS (SELECT 1 FROM user_results WHERE attempt_id = v_attempt.id) THEN
      INSERT INTO user_results (
        attempt_id, exam_id, user_id, score, total_points, percentage,
        time_taken, completed_at, status, answers
      )
      SELECT v_attempt.id, v_attempt.exam_id, v_attempt.user_id,
             0, v_attempt.total_points, 0,
             GREATEST(0, EXTRACT(EPOCH FROM (effective_deadline - v_attempt.started_at))::INTEGER),
             effective_deadline, 'failed',
             COALESCE(v_attempt.answers, '[]'::jsonb);
      v_result_count := v_result_count + 1;
    END IF;
  END LOOP;
  RETURN v_result_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.start_exam(p_exam_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_exam exams%ROWTYPE;
DECLARE v_attempt exam_attempts%ROWTYPE;
DECLARE v_attempt_count INTEGER;
DECLARE v_deadline TIMESTAMPTZ;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;

  PERFORM sync_exam_statuses();
  PERFORM finalize_expired_attempts();

  SELECT * INTO v_exam FROM exams WHERE id = p_exam_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Exam not found'; END IF;

  IF NOT is_org_member(v_exam.organization_id, ARRAY['student'])
     AND NOT is_super_admin()
  THEN RAISE EXCEPTION 'Exam does not belong to your organization'; END IF;

  IF v_exam.organization_id IS NULL
     OR v_exam.organization_id IS NULL
  THEN RAISE EXCEPTION 'Exam is not assigned to an organization'; END IF;

  IF v_exam.publish_at IS NOT NULL AND now() < v_exam.publish_at THEN
    RAISE EXCEPTION 'Exam is not published';
  END IF;
  IF v_exam.start_at IS NOT NULL AND now() < v_exam.start_at THEN
    RAISE EXCEPTION 'Exam has not started';
  END IF;
  IF v_exam.close_at IS NOT NULL AND now() >= v_exam.close_at THEN
    RAISE EXCEPTION 'Exam is closed';
  END IF;
  IF v_exam.exam_status NOT IN ('live', 'closed') OR v_exam.status = 'draft'
  THEN
    RAISE EXCEPTION 'Exam is not live';
  END IF;

  SELECT * INTO v_attempt
  FROM exam_attempts
  WHERE exam_id = p_exam_id AND user_id = auth.uid() AND status = 'in_progress'
  ORDER BY started_at DESC LIMIT 1;

  IF FOUND THEN
    v_deadline := LEAST(
      v_attempt.started_at + make_interval(mins => v_exam.duration),
      COALESCE(v_exam.close_at, v_attempt.started_at + make_interval(mins => v_exam.duration))
    );
  ELSE
    SELECT count(*) INTO v_attempt_count
    FROM exam_attempts
    WHERE exam_id = p_exam_id AND user_id = auth.uid();

    IF v_attempt_count >= v_exam.max_attempts THEN
      RAISE EXCEPTION 'Maximum attempts reached';
    END IF;

    v_deadline := LEAST(
      now() + make_interval(mins => v_exam.duration),
      COALESCE(v_exam.close_at, now() + make_interval(mins => v_exam.duration))
    );

    INSERT INTO exam_attempts (
      exam_id, user_id, started_at, deadline_at, status, last_activity_at
    ) VALUES (
      p_exam_id, auth.uid(), now(), v_deadline, 'in_progress', now()
    ) RETURNING * INTO v_attempt;
  END IF;

  IF now() >= v_deadline THEN RAISE EXCEPTION 'Attempt deadline has passed'; END IF;

  RETURN jsonb_build_object(
    'attempt_id', v_attempt.id,
    'started_at', v_attempt.started_at,
    'deadline_at', v_deadline,
    'server_time', now()
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.submit_exam(p_exam_id UUID, p_answers JSONB, p_time_taken INTEGER)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_exam exams%ROWTYPE;
DECLARE v_attempt exam_attempts%ROWTYPE;
DECLARE v_result_id UUID;
DECLARE v_score NUMERIC := 0;
DECLARE v_total_points NUMERIC := 0;
DECLARE v_percentage NUMERIC := 0;
DECLARE v_status TEXT;
DECLARE v_final_answers JSONB := '[]'::jsonb;
DECLARE v_q RECORD;
DECLARE v_answer RECORD;
DECLARE v_is_correct BOOLEAN;
DECLARE v_answer_index INTEGER;
DECLARE v_deadline TIMESTAMPTZ;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  PERFORM sync_exam_statuses();

  SELECT * INTO v_exam FROM exams WHERE id = p_exam_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Exam not found'; END IF;
  IF NOT is_org_member(v_exam.organization_id, ARRAY['student']) AND NOT is_super_admin()
  THEN RAISE EXCEPTION 'Exam does not belong to your organization'; END IF;

  SELECT * INTO v_attempt
  FROM exam_attempts
  WHERE exam_id = p_exam_id AND user_id = auth.uid() AND status = 'in_progress'
  ORDER BY started_at DESC LIMIT 1
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'No active attempt'; END IF;

  v_deadline := LEAST(
    v_attempt.started_at + make_interval(mins => v_exam.duration),
    COALESCE(v_exam.close_at, v_attempt.started_at + make_interval(mins => v_exam.duration))
  );
  IF now() >= v_deadline THEN
    UPDATE exam_attempts
    SET status = 'timed_out', completed_at = v_deadline, submitted_at = v_deadline, last_activity_at = v_deadline
    WHERE id = v_attempt.id;
    RAISE EXCEPTION 'Submission deadline passed';
  END IF;

  FOR v_q IN
    SELECT q.id, q.type, q.points
    FROM questions q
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
      SELECT qa.correct_answer INTO v_answer
      FROM question_answers qa WHERE qa.question_id = v_q.id;
      IF v_answer.correct_answer IS NOT NULL AND v_answer_index = v_answer.correct_answer THEN
        v_is_correct := TRUE;
        v_score := v_score + COALESCE(v_q.points, 0);
      ELSIF v_answer_index IS NOT NULL THEN
        v_score := v_score - COALESCE(v_exam.negative_marking, 0);
      END IF;
    END IF;

    v_final_answers := v_final_answers || jsonb_build_object(
      'question_id', v_q.id,
      'answer', v_answer_index,
      'correct_answer', v_answer.correct_answer,
      'is_correct', v_is_correct,
      'points', CASE WHEN v_is_correct THEN v_q.points ELSE 0 END
    );
  END LOOP;

  IF v_score < 0 THEN v_score := 0; END IF;
  IF v_total_points > 0 THEN
    v_percentage := ROUND((v_score / v_total_points) * 100, 2);
  END IF;
  v_status := CASE WHEN v_percentage >= 40 THEN 'passed' ELSE 'failed' END;

  UPDATE exam_attempts
  SET status = 'completed',
      completed_at = now(),
      submitted_at = now(),
      last_activity_at = now(),
      answers = p_answers
  WHERE id = v_attempt.id;

  INSERT INTO user_results (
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

-- Revoke public execute rights and grant authenticated users.
REVOKE ALL ON FUNCTION public.sync_exam_statuses() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.finalize_expired_attempts() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.start_exam(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.submit_exam(UUID, JSONB, INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.start_exam(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.submit_exam(UUID, JSONB, INTEGER) TO authenticated;
GRANT EXECUTE ON FUNCTION public.sync_exam_statuses() TO authenticated;

-- Drop legacy overly permissive policies and replace them with tenant-aware policies.
DO $$
DECLARE r RECORD;
BEGIN
  FOR r IN
    SELECT policyname, tablename
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename IN ('profiles','organizations','organization_members','exams','questions','question_answers','exam_attempts','user_results','exam_assignments')
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', r.policyname, r.tablename);
  END LOOP;
END $$;

ALTER TABLE organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE organization_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE exam_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE exams ENABLE ROW LEVEL SECURITY;
ALTER TABLE questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE question_answers ENABLE ROW LEVEL SECURITY;
ALTER TABLE exam_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_results ENABLE ROW LEVEL SECURITY;

CREATE POLICY organizations_select ON organizations FOR SELECT TO authenticated
USING (is_super_admin() OR is_org_member(id));
CREATE POLICY organizations_insert ON organizations FOR INSERT TO authenticated
WITH CHECK (is_super_admin());
CREATE POLICY organizations_update ON organizations FOR UPDATE TO authenticated
USING (is_super_admin()) WITH CHECK (is_super_admin());
CREATE POLICY organizations_delete ON organizations FOR DELETE TO authenticated
USING (is_super_admin());

CREATE POLICY organization_members_select ON organization_members FOR SELECT TO authenticated
USING (is_super_admin() OR is_org_member(organization_id));
CREATE POLICY organization_members_manage ON organization_members FOR ALL TO authenticated
USING (is_super_admin() OR is_org_member(organization_id, ARRAY['organization_admin']))
WITH CHECK (is_super_admin() OR is_org_member(organization_id, ARRAY['organization_admin']));

CREATE POLICY profiles_select ON profiles FOR SELECT TO authenticated
USING (
  id = auth.uid()
  OR is_super_admin()
  OR EXISTS (
    SELECT 1 FROM organization_members viewer
    JOIN organization_members subject ON subject.organization_id = viewer.organization_id
    WHERE viewer.user_id = auth.uid()
      AND viewer.active
      AND viewer.role IN ('organization_admin', 'teacher')
      AND subject.user_id = profiles.id
      AND subject.active
  )
);
CREATE POLICY profiles_update_own ON profiles FOR UPDATE TO authenticated
USING (id = auth.uid() OR is_super_admin())
WITH CHECK (
  id = auth.uid()
  OR is_super_admin()
);

CREATE POLICY exams_select ON exams FOR SELECT TO authenticated
USING (
  is_super_admin()
  OR can_manage_exam(id)
  OR (
    is_org_member(organization_id, ARRAY['student'])
    AND (publish_at IS NULL OR publish_at <= now())
  )
);
CREATE POLICY exams_manage ON exams FOR ALL TO authenticated
USING (is_super_admin() OR can_manage_exam(id))
WITH CHECK (is_super_admin() OR is_org_member(organization_id, ARRAY['organization_admin','teacher']));

CREATE POLICY questions_select ON questions FOR SELECT TO authenticated
USING (
  can_manage_exam(exam_id)
  OR EXISTS (
    SELECT 1 FROM exams e
    WHERE e.id = exam_id
      AND is_org_member(e.organization_id, ARRAY['student'])
      AND (e.publish_at IS NULL OR e.publish_at <= now())
      AND (e.start_at IS NULL OR e.start_at <= now())
      AND (e.close_at IS NULL OR e.close_at > now())
  )
);
CREATE POLICY questions_manage ON questions FOR ALL TO authenticated
USING (can_manage_exam(exam_id))
WITH CHECK (can_manage_exam(exam_id));

CREATE POLICY answers_admin_only ON question_answers FOR ALL TO authenticated
USING (EXISTS (
  SELECT 1 FROM questions q
  WHERE q.id = question_answers.question_id
    AND can_manage_exam(q.exam_id)
))
WITH CHECK (EXISTS (
  SELECT 1 FROM questions q
  WHERE q.id = question_answers.question_id
    AND can_manage_exam(q.exam_id)
));

CREATE POLICY attempts_select ON exam_attempts FOR SELECT TO authenticated
USING (
  user_id = auth.uid()
  OR is_super_admin()
  OR EXISTS (
    SELECT 1 FROM exams e
    WHERE e.id = exam_attempts.exam_id
      AND (is_org_member(e.organization_id, ARRAY['organization_admin'])
           OR EXISTS (
             SELECT 1 FROM exam_assignments ea
             WHERE ea.exam_id = e.id
               AND ea.user_id = auth.uid()
               AND ea.permission IN ('manage','view')
           ))
  )
);
CREATE POLICY attempts_no_direct_write ON exam_attempts FOR UPDATE TO authenticated
USING (false) WITH CHECK (false);
CREATE POLICY attempts_no_direct_insert ON exam_attempts FOR INSERT TO authenticated
WITH CHECK (false);
CREATE POLICY attempts_no_direct_delete ON exam_attempts FOR DELETE TO authenticated
USING (false);

CREATE POLICY results_select ON user_results FOR SELECT TO authenticated
USING (
  user_id = auth.uid()
  OR is_super_admin()
  OR EXISTS (
    SELECT 1 FROM exams e
    WHERE e.id = user_results.exam_id
      AND (is_org_member(e.organization_id, ARRAY['organization_admin'])
           OR EXISTS (
             SELECT 1 FROM exam_assignments ea
             WHERE ea.exam_id = e.id
               AND ea.user_id = auth.uid()
               AND ea.permission IN ('manage','view')
           ))
  )
);
CREATE POLICY results_no_direct_write ON user_results FOR ALL TO authenticated
USING (false) WITH CHECK (false);

CREATE POLICY exam_assignments_select ON exam_assignments FOR SELECT TO authenticated
USING (is_super_admin() OR user_id = auth.uid() OR EXISTS (
  SELECT 1 FROM exams e
  WHERE e.id = exam_assignments.exam_id
    AND is_org_member(e.organization_id, ARRAY['organization_admin'])
));
CREATE POLICY exam_assignments_manage ON exam_assignments FOR ALL TO authenticated
USING (is_super_admin() OR EXISTS (
  SELECT 1 FROM exams e
  WHERE e.id = exam_assignments.exam_id
    AND is_org_member(e.organization_id, ARRAY['organization_admin'])
))
WITH CHECK (is_super_admin() OR EXISTS (
  SELECT 1 FROM exams e
  WHERE e.id = exam_assignments.exam_id
    AND is_org_member(e.organization_id, ARRAY['organization_admin'])
));

-- Trigger: keep legacy status and publish/start/close values consistent.
CREATE OR REPLACE FUNCTION public.touch_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS organizations_touch_updated_at ON organizations;
CREATE TRIGGER organizations_touch_updated_at
BEFORE UPDATE ON organizations
FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

DROP TRIGGER IF EXISTS organization_members_touch_updated_at ON organization_members;
CREATE TRIGGER organization_members_touch_updated_at
BEFORE UPDATE ON organization_members
FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

CREATE OR REPLACE FUNCTION public.validate_exam_timing()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.publish_at IS NOT NULL AND NEW.start_at IS NOT NULL AND NEW.publish_at > NEW.start_at THEN
    RAISE EXCEPTION 'publish_at must be before or equal to start_at';
  END IF;
  IF NEW.start_at IS NOT NULL AND NEW.close_at IS NOT NULL AND NEW.start_at >= NEW.close_at THEN
    RAISE EXCEPTION 'close_at must be after start_at';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS exams_validate_timing ON exams;
CREATE TRIGGER exams_validate_timing
BEFORE INSERT OR UPDATE OF publish_at, start_at, close_at ON exams
FOR EACH ROW EXECUTE FUNCTION public.validate_exam_timing();

-- Privileged role fields cannot be changed from a student's profile update.
CREATE OR REPLACE FUNCTION public.prevent_profile_privilege_escalation()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT is_super_admin() AND (
    NEW.role IS DISTINCT FROM OLD.role
    OR NEW.platform_role IS DISTINCT FROM OLD.platform_role
    OR NEW.active IS DISTINCT FROM OLD.active
  ) THEN
    RAISE EXCEPTION 'Only a Super Admin can change roles or account status';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS profiles_prevent_privilege_escalation ON profiles;
CREATE TRIGGER profiles_prevent_privilege_escalation
BEFORE UPDATE ON profiles
FOR EACH ROW EXECUTE FUNCTION public.prevent_profile_privilege_escalation();

-- Prevent accidental deletion of organizations that still contain users or exams.
CREATE OR REPLACE FUNCTION public.prevent_unsafe_organization_delete()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM organization_members WHERE organization_id = OLD.id)
     OR EXISTS (SELECT 1 FROM exams WHERE organization_id = OLD.id)
  THEN
    RAISE EXCEPTION 'Organization cannot be deleted while users or examinations remain';
  END IF;
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS organizations_prevent_unsafe_delete ON organizations;
CREATE TRIGGER organizations_prevent_unsafe_delete
BEFORE DELETE ON organizations
FOR EACH ROW EXECUTE FUNCTION public.prevent_unsafe_organization_delete();

-- Schedule server-side status and attempt finalization every minute where
-- Supabase pg_cron is available. The functions are safe to run repeatedly.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'pg_cron') THEN
    EXECUTE 'CREATE EXTENSION IF NOT EXISTS pg_cron';
    IF EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'cron' AND table_name = 'job'
    ) AND NOT EXISTS (
      SELECT 1 FROM cron.job WHERE jobname = 'seep-exam-status-sync'
    ) THEN
      PERFORM cron.schedule(
        'seep-exam-status-sync',
        '* * * * *',
        'SELECT public.sync_exam_statuses(); SELECT public.finalize_expired_attempts();'
      );
    END IF;
  END IF;
END;
$$;

-- Never trust auth signup metadata for elevated privileges.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO public.profiles (
    id, full_name, avatar_url, role, platform_role, email, active
  ) VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data->>'name', NEW.email),
    NEW.raw_user_meta_data->>'avatar_url',
    'user',
    'student',
    NEW.email,
    true
  )
  ON CONFLICT (id) DO UPDATE SET
    full_name = COALESCE(EXCLUDED.full_name, profiles.full_name),
    avatar_url = COALESCE(EXCLUDED.avatar_url, profiles.avatar_url),
    email = COALESCE(EXCLUDED.email, profiles.email);
  RETURN NEW;
END;
$$;

-- Prevent organization admins from assigning users outside their tenant.
CREATE OR REPLACE FUNCTION public.validate_exam_assignment()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_org_id UUID;
BEGIN
  SELECT organization_id INTO v_org_id FROM exams WHERE id = NEW.exam_id;
  IF v_org_id IS NULL THEN
    RAISE EXCEPTION 'Exam is not assigned to an organization';
  END IF;
  IF (
    SELECT count(*) FROM organization_members
    WHERE organization_id = v_org_id
      AND user_id = NEW.user_id
      AND active
  ) = 0 THEN
    RAISE EXCEPTION 'Assigned user must belong to the exam organization';
  END IF;
  IF NOT is_super_admin() AND NOT is_org_member(v_org_id, ARRAY['organization_admin']) THEN
    RAISE EXCEPTION 'Only a Super Admin or Organization Admin can assign an exam';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS exam_assignments_validate_tenant ON exam_assignments;
CREATE TRIGGER exam_assignments_validate_tenant
BEFORE INSERT OR UPDATE OF exam_id, user_id ON exam_assignments
FOR EACH ROW EXECUTE FUNCTION public.validate_exam_assignment();

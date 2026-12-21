-- Allow a teacher to read/manage exams they created in their own organization.
-- The create form uses INSERT ... RETURNING, so INSERT authorization alone is
-- insufficient if the returned row is not visible under the SELECT policy.
CREATE OR REPLACE FUNCTION public.can_manage_exam(p_exam_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    public.is_super_admin()
    OR EXISTS (
      SELECT 1
      FROM public.exams e
      JOIN public.organization_members om
        ON om.organization_id = e.organization_id
      WHERE e.id = p_exam_id
        AND om.user_id = auth.uid()
        AND om.active
        AND om.role IN ('organization_admin', 'teacher')
        AND (
          om.role = 'organization_admin'
          OR e.created_by = auth.uid()
          OR EXISTS (
            SELECT 1
            FROM public.exam_assignments ea
            WHERE ea.exam_id = e.id
              AND ea.user_id = auth.uid()
              AND ea.permission = 'manage'
          )
        )
    );
$$;

DROP POLICY IF EXISTS exams_manage ON public.exams;
DROP POLICY IF EXISTS exams_insert_tenant ON public.exams;
DROP POLICY IF EXISTS exams_update_tenant ON public.exams;
DROP POLICY IF EXISTS exams_delete_tenant ON public.exams;

CREATE POLICY exams_insert_tenant ON public.exams
FOR INSERT TO authenticated
WITH CHECK (
  public.is_super_admin()
  OR (
    created_by = auth.uid()
    AND public.is_org_member(
      organization_id,
      ARRAY['organization_admin', 'teacher']
    )
  )
);

CREATE POLICY exams_update_tenant ON public.exams
FOR UPDATE TO authenticated
USING (
  public.is_super_admin()
  OR public.can_manage_exam(id)
)
WITH CHECK (
  public.is_super_admin()
  OR public.can_manage_exam(id)
);

CREATE POLICY exams_delete_tenant ON public.exams
FOR DELETE TO authenticated
USING (
  public.is_super_admin()
  OR public.can_manage_exam(id)
);

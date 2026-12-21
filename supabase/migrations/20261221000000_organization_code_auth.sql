-- Require an active organization membership and matching organization code
-- before organization accounts may proceed after credential authentication.

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_org_id UUID;
  v_org_code TEXT := NULLIF(upper(trim(NEW.raw_user_meta_data->>'organization_code')), '');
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

  IF v_org_code IS NOT NULL THEN
    SELECT o.id INTO v_org_id
    FROM public.organizations o
    WHERE upper(o.code) = v_org_code
      AND o.status = 'active';

    IF v_org_id IS NULL THEN
      RAISE EXCEPTION 'Invalid or inactive organization code';
    END IF;

    INSERT INTO public.organization_members (organization_id, user_id, role, active)
    VALUES (v_org_id, NEW.id, 'student', true)
    ON CONFLICT (organization_id, user_id) DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;

-- This only reveals an organization's public name/logo after a matching,
-- active code is supplied. Membership authorization still happens after auth.
CREATE OR REPLACE FUNCTION public.validate_organization_code(p_code TEXT)
RETURNS TABLE (id UUID, name TEXT, logo_url TEXT)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT o.id, o.name, o.logo_url
  FROM public.organizations o
  WHERE upper(o.code) = upper(trim(p_code))
    AND o.status = 'active'
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.verify_organization_login(p_code TEXT)
RETURNS TABLE (
  organization_id UUID,
  organization_name TEXT,
  organization_logo TEXT,
  member_role TEXT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT o.id, o.name, o.logo_url, om.role
  FROM public.organizations o
  JOIN public.organization_members om ON om.organization_id = o.id
  JOIN public.profiles p ON p.id = om.user_id
  WHERE auth.uid() IS NOT NULL
    AND om.user_id = auth.uid()
    AND om.active
    AND p.active
    AND o.status = 'active'
    AND upper(o.code) = upper(trim(p_code))
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.verify_super_admin_login()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = auth.uid()
      AND p.active
      AND (p.platform_role = 'super_admin' OR p.role = 'admin')
  );
$$;

REVOKE ALL ON FUNCTION public.validate_organization_code(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.validate_organization_code(TEXT) TO anon, authenticated;
REVOKE ALL ON FUNCTION public.verify_organization_login(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.verify_organization_login(TEXT) TO authenticated;
REVOKE ALL ON FUNCTION public.verify_super_admin_login() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.verify_super_admin_login() TO authenticated;

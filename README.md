# SEEP - Smart Examination Environment Platform

A secure, modern, and robust examination platform built with React, TypeScript, and Supabase.

## 🚀 Features

- **Secure Examination Environment**:
  - Mandatory Fullscreen mode with a 10-second auto-submit penalty for exiting.
  - Server-side grading via PostgreSQL RPC to prevent frontend tampering.
  - Sensitive data (correct answers, test cases) isolated in admin-only tables.
- **Advanced Admin Dashboard**:
  - Full CRUD for Exams (MCQ & DSA Coding questions).
  - User Management (Role promotion/demotion).
  - CSV Exports for Results and User lists.
  - Real-time Analytics and Pass-Rate tracking.
- **User Experience**:
  - Live progress tracking and server-synced timers.
  - Attempt limits per exam.
  - Performance trend visualization.
- **Security & Integrity**:
  - Robust Row Level Security (RLS) policies.
  - Automatic profile creation on signup via database triggers.

## 🛠️ Tech Stack

- **Frontend**: React 18, Vite, TypeScript, Tailwind CSS.
- **UI Components**: shadcn/ui, Framer Motion, Lucide Icons.
- **Backend/Database**: Supabase (PostgreSQL, Auth, RLS).
- **State Management**: React Context, TanStack Query.

## 🏁 Getting Started

### Prerequisites
- Node.js (v18+)
- npm or bun

### Installation
1. **Clone the repository**
   ```sh
   git clone <your-repo-url>
   cd see-smart-exam-main
   ```

2. **Install dependencies**
   ```sh
   npm install
   ```

3. **Environment Variables**
   Create a `.env` file in the root and add your Supabase credentials:
   ```env
   VITE_SUPABASE_URL=your_supabase_project_url
   VITE_SUPABASE_ANON_KEY=your_supabase_anon_key
   ```

4. **Run the application**
   ```sh
   npm run dev
   ```

## 🗄️ Database Setup

To set up the database, follow these steps in your **Supabase SQL Editor**:

1. Run `supabase_schema.sql` to create the base tables, triggers, and grading function. It may be rerun before multi-tenant setup without replacing existing tables or data.
2. Run `supabase/migrations/20261217000000_multi_tenant.sql`. Do not rerun the base schema afterward; it intentionally stops once the organization schema exists so tenant RLS cannot be replaced with legacy policies.
3. Run `supabase/migrations/20261221000000_organization_code_auth.sql` to require organization-code validation during organization login and registration.
4. Run `supabase/migrations/20261222000000_exam_visibility_hardening.sql` so draft/stopped exams and their questions are hidden from student API requests.
5. Run `supabase/migrations/20261223000000_student_exam_review.sql` to let a student review saved answers for their own completed attempts.
6. Run `supabase/migrations/20261224000000_fix_expired_attempt_finalization.sql` to fix automatic timed-out attempt finalization.
7. Run `supabase/migrations/20261225000000_fix_teacher_exam_creation_rls.sql` so teachers can create and read back exams in their assigned organization.
8. Run `supabase/migrations/20261226000000_harden_exam_insert_policy.sql` to authorize exam inserts only for active Super Admins or active teachers/admins in the selected organization.
9. On an existing installation, legacy profiles with `role = 'admin'` are promoted to Super Admin during migration. For a fresh installation, bootstrap the first Super Admin from the Supabase SQL Editor after the migration:
   ```sql
   UPDATE public.profiles
   SET role = 'admin', platform_role = 'super_admin'
   WHERE id = (
     SELECT id FROM auth.users
     WHERE email = 'your-email@example.com'
     LIMIT 1
   );
   ```

## 🏢 Multi-Organization Migration

The migration is additive: it preserves legacy users/exams, creates a `LEGACY`
organization, converts existing admins to Super Admins, and adds memberships,
exam scheduling columns, RPC functions, and tenant-aware RLS policies.

If pg_cron is unavailable in the Supabase project, enable it and schedule:

```sql
create extension if not exists pg_cron;
select cron.schedule(
  'seep-exam-status-sync',
  '* * * * *',
  'select public.sync_exam_statuses(); select public.finalize_expired_attempts();'
);
```

Without pg_cron, run `select public.sync_exam_statuses();` and
`select public.finalize_expired_attempts();` periodically from a trusted server.

For organization logos, public image URLs are supported directly. A Supabase
Storage bucket may also be used; store its public URL in
`organizations.logo_url`.

Existing `profiles.role = 'admin'` accounts are promoted to
`platform_role = 'super_admin'`. Super Admin promotion must remain outside
self-service organization-admin workflows.

### GitHub Actions deployment

The workflow at `.github/workflows/deploy-supabase-function.yml` deploys
`create-organization-user` on pushes to `main` that change the function or
workflow, and supports manual runs from the Actions tab. Add repository Actions
secrets named `SUPABASE_ACCESS_TOKEN` and `SUPABASE_PROJECT_REF` before running
it. The function verifies the caller's bearer token itself; the deployment
workflow uses `--no-verify-jwt` to allow that verification path.

## 📁 Repository Cleanup

The following temporary files were used during the security migration and have been consolidated into `supabase_schema.sql` and this `README.md`:
- `UPDATE_RLS_POLICIES.md`
- `FIX_USER_RESULTS_COLUMNS.md`
- `FIX_EXAMS_MAX_ATTEMPTS.md`

## 📄 License
This project is for educational and professional examination purposes.
# SEEP
# SEEP

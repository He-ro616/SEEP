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

### Coding compiler and Judge0

The compiler runs entirely through authenticated Supabase Edge Functions. Do not
put Judge0 credentials in a `VITE_*` variable, browser code, or a committed file.
Use the Supabase CLI locally and substitute your own project reference:

```sh
supabase login
export SUPABASE_PROJECT_REF="your-project-ref"
supabase projects list
supabase link --project-ref "$SUPABASE_PROJECT_REF"
```

Set the Judge0 endpoint as a server-side secret. The public CE URL below is for
initial development only; set `JUDGE0_URL` to your own trusted Judge0 endpoint
when self-hosting:

```sh
supabase secrets set JUDGE0_URL=https://ce.judge0.com --project-ref "$SUPABASE_PROJECT_REF"
```

If your Judge0 deployment requires a RapidAPI key, enter it without saving it in
shell history and send it directly to Supabase:

```sh
read -rsp "Judge0 API key: " JUDGE0_API_KEY
printf '\n'
supabase secrets set "JUDGE0_API_KEY=$JUDGE0_API_KEY" --project-ref "$SUPABASE_PROJECT_REF"
unset JUDGE0_API_KEY
```

Skip this step if your Judge0 endpoint does not require an API key. The functions
expect the key in the `X-RapidAPI-Key` header. Secret values are not readable
back from Supabase; verify configuration by invoking the function, not by
printing secrets.

#### Apply the coding migration

Back up production data and apply
`supabase/migrations/20261227000000_coding_platform.sql` before deploying the
compiler functions. From the repository, inspect the remote migration history:

```sh
supabase migration list --project-ref "$SUPABASE_PROJECT_REF"
supabase db push --dry-run --project-ref "$SUPABASE_PROJECT_REF"
```

Only continue with the CLI path if the dry run shows the expected pending coding
migration and no unrelated migrations. Then apply it:

```sh
supabase db push --project-ref "$SUPABASE_PROJECT_REF"
```

If existing migrations were previously run manually in the SQL Editor, the CLI
migration history may not match the live schema. In that case, do not push all
pending migrations: review and run only the coding migration in the Supabase SQL
Editor. Confirm the new tables exist (`coding_questions`, `coding_test_cases`,
`coding_exam_questions`, `coding_submissions`, `coding_practice_history`, and
the execution/rate-limit tables) before deploying functions.

#### Deploy the Edge Functions

Deploy each function after applying the migration:

```sh
supabase functions deploy compiler-languages --project-ref "$SUPABASE_PROJECT_REF" --no-verify-jwt
supabase functions deploy compiler-run --project-ref "$SUPABASE_PROJECT_REF" --no-verify-jwt
supabase functions deploy compiler-poll --project-ref "$SUPABASE_PROJECT_REF" --no-verify-jwt
supabase functions deploy compiler-submit --project-ref "$SUPABASE_PROJECT_REF" --no-verify-jwt
supabase functions list --project-ref "$SUPABASE_PROJECT_REF"
```

`--no-verify-jwt` is intentional: each function validates the bearer token with
Supabase Auth itself. Do not remove the in-function authentication checks.

Alternatively, the repository workflow at
`.github/workflows/deploy-supabase-function.yml` deploys these functions on
matching pushes to `main` or via **Actions → Deploy Supabase function →
Run workflow**. Add `SUPABASE_ACCESS_TOKEN` and `SUPABASE_PROJECT_REF` as
repository Actions secrets first. Set `JUDGE0_URL` and optional
`JUDGE0_API_KEY` separately in the Supabase project's Edge Function secrets; the
GitHub workflow does not configure Judge0 secrets.

#### Smoke test authenticated execution

Use a real student access token obtained by signing into SEEP. Keep the token
local; never paste it into source control, tickets, or chat. The commands below
require `curl` and `jq`:

```sh
export SUPABASE_URL="https://your-project.supabase.co"
export SUPABASE_ANON_KEY="your-project-anon-key"
read -rsp "Student access token: " STUDENT_JWT
printf '\n'
FUNCTIONS_URL="$SUPABASE_URL/functions/v1"
AUTH=(-H "apikey: $SUPABASE_ANON_KEY" -H "Authorization: Bearer $STUDENT_JWT")
```

First, confirm dynamic languages are returned and resolve the Python language ID
from the response (do not hardcode Judge0 IDs):

```sh
LANGUAGES=$(curl -fsS "${AUTH[@]}" "$FUNCTIONS_URL/compiler-languages")
printf '%s\n' "$LANGUAGES" | jq '.languages'
PYTHON_ID=$(printf '%s\n' "$LANGUAGES" | jq -r '.languages[] | select(.monacoId == "python") | .id' | head -n 1)
test -n "$PYTHON_ID" && test "$PYTHON_ID" != "null"
```

Submit code that reads custom stdin, then poll the returned token:

```sh
RUN=$(curl -fsS -X POST "${AUTH[@]}" "$FUNCTIONS_URL/compiler-run" \
  -H "Content-Type: application/json" \
  --data "$(jq -n --argjson id "$PYTHON_ID" \
    --arg code $'import sys\nprint(int(sys.stdin.readline()) ** 2)' \
    --arg stdin $'5\n' \
    '{language_id:$id,source_code:$code,stdin:$stdin}')")
TOKEN=$(printf '%s\n' "$RUN" | jq -r '.token')
test -n "$TOKEN" && test "$TOKEN" != "null"

for attempt in $(seq 1 24); do
  RESULT=$(curl -fsS -X POST "${AUTH[@]}" "$FUNCTIONS_URL/compiler-poll" \
    -H "Content-Type: application/json" \
    --data "$(jq -n --arg token "$TOKEN" '{token:$token}')")
  [ "$(printf '%s\n' "$RESULT" | jq -r '.finished')" = "true" ] && break
  sleep 0.5
done
printf '%s\n' "$RESULT" | jq .
```

Expected result: `status` is `Accepted`, `stdout` is `25`, and `finished` is
`true`. Repeat from `/compiler` in the browser to check the editor and output
panel. Also try invalid syntax and a runtime exception to verify diagnostic
output. Polling should return `404` if a different user's token is supplied.

#### Verify hidden test-case grading

1. Sign in as an authorized organization admin or teacher and open `/admin/coding`.
2. Create an **active** problem in an organization you manage. Add at least one
   sample case and one hidden case with distinct expected outputs (for example,
   square an integer; use inputs `4` and `5`, expected outputs `16` and `25`).
3. Sign in as a student in that organization, open `/practice`, and submit code
   that passes both cases. Confirm `Accepted`, full marks, and that hidden-case
   feedback contains only pass/status metadata, not its input or expected output.
4. Submit code that passes only the sample. Confirm `Partial Accepted` and a
   proportional score; then submit wrong output and a compile error to check
   those statuses.
5. As the student, query `/rest/v1/coding_test_cases?select=*` with the same
   anon key and student bearer token. No hidden case rows should be returned.
   Repeat with an unauthorized user against `/admin/coding`; question and test
   case writes must fail.
6. To test exam grading, attach the coding problem to a live coding examination,
   start it as an eligible student, submit a solution before the attempt deadline,
   and finish the exam. Verify the coding score appears in the final result and
   repeated submissions do not add scores together.

On failure, check Edge Function logs in the Supabase Dashboard, confirm the
migration was applied before function deployment, verify `JUDGE0_URL` is
reachable from the Edge Function environment, and verify any required
`JUDGE0_API_KEY`. `compiler-run` returns a token only; execution details are
available from `compiler-poll`. A live Judge0 and production RLS check must be
performed against your own Supabase project and authorized accounts.

Coding routes are available at `/compiler` and `/practice`. Admin coding question
management is available at `/admin/coding`.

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
10. Apply `supabase/migrations/20261227000000_coding_platform.sql` to add coding practice, submissions, test cases, RLS, and coding exam grading.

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

# Going live: Supabase + Netlify

About 20 minutes. You need a Supabase account and a Netlify account (both have free tiers).

## 1. Create the database (Supabase)

1. Go to [supabase.com](https://supabase.com), choose **New project**, name it `crewcast`, pick a region near your
   users and save the database password somewhere safe (you won't need it for CrewCast).
2. When it's ready, open **SQL Editor → New query**, paste the whole of
   [`supabase/migrations/0001_init.sql`](supabase/migrations/0001_init.sql) and press **Run**. It should say "Success".
3. Open **Project Settings → API** and copy two values:
   * **Project URL** (`https://xxxx.supabase.co`)
   * **anon public** key. This key is meant to be in the browser; the access rules in the database protect the data.
   Never use the `service_role` key in the app.

## 2. Set up sign-in emails (Supabase → Authentication)

1. **Sign In / Providers → Email**: keep Email enabled. Passwords aren't used; people sign in with an emailed code or link.
2. **URL Configuration**: set **Site URL** to your Netlify address (step 3), e.g. `https://crewcast.netlify.app`,
   and add the same address under **Redirect URLs**.
3. **Emails → Magic Link** template: make sure it contains the code as well as the link, so people on phones can
   type the code:
   ```html
   <h2>Your CrewCast sign-in code</h2>
   <p>Enter this code: <strong>{{ .Token }}</strong></p>
   <p>Or <a href="{{ .ConfirmationURL }}">tap here to sign in</a>.</p>
   ```
4. **Before real users:** set up **custom SMTP** (Authentication → Emails → SMTP settings) with a sender such as
   Resend, Postmark or SendGrid. Supabase's built-in sender only allows a few emails an hour and is for testing.

## 3. Deploy the app (Netlify)

1. In Netlify: **Add new site → Import an existing project → GitHub**, then choose this repository and branch.
   `netlify.toml` already sets the folder, build command and security headers.
2. **Site configuration → Environment variables**, add:
   * `VITE_SUPABASE_URL` = the Project URL
   * `VITE_SUPABASE_ANON_KEY` = the anon public key
3. **Deploys → Trigger deploy**. Without these two variables the site runs in demo mode.

## 4. First sign-in

1. Open the site, enter your email, then type in the code you receive.
2. Choose **Set up your company**. You become the admin, with default skill levels and time-off types.
3. Add your crew under **Import** (paste from Excel) or **Crew & people**. **The email you enter is what they sign in
   with.** Send them the site link; when they sign in, they're connected to their record automatically.
4. To try it with sample data first: **Settings → Load sample crews & projects**.

## Roles

| Role | Can do |
|---|---|
| Admin / PM (office) | Everything in their company |
| Foreman | Sees their own schedule and requests time off (a read-only crew schedule view for foremen is next) |
| Crew | Sees their own schedule; requests and cancels their own time off. Requests that need approval stay *pending* until the office approves them |

Companies never see each other's data. This is enforced in the database and tested (`npm run test:db`).

## Backups

Supabase Free keeps no downloadable backups; **Pro (roughly $25/month)** adds daily backups and is
the right tier once a real company depends on it. Add point-in-time recovery when you have several paying customers.
Anyone can also export their company's data from Settings → Export JSON.

# NEXUS SENTINEL — Supabase Setup & Deployment Guide

Your **Supabase** and **Vercel** accounts are connected purely via environment variables (no shared account ownership required).

## 1. Run SQL Migrations in Supabase
Open your Supabase project → **SQL Editor**, and run in order:
1. `supabase/migrations/0001_nexus_schema.sql` (30 core tables + `profiles`, `notifications`, `integration_health`, `system_settings`)
2. `supabase/migrations/0002_rls_and_storage.sql` (default-deny RLS on every table + private `incident-reports` & `exports` buckets)

## 2. Provision Your First Admin (No Public Admin Signup)
1. In Supabase → **Authentication → Users**, create your analyst user (email + password).
2. In **SQL Editor**, promote that specific user to `admin`:
   ```sql
   update public.profiles
   set role = 'admin', clearance_level = 'COMMAND_ADMIN'
   where email = 'YOUR_EMAIL_HERE';
   ```

## 3. Environment Variables to Add Manually
### Vercel (Frontend — Public Only)
- `NEXT_PUBLIC_API_URL` = your hosted Fastify backend URL + `/api/v1`
- `NEXT_PUBLIC_WS_URL` = your hosted Fastify WebSocket URL + `/ws`
- `NEXT_PUBLIC_SUPABASE_URL` = `https://<project>.supabase.co`
- `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` = Supabase publishable/anon key

> **NEVER** add `SUPABASE_SECRET_KEY` or `ELEVENLABS_API_KEY` to Vercel `NEXT_PUBLIC_*` vars.

### Backend Host (Server-Side Only)
- `SUPABASE_URL` = `https://<project>.supabase.co`
- `SUPABASE_PUBLISHABLE_KEY` = Supabase publishable/anon key
- `SUPABASE_SECRET_KEY` = Supabase secret / service-role key (**backend only**)
- `ELEVENLABS_API_KEY` = optional ElevenLabs key (**backend only**)
- `ANALYST_API_KEY` = optional backward-compatible shared token fallback

## 4. Non-Destructive SQLite → Supabase Data Migration
```powershell
cd backend
npm run build
node --env-file=..\\.env.local dist/scripts/migrateToSupabase.js
```
The script opens `nexus_sentinel.db` **read-only**, saves a timestamped JSON backup in `backend/backups/`, and upserts all rows into Supabase without deleting or modifying SQLite.

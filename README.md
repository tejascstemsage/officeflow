# OfficeFlow

Office management, hierarchical task assignment and employee performance analytics for **STEMSAGE Techworld LLP**.

**Stack:** React + Vite + TypeScript + Tailwind (web) · Express + TypeScript (API) · Supabase Postgres + Storage · Netlify/Cloudflare Pages + Render.

## Features
- Three roles — Super Admin, Employee (team leader), Sub-user/Intern — with server-enforced hierarchy
- Invitation-based accounts (no temporary passwords), password reset, session security
- Employee & team management, profiles, photos
- Tasks: multi-assignee, priorities, attachments (private storage), Google Drive links, acknowledgement + status + progress per person, blockers, timeline, automatic overdue
- Dashboards for every role, read-only **Team Inspection** for the admin
- Notifications: in-app bell, email (Gmail/Resend/Brevo) with retries and delivery log, deadline & overdue reminders, optional WhatsApp
- Monthly **Performance Analytics** from task history, CSV/PDF reports, **Task Calendar** (assign tasks from any day), global search, **Audit Logs**

## Run locally
```bash
# API
cd backend
cp .env.example .env     # fill DATABASE_URL (Supabase Session pooler) etc.
npm install
npm run migrate
npm run create-admin     # first time only — prints an activation link
npm run dev              # http://localhost:4000/health

# Web app (second terminal)
cd frontend
cp .env.example .env
npm install
npm run dev              # http://localhost:5173
```

## Scripts
| Where | Command | Purpose |
|---|---|---|
| backend | `npm run dev` / `build` / `start` | Develop / compile / run compiled |
| backend | `npm run migrate` | Apply pending SQL migrations |
| backend | `npm run create-admin` · `reissue-invite -- email` | First admin · fresh activation link |
| backend | `npm run check-storage` | Verify Supabase Storage credentials and privacy |
| backend | `TEST_DATABASE_URL=… npm test` | 87 tests incl. integration tests on a throwaway, migrated database |
| frontend | `npm run dev` / `build` / `test` | Develop / production build / component tests |

## Docs
- [Architecture, permissions, analytics rules, scope changes](docs/architecture.md)
- [Database schema](docs/database-schema.md) · [API](docs/api-documentation.md)
- [Deployment guide](docs/deployment-guide.md) · [Development checklist](DEVELOPMENT_CHECKLIST.md)

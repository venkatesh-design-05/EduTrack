# EduTrack — AI-Powered Higher Education & Student Career Management Platform
> **One Platform. Every Opportunity. A Clearer Path to the Future.**

## 1. Key Capabilities
- **Multi-Role Access Control:** Student, Faculty / Teacher (requires admin approval), College Admin (institution-scoped), and Super Admin (global supervision).
- **Global Email Authentication:** Domain-agnostic Email OTP verification (10-minute expiry, cooldown & rate limits), password validation, Forgot/Reset Password, and optional Google Sign-In.
- **Academic Profile & Portfolio:** Completion tracking, educational history, skills, interests, achievements, activity timeline, recently viewed universities, and printable HTML/JSON progress reports.
- **Global University & Institution Discovery:** Combined catalog using Curated Verified Entries, OpenAlex, ROR, Wikidata, Hipo University Domains API, and admin-reviewed Institution Requests + 2-to-4 University Side-by-Side Comparison.
- **Application Management System:** Full pipeline (`Interested`, `Applied`, `Under Review`, `Accepted`, `Rejected`) with document checklists, deadline urgency reminders, chronological application history, and threaded faculty guidance.
- **Private Document Vault:** Authenticated upload (`PDF`, `PNG`, `JPG`, `TXT`, `DOCX`) stored privately outside `public/` with magic-byte verification, in-app preview, download, and faculty verification (`Pending`, `Verified`, `Needs Revision`).
- **Verified Scholarships Directory:** Government, International, University, and Private scholarships with official portal links, last-verified dates, and Admin cycle management.
- **7-Tool Gemini AI Suite:** Admission Assistant Chat, Career Counsellor, University Recommendation, Resume Analyzer (Vault file or pasted text), Scholarship Matcher, Career Roadmap Generator, and Student Profile Analyzer.
- **Notifications & Reminders:** In-app notification center, deadline scanner, read/unread state, per-user delivery preferences, and optional Gmail SMTP email alerts.
- **Moderated Community & Faculty Insights:** Topic-based discussions with college/global visibility, reporting & moderation queue, faculty guidance detector, cohort CSV export, and printable student reports.
- **Admin Security & Analytics:** Audit log viewer, suspicious activity monitor, aggregate analytics CSV export, platform settings, and timestamped database backups.

---

## 2. Requirements
- Windows 10 or Windows 11
- Node.js 20 or newer: https://nodejs.org/
- Internet connection (for Gmail SMTP OTP delivery, OpenAlex/Wikidata institution lookup, Google Sign-In, and Gemini AI)

---

## 3. Open Project & Configure `.env`
1. Open `C:\Users\yashw\Downloads\EduTrack_Pro_Windows\EduTrack_Pro_Windows` in File Explorer.
2. Click the address bar, type `cmd`, and press **Enter** (or run PowerShell and use `node server.js`).
3. Install dependencies if `node_modules` is missing:
   ```bat
   npm install
   ```
4. Ensure `.env` exists (copy `.env.example` to `.env` if starting fresh) and never commit `.env` to version control.

### Optional External Credentials in `.env`
- **Email OTP & Notification Alerts (`SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM`):**
  Configure Gmail App Password (with 2-Step Verification enabled) so Email OTP and optional status/deadline notifications work for all valid email domains (`gmail.com`, institutional domains, Outlook, etc.).
- **Google Sign-In (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_CALLBACK_URL`):**
  Create a Web Application client in Google Cloud Console with `http://localhost:3000/auth/google/callback` (or your deployed callback URL).
- **Gemini AI Studio (`GEMINI_API_KEY`, `GEMINI_MODEL`):**
  Create an API key at Google AI Studio (`https://aistudio.google.com/apikey`). Server falls back across `GEMINI_MODEL`, `gemini-3-flash-preview`, `gemini-flash-latest`, and `gemini-flash-lite-latest`.
- **Database & Security:**
  `SESSION_SECRET` (required for production), plus optional `SUPERADMIN_EMAIL`, `SUPERADMIN_PASSWORD`, `SUPERADMIN_NAME` for initial bootstrap.

---

## 4. Run EduTrack on Windows
In Command Prompt or PowerShell:
```bat
node server.js
```
Or in Command Prompt:
```bat
npm start
```
Then open in your browser:
- `http://localhost:3000` (recommended when using Google Sign-In locally)
- or `http://edutrack.localhost:3000`
- or `http://edutrack:3000` (if `127.0.0.1 edutrack` is mapped in `C:\Windows\System32\drivers\etc\hosts`)

---

## 5. Managing Roles & Backups via CLI
Promote an existing user to Super Admin:
```bat
node scripts/manage-role.js user@college.edu superadmin
```
Create a verified account directly:
```bat
node scripts/manage-role.js --create user@college.edu admin "College Admin" "StrongPass123" "Your College Name"
```
Create manual database snapshots directly in the **Super Admin Dashboard → Platform Settings & Backups**, or inspect `data/backups/`. Private student documents are stored under `uploads/` (never exposed as public static files).

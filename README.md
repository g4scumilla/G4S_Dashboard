# G4S Cumilla Branch — Operations & PF Inclusion Portal

Mobile-first bilingual (**English / বাংলা**) web and Android WebView portal for **G4S Cumilla Branch**, powered by **Google Apps Script + Google Sheets + Firebase Firestore**, with free-tier hosting (**Vercel / Cloudflare / Vite + Express**) and automated **GitHub Actions** workflows for Apps Script deployment and Android APK releases.

---

## Core Modules & Features

### 1. Provident Fund (PF) Inclusion & Reports
- **PF Clock Lookup (`script.js`)**: Searches personnel from `GuardsMaster` (with fallback to `Data`), verifies active PF status (`PFactivated`), validates joining date and 1-year service eligibility, and appends verified Clock Numbers into the `List` tab while logging submissions.
- **PF List Export (`pfExport.js`)**: Admin export of submitted PF inclusion reports in **Excel (`.xlsx`)**, **CSV**, and **PDF**.
- **ID Card Form (`index.html`, `script.js`)**: Clock lookup, NID scanning/entry, and saving guard ID card fields back to `GuardsMaster`.

### 2. Nominal Roll Builder (`nominalRoll.js`)
- **Saved Clients (`NR - <Client Name>` tabs)**: Opens directly on **Client’s List For Nominal Roll**, with client add/edit/delete and a compact collapsible client header (`Client Name`, `Client Address`, `Update Date`).
- **Auto-Rank & Clock Sorting**: Automatically arranges personnel as **DAO → AAO → Inspector → Supervisor → Lady Security Guard → Guards**, ordered by older (smaller numeric) clock numbers first.
- **Master + User Saved Guards**:
  - Searches **Master Clocks** (`GuardsMaster`) alongside custom **User Saved Guards** stored in a dedicated **`User Saved Guards`** Google Sheet tab (used exclusively for Nominal Roll).
  - Clicking **Add New Guards** opens a modal with Clock, Name, and a **Rank** dropdown (`Select Dropdown` default, `Security Guard`, `Lady Security Guard`, `Supervisor`, `Inspector`).
  - Whenever `GuardsMaster` updates, matching clock numbers are automatically removed from `User Saved Guards`.
- **Compact List & Real-Time Sheet Sync**: Clicking any row opens quick actions to add/edit Remarks, edit/reorder, or delete—with real-time syncing to Google Sheets.
- **PDF & Excel Export + Share**:
  - **PDF** (selected by default) and **Excel (`.xlsx`)** format selector, with **Download** and **Share** side-by-side and **Save to Sheet** on its own bordered row.
  - PDF repeats the full Client Header (`Client Name`, `Client Address`, `Update Date`), top-right **G4S logo**, **NOMINAL ROLL** banner, and table headers on **every page**.
  - Excel exports and Google Sheet tabs are cleanly bounded to strictly **1 extra blank row & 1 extra blank column**, with print area locked to the data table (`A1:E`).
  - Clicking **Download** or **Share** automatically saves the current Nominal Roll to Google Sheets in parallel.

### 3. Attendance, Training & Admin Tools
- **Officer Attendance & Admin Console (`attendance.js`, `attendanceAdmin.js`)**: Officer check-in/check-out, on-duty dashboard, recent & audit logs, email report alerts, user/PIN management, backup/restore, and old data cleanup.
- **Training Roster (`training.js`, `trainingData.js`)**: Branch training records, guard directory, Drive pictures, and G4S reports.
- **Master Audit Logs & Script Runner (`masterlogs.js`, `scriptRunner.js`)**: Branch audit trail and admin Google Apps Script maintenance tasks (`GuardsMaster` build/sync, sheet tools).

---

## Project Structure

- `index.html`, `style.css`, `i18n.js` — Responsive portal UI and English/Bangla translations
- `script.js` — Main portal shell, PF eligibility lookup, ID card tools, and module wiring
- `nominalRoll.js` — Nominal Roll builder, Google Sheet sync, PDF (`jsPDF`), and Excel (`ExcelJS` / `xlsx-js-style`) export
- `pfExport.js` — PF Inclusion Excel/CSV/PDF report exporter
- `attendance.js`, `attendanceAdmin.js` — Attendance check-in/out and admin management
- `training.js`, `trainingData.js` — Branch training records and reporting
- `masterlogs.js`, `scriptRunner.js` — Audit logs and admin Apps Script task runner
- `src/firebaseClient.ts`, `firestore.rules` — Firebase Firestore client and security rules
- `AttendanceCode.gs`, `appsscript-attendance.json` — Google Apps Script backend (deploy to Google Apps Script; not served to browser)
- `android-webview/` — Android WebView wrapper project for APK builds
- `.github/workflows/deploy-attendance-script.yml` — Automated Apps Script deployment via `clasp`
- `.github/workflows/release-apk.yml` — Automated Android APK build and GitHub Release publishing
- `server.ts`, `vite.config.ts`, `vercel.json`, `wrangler.jsonc` — Build and hosting configurations

---

## Setup & Deployment

### 1. Deploy Google Apps Script (`AttendanceCode.gs`)

#### Option A: Automated via GitHub Actions (Recommended)
Pushing changes to `AttendanceCode.gs` or `appsscript-attendance.json` on `main`/`master` triggers `.github/workflows/deploy-attendance-script.yml` (syntax-checked via Node.js). Configure these GitHub Repository Secrets:
- `CLASP_RC_JSON`
- `ATTENDANCE_SCRIPT_ID`

#### Option B: Manual Update from Browser (Android / Desktop)
1. Open the target Google Spreadsheet and go to **Extensions → Apps Script** (enable **Desktop site** on Android Chrome if needed).
2. Replace the script editor contents with `AttendanceCode.gs` and save (`Ctrl+S`).
3. Click **Deploy → Manage deployments** (or **New deployment → Web app**):
   - **Execute as**: `Me`
   - **Who has access**: `Anyone`
4. Authorize requested Google Sheets / Drive / Gmail permissions if prompted, then copy the `/exec` Web App URL.
5. Update `APPS_SCRIPT_URL` in `script.js` (or connect it inside the portal's backend settings).

> **Important:** Whenever `AttendanceCode.gs` is modified (for example, new Nominal Roll or `User Saved Guards` endpoints), redeploy the Apps Script Web App so live API requests use the latest version.

---

### 2. Local Development & Web Hosting

```bash
npm install
npm run dev      # Starts Vite + Express dev server on port 3000
npm run build    # Builds production bundle into dist/
npm run lint     # Runs TypeScript type checking (tsc --noEmit)
```

Configured for free-tier deployment on **Vercel** (`vercel.json`), **Cloudflare** (`wrangler.jsonc`), or **Node/Express** (`npm start`).

---

### 3. Android APK Builds (`release-apk.yml`)

Changes under `android-webview/**` (or manual `workflow_dispatch`) run `.github/workflows/release-apk.yml` to compile an installable Android APK wrapping the live portal URL (`https://g4scumilla.vercel.app` by default) and publish it directly to **GitHub Releases**.

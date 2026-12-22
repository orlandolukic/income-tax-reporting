# Development Log

Read this file at the start of each new Claude Code session to restore project context.

## Project rules

1. **Architecture:** client-server.
2. **Technologies:** Python backend (FastAPI), React frontend (TypeScript, Vite).
3. **Development log:** this file records completed work, changes, and open tasks.
4. **Application logging:** DEBUG, INFO, WARNING, ERROR, CRITICAL levels on both backend and frontend.

---

## 2026-11-01: Session 1: Project skeleton

### Completed
- Backend: FastAPI app in `backend/app/main.py` with `GET /api/health`, CORS for `localhost:5173`.
- Backend logging: `backend/app/logging_config.py`. Console + rotating file `backend/logs/app.log`, level from `LOG_LEVEL`.
- Frontend: Vite + React 18 + TypeScript in `frontend/`. Page shows "Application is running" plus backend health status.
- Frontend logging: `frontend/src/logger.ts`. Level from `VITE_LOG_LEVEL`, outputs to the browser console.
- Vite dev proxy: `/api` → `http://localhost:8000`.
- VS Code tasks in `.vscode/tasks.json` ("Start all" runs both dev servers with auto-reload).
- README with setup and run instructions.
- Verified: both servers start, `/api/health` responds through the proxy, `tsc` passes, logs are written to the file.

### Environment notes
- Python 3.14.4, Node 22.21.0, npm 10.9.4 on Windows.
- Backend venv: `backend/.venv` (git-ignored).

### Open / next tasks
- No business functionality yet. Waiting for requirements.
- Possible later: shipping frontend logs to the backend, tests (pytest / vitest), linting, and env-based config.

---

## 2026-11-01: Session 2: Basic authentication

### Completed
- Backend:
  - `app/security.py`: password hashing with PBKDF2-HMAC-SHA256 (stdlib, 600k iterations, random salt) and a constant-time verify.
  - `app/users.py`: single test user `nikola`, stored as a hash only (no plaintext anywhere in source).
  - `app/auth.py`: `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`. Server-side sessions with a random token in an `HttpOnly`, `SameSite=Lax` cookie `session_id`. The same error is returned for unknown user and wrong password, and a dummy hash check is run for unknown users so timing doesn't reveal which usernames exist.
  - Logging: WARNING on failed login, INFO on login/logout, DEBUG on unauthenticated session checks. Passwords and session tokens are never logged.
- Frontend:
  - Added `react-router-dom@6.28.0`. Routes: `/login`, `/` (protected), `*` redirects to `/`.
  - `src/auth/AuthContext.tsx` (session restore via `/api/auth/me`, login, logout), `src/auth/ProtectedRoute.tsx`.
  - `src/pages/LoginPage.tsx`: username/password form with an error message on invalid credentials.
  - `src/pages/HomePage.tsx`: "Home" heading plus a Logout button.
- Verified in the browser (Chrome): `/` redirects to `/login` when logged out; a wrong password shows "Invalid username or password."; correct credentials redirect to Home; the session survives a page reload; Logout returns to `/login`; `/` is blocked after logout. Also verified with curl. Checked `app.log`: no passwords or tokens.

### Changes
- `app/main.py`: includes the auth router; CORS now sets `allow_credentials=True`.
- `src/App.tsx`: replaced the "Application is running" + health status page with the router. `/api/health` still exists on the backend.

### Notes
- Sessions are kept in memory, so a backend restart or auto-reload logs everyone out.
- To create a hash for a new password: `cd backend; .venv\Scripts\python -c "from app.security import hash_password; print(hash_password(input()))"`
- `npm audit` reports 3 high-severity vulnerabilities in the dev dependency tree. Not addressed yet.

### Open / next tasks
- Persistent user storage and sessions (database) when needed.
- Possibly later: session expiry, login rate limiting, and the `Secure` cookie flag when served over HTTPS.

---

## 2026-11-01: Session 3: Environment cleanup and verification

No application code or dependencies were changed in this session.

### Completed
- **Stopped stray dev servers.** Found three sets running at the same time: the 00:29 backend (uvicorn reloader + worker, port 8000), the 00:29 Vite instance (port 5173), and a Vite test instance from session 2 (port 5174). All were stopped, and ports 8000, 5173 and 5174 were confirmed free.
  - Root cause of the session 2 problem: the old Vite on 5173 was not proxying `/api` (requests fell through to `index.html`), and two uvicorn processes were bound to port 8000 at once. A fresh start fixed both.
- **"Start all" task commands verified.** Ran the exact commands from `.vscode/tasks.json` (same working folders, through PowerShell). Backend listened on `127.0.0.1:8000`, Vite on `localhost:5173`.
- **API verified through the 5173 proxy and directly on 8000:** health 200; `/me` while logged out 401; bad login 401; good login 200 with cookie; `/me` while logged in 200; logout 204; `/me` after logout 401.
- **Browser verified (Chrome, port 5173):** `/` redirects to `/login`; wrong password shows the error; correct login goes to Home; reload keeps the session; Logout returns to `/login`; `/` is blocked after logout. No console errors.
- Afterwards, all test servers were stopped so that "Start all" in VS Code starts cleanly.
- The untracked `2025 GFI TOKK 1.xlsx` was not touched and not added to Git.

### npm audit: 3 high-severity findings (not fixed yet)
All three come from a single direct dependency, `react-router-dom@6.28.0`, which was added in session 2:

| Package | Type | Installed |
|---|---|---|
| `react-router-dom` | direct | 6.28.0 |
| `react-router` | transitive | 6.28.0 |
| `@remix-run/router` | transitive | 1.21.0 |

Underlying advisories:

| Advisory | Summary | Severity | Fixed in |
|---|---|---|---|
| GHSA-2w69-qvjg-hvjx | XSS via open redirects | high | `@remix-run/router` 1.23.2 (react-router 7.12.0) |
| GHSA-2j2x-hqr9-3h42 | Open redirect via `//` path | medium | 6.30.4 / 7.14.1 |
| GHSA-9jcx-v3wj-wh4m | External redirect via untrusted paths | medium | 6.30.2 / 7.9.6 |
| GHSA-wrjc-x8rr-h8h6 | Open redirect via backslash in `<Link>`/`useNavigate` | medium | 7.18.0 only (no v6 fix) |
| GHSA-337j-9hxr-rhxg | Constructor injection in SSR hydration | medium | 7.18.0 only (no v6 fix) |

**Real exposure today is low.** The app uses `BrowserRouter` (no data router, loaders or `redirect()`), has no SSR, and only navigates to fixed paths (`/`, `/login`). It never navigates to user-supplied URLs.

**Options:**
1. **Recommended: upgrade to React Router v7** (latest 7.18.5). This clears all 5 advisories. For our simple usage the migration is small: install `react-router`, change the imports from `react-router-dom` to `react-router`, and re-test login and logout.
2. Interim: upgrade to `react-router-dom@6.30.6`. Semver-compatible with no code changes. Clears the high-severity finding and 2 of the medium ones, but GHSA-wrjc and GHSA-337j stay open because they have no v6 fix.

### Open / next tasks
- Decide on and apply the react-router upgrade (option 1 recommended).
- Before running "Start all", make sure no older dev servers are still running (otherwise ports collide, as happened in session 2).

---

## 2026-11-01: Session 4: React Router v7 upgrade

### Changes
- Dependencies (`frontend/package.json`, `package-lock.json`): removed `react-router-dom@6.28.0` and added `react-router@^7.18.5` (latest stable). In v7 everything is in the single `react-router` package, so `react-router-dom` is no longer needed. Requirements are met: Node >= 20 (we have 22) and React >= 18.
- Code: only the import source changed, from `"react-router-dom"` to `"react-router"`, in `src/App.tsx`, `src/auth/ProtectedRoute.tsx`, `src/pages/HomePage.tsx` and `src/pages/LoginPage.tsx`. No logic changes. The APIs we use (`BrowserRouter`, `Routes`, `Route`, `Navigate`, `useNavigate`) work the same in v7.

### Test results
- `tsc` type check passes; `npm run build` passes.
- Servers started with the "Start all" task commands: backend on 8000, Vite on 5173.
- API through the 5173 proxy and directly on 8000: health 200; `/me` while logged out 401; bad login 401; good login 200; `/me` while logged in 200; logout 204; `/me` after logout 401.
- Browser (Chrome, port 5173): `/` redirects to `/login`; wrong password shows the error; correct login goes to Home; reload keeps the session (it stayed logged in for 15+ seconds with no activity); Logout returns to `/login`; `/` is blocked after logout. No console errors or React Router warnings.
- `backend/logs/app.log` contains no passwords or tokens.
- **`npm audit`: 0 vulnerabilities** (also 0 with `--omit=dev`). All 5 react-router advisories from session 3 are resolved.

### Notes
- Testing note: the Chrome automation tool's `find` action clicked the Logout button by accident during testing, which looked like a spontaneous logout. Confirmed it is not an app bug (the session stays active when the page is left alone). Use `read_page` to locate elements in future browser tests.
- All test servers were stopped afterwards. `2025 GFI TOKK 1.xlsx` was left untouched and untracked.

### Open / next tasks
- None from this upgrade.

---

## 2026-11-01: Session 5: Shadcn Admin design

### Completed
- Adopted a visual style modeled on Shadcn Admin (https://github.com/satnaing/shadcn-admin) as the permanent app design. Design guidelines are documented in `CLAUDE.md` > "Design guidelines".
- **Stack:** Tailwind CSS v4 (`@tailwindcss/vite`), shadcn/ui (`new-york` style, `neutral` base color, Radix via the `radix-ui` package), `lucide-react` icons, Inter font (`@fontsource-variable/inter`), and `tw-animate-css`.
- **Theme:** light, dark and system via `src/context/ThemeProvider.tsx`, saved in `localStorage` (`ui-theme`). An inline script in `index.html` applies it before first paint (no flash). `ThemeSwitch` dropdown in the header.
- **App shell** (`src/components/layout/`): `AuthenticatedLayout` = collapsible floating `AppSidebar` (logo, "General > Home" nav, `NavUser` menu with Log out) + sticky `Header` (sidebar toggle, theme switch, `ProfileDropdown` with Log out) + routed content in `Main`.
- **Pages:** Login is now a centered card (logo, Username/Password, spinner on submit, destructive `Alert` for errors). Home shows a "Home" heading inside the shell.
- shadcn components added in `src/components/ui/`: alert, avatar, button, card, dropdown-menu, input, label, separator, sheet, sidebar, skeleton, tooltip (+ `src/hooks/use-mobile.ts`, `src/lib/utils.ts`).

### Changes
- **React 18 to 19** (`react`, `react-dom`, `@types/*` 19.3). Needed because current shadcn components rely on React 19 ref-as-prop; on 18, dropdown and tooltip positioning breaks. react-router 7.18.5 supports React 19.
- `vite.config.ts`: Tailwind plugin and `@` → `src` alias. `tsconfig.json`: `baseUrl` and `paths` for `@/*`. Added `components.json` (shadcn config) and `@types/node` (dev).
- `App.tsx`: wrapped in `ThemeProvider` and `TooltipProvider`. `/` is now a child route of a protected layout route (same URLs and same protection).
- Logout moved from a page button into the header profile menu and the sidebar user menu (both use the new `src/auth/useLogout.ts`; the same `AuthContext.logout()` as before). Auth logic, backend and API are unchanged.
- shadcn CLI note: `shadcn init` (v4.23) only offers interactive presets, so `components.json` was written by hand. `shadcn add` generated `import { cn } from "cn"` and installed an unrelated npm package `cn`. Fixed the imports to `@/lib/utils` and uninstalled `cn`. This is recorded in CLAUDE.md as a check after every `shadcn add`.

### Test results
- `tsc` passes; `npm run build` passes; **`npm audit`: 0 vulnerabilities**.
- Browser (Chrome, against the user's running "Start all" servers on 5173/8000):
  - Light and dark rendering of the Home shell and Login page. Theme switch works and persists across reload. "System" restored afterwards.
  - Sidebar collapses to icons and expands. Dropdowns (theme, profile, sidebar user menu) are positioned correctly.
  - `/` redirects to `/login` when logged out. A wrong password shows the destructive alert with a red input outline. Correct login goes to Home.
  - Log out from the header profile menu and from the sidebar user menu both return to `/login`. `/` is blocked after logout.
  - No console errors. `app.log` contains no passwords or tokens.
- Found and fixed during testing: the header's vertical divider was full height. It is now `data-[orientation=vertical]:h-6`.

### Open / next tasks
- Mobile layout (sidebar as a sheet below `md`) not yet tested in the browser.
- The untracked `2025 GFI TOKK 1.xlsx` was left untouched.

---

## 2026-11-01: Session 6: Financial reporting year selector

### Completed
- **Year source (decided with the user):** the reporting year comes from the workbook **file name**, `<year> GFI <anything>.xlsx`. `2025 GFI TOKK 1.xlsx` gives **2025**. The sheet itself has no year column; the `F 01/2026`..`F 04/2026` headers are monthly columns, not reporting years. Adding another file such as `2026 GFI ....xlsx` will add 2026 automatically.
- **Backend:** `app/reporting_years.py` with `GET /api/reporting-years` → `{"years": [2025]}` (newest first, distinct, login required).
  - Scans `GFI_DATA_DIR` (env var; default is the project root).
  - Ignores Excel lock files (`~$...`).
  - Logs WARNING when no workbooks are found and ERROR when the folder is missing.
- `app/auth.py`: extracted the session check into a reusable `require_user` dependency. `/me` uses it, with the same behavior.
- **Frontend:**
  - `ReportingYearProvider` (`src/context/`) wraps the authenticated layout. It loads the years and holds the selected year.
  - `ReportingYearSelect` (shadcn `Select`) sits next to the "Home" heading.
  - The selection is saved in `sessionStorage` (`reporting-year`), so it survives reloads in the tab. It is cleared on logout (`useLogout`).
  - If the saved year is no longer available, the selection falls back to the newest year.
  - Loading shows a skeleton; errors show a destructive alert; an empty list shows a muted message.
- Added shadcn `select` (the `cn` import issue happened again and was fixed again; see CLAUDE.md).

### Test results
- `tsc`, `npm run build`: pass. `npm audit`: 0 vulnerabilities.
- `find_reporting_years` checked against test files: duplicates, `.XLSX` casing, `~$` lock file, non-GFI files, missing folder → `[2025, 2024]` / `[]` as expected. On the real folder → `[2025]`.
- API: 401 when logged out; `{"years":[2025]}` when logged in; `/me` still OK.
- Browser (5173): the Login page is unchanged; after login, Home shows "Reporting year: 2025".
  - With a temporary empty `2024 GFI _TEST.xlsx` (deleted after the test): both years are listed, and selecting 2024 is saved and survives reload.
  - Logout clears the selection, and the next login defaults to 2025.
  - When the saved 2024 file was removed, the selection fell back to 2025. No console errors.
- Fixed during testing: the dropdown list overlapped the trigger at the screen edge. It now uses `position="popper" align="end"`.
- Testing note: the Chrome tool's clicks do not open the Radix `Select` (it requires `pointerType: "mouse"`). The selector was exercised with JS-dispatched mouse pointer events. Please confirm once with a real mouse.

### Notes
- `openpyxl` was installed briefly to inspect the workbook, then uninstalled (not needed yet). Add it to `requirements.txt` when the Excel table is implemented.
- `2025 GFI TOKK 1.xlsx` is now tracked in Git (it was included in the user's commit `ee2abed`). It contains company names and tax IDs (PIB).

### Open / next tasks
- Company list / Excel table for the selected year (not started, as instructed).
- Decide whether the GFI workbooks should stay in Git or move to a data folder that is not tracked (`GFI_DATA_DIR`).

---

## 2026-11-01: Session 7: Company table (read-only)

### Completed
- **Backend:**
  - `app/gfi_workbook.py`: `read_company_table(path)` reads the first sheet, columns **A–N** only, with openpyxl (`read_only`, `data_only`).
    - Row 1 gives the headers, returned exactly as stored, including the duplicate "R.B.", the blank F and N headers, and spacing such as `"GFI uradjen "` and `"PB-1,  PB-2"`.
    - Values are returned exactly as stored (text / number / null). Formula cells return their cached result, as Excel displays it (e.g. `J = G - I`, `SUM`, `#REF!`). Dates would be sent as ISO strings.
    - Rows that are completely empty in A–N are skipped (2025: 432 → 319 rows). Each row keeps its **Excel row number** for the editing step.
    - Response: `{workbook, sheet, columns:[{key:"A", header}], rows:[{row, cells:{A..N}}]}`.
  - `app/reporting_years.py`:
    - New `GET /api/reporting-years/{year}/companies` (login required). 404 if there is no workbook for the year, 500 (logged with traceback) if it can't be read. INFO log with the row count.
    - Refactored `find_workbooks()` (year → files) and `get_workbook_path()`. If several workbooks match one year, the first by name is used and a WARNING is logged.
  - `requirements.txt`: added `openpyxl>=3.1`.
- **Frontend:**
  - `src/hooks/use-company-table.ts`: loads the table for the selected year and reloads automatically when it changes. The previous request is aborted so a slow response can't show the wrong year.
  - `src/components/CompanyTable.tsx`, a scrollable table:
    - Single scroll container with a max height and a sticky header.
    - Sticky left column with the Excel row number.
    - Numbers right-aligned with tabular figures; long text truncated.
    - **Cell hover:** highlight (`bg-accent`) plus an enlarged popover (`text-base`, full wrapped value). The last 3 columns open it to the left.
  - `HomePage`: subtitle "N rows · workbook name"; skeleton while loading, destructive alert on error. While a different year loads, the old table is dimmed.
  - Added shadcn `table` (the `cn` import issue happened again and was fixed again).
- **Layout/theme fixes found while testing:**
  - `SidebarInset` gets `min-w-0`; before, the wide table widened the whole page and pushed the header controls off screen.
  - `.dark { color-scheme: dark; }` so native scrollbars match the dark theme.
- CLAUDE.md design guidelines: added a "Data tables" pattern.

### Test results
- `tsc`, `npm run build`: pass. `npm audit`: 0 vulnerabilities. No passwords or tokens in `app.log`.
- Reader on the real file: 14 columns, 319 rows, first and last rows match the sheet.
- API: 401 when logged out; 2025 → 200, 319 rows, ~0.17 s; 1999 → 404; `abc` → 422.
- Browser (5173):
  - Table renders with the exact A–N headers; no page-level horizontal scroll.
  - Vertical and horizontal scrolling keep the header and row numbers in place.
  - Cell hover highlight and enlarged preview work, including the right-anchored preview on the last columns.
  - Dark mode OK.
  - With a temporary generated `2024 GFI _TEST.xlsx` (3 rows plus an extra column O; deleted after the test): switching to 2024 reloaded 3 rows without column O, and switching back reloaded the 319 rows of 2025.
  - No console errors.
- `2025 GFI TOKK 1.xlsx` is unchanged (read-only access; Git shows no modification).

### Notes for the editing step
- Values shown are the stored raw values, not Excel's display formatting (e.g. `#,##0` thousand separators are not applied; E302 shows `0.00001639803263197952`, which Excel displays as `0.00`).
- Many cells are formulas. If openpyxl saves the workbook, Excel's cached formula results are dropped until the file is reopened and recalculated in Excel, so `data_only` reads would return empty values for formula cells. This needs a strategy before autosave: e.g. don't write formula cells, recalculate the affected values on the server, or keep the cached values another way.
- Writes must target the Excel row number (`row`) and column letter.

### Open / next tasks
- Editing and autosave of table cells (next step).
- Decide whether to apply Excel number formatting in the display.

---

## 2026-11-01: Session 8: Editing, autosave, Excel number formatting

### Completed
- **Excel-like number formatting** (`frontend/src/lib/excel-format.ts`):
  - Uses each cell's Excel number format. Supports General, numeric patterns (`#,##0`, `#,##0.00`, `0.##` ...), positive/negative/zero sections, `[Red]` negatives (shown in `text-destructive`), parentheses, `\x` / `"..."` literals, `_x` padding, `%` and `@`.
  - Serbian separators (`1.234,56`), set by `THOUSANDS_SEPARATOR` / `DECIMAL_SEPARATOR`.
  - Date/time formats on numbers fall back to General (none in the current data).
- **Editing:** a click (or Enter / F2 on a focused cell) opens an inline editor.
  - Enter or leaving the field saves; Escape cancels.
  - Input accepts `1234,56`, `1.234,56`, `1234.56` and `1.500` (= 1500). Empty clears the cell. Invalid input shows a red outline and isn't saved.
  - Edited cells show a corner marker; the tooltip shows the Excel value. Formula cells have the tooltip "Formula (read-only)".
  - Only plain numeric cells are editable: 1,373 cells in 2025. The 409 formula cells, text and empty cells are read-only, and the backend enforces it (409).
- **Storage:** SQLite `backend/data/edits.db` (`DATABASE_PATH`; git-ignored), table `cell_edits(workbook, sheet, row, col, value, original_value, updated_by, updated_at)`.
  - Created at startup (`init_db`). The Excel file is never written.
  - Saving the Excel value again deletes the override.
  - If the Excel value changes after an edit, the edit is kept and a WARNING is logged.
- **API:**
  - `GET /api/reporting-years/{year}/companies` now returns per cell `value, format, formula, editable, edited, original`, with default fields omitted, and with the edits applied. GZip enabled (180 KB → 9 KB).
  - `PUT /api/reporting-years/{year}/cells/{column}/{row}` with `{"value": number|null}` returns 200, 401, 404 (no such cell), 409 (read-only) or 422 (not a number).
  - Backend refactor: `gfi_workbook.py` reads values and formulas (two openpyxl passes) and caches the result by file mtime. New `companies.py` (table + edit endpoints) and `edits_store.py`. `reporting_years.py` now only handles year discovery.
- **Autosave** (`use-cell-autosave.ts`):
  - The change appears in the table immediately and is queued. Queued changes for the same cell are merged, and the queue is sent one request at a time.
  - Unsaved changes are kept in `localStorage` (`pending-cell-edits`), so they survive reload, logout and session expiry. They are applied over the loaded table and sent when the user is back.
  - Network or server errors: automatic retry every 10 s plus a Retry button. Rejected changes (404/409/422) are dropped and the table reloads.
  - 401: `AuthContext.markSessionExpired()` returns to Login, which shows "Your session has expired… unsaved table changes are kept and will be saved". After login, the queue is sent.
- **Save indicator** (`SaveStatus.tsx`, next to the year selector): "Saving…" (spinner), "All changes saved" (check, time in tooltip), or a red error with the count of unsaved changes and Retry.

### Test results
- Formatter and parser: 25/25 cases pass (scratch script with `tsx`), including `(1.234)` red, `0,00`, `1,6398E-05`, `25,6%`, `1.234,56`.
- API: edit 200; formula, text and empty cells 409; missing cell 404; non-number 422; logged out 401; clear and revert OK; the DB returns to 0 rows after a revert.
- Browser (5173), all checks passed:
  - G2 `1.234,5` → shown as `1.235` (`#,##0`) with the corner marker, "All changes saved", and the value kept after reload.
  - J2 (formula) and C2 (text) don't open an editor. `abc` is rejected (red); Escape restores the value.
  - **Network failure** (simulated): red "Can't reach the server. 1 unsaved change kept, retrying…" with Retry; after the network was restored the change saved.
  - **Session expiry** (server session ended behind the UI's back): editing I2 went to Login with the notice and the change stayed in localStorage. After login it saved automatically.
  - **Logout → login:** all edits restored. Dark mode OK.
  - Real-data formatting: E302 `0,00`, D296 `3.650.596.059`, I362 `141.110`.
- Test edits were reverted afterwards (DB = 0 rows). `2025 GFI TOKK 1.xlsx` is unchanged (Git: no modification). `tsc`/build pass, `npm audit` 0 vulnerabilities, no secrets in `app.log`.
- Found and fixed during testing: the corner marker was invisible (`border-transparent` overrode the coloured sides).

### Known limitations / open questions
- **Formula cells are not recalculated.** They show Excel's cached results. E.g. editing G2 does not update `J2 = G2 - I2`. Options: evaluate simple formulas on the server, or mark dependent cells as possibly stale.
- **Empty cells are not editable** (only cells that contain a number in Excel). Status columns such as H–M have empty cells that users may want to fill.
- Edits are keyed by workbook file name + row + column. If the Excel file is replaced with a version whose rows are reordered, edits would land on the wrong rows.
- Edits are shared by all users (`updated_by` records who). Changes queued on a device are sent under whichever user logs in next on that browser.
- Sessions are in memory, so a backend restart counts as session expiry (handled as above).

### Open / next tasks
- Decide on formula recalculation and editing of empty numeric cells.

---

## 2026-11-01: Session 9: PB-1 detail page per company

### Completed
- **Template source:** `2025 PB-1.xls` (old binary .xls, read with **xlrd**; added `xlrd>=2.0` to `requirements.txt`).
  - The PB-1 table is the sheet **"Poreski bilans"**, columns **A–F**, from the header row (`red.br.PB 1 | Opis | Priznati troskovi | Ostvareni troskovi | Prekoracenje | Komentar stopa konto`) to the last form row (Excel rows 5–88, "Mesecna akontacija"): 84 rows.
  - Not part of the PB-1 table: rows 1–3 (title, company name, class 5/6 totals), helper columns G–Q, and the sheets "Uporedo 2025 i 2024" and "Preliminarni rezultat".
  - Kept from Excel: header texts, row order, line numbers (including the duplicate "31"), column widths, bold cells (section rows), and number formats (`#,##0`, `#,##0.00`, `0.00%`, red negatives).
- **Template vs. values:** columns A (line no.), B (description) and F (rate / konto / comment) are the template shared by all companies. Columns C, D and E (amounts) are the company's values, empty by default.
- **Identity match:** the PB-1 file names its company "FRIGOLAKTA  DOO, BEOGRAD" (no PIB).
  - `normalize_company_name` removes the legal form and everything after it (city), plus punctuation, case and diacritics, giving "FRIGOLAKTA".
  - This must match exactly one GFI company (name + PIB). Here that is GFI Excel row 119, R.B. 118, `FRIGOLAKTA`, PIB `101202434`.
  - Values are shown only when both the normalized name and the PIB match. Table position is never used. "FILTER FRIGO" does not match. If the name matched several companies with different PIBs, no one would get the values (WARNING logged).
- **Backend:**
  - `app/pb1_workbook.py`: reader + mtime cache.
  - `app/pb1.py`: `GET /api/reporting-years/{year}/companies/{row}/pb1` → `{company:{row,name,pib}, workbook, sheet, has_values, columns:[{key,header,width}], rows:[{row, cells:{A..F:{value,format,bold}}}]}`. Returns 404 for rows without a company name or a year without `<year> PB-1.xls`.
- **Frontend:**
  - GFI table: each company name (NAZIV column, found by header) is a link to `/companies/:year/:row/pb1`. Editing is unchanged; name cells were never editable.
  - `Pb1Page`: Back button (to `/`), title = company name, subtitle "PB-1 · Poreski bilans · year · PIB", badge "Values from 2025 PB-1.xls" / "No PB-1 values yet".
  - `Pb1Table`: read-only, same data-table style (sticky header, hover highlight and enlarged preview, tabular numbers). Excel column widths; column B wraps.
  - Added shadcn `badge` (the `cn` import issue happened again and was fixed again).

### Test results
- Reader: 84 rows, original headers and widths; formats and bold flags read correctly.
- Name normalization: "FRIGOLAKTA  DOO, BEOGRAD", "FRIGOLAKTA" and "Frigolakta d.o.o." → "FRIGOLAKTA"; "FILTER FRIGO" stays distinct; "TIL TIM d.o.o. Beograd-Zemun" → "TIL TIM". Owner = ("FRIGOLAKTA", "101202434").
- API: 401 when logged out. Row 119 (Frigolakta): `has_values`, 70 amount values. Rows 137 (Filter Frigo) and 2 (1. Oktobar): same 84 rows, 0 amounts, template A/B/F present. 404 for row 296 (no company) and row 9999.
- Browser (5173):
  - 200 company links in the GFI table. Frigolakta opens its PB-1 page showing `-1.030.484` (red), line 25 `256.468,24 | 8.891,50 | 247.576,74 | 0,50%`, line 59 `-782.907,45`, and bold section rows.
  - Back returns to Home (2025). Filter Frigo shows the empty template with "No PB-1 values yet".
  - Dark mode OK; no page-level scroll.
  - GFI regression: editing still opens/cancels, formula cells read-only, name cells are links (not editable).
- Testing note: in this session the Chrome tool's clicks (coordinate and element-ref) did not reach the page. Navigation was exercised with DOM `click()` on the real `<a>` elements, which were confirmed to be the elements under those coordinates. Please confirm once with a real mouse.
- `2025 GFI TOKK 1.xlsx` unchanged (Git); `2025 PB-1.xls` mtime unchanged (2026-10-29 13:25). `tsc`, build pass; `npm audit` 0 vulnerabilities; no secrets in `app.log`.

### Notes
- `2025 PB-1.xls` is untracked in Git; it was left as is.
- Assumption to confirm: column F ("Komentar stopa konto": konto numbers, rates such as 0.05, comments) is treated as template, so it is shown for every company.
- PB-1 is read-only for now; editing PB-1 amounts would follow the GFI pattern (SQLite overrides).

### Open / next tasks
- Confirm the column-F assumption and whether the other two PB-1 sheets are needed.
- PB-1 editing (if required).

---

## 2026-11-03: Session 10: Project move and rename to "Income Tax Reporting"

### Completed
- The project moved from `D:\Desktop\tim-automation` to `D:\Desktop\income-tax-reporting`. This is now the only project directory.
- Renamed the application from `tim-automation` to **Income Tax Reporting**:
  - Backend: FastAPI title in `app/main.py` (shown in `/docs` and `/openapi.json`).
  - Frontend: sidebar logo text (`AppSidebar.tsx`), Login page logo text (`LoginPage.tsx`), browser tab title (`index.html`).
  - `frontend/package.json` and `package-lock.json`: package name `income-tax-reporting-frontend` (npm names must be lowercase).
- README rewritten: new name, feature overview (login, year selector, GFI table, editing with autosave, PB-1 page), data files, check commands. The outdated "Application is running" text was removed.
- CLAUDE.md: records the application name and states that the separate Selenium automation tool is not part of this application and must not be modified.

### Test results
- `tsc` and `npm run build` pass.
- The user's running dev servers (started from the new folder, auto-reload) picked up the changes; the backend reloaded without errors.
- API: health 200 (direct and through the 5173 proxy); `/api/auth/me` and `/api/reporting-years` 401 when logged out; OpenAPI title "Income Tax Reporting".
- Browser (5173): the Login page and the tab title show "Income Tax Reporting". The sidebar was checked in the served source only, because it needs a login.
- `backend/.venv` was created at the old path but works from the new folder (`python -m uvicorn` and imports OK).

### Changes
- No functional changes. Folder names and the Selenium tool (`tim_automation/`, `web/`, root `main.py`, root `requirements.txt`) were not touched.

### Open / next tasks
- Check the sidebar name once after logging in.
- If `.venv\Scripts\*.exe` wrappers are ever needed, recreate the venv; they still point to the old path. The documented `python -m` commands are not affected.
- Earlier open tasks (formula recalculation, editing empty cells, PB-1 column F, PB-1 editing, mobile layout check) are unchanged.

---

## 2026-11-03: Session 11: Compact Home table layout

Display-only changes. API, edits, autosave, company identification, SQLite and Excel files are unchanged.

### Completed
- **Sidebar collapsed by default** (`AuthenticatedLayout`: `SidebarProvider defaultOpen={false}`). The header toggle expands it. Every page load starts collapsed (the shadcn cookie is written but not read on the client).
- **GFI table (`CompanyTable.tsx`)**, with columns found by their Excel header (never by position):
  - The `#` column shows the exact value of the first **R.B.** column (A) instead of the Excel row number. The Excel row number is in the cell tooltip ("Excel row N"). Rows without an R.B. value show an empty `#`.
  - Hidden: both **R.B.** columns (A and B), **kom** (G), and **PIB** (D).
  - **PIB** is shown below the company name as `(PIB)` in muted small text, read-only. Only real 9-digit PIBs are shown (decided with the user). Other values in column D (1/0 flags in the lower sections, totals, 13-digit JMBGs, "UKUPNO") are not shown on Home. PIB is hidden only if the NAZIV column exists.
  - Name column header renamed to **"Naziv (PIB)"**. Company names are still links to their PB-1 pages; the hover preview shows the name and PIB.
  - Compact spacing: cells `px-1.5 py-1`, headers `px-1.5 py-1.5`, `#` column `w-10`. Headers keep their exact Excel text but may wrap (`whitespace-pre-wrap`, bottom-aligned).
- Decisions with the user: `#` = column A and both R.B. columns hidden. As a result, the 34 names that exist only in column B (lower sections of the sheet) are not visible on Home.

### Test results
- `tsc` and `npm run build` pass.
- Browser (5173, 1536 px wide): sidebar collapsed on load; 11 visible columns; no horizontal scroll with the sidebar collapsed or expanded (1231 px table width); 319 rows; 200 PB-1 links; `#` = R.B. (e.g. Excel row 2 → 1, row 107 → 106, row 429 → 35); PIB below names.
- Editing: a number cell opens the editor and Escape cancels. A save test was not run (writing test data was blocked); the edit and autosave code paths were not changed. `edits.db` still has 0 edits.
- PB-1 link opens the company's PB-1 page; the sidebar toggle expands the sidebar, which shows "Income Tax Reporting". No console errors.

### Changes
- Column D (PIB) and the hidden columns can no longer be edited from the Home table. The backend still accepts edits to them (`PUT /cells/...`), and existing data is unchanged.
- Not part of this session: `tim_automation/`, `web/`, root `main.py`, root `requirements.txt` and the folder shortcut were deleted from the working tree outside this session (not committed yet). `README.md` and `CLAUDE.md` still mention these files.

### Open / next tasks
- Confirm one real edit and save in the browser (H, I, K or L column).
- ~~Update `README.md` and `CLAUDE.md` after the removal of the Selenium tool files.~~ Done: the notes about the Selenium tool were removed from both files.
- PostgreSQL migration design is waiting for approval (decisions listed in the session conversation).

---

## 2026-11-03: Session 12: Home table: company list only, zeros, alignment, column borders

Display-only changes in `CompanyTable.tsx` and `HomePage.tsx`. API, stored values, edits, autosave, PB-1 navigation and the Excel files are unchanged.

### Completed
- **Row limit:** `mainListRows()` shows the rows from the top while R.B. (column A) continues the sequence 1, 2, 3, ... For 2025 that is R.B. 1–165, ending with **DAGOTTA d.o.o.** (Excel row 166). Totals, statistics and the other lists below are hidden. This rule was used instead of searching for the name, because DAGOTTA also appears again in row 195. If a workbook has no such sequence, all rows are shown. The subtitle now reads "165 companies · workbook".
- **Zeros:** from the **Preliminarni** column to the last column (H–N), empty or blank (`' '`) cells are displayed as `0` with the column's number format. The stored value stays empty. These cells stay read-only (tooltip "Empty in Excel (read-only)"), as the backend only allows editing cells that hold a number. Edited cells and the editor still use the real value.
- **Alignment:** numeric columns (Preliminarni onward) are right-aligned, including their headers, with tabular figures. Other numbers were already right-aligned.
- **Column borders:** a vertical line between all columns (`not-last:` inset shadow in the border colour, matching the sticky `#` column). It stays visible on the sticky header and works in light and dark mode.

### Test results
- `tsc` and `npm run build` pass.
- Browser (5173): 165 rows, first R.B. 1 (1. OKTOBAR), last R.B. 165 (DAGOTTA d.o.o., Excel row 166); 165 PB-1 links; 232 empty cells shown as `0` (matches the data: H 8, I 8, J 9, K 14, L 14, M 14, N 165); no empty cells left in H–N; numeric cells and headers right-aligned; borders on every column except the last; no horizontal scroll; dark mode OK; no console errors.
- Editing: a number cell opens the editor and Escape cancels; a zero-filled empty cell does not open an editor. `edits.db` still has 0 edits; the Excel files are unchanged.

### Open / next tasks
- Confirm one real edit and save in the browser (not tested by the assistant; writing test data was blocked).
- The hidden rows (below DAGOTTA) are still returned by the API and can still be edited through it.

---

## 2026-11-03: Session 13: Home table: hide column N, "-" for empty referent cells

Display-only changes in `CompanyTable.tsx`. API, stored values, edits, autosave, PB-1 navigation, SQLite and the Excel files are unchanged.

### Completed
- **Column N hidden:** the unnamed column right after "PB-1,PB-2 za rad" is no longer shown (with its zero-filled values). It is found by position relative to that header, not by letter. The table now has 10 columns, ending with "PB-1,PB-2 za rad".
- **"-" for empty cells** in the two referent columns: **REFERENT** (E) and the unnamed column right after it (F: SLAVIJA, FER, LJILJA, ADMIN, ...). The user referred to them as "Referent naziv". Empty or blank cells show a muted `-` with the tooltip "Empty in Excel (read-only)"; there is no hover preview for it. Cells that already contain `-` in Excel are shown as before, in normal text colour.

### Test results
- `tsc` and `npm run build` pass.
- Browser (5173, DOM checks): 165 rows, 10 columns; the last column is "PB-1,PB-2 za rad"; no empty cells left in E/F (4 placeholders in E, 7 in F, plus 4 real `-` values from Excel in F); 165 PB-1 links; no horizontal scroll; no console errors.
- Screenshots of the tab timed out in this session (the Chrome tool could not capture the page), so the result was checked through the DOM only. Please take a quick look in the browser.
- `edits.db` still has 0 edits; the Excel files are unchanged.

### Open / next tasks
- Visual check of this session's changes in the browser (screenshots were not available).
- Confirm one real edit and save in the browser.

---

## 2026-11-03: Session 14: PostgreSQL for GFI data (prepared, not yet active)

PostgreSQL is **not installed yet**: the user will install it when it is needed. The code is ready. The app keeps running on Excel + SQLite until `DATABASE_URL` is set in `backend/.env`. PB-1 data, users and sessions are unchanged. No Excel file or SQLite data was written.

### Decisions (with the user)
- Schema: the GFI part of the normalized design proposed earlier (it had not been built before; there were no earlier imports).
- Keep only the company list: rows while R.B. continues 1, 2, 3, … (2025: R.B. 1–165, Excel rows 2–166, ending with DAGOTTA d.o.o.). Same rule as the Home page.
- Company identity "as-is": each row is its own company; PIB stored exactly, not unique, not required. Problems are recorded as import issues, never merged.
- Values are stored exactly as shown, including the 18 hand-typed "GFI ZA RAD" values (17 differ from kom − GFI uradjen).

### Completed
- **Libraries** (`requirements.txt`): SQLAlchemy 2.1.6, Alembic 1.20.1, psycopg[binary] 3.3.6 (3.3.7 was only hours old), python-dotenv (already installed via uvicorn). Target: PostgreSQL 18.
- **Settings:** `app/settings.py` loads `backend/.env` (git-ignored) at startup; `backend/.env.example` documents `DATABASE_URL`, `LOG_LEVEL`, `GFI_DATA_DIR`, `DATABASE_PATH`.
- **Schema** (`app/models.py`, Alembic migration `migrations/versions/20261103_0001_gfi_schema.py`):
  - `reporting_year`
  - `source_file` (one per kind and year, with SHA-256 and file time), `gfi_column` (A–N headers and the field each maps to), `source_cell` (read-only snapshot of every original cell: value, number format, formula flag)
  - `company` (name, PIB as text), `company_year` (one company in one year: R.B., name, referent, office and the numeric status fields kom, preliminarni, gfi_uradjen, gfi_za_rad, pb, pb_predat, pb_za_rad; addressed by Excel row `source_row`)
  - `referent`, `office` (exact text lookups), `import_issue`, `change_log` (every edit with old/new value, user, time; kept when an import is replaced)
  - Columns are mapped by header text, not by letter. The PostgreSQL DDL was rendered offline (BIGSERIAL ids, NUMERIC values, CHECK and cascade rules); `alembic check` reports the migration matches the models.
- **Data source switch** (`app/gfi_store.py`): `PostgresGfiStore` when `DATABASE_URL` is set, otherwise `ExcelGfiStore` (the previous behaviour). Both return the same tables, so the API and frontend are unchanged. `companies.py`, `reporting_years.py` (year list) and `pb1.py` (company name/PIB lookup) use it. The startup log says which source is used.
- **Import** (`python -m app.gfi_import <year> [--dry-run] [--replace]`), one transaction:
  - Reads the workbook (read-only) and keeps the company list.
  - First import of a year: carries over every SQLite edit (with `change_log` entries). If any edit is outside the 165 rows or not in an editable GFI column, it stops.
  - `--replace` removes an earlier import only if none of its values were changed in the database; unused companies, referents and offices are removed; the history is kept. SQLite edits are not applied again on a replace.
  - Verifies every cell (value, format, formula, editable, edited, original) against the Excel + SQLite table; any unexpected difference rolls back.
- **Database mode differences** (intended): R.B. and PIB are read-only (only the numeric status columns can be edited); numeric PIBs are returned as text (26 cells); only the 165 company rows are returned.

### Test results
- Dry run against the real files (scratch SQLite database standing in for PostgreSQL): 165 companies, 13 referents, 8 offices, 2,310 cells; verification passed; 10 import issues: 3 without PIB (rows 148, 150, 156), 2 shared PIBs (114113887: rows 5 and 58; 105750945: rows 73 and 120), 2 JMBGs (rows 14, 45), text `' '` in J71.
- End-to-end test, 23 checks, all passed (scratch SQLite database and a scratch copy of the edits database, real files read-only): migration; import with two SQLite edits carried over (a change and a cleared value); API in database mode equals Excel mode cell by cell; edit and revert through the API with `change_log`; PIB and formula edits rejected (409); PB-1 lookup (Frigolakta has values, 1. Oktobar empty); `--replace` refused while values are changed; replace after revert keeps history and leaves no orphans; old SQLite edits are not re-applied on replace; an edit outside the 165 rows stops the import.
- The running backend reloaded in Excel mode without errors. Excel files unchanged; `edits.db` unchanged (still 0 edits).
- Not tested: a real PostgreSQL server (not installed). The browser check was not possible: the backend reloads logged the browser session out.

### Notes
- The test runs wrote their log lines (including expected "Import stopped" errors) to `backend/logs/app.log`, from 16:43 to 16:47.
- Formula columns (GFI ZA RAD in formula rows, PB-1,PB-2 za rad) are stored as values and are still not recalculated after an edit, as before.

### Open / next tasks
- When PostgreSQL is installed: follow README "Database (PostgreSQL)", run `alembic upgrade head`, `app.gfi_import 2025 --dry-run`, then the import, restart the backend, and check Home, editing and PB-1 in the browser.
- Correct the 7 company identity issues (no tooling for this yet).
- Later: PB-1 in the database (once its layout is final), users and sessions in the database.

---

## 2026-11-06: Session 15: Company Registry page (editable company details)

### Completed
- **New page "Company Registry"** (`/company-registry`, sidebar group "Companies", lucide `Building2`): all 165 companies with every GFI column (A–N, original headers, no hidden columns or display substitutions). `#` = R.B. as on Home.
- **Editable in the Registry:** every numeric field that is editable on Home, plus the company details **NAZIV, PIB, REFERENT and the unnamed office column after it** (decided with the user: "Naziv, PIB and 2 columns for REFERENT"). They are edited as text: NAZIV can't be empty, PIB is digits only, empty clears REFERENT/office. Same validation in the browser and on the backend (422).
- **Home unchanged:** same columns, display rules and editing (company details stay read-only there; checked: no text cell is editable on Home).
- **One data source for both pages:** the same API, edits and a single app-wide autosave queue (`CellAutosaveProvider` in `AuthenticatedLayout`). Each page loads fresh data when opened, so changes on one page show on the other. Before, each page had its own queue instance, and moving between pages during a save could overwrite the browser copy of the queue.
- **Backend (both storage modes):**
  - `edit_kind()` in `app/gfi_store.py` decides per cell: "number" (numeric status columns, plain numbers), "text" (company details) or read-only. The API sends `editable` plus `text: true` for company details. `PUT /cells/...` accepts a number or text accordingly.
  - Company identity is unchanged by edits (Excel row; in the database, the same `company`/`company_year` rows are updated in place).
  - **PB-1 link preserved:** PB-1 is matched on the original (Excel/imported) name and PIB; the PB-1 page shows the current (edited) name and PIB.
  - SQLite (`edits.db`): new columns `value_text`, `original_text`, added in place at startup. A backup (`edits.db.bak-<timestamp>`) is made first; existing edits are kept.
  - PostgreSQL: migration `0002` adds `old_text`/`new_text` to `change_log`; text edits update `company_year.name` / `company.name`, `company.pib`, or the referent/office lookup (created if new). The import carries over text edits from SQLite too.
- Frontend: `CompanyTable` has a `variant` ("home" | "registry"); text cell editor with validation; shared page body `GfiTableView` and hook `useGfiEditor`; `HomePage` uses them.

### Changes
- R.B. and numeric PIB cells are no longer editable as numbers in Excel mode (they were accepted by the API but not shown on Home). PIB is now edited as text in both modes.
- The database mode now returns the original values exactly as Excel mode does (e.g. numeric PIBs are no longer turned into text), so both modes produce identical API responses.

### Test results
- Backend, scratch data only (real `edits.db` and Excel read-only):
  - Registry suite, 35 checks, all passed: SQLite schema upgrade with backup keeps existing edits; text/number validation (422) and R.B. read-only (409); rename, PIB change, referent change, office cleared, numeric edit; revert to the original (spaces ignored, numeric PIB); PB-1 link kept after renaming and changing the PIB (Excel and database mode) and not given to another company; import carries text + numeric edits; database API equals Excel API for all 165 rows; database text edits with `change_log`; company id unchanged after a rename; `--replace` refused while edits exist.
  - Earlier database suite updated to the new rules (PIB text-editable): 23 checks, all passed. Migration 0002 generated and checked with `alembic check`; PostgreSQL SQL rendered offline.
- Frontend: `tsc` and `npm run build` pass. Browser (against the running backend, which still had the old code): Registry shows 165 rows, 14 columns + `#`, no horizontal scroll; Home unchanged (10 columns, 165 links, 160 PIB lines, 4 + 7 "-" placeholders, 67 zeros, no editable text cells); no console errors. Screenshots timed out again; checks were done through the DOM.
- **Not yet tested in the browser:** text editing on the Registry page. The running backend's auto-reload stopped picking up file changes (the reloader process has been running since 2026-11-03), so it still runs the old code until it is restarted. The real `edits.db` will get its new columns (with a backup) at that restart.

### Open / next tasks
- Restart the backend ("Start all" or the backend task), log in, and check Registry editing: rename a company, change a PIB / referent, check Home and the PB-1 page.
- Until the backend is restarted, don't edit company details: the old backend shows them read-only anyway.
- Correct the 7 company identity issues, now possible in the Registry (PIB, name).

### Addendum (2026-11-07)
- The user restarted the backend (00:01). The real `edits.db` got the new text columns; the backup `backend/data/edits.db.bak-20261107-000148` was made first. Still 0 edits.
- Clarified with the user: Home's "Naziv (PIB)" column is a display notation for two data fields, NAZIV (column C) and PIB (column D, shown below the name in parentheses). The Registry keeps them as separate columns NAZIV and PIB (as built); editing PIB in the Registry changes the value in parentheses on Home. A short-lived change that merged them into one cell in the Registry was reverted.
- Browser (new backend): Registry shows NAZIV, PIB, REFERENT and office as editable on all 165 rows; the name and PIB editors open with the current value and Escape cancels (nothing saved). Home unchanged (10 columns, 165 links, 160 PIB lines, no editable text cells). No console errors. `tsc` and build pass.
- Still to do by the user: one real edit of a name and a PIB in the Registry, then check Home and the PB-1 page (saving test data from the assistant's browser session is blocked).

---

## 2026-11-07: Session 16: R.B. columns removed everywhere; "#" is the list position

Decided with the user: the R.B. columns (both) are not kept anywhere. Only "#" matters. R.B. was only how the company list was first defined, and it is still used for that alone when reading the Excel workbook.

### Completed
- **Company Registry:** both R.B. columns removed from the table (done first, on request).
- **Backend:** `company_list()` in `app/gfi_workbook.py` returns the company list as the app uses it: only the list rows (165 for 2025) and no R.B. columns. Used by the Excel + SQLite store and by the import. The API therefore returns 165 rows without R.B. in both modes (before, Excel mode returned all 319 rows and the frontend cut the list).
- **Database:** `company_year.rb` removed from the model; migration `0003` drops the column (downgrade adds it back, nullable). The import no longer stores the R.B. columns in the snapshot (`gfi_column`, `source_cell`).
- **Frontend:** `#` is the position in the list (1, 2, 3, …), with the Excel row in its tooltip; `mainListRows()` and all R.B. handling removed. Home looks the same (the numbers are identical).
- CLAUDE.md and README updated.

### Test results
- Migration 0003: generated with Alembic autogenerate, `alembic check` clean, upgrade/downgrade/upgrade on a scratch database, PostgreSQL SQL rendered offline (`ALTER TABLE company_year DROP COLUMN rb`).
- Backend suites on scratch data (real data only read): Registry suite 38 checks (new: no A/B columns returned, Excel mode returns exactly 165 rows ending at Excel row 166, R.B. edits get 404, no `rb` column and no R.B. cells in the database), earlier database suite 23 checks, all passed.
- `tsc` passes. The backend auto-reloaded (00:23), which logged the browser out, so the browser check is still to do by the user.

### Notes
- Edits saved earlier on R.B. cells would block the import (the import never drops edits); `edits.db` has none.

### Open / next tasks
- Log in and check Home and Company Registry (`#` 1–165, no R.B. columns in the Registry).
- From Session 15: one real edit of a name and a PIB in the Registry, then check Home and PB-1.

---

## 2026-11-07: Session 17: Company Registry layout (fits the screen, quiet read-only cells)

Frontend only (`CompanyTable.tsx`, registry variant). Home, data, API and editing rules unchanged.

### Completed (user's requests for the Registry)
- **Fits the screen width, never a horizontal scrollbar:** fixed table layout (`table-fixed`) with column widths in percent: `#` 3%, NAZIV 22%, PIB 9%, REFERENT 11%, office 8%, the numeric columns share the rest. Long values are truncated; headers wrap. Editors fit inside their cell (no minimum width in the Registry). The scroll container only scrolls vertically.
- **The table ends with "PB-1,PB-2 za rad":** the unnamed column after it (N) is no longer shown (same rule as Home, now shared in `withoutColumnAfterLast`).
- **`#` stays read-only** (unchanged).
- **Read-only cells don't react to the mouse:** no highlight, no enlarged preview and no tooltip (no "Excel row", "Column X", "Formula (read-only)" or "Empty in Excel" texts), including `#` and the column headers. Editable cells keep their highlight, preview and edit tooltips.
- CLAUDE.md: Registry layout rules added.

### Test results
- `tsc` and `npm run build` pass.
- Browser (1536 px window, sidebar collapsed): Registry table 1408 px wide with scroll width = client width (no horizontal scroll); 12 columns ending with "PB-1,PB-2 za rad"; 165 rows; 522 read-only cells with no hover class, no tooltip and no preview; no header tooltips; 1458 editable cells. Home unchanged (10 columns, `#` 1–165, 165 PB-1 links, 160 PIB lines, no horizontal scroll). No console errors.
- Not checked: narrower windows (fixed layout keeps the table within the width; columns get narrower).

---

## 2026-11-07: Session 18: Registry shows everything and fills empty cells

### Completed (user's requests for the Registry)
- **No truncation ("…") anywhere in the Registry:** cells wrap (`whitespace-normal`, `break-words`) and rows grow, so every value is fully visible. The table still fits the screen width.
- **Empty cells get display values** (same two rules as Home):
  - from **kom** (included) to the right: `0`;
  - left of kom (NAZIV, PIB, REFERENT, office): `-` (muted).
  These are display only; nothing is stored.
- **They stay editable:** text cells were already editable when empty. Empty cells in the numeric columns could not be edited before; now they can be filled in on the Registry. Opening one shows an empty editor (with `0` / `-` as a hint), so just clicking and leaving never stores a value. The new value is saved immediately through the autosave queue.
- **Backend** (`edit_kind`, `is_original`, `load_table` in `app/gfi_store.py`, both storage modes): empty or blank-text (e.g. `' '` in J71) non-formula cells in the numeric GFI columns are editable as numbers; formulas stay read-only. Clearing a filled cell back to empty counts as "not edited" (the edit is removed). In the database, a filled empty cell is shown as an edit of the original empty value. The import carries such SQLite edits over.
- **Home unchanged:** it still edits only cells that hold a number in Excel (frontend rule: original value is a number); its empty cells stay read-only with "Empty in Excel (read-only)".
- CLAUDE.md editing and Registry rules updated.

### Test results
- Backend suites on scratch data: Registry suite 47 checks (new: empty numeric cells editable, fill and clear back = not edited, blank-text J71 editable, formula still 409, filled cells carried over by the import and editable in database mode), earlier database suite 23 checks: all passed.
- `tsc` and `npm run build` pass.
- Browser check not done: the backend auto-reloaded on the change and logged the browser out.

### Open / next tasks
- Log in and check the Registry: no "…", `0` / `-` in empty cells (most visible in the last rows), filling an empty cell saves it; Home's empty cells still read-only.

---

## 2026-11-07: Session 19: Formula columns computed in every row

Decided with the user: GFI ZA RAD and PB-1,PB-2 za rad stay read-only and depend only on their formulas, consistently for the whole table, on both Home and the Company Registry, regardless of empty (shown as 0) or hand-typed values.

### Completed
- **Formulas** (`FORMULA_FIELDS` in `app/models.py`, `apply_formulas` in `app/companies.py`), for all 165 rows, in both storage modes:
  - GFI ZA RAD = kom − GFI uradjen
  - PB-1,PB-2 za rad = PB-1, PB-2 − PB-1, PB-2 Predat
  - An empty (or non-numeric) input counts as 0. Computed from the current values (edits included), marked as formula, never editable (PUT returns 409).
- **Live update:** `PUT /cells/...` returns `formulas` (the row's recomputed formula columns); the page applies them right after the save, so editing kom, GFI uradjen, PB-1, PB-2 or Predat updates the result at once on the same page, and on the other page when it is opened.
- **Database:** `company_year.gfi_za_rad` and `pb_za_rad` removed (migration `0004`); the original Excel values stay in the import snapshot (`source_cell`). `NUMERIC_FIELDS` now holds only the user-entered fields.
- CLAUDE.md editing rules updated.

### Effect on the displayed values (real data, read-only check)
- GFI ZA RAD shows a different number in 18 rows: the 17 hand-typed values that differed from kom − GFI uradjen (16 × 0 → 1, #157 1 → 0) and #153 MERKOL (empty → 1). The other changes are empty cells that were already shown as 0.
- PB-1,PB-2 za rad: no visible change (the 14 empty cells were already shown as 0; all other rows were formulas).
- Edits stored earlier on the hand-typed GFI ZA RAD cells would no longer be applied (and would block a PostgreSQL import); `edits.db` has none.

### Test results
- Migration 0004: autogenerated, `alembic check` clean, upgrade/downgrade/upgrade on a scratch database.
- Backend suites on scratch data: Registry suite 54 checks (new: J = G − I and M = K − L in all rows and read-only, both modes; J/M edits 409; edits of K and G return the recomputed M / J; formulas follow carried-over edits after the import; no za_rad columns stored), earlier database suite 23 checks: all passed.
- `tsc` and `npm run build` pass. Browser check still to do (the backend reload logs the browser out).

### Open / next tasks
- Log in and check: GFI ZA RAD / PB-1,PB-2 za rad on Home and Registry; change kom or PB-1, PB-2 in the Registry and watch the formula column update.

### Addendum: formula cells don't react to the mouse (2026-11-07)
- On Home, hovering GFI ZA RAD or PB-1,PB-2 za rad showed the highlight and the enlarged preview, which looked like an edit box that can't be typed into. Formula cells now have no hover highlight, no preview and no tooltip on every page (`still` in `DataCell`; the Registry already behaved this way for read-only cells).
- Browser check (Home, logged in): both formula columns, 165 cells each: 0 with hover, preview, tooltip or edit; GFI uradjen unchanged (hover, preview, 157 editable). Formula values visible as expected (#153 MERKOL 1, #157 0, #13 1). No console errors. `tsc` and build pass.

### Addendum: hover preview over right-aligned numbers (2026-11-07)
- The enlarged hover preview of a cell opened from the cell's left edge, except in the last three columns. In right-aligned numeric columns (e.g. Preliminarni, GFI uradjen) it therefore appeared away from the value. Numeric cells now open the preview from the right edge, over the value, on both pages; text cells still open from the left.
- Browser check (Home): Preliminarni, GFI uradjen and PB-1, PB-2 previews 165/165 right-anchored; Naziv (PIB) and REFERENT left-anchored; hovering a Preliminarni cell shows the box over the value. No console errors. `tsc` and build pass.

---

## 2026-11-07: Session 20: PB-1 linked by company identity; data sweep

### Completed
- **PB-1 is linked to a company's identity, not found by its name/PIB** (which the Company Registry can change):
  - The link "PB-1 file → company" is stored: SQLite table `pb1_links` in `edits.db` (year, PB-1 file, company name as written in the PB-1 file, GFI workbook, GFI row), PostgreSQL table `pb1_link` → `company_year` (migration `0005`, FK with ON DELETE CASCADE, so it can only point at one of the imported 165 companies).
  - `pb1_owner_row()` in `app/pb1.py`: uses the stored link. The link is made once from the company name in the PB-1 file (the file has no PIB), compared with the **original** GFI names; exactly one company of the list must match. It is made again only if the PB-1 file names a different company, the linked row is not in the company list, or the GFI workbook file was replaced. Otherwise renaming a company or changing its PIB never affects PB-1.
  - The PostgreSQL import carries SQLite PB-1 links over by company identity (links to rows outside the list are not carried).
  - Removed the old per-request name/PIB identity matching (`_owner_identity`).
- **Data sweep (real data, read-only check):**
  - No PB-1 data is stored anywhere (amounts are read from `2025 PB-1.xls` on request), so there was nothing stored for companies outside the 165 to delete. With the stored link, PB-1 can only belong to one of the 165 companies.
  - `edits.db`: 0 cell edits, `pb1_links` empty (the 2025 link is written on the first PB-1 page view).
  - Superfluous: `backend/data/edits.db.bak-20261107-000148` (backup made before the text columns were added; held 0 edits). Deleted with the user's approval.
- CLAUDE.md PB-1 rules updated.

### Test results
- Migration 0005: autogenerated, `alembic check` clean, upgrade/downgrade/upgrade on a scratch database.
- Backend suites on scratch data: Registry suite 61 checks (new: link stored on first view; PB-1 follows the stored link even when it points elsewhere, i.e. not the name; a link outside the 165 is replaced by the right company; a PB-1 file naming another company is linked again; the import carries the link to `pb1_link` by identity; PB-1 still shown after renaming in the database; no other company gets the values), earlier database suite 23 checks: all passed.

### Open / next tasks
- Next: finalize the PB-1 pages; only then store PB-1 data in the database (user's plan: layout first, then a clean migration).

---

## 2026-11-07: Session 21: Home Actions column and the three PB-1 tabs

Reminder from the user: every company has one PB-1 form with three tabs (the three sheets of the PB-1 workbook); only FRIGOLAKTA has real values, every other company has the empty frame. Nothing else was to change.

### Completed
- **Home:** new last column **Actions** with three small buttons in three colors, one per PB-1 tab:
  - **PB** (orange, `chart-1`): Poreski bilans, i.e. what clicking the company name opened before;
  - **Uporedo** (teal, `chart-2`): "Uporedo 2025 i 2024";
  - **Prelim.** (dark blue, `chart-3`): "Preliminarni rezultat".
  The full tab name is in each button's tooltip. Company names are no longer links. The table still fits without horizontal scroll.
- **Theme:** shadcn chart tokens `--chart-1..3` added to `src/index.css` for light and dark (`--color-chart-*` in `@theme`), so the colors come from the theme. CLAUDE.md lists them.
- **PB-1 page with three tabs** (shadcn `tabs`, added with the CLI; the `cn` import problem happened again and was fixed, the stray `cn` package uninstalled). The tab is part of the URL: `/companies/:year/:row/pb1/:tab` (`poreski-bilans` default, `uporedo`, `preliminarni`).
- **Backend:** `app/pb1_workbook.py` reads the three sheets (`PB1_TABS`: columns, amount columns, header row or first row, wrapping columns). `GET .../pb1/{tab}` (and `.../pb1` = Poreski bilans) returns the tab plus the list of tabs; columns carry `wrap`. The owner (stored PB-1 link) is the same for all three tabs; other companies get the template without amounts.
  - Poreski bilans unchanged (84 rows, 70 amounts for FRIGOLAKTA).
  - Uporedo: rows 6–25, header R.b. | Opis | 2025 | 2024 | Index.
  - Preliminarni rezultat: rows 2–42, columns A–G (two tables side by side and the sections below), no header row; helper columns H–J are left out.
- `Pb1Table`: column widths through `<colgroup>` (also without a header row); the header row is only rendered when the sheet has one; wrapping columns come from the API (B, and F in Preliminarni rezultat).

### Notes
- The "Uporedo" sheet of `2025 PB-1.xls` names "TIL TIM d.o.o. Beograd-Zemun" at the top although its numbers are FRIGOLAKTA's: a leftover in the Excel template. That name is not used; the owner comes from the stored link.
- Excel errors in the sheets (e.g. `#DIV/0!` in the Index column) are shown as in Excel.

### Test results
- Backend suites on scratch data: Registry suite 64 checks (new: for each of the three tabs only FRIGOLAKTA has amounts and every other company has the same frame; tab list), earlier database suite 23 checks: all passed. Unknown tab → 404.
- `tsc`, `npm run build` pass; `npm audit --omit=dev`: 0 vulnerabilities.
- Browser: Home has 11 columns ending with Actions; 165 rows with three buttons; no name links; no horizontal scroll. FRIGOLAKTA: PB → Poreski bilans (84 rows), Uporedo → Uporedo tab with values (20 rows, header R.b. | Opis | 2025 | 2024 | Index), switching to "Preliminarni rezultat" with a real click works (33 rows, no header row). 1. OKTOBAR Prelim. → same frame, no amounts, "No PB-1 values yet". No console errors.

### Open / next tasks
- Finalize the PB-1 pages (layout of the three tabs), then migrate PB-1 to the database.

---

## 2026-11-10: Session 22: Statistics under the Home table

Requested by the user: statistics under the whole Home table, based on Preliminarni, GFI uradjen and GFI ZA RAD. Chosen with the user: totals plus each total's share of the kom total.

### Completed
- **Backend** (`app/companies.py`): `stats` in `GET /companies` and in the `PUT /cells/...` result (`TableStats`: kom column and total, then per column `key`, `header`, `total`, `share` = total / kom total, omitted when the kom total is 0).
  - Fields are found by header (`STATS_FIELDS` = preliminarni, gfi_uradjen, gfi_za_rad; `STATS_BASE_FIELD` = kom). They sum all companies of the list using the current values (edits included) and the computed formula column GFI ZA RAD. An empty or non-numeric cell counts as 0 (same as the formulas). `stats` is omitted when the workbook layout is unknown.
- **Frontend:** `GfiStats` (three shadcn `Card`s, `sm:grid-cols-3`) under the table, **Home only**. Shows the total (`#,##0.##`) and "8,5% of kom (153)" (`0.0%`, Serbian separators). After each save the totals from the server replace the old ones (`setStats` in `useCompanyTable`, `useGfiEditor.onSaved`).

### Values (2025, real data, no edits)
- Preliminarni 13 (8,5%), GFI uradjen 131 (85,6%), GFI ZA RAD 22 (14,4%), kom 153.
- Excel's SUM row (row 173) shows the same 13 and 131. For GFI ZA RAD it shows 6, because Excel uses the hand-typed values, and the app computes kom − GFI uradjen in every row (Session 19).

### Test results
- Endpoint functions on a scratch copy of `edits.db` (the real one was not written; still 0 edits): GFI uradjen 1 → 0 in one row gives 130 / 23 (GFI ZA RAD follows); Preliminarni +5 gives 18; reverting restores 13 / 131 / 22; a text edit (NAZIV) leaves the totals unchanged; the scratch DB is back to 0 edits.
- `tsc` and `npm run build` pass; formatter checks: `8,5%`, `85,6%`, `1.234,5`.
- Browser (Home, logged in): 165 rows; three cards "Preliminarni 13 · 8,5% of kom (153)", "GFI uradjen 131 · 85,6% …", "GFI ZA RAD 22 · 14,4% …" under the table; no horizontal scroll.

### Notes
- Totals change when the server confirms a save (immediately while online). A change still waiting in the autosave queue (e.g. offline) is visible in the table, but not in the totals until it is saved.

### Open / next tasks
- Commit sessions 10–22 (nothing since `cf34664` is committed).
- Finalize the PB-1 pages, then migrate PB-1 to the database.

---

## 2026-11-10: Session 23: PB-1 tabs: zeros, right alignment, column borders, two decimals

Requested by the user for all three PB-1 tabs (reviewed on FRIGOLAKTA, applied to every company's form).

### Completed
- **Amount fields** (`Pb1Cell.amount` in `app/pb1_workbook.py`, sent as `amount` per cell): an amount-column cell that holds a number, an Excel error (`#DIV/0!`) or only spaces in the PB-1 file. Empty cells outside the form (e.g. columns C and E of lines 4–21 in Poreski bilans, where the form has only D) and template text ("RSD" in Preliminarni rezultat) are not amount fields. Same for every company: Poreski bilans 70, Uporedo 54, Preliminarni rezultat 49.
- **Zeros:** an amount field without a number shows `0,00` (`0,00%` in the Index column). For FRIGOLAKTA that covers the empty/blank fields and the `#DIV/0!` cells; every other company sees `0,00` in all amount fields.
- **Two decimals:** every amount is shown with exactly two decimals (`withDecimals` in `src/lib/excel-format.ts` rewrites the cell's Excel format; red negatives, minus/parentheses and `%` are kept; General → `#,##0.00`). E.g. `-1.030.484,19`, `8.891,50`, `33,34%`. Template numbers (line numbers in A/E, konto and rates in F) are unchanged.
- **Right alignment:** amount columns (`amount` per column: C–E, C–E, C and G) are right-aligned, headers included; hover previews open over the value.
- **Column borders:** a vertical line between all columns (same inset-shadow border as Home), also in the sticky header.
- **Fix:** template text in amount columns was hidden for companies other than the owner ("RSD" in Preliminarni rezultat C4). Now only amount fields are emptied.

### Test results
- Endpoint function on a scratch copy of `edits.db`: for each tab, FRIGOLAKTA and 1. OKTOBAR have the same amount fields; all non-amount cells are identical; 1. OKTOBAR gets no amounts; "RSD" stays for both.
- Formatter: all formats used in the file give two decimals with their negative styling.
- `tsc`, `npm run build` pass.
- Browser (before the backend reload): FRIGOLAKTA Poreski bilans `-1.030.484,19` (red), `1.778.299,20`, line 25 `256.468,24 | 8.891,50 | 247.576,74 | 0,50%`, empty fields `0,00`, borders between columns, amounts right-aligned; 1. OKTOBAR shows `0,00` in all amount fields; no horizontal scroll in the three tabs. The "RSD" fix was checked through the API only (the backend reload logged the browser out).

### Open / next tasks
- User: log in and review the three tabs on FRIGOLAKTA.
- Commit sessions 10–23.

### Addendum: amount fields checked against the form's logic (2026-11-10)
The user asked to check every row by the structure of the form, not only by the Excel cell types (the workbooks are hand-made and may have mistakes). Corrections are listed per tab in `PB1_TABS[].amount_fixes` (`AmountFix`: Excel row, start of the row's description, the row's amount columns). A fix is skipped with a WARNING if the row's description no longer matches (e.g. a changed template). It never turns template text into an amount field.
- **Poreski bilans** (70 → 84 fields): form lines without any amount cell get their section's column: line 2 → C (section I); lines 31 "Rashod banke…" and 34 → D (section III); lines 51–54, 56, 58 → C (V–VIII, like 55 and 57); lines 63, 65–68 → C (B. Kapitalni dobici, like 64).
- **Uporedo** (54 fields): "Poreski gubitak" had only Index → 2025, 2024, Index; lines 16 and 17 had no 2024 → added; the two unlabelled spacer rows (after lines 14 and 18) no longer show stray zeros.
- **Preliminarni rezultat** (49 → 47 fields): "Poreski gubitak" (left table) gets RSD; the left spacer rows (after lines 14 and 18) and the row below both tables no longer show stray zeros; the right table is unchanged.
- Check (endpoint function, scratch DB): FRIGOLAKTA and 1. OKTOBAR have identical amount fields in all three tabs, identical template cells, no amounts for 1. OKTOBAR. No fix was skipped. Not checked in the browser (the backend reload logged the browser out).
- Decided with the user: the heading "III Uskladjivanje rashoda" has no amount (its stray 0 in D removed, like the other headings; Poreski bilans now 83 fields); line 29 keeps its amount in E (Prekoracenje) as in Excel.
- A cell removed from the form by a fix also loses its Excel value (e.g. the stray 0 in C25 of Preliminarni rezultat, which FRIGOLAKTA still showed as a plain number). Checked through the endpoint function: rows 13 (Poreski bilans), 19/24 (Uporedo) and 20/25/28 (Preliminarni) show no stray values for FRIGOLAKTA either; the amount fields are identical for FRIGOLAKTA and 1. OKTOBAR.

### Addendum: "#" columns, Konto, full comments (2026-11-10)
- **Line-number columns** (`narrow_columns`: A in all tabs, and E in Preliminarni rezultat, the right table's numbering): header `#` (also the "R.b." cell inside Preliminarni rezultat, which has no header row), as narrow as their numbers (28 px; `width: 1%`), right-aligned, muted small text. A longer text in them (the right table's section headings in E: "Uvecanje…", "Umanjenje…", "Poreske olaksice") overflows into the empty cells to its right (`colSpan`), as in Excel.
- **Konto** (Poreski bilans only, as the user specified): column G of the sheet, header "Konto" (`header_overrides`, `konto_columns`). Konto numbers are shown as written (no number format: 5627, 554, "480 489 Potrazni saldo"); the stray 0 in G28 is not a konto and is left out. G..Q were helper columns before; now G is part of the form, H..Q are still left out.
- **Nothing truncated:** text cells wrap and are shown in full (long comments in "Komentar stopa konto", descriptions, konto texts); numbers stay on one line. The enlarged hover preview is kept only for numbers.
- Checked in the browser (FRIGOLAKTA and 1. OKTOBAR, all three tabs): headers `#`/Konto, first column 28 px, no truncated cells, no horizontal scroll; template cells identical for both companies (API).

### Addendum: typo corrections and konto/comment alignment (2026-11-10)
- **Typos** in the descriptive texts of all three tabs are corrected for display (`app/pb1_texts.py`; the workbook is still only read). First a general cleanup (single spaces, no trailing spaces, the conjunction typed as "I" → "i"), then `CORRECTIONS` (cleaned original → corrected text, 70 entries, applied wherever the text appears, headers included). All 70 matched a text in the 2025 file. Examples: uspwha → uspeha, Dobitci/Gubitci → Dobici/Gubici, predhodne → prethodne, porske → poreske, dobt → dobit, kaptalni/kapiotalni → kapitalni, rezistentnog → rezidentnog, jurizdiukcije/prefencijalnim → jurisdikcije/preferencijalnim, obugvaćene UPPE-om → obuhvaćene UPPR-om, "B Poreska osnovica" → "V. Poreska osnovica" (A., B., V.), missing commas/semicolons between joined legal phrases, "r.b.16" → "r.b. 16", "(11-12)>0" → "(11-12) > 0". The spelling without diacritics used throughout the form (Troskovi, placanja, ...) is kept.
- The corrections run after the amount fixes, which check the original descriptions; the company name used for the PB-1 link is not affected.
- **Alignment** (accounting rule): numbers and numbers written as text (konto lists "57, 58", "6704, 6705") are right-aligned; comments with words ("Procenjuje Poreska uprava", "480 489 Potrazni saldo") are left-aligned. Checked in the browser on FRIGOLAKTA; template texts identical for FRIGOLAKTA and 1. OKTOBAR (API).
- Not changed (content, not typos), for the user to decide: Preliminarni rezultat says "Za uplatu porez na dobit po godisnjem obracunu **za 2024**" and "Placene mesecne akontacije **za 2026**" in the 2025 form; Uporedo says "Placene mesecne akontacije za 2024".

### Addendum: Poreski bilans summary table, one-line left-aligned headers (2026-11-10)
- **Summary table** (Poreski bilans only): the form's last four rows ("V. Poreska osnovica", line 69 Poreska osnovica, Porez 15%, Mesecna akontacija) are shown as a separate table below the form, as the total of everything. Backend: `summary_label` in the tab spec (the row whose original description starts with "B Poreska osnovica" and all rows after it; WARNING and no summary if not found), `summary_start` on the sheet, `summary` in the API response (moved out of `rows`; 80 + 4 rows). Frontend: the summary table has the form's columns, with widths measured from the form table (`useColumnWidths`, ResizeObserver), so the amounts line up; it stays visible below the scrolling form.
- **Headers** on one line (`whitespace-nowrap`; a column is at least as wide as its header, e.g. "Komentar, stopa, konto" 16 → 22 characters) and left-aligned in all tabs (amount and `#` headers were right-aligned before).
- Checked: API (FRIGOLAKTA and 1. OKTOBAR: 80 form rows + 4 summary rows, Uporedo/Preliminarni without summary), `tsc` and build. Not checked in the browser: the backend reload logged the browser out.

---

## 2026-11-11: Session 24: PB-1 tables: no hover, shaded sections, editing

### Completed
- **No mouse reaction** in the PB-1 tables (rows and cells): no hover highlight, no enlarged preview.
- **Shaded section rows:** rows whose description (column B) is bold in the sheet get a grey background (`bg-muted/60`), in all three tabs (API `shaded` per row). Poreski bilans: the section headings A., I–IX, B., V. and the summary rows; Uporedo: lines 11, 13, 15; Preliminarni rezultat: the title, the "R.b./Opis" row and lines 11, 13, 15.
- **Every PB-1 field can be edited** (decided with the user), except the line numbers (`#`):
  - **Amounts** are saved for the company (its identity: GFI workbook + GFI row, like the PB-1 link). **Template fields** (descriptions, comments, konto, the section headings written in Preliminarni rezultat column E) are shared: a change applies to every company.
  - Click a field (or Enter / F2 on it) to edit: numbers in an input (`1.234,56`, `1234.56`, empty clears), texts in a textarea; Enter or leaving saves, Escape cancels. No hover reaction; edited fields get the corner marker used on Home.
  - Saving the value shown before any edit removes the edit (amounts compared to two decimals, since the file may hold more).
  - **Storage:** SQLite `edits.db`, new table `pb1_edits` (created at startup; also used in PostgreSQL mode for now). The PB-1 workbook is never written. PostgreSQL follows with the planned PB-1 migration.
  - **Service for automation:** `save_pb1_cell()` in `app/pb1.py` validates and saves one field without HTTP (raises `Pb1EditError` with a status code); the API endpoint `PUT /api/reporting-years/{year}/companies/{row}/pb1/{tab}/cells/{column}/{cell_row}` only calls it. The user expects most data to be filled in by the app itself later, so automation should call this function. `load_pb1_form()` / `build_pb1_table()` build the response.
  - **Frontend:** PB-1 edits use the app-wide autosave queue (`PendingEdit.pb1`: company, tab, shared), so they are kept in `localStorage` until saved, retried, and resumed after a session expiry like GFI edits. `usePb1` shows the change at once and applies unsaved changes after a reload; the Home/Registry editor ignores PB-1 results. The PB-1 page shows the save status, and the badge says "N values entered" for a company without file values that has entered amounts.

### Test results
- Backend, scratch copy of `edits.db` (`test_pb1_edits.py` in the scratchpad), 20 checks passed: `#` read-only (409); amounts numeric; an amount saved for 1. OKTOBAR is not shown for FRIGOLAKTA or another company; a description edit and a konto edit apply to every company; a summary-row amount; FRIGOLAKTA clearing an amount is an edit; text into an amount and a number into a text 422; unknown field / tab 404; Uporedo amount; Preliminarni heading in E editable, its line numbers 409; 7 edits stored, all removed again by saving the original values.
- Real `edits.db`: `pb1_edits` created (empty); 0 GFI edits.
- `tsc` and `npm run build` pass.
- **Not checked in the browser:** the backend reload logged the browser out.

### Open / next tasks
- User: log in and check FRIGOLAKTA: no hover, grey section rows; edit a field and see it saved (and that a description change shows for other companies, an amount does not).
- Later (user): refine how template edits work.
- Commit sessions 10–24.

### Addendum: which PB-1 fields are editable (2026-11-11)
Narrowed by the user: the "Opis" column is not editable in any tab, and in Preliminarni rezultat neither the right table ("Uvecanje poreske osnovice po Poreskom bilansu": headings in E, descriptions in F) nor anything above "Opis".
- Rule now (`pb1_edit_kind`): **amount fields** are editable (per company) in all tabs; **template fields** only in the tab's `editable_template_columns`: Poreski bilans F ("Komentar, stopa, konto") and G ("Konto"); none in Uporedo and Preliminarni rezultat. Everything else is read-only: `#`, Opis, "RSD", the right table's texts, and empty cells outside the form.
- The real `edits.db` had no PB-1 edits, so nothing was lost.
- Backend test suite updated, 25 checks passed (new: Opis 409 and never editable in any tab, empty cell outside the form 409, Preliminarni E heading / F / "RSD" 409, Preliminarni G amount editable, comment F shared by all companies).

### Addendum: editable again except the listed fields; blank amounts (2026-11-11)
- Corrected by the user: everything stays editable except what was listed. Rule now (`pb1_edit_kind(sheet, row, column, cell)`): read-only are the line-number columns (`#`), the tab's `readonly_columns` (Opis = B in every tab; in Preliminarni rezultat also F, the right table's texts "Uvecanje poreske osnovice po Poreskom bilansu" etc.; its column E is a line-number column) and `readonly_top` (Preliminarni rezultat rows up to 4 in A–C: the title above Opis and the "R.b. | Opis | RSD" header row). Everything else is editable: amounts per company; template fields for every company, also empty ones (empty fields in amount columns as numbers, elsewhere as text) and non-empty ones (comments, konto, the Uporedo spacer rows, the gap column D of Preliminarni rezultat). G3 (an amount next to the title rows) stays editable.
- **Bug fixed:** clicking an amount field whose file value is a blank `" "` (shown as 0,00) and leaving it stored an empty "edit". The real `edits.db` has 4 such records (FRIGOLAKTA: Uporedo E14, Preliminarni C35, C37, C42; made by clicking on 2026-11-11 00:40–00:41; no value). Now: for amounts, a blank or an Excel error counts as empty when comparing (`_same_value`), so saving such a field removes the record; records equal to what is shown are ignored when the tab is built (the 4 records show no marker, nothing deleted); the editor sends nothing when the value did not change (`editValue`).
- Backend test suite: 32 checks passed (new: empty field in an amount column edited as a shared number, Uporedo spacer and Preliminarni D editable, Preliminarni title / header row 409, G3 editable, blank-over records not shown as edits and removed by saving).

### Addendum: Poreski bilans head rows 1–3 (2026-11-11)
- The sheet's first three rows (above the header) are shown for every company as a separate table above the form, in the form's columns A–G, with column widths measured from the form table (`AlignedTable`, shared with the summary table):
  - row 1: "PB 1 2025" and three numbers (D 12, E 4.874.508,00, F 9.749.016,00);
  - row 2: the company name and "Klasa 5 | Klasa 6": the name written in the file (FRIGOLAKTA) is replaced by the name of the company whose form it is (`company_name_cell`);
  - row 3: the class 5 / class 6 totals (C, D and again E, F).
- Every number in these rows is the company's amount (`head_rows=3` in the spec; any column, not only C–E): FRIGOLAKTA sees the file's values, other companies 0,00; editable per company. Their texts are read-only. Not shaded.
- API: `head` (rows 1–3, moved out of `rows`), `Pb1Sheet.head_end`.
- **Bug caught before it reached real data:** the company name for the PB-1 link was read from the rows above "the first row read"; with the head rows read too, it was not found and the link was removed (in the scratch test database only; the real `pb1_links` still links FRIGOLAKTA to row 119, as no PB-1 page was opened in between). Fixed: the header row is found from the first form row after the head rows. The test suite now checks that FRIGOLAKTA keeps its values.
- Backend test suite: 37 checks passed (new: FRIGOLAKTA has values, 80 + 4 rows; head rows 1–3; company name per company; head numbers are editable amounts, file values only for FRIGOLAKTA; head texts read-only). `tsc` and build pass. Not checked in the browser (logged out by the backend reload).
- Open question for the user: D1 = 12 (probably the number of months for the monthly advance) is treated as a company amount like the other numbers, so other companies see 0,00 there.

### Addendum: D1 = 12 constant; Excel fill colors of the head rows (2026-11-11)
- **D1 = 12** (months; Mesecna akontacija = porez / 12) is a constant of the form (decided with the user): `head_constants` in the spec. Shown to every company as `12`, editable as a shared template number (a change applies to every company), no longer a company amount.
- **Fill colors** of the head rows (rows 1–3) come from the sheet (`Pb1Cell.fill`, API `fill` "#rrggbb", only solid non-white fills, head rows only): E1/F1 and the company name B2 light blue `#a6caf0`, "Klasa 5"/"Klasa 6" gold `#ffcc00`, class 5 totals C3/E3 light yellow `#ffffcc`, class 6 totals D3/F3 peach `#ffcc99`.
  - Exception to "only theme colors", requested by the user: the colors are data from the workbook, passed as the CSS variable `--cell-fill` (`FILL` in `Pb1Table`). Light theme: the color as in Excel; dark theme: mixed into the background (`color-mix(in oklab, fill 25%, background)`) so the text stays readable.
- Backend test suite 37 checks passed; the constant edit is shared (seen by FRIGOLAKTA). `tsc` and build pass. Not checked in the browser (logged out by the backend reload).
- Head table without its empty last column (G, below nothing: confirmed by the user, "iznad konta nema nista"): `usedColumnCount` leaves out trailing columns with no value, amount field or fill in the head rows; the remaining columns A–F keep the form table's widths, and the head table is narrower by G's width (`w-fit`, `tableWidth`). The form and the summary table keep all columns. `tsc` and build pass; not checked in the browser (logged out).
- Also the empty first column (A, above `#`) is left out of the head table (user's request): `usedColumns` returns the range from the first to the last column with content (B–F); `AlignedTable` draws only that range, as wide as those columns and moved right by the width of the columns left out at the start (`marginLeft`), so every column stays above its own. `tsc` and build pass; not checked in the browser (logged out).

### Addendum: Home status colors (2026-11-11)
- Home, columns Preliminarni … PB-1,PB-2 za rad (the numeric columns shown on Home, holding only 0 and 1): every **1 is green**, every **0 red** (text color, also for empty cells shown as 0, for the formula columns, and in the hover preview). Other numbers keep their normal color (negative Excel numbers stay red). Company Registry unchanged.
- Theme: new semantic token `--success` (green) in `src/index.css` for light and dark (`--color-success`, class `text-success`); red is the existing `text-destructive`. `DataCell` prop `statusColors`.
- Real data (2025), values in these columns: Preliminarni 13 × 1 / 144 × 0 / 8 empty, GFI uradjen 131 / 26 / 8, GFI ZA RAD 22 / 143, PB-1, PB-2 145 / 6 / 14, Predat 1 / 150 / 14, PB-1,PB-2 za rad 144 / 21: only 0, 1 and empty.
- `tsc` and build pass; not checked in the browser (logged out).

---

## 2026-11-11: Session 25: Excel formula logic in the app

Requested by the user: cells that hold a calculation in Excel are computed the same way in the app; references follow the internal tables, not the "#" line numbers.

### Completed
- **Home:** the GFI workbook has formulas only in GFI ZA RAD (`=+G-I`, 139 company rows) and PB-1,PB-2 za rad (`=K-L`, 151 rows), both already computed in every row since Session 19 (checked again; nothing to change).
- **PB-1 formulas extracted** from the workbook once: Excel (COM, PowerShell) opened a **copy** of `2025 PB-1.xls` in the scratchpad read-only and listed its 125 formulas (xlrd can't read .xls formulas). The original file was not opened (mtime still 2026-10-29). 116 are kept in `app/pb1_formulas.py` (`FORMULAS`, generated from that list, keyed by tab and Excel address); left out: copies of descriptions / company name in Preliminarni rezultat (B1, F5, F7, F8), the check value G28 in the Konto column, cells below the form (rows 105, 108).
- **Evaluator** (`app/pb1_formulas.py`): numbers, cell / range / other-sheet references, `+ - * /`, unary signs, comparisons, `IF`, `SUM`; Excel errors (#DIV/0!) propagate; text and empty count as 0. Formulas reference Excel addresses and the app keys every form row by its Excel row, so they map one to one ("#" line numbers are display only).
- **Verification:** whenever a PB-1 workbook is loaded, every formula is evaluated from the file's own values and compared with the result Excel stored (`verify_formulas`); all 116 match for 2025 (log: "PB-1 formulas verified against 2025 PB-1.xls: 76 computed cells"). If any differs (e.g. a changed template), computed cells are switched off for that workbook and an ERROR is logged.
- **Computed cells** (`computed_cells` in `app/pb1.py`): the 76 amount fields holding a formula (Poreski bilans 20 incl. head C3, D3, F1 and summary C86, C88; Uporedo 31; Preliminarni 25). They are calculated from the current values of the whole form, across tabs (Uporedo and Preliminarni use Poreski bilans), with edits; helper cells outside the form (H–Q, e.g. the amortization in K29 → D29) come from the file for the file's company and are empty for the others. Read-only (`formula: true`, 409 on save). `PUT` returns the tab's recomputed cells (`computed`), applied at once on the page; other tabs recompute when opened.
- `Pb1Workbook.raw`: every non-empty cell of each sheet (helper columns included), used as formula inputs and for the check.

### Test results
- Formula check: 116/116 equal to Excel's stored results (numbers to 0.005, #DIV/0! where Excel has it).
- Backend suite on a scratch copy of `edits.db`: 54 checks passed (new: formula cells read-only and 409; C3 = E3 + J15, C5/C7 IF, D30 = D3 × F30, C74 sum, F1 = E1 × 2, C88 = C87 / D1, Uporedo C6 = PB!D3, C8, E6 #DIV/0! shown empty, Preliminarni C5/C7 follow edits on another tab; FRIGOLAKTA's C74 follows a D28 change; another company untouched; all test edits removed). Older tests moved off cells that are now formulas.
- Browser (FRIGOLAKTA, read-only checks): head table above columns B–F (aligned to the pixel), 12, fills; summary −782.907,45; Uporedo 33,34% / 49,88% / 346,92% / 2519,94% / 97,02%; Preliminarni −782.907,45, 78.526,21, −1.030.484,19: all as in Excel. `tsc`, build pass. Real `edits.db` unchanged.

### Notes / open
- Preliminarni rezultat C25 (unlabelled spacer row) has a formula in Excel (`IF(C8+C16-C22+C23<0, …, 0)`); it is not shown, as decided earlier for that spacer row. To decide with the user.
- The descriptions' own line references (e.g. "Ostatak oporezive dobiti (52-54)") follow the official form numbering, not this sheet's "#"; the app follows Excel's formulas.

---

## 2026-11-12: Session 26: PB-1 comments beside the table, one per row and company

Agreed with the user: the column "Komentar, stopa, konto" (Poreski bilans, F) is taken out of the table and shown beside it as description-comment pairs, one comment per row. What the table held so far is the **default** (the user had not added anything); anything written from now on applies **only to that company**, saved in the database.

### Completed
- **Settings (defaults):** SQLite table `pb1_comment_defaults` (year, PB-1 file, tab, row, number or text, source "workbook"), filled once from the workbook the first time it is used (`comment_defaults` → `seed_pb1_comment_defaults`, never overwrites an existing default). 19 defaults for 2025. Rates (numbers in a percent format: 5%, 5%, 0,10%, 0,50%) stay numbers; konto numbers become text ("670", "5797", "57, 58").
- **Per company:** a company's comment is a `pb1_edits` row of column F with the company's identity (like its amounts); it replaces the default for that company only. Saving the default again removes it. Edit kind `comment` (`pb1_edit_kind`): text, or a number for a rate (422 for text there).
- **Formulas:** the rates are formula inputs (D30–D33 = D3 × rate), so a company's own rate is used in its formulas; other companies keep the default.
- **API:** `columns` no longer contain F; `comment_column: "F"` (the comments are the F cells of the rows, with `editable`, `number`, `edited`); `head_columns` (A–F): the head table's own columns, one to one with the table's (the head amounts F1 / F3 stand in the last column's place, above Konto).
- **Frontend:** `Pb1Comments` panel beside the table (`xl:` two columns, below the table on narrower screens): "Komentari", for every row with a description "# · Opis" and the comment (or "-"); a click edits it (text area; rates as percent: "5" or "5%" = 0,05), saved through the autosave queue; edited comments get the corner marker; no hover reaction; section rows shaded like in the table.
- Spec: `comment_column`, `head_columns` in `PB1_TABS` (Poreski bilans only; Uporedo and Preliminarni have no comment column).

### Test results
- Backend suite on a scratch copy of `edits.db`: 59 checks passed (new: F not a table column, head columns A–F; defaults from the workbook (comment, konto as text, rate as number); a comment saved for one company is not seen by FRIGOLAKTA or another company; konto comment as free text; text into a rate 422; a company's own rate changes its D30 only).
- Real `edits.db`: `pb1_comment_defaults` created, filled on the first PB-1 view (no company comments yet).
- Browser (FRIGOLAKTA): table columns # | Opis | Priznati | Ostvareni | Prekoracenje | Konto; head table aligned to the pixel; comments panel beside it with 84 pairs; no horizontal scroll. `tsc` and build pass.
- Testing note: reloading the page through the Chrome tool's script left that tab unresponsive (the tool, not the app: a fresh tab loads the same page normally).

### Open / next tasks
- A settings page for editing the default comments (the defaults are stored, there is no page for them yet).
- PostgreSQL: `pb1_comment_defaults` and `pb1_edits` move with the PB-1 migration.

---

## 2026-11-12: Session 27: Tax loss ("Gubitak!")

Requested by the user: if the tax base (Poreska osnovica) is negative, there is a tax loss: a short red "Gubitak!" banner at the top, and the tax and the monthly advance are automatically 0.

### Completed
- In the workbook the tax is typed in (no formula) and the monthly advance is a formula of it. New rule (`LOSS_RULES` in `app/pb1.py`): when a tax base is negative, its tax is 0 and read-only (computed, 409 on save); the advance follows through its formula:
  - Poreski bilans: Porez 15% (C87) ← Poreska osnovica (C86); Mesecna akontacija C88 = C87 / D1 → 0;
  - Uporedo: Porez na dobit za godinu C13 ← C12 (and the previous year D13 ← D12); Konacni porez and the advances C15/C20 (D15/D20) follow;
  - Preliminarni rezultat: Porez na dobit C14 ← C13; C16, C21 follow.
  When the base is not negative, the tax is a normal input again; a tax typed earlier is kept and comes back.
- **Banner:** `loss: {base}` in the PB-1 API (from the Poreski bilans base) and in each save result; the PB-1 page shows a destructive `Alert` "Gubitak!" with "Poreska osnovica −782.907,45: porez i mesečna akontacija su 0." on every tab. When a save starts or ends a loss, the tab reloads (cells become locked or editable again).

### Test results
- Backend suite on a scratch copy of `edits.db`: 68 checks passed (new: FRIGOLAKTA loss with its base; tax 0 read-only and advance 0; tax edit 409; loss also in Uporedo and Preliminarni; no loss without a negative base; positive base: typed tax 150 → advance 12,50; negative base: loss, tax and advance 0; positive again: the typed tax is back). An older test (company 2 with Dobici od prodaje 1.234,50 → base −1.234,50) now correctly expects the tax to be locked.
- `tsc` and build pass. **Not checked in the browser:** the backend reload logged the browser out.

### Addendum: monthly advance = tax / months in business (2026-11-12)
- Rule from the user: akontacija = porez / broj meseci poslovanja firme (for now 12). The months are therefore the **company's own** value, no longer a constant shared by all companies (Session 25 had made D1 = 12 shared).
- D1 of Poreski bilans (the "12" in the first head row; the formulas already divide by it: PB C88 = C87/D1, Uporedo C20 = C15/PB!D1, Preliminarni C21 = C16/PB!D1) is now `months_cell` in the spec, edit kind `months`: saved per company (company identity, like amounts), default 12 for every company (the file's value), a whole number 1–12 (422 otherwise; empty = back to 12).
- Not changed: Uporedo D20 (previous year) = D15/12 as in Excel (that year's months in business are not known).
- Real `edits.db` had no edit of D1, so nothing to migrate.
- Backend suite 75 checks passed (new: default 12 for every company; months 6 for one company → advance 150/6 = 25 in all three tabs; other companies and FRIGOLAKTA keep 12; 0, 13, 6.5, text → 422; 12 again = no edit). `tsc` passes; not checked in the browser (logged out).
- **Label and fixed value (user's follow-up):** the label "Meseci poslovanja" is written in the empty head cell left of the number (C1, `months_label`; read-only, right-aligned like the column), so the row reads "PB 1 2025 | Meseci poslovanja | 12 | …". For now the months are **fixed at 12** (read-only for every company, 409 on save): `MONTHS_EDITABLE = False` in `app/pb1.py`. The per-company months (edit kind `months`, 1–12) stay in the code for the planned automatic calculation; switching the flag turns them on. Backend suite 73 checks passed (label, 12 read-only, 409, advance = tax / 12). Not checked in the browser (logged out).

---

## 2026-11-12: Session 28: PB-1 company actions: save, download PDF, print PDF

Requested by the user: buttons for the whole company form (all three tabs), above the tabs: save all changes, download the PDF, print the PDF, each in a fitting color; and one more save before switching tabs.

### Completed
- **Buttons** (`Pb1CompanyActions`, above the tabs): "Sačuvaj izmene" (green `success`, Save icon), "Preuzmi PDF" (`chart-2`, Download), "Štampaj PDF" (`chart-3`, Printer). Tinted outline buttons; a spinner while working; "Sve izmene su sačuvane." or an error alert.
  - Sačuvaj izmene: sends every unsaved change now and waits (`flush()` in the autosave queue: resolves true when the queue is empty, false when changes stay unsaved, e.g. offline).
  - Preuzmi PDF: saves first, then downloads `PB-1 <year> <company>.pdf`.
  - Štampaj PDF: saves first, then loads the same PDF (inline) in a hidden frame and opens the browser's print dialog (print, or save as PDF there).
- **Save before leaving:** switching tabs and the Back button first `flush()` the queue, then navigate.
- **PDF** (`app/pb1_pdf.py`, endpoint `GET /api/reporting-years/{year}/companies/{row}/pb1-pdf[?inline=true]`, login required): built by the backend from the same tables the API returns (`build_pb1_table` for each tab), so it matches the page: values with edits and formulas, amounts with two decimals (Serbian separators, red negatives), the "Gubitak!" notice, the head table with its Excel fill colors above its own columns, grey section rows, line-number spans, the summary table, and the comments as a last column "Komentar" in Poreski bilans. A4 landscape, one tab per page (Poreski bilans spans 5 pages for 2025), header row repeated on each page.
- **New dependency:** `reportlab>=5.1,<5.2` (5.1.0, released 2026-10-22) in `requirements.txt` and the venv. Font: a system TrueType font for č/ć/đ (Arial on Windows, DejaVu / Liberation on Linux; `PDF_FONT` / `PDF_FONT_BOLD` override, documented in `.env.example`).

### Test results
- PDFs for FRIGOLAKTA and 1. OKTOBAR generated on a scratch copy of `edits.db` and checked as images (rendered with pypdfium2 in a separate scratch venv, not a project dependency): headers, colors, values, loss notice (FRIGOLAKTA only), comments, the two side-by-side tables of Preliminarni rezultat. Fixed while checking: the `#` column was too narrow for two digits; section headings spanning from a line-number column were grey.
- Backend suite 73 checks passed; the PDF endpoint returns 401 without a login. `tsc` and build pass.
- **Not checked in the browser:** the backend reload logged the browser out (buttons, download, print dialog, save-before-tab-switch to be tried by the user).

---

## 2026-11-12: Planned: company registry across years and the 2026 year (design agreed, not built)

Agreed with the user:
- A **company registry** across years: the same company identity in 2025 and 2026 (`company` / `company_year`).
- A new sidebar section **"Migracija"** (not an option in the Reporting year dropdown): choose source and target year (2025 → 2026), a dialog lists all registry companies (search, select all / none, a checkbox each), "Konstruiši 2026" creates the year. Companies can be added / removed later from the same dialog (a removed company keeps its 2026 data if it comes back).
- Carried over: company details (NAZIV, PIB, REFERENT, office); the 2026 status columns start at 0; formulas as before.
- After construction, 2026 appears in the Reporting year dropdown (Home, Company Registry) like a year from a workbook.
- Later: PB-1 for 2026 (no `2026 PB-1.xls`).
- **Order:** this is built in PostgreSQL. Next step: the user installs PostgreSQL 18, creates the database and writes `DATABASE_URL` in `backend/.env`; then `alembic upgrade head`, `app.gfi_import 2025 --dry-run` and the import (SQLite edits carried over), then the registry and the Migracija page.
- Refined by the user: the Migracija page does not ask for years; it offers the **next year** directly (latest year + 1, built from the latest year): "Sledeća godina: 2026 (iz 2025)" with "Konstruiši 2026" and the company dialog. After 2026 exists it offers 2027 from 2026; the companies of an existing year are changed through the same dialog.

---

## 2026-11-12: Session 29: PostgreSQL active; company registry and Migracija (constructing the next year)

### PostgreSQL
- The user installed PostgreSQL 18 (18.6), created `income_tax_reporting` and set `DATABASE_URL` in `backend/.env`.
- `alembic upgrade head` (0001–0005), `alembic check` clean; `app.gfi_import 2025 --dry-run`, then the import: 165 companies, 165 company years, 13 referents, 8 offices, 1,980 snapshot cells, PB-1 link (FRIGOLAKTA, row 119) carried over, verification of all 165 rows × 12 columns passed, 9 import issues (PIB). SQLite had 0 GFI edits, so nothing was carried. The running backend now serves GFI data from PostgreSQL. PB-1 edits, comments and links stay in SQLite `edits.db` until the PB-1 migration (unchanged plan).

### Migracija (as agreed with the user)
- **Schema** (migration `0006`, round trip tested): `source_file.origin` ('workbook' | 'constructed', CHECK), `based_on_year`, `sha256` / `file_mtime` nullable (constructed years have no file); `company_year.active` (a deselected company of a constructed year is hidden, not deleted). Downgrade fails while a constructed year exists (no silent data loss).
- **Service** (`app/migration.py`, endpoints under `/api/migration`, PostgreSQL only, 409 otherwise):
  - `migration_status`: years (origin, source, companies shown), `next_year` = latest + 1, built from the latest year.
  - `registry(year)`: every company of the database with its details from its most recent year before `year`, its years, and whether it is in `year` (for the next year: proposed = the companies of the source year).
  - `construct_year(year, company_ids)`: only the next year; new `source_file` ("2026 (iz 2025)"), the source year's columns (headers, fields) copied; per selected company a `company_year` with the same `company` identity and Excel row as in the source year, **only NAZIV, PIB, REFERENT and the office carried over (current values, edits included)**, kom / Preliminarni / GFI uradjen / PB-1, PB-2 / Predat = **0**; snapshot cells (the year's "original" values: the carried details and the zeros, the source row's number formats; formula columns flagged) so later changes show as edits and Home can edit the zeros like numbers from Excel. GFI ZA RAD / PB-1,PB-2 za rad computed as always.
  - `set_year_companies(year, company_ids)`: constructed years only; new companies added like at construction, deselected ones hidden (`active = false`), reselected ones shown again with their values.
  - `load_table` and cell saves only use active company years (a hidden company's cell → 404).
- **Frontend:** sidebar group "Administracija" → **Migracija** (`/migration`): "Sledeća godina: 2026 — Pravi se iz 2025" with "Konstruiši 2026…"; a list of years (workbook / "konstruisana iz …", companies shown) with "Izmeni firme…" for constructed years and "Otvori" (selects the year, goes to Home). `CompanySelectDialog` (shadcn `dialog` + `checkbox`, added with the CLI; the `cn` import problem fixed again, stray `cn` package removed): registry with search, "Izaberi sve" / "Poništi sve" (on the shown list), "Izabrano X od Y", a checkbox per company with PIB · referent · office · years. After a change the Reporting year list reloads (`reloadYears` in `ReportingYearProvider`), so 2026 appears in the selector.

### Test results
- Scratch PostgreSQL database `income_tax_reporting_scratch` (schema + the same 2025 import; dropped afterwards; the real database was only migrated to 0006): 27 checks passed: status and next year; registry proposes 165; constructing 2026 with 160 companies; again 409; 2026 in the year list, constructed from 2025, next 2027; the 2026 table has the same columns and 160 rows; a 2025 rename and referent change are carried, PIB and office too; statuses 0, editable, not edited; formulas 0; no edits at start; excluded companies absent; a 2026 edit leaves 2025 unchanged and the formula follows; hide 2 + add 1; hiding a company removes it from the table (its cells 404) and restoring it brings back its 2026 value; registry marks the shown ones; changing a workbook year 409; empty selection 422; a year that is not next 409; 2025 still 165.
- Browser (logged in): Migracija page shows next year 2026 from 2025 and the 2025 row; the dialog lists 165 companies, all proposed; closed with "Otkaži" (nothing constructed). `tsc`, build, `npm audit --omit=dev` 0 vulnerabilities.
- Real database after the session: only 2025 (workbook), 165 company years, 0 changes: **2026 is to be constructed by the user** on the Migracija page.

### Open / next tasks
- User: construct 2026 on the Migracija page; then the planned review of the whole database content together.
- PB-1 for 2026 (no `2026 PB-1.xls`): the PB-1 buttons on Home lead to "No PB-1 template for reporting year 2026".
- Note for the review: PIB is stored on `company` (shared by all years): a PIB corrected in one year is the PIB in every year.

---

## 2026-11-12: Session 30: Database review before constructing 2026

Requested by the user before constructing 2026: check the transfer, editing, leftovers, PB-1 for every company, and the whole. Agreed: the SQLite storage stays in the background (fallback; PB-1 edits / comments still live there); PostgreSQL is the main database.

### Checks and results
1. **Transfer, Home, Company Registry:** the app reads GFI data from PostgreSQL. The API output from the database equals the Excel output for all 165 companies, cell by cell (0 differences, same columns and statistics 13 / 131 / 22, kom 153); the workbook's SHA-256 equals the imported one. Browser: Home 165 companies (2025 GFI TOKK 1.xlsx, statistics 13 / 131 / 22), Company Registry 165 rows (#118 FRIGOLAKTA | 101202434 | Keti | LJILJA); no unsaved changes waiting in the browser.
2. **Editing and autosave (end to end, real database):** Home: FRIGOLAKTA Preliminarni 0 → 1 ("All changes saved", statistic 14, saved in `company_year`, `change_log` entry), still 1 with "Changed. Excel value: 0" after a reload, back to 0 (no edit marker, statistic 13). Company Registry: REFERENT Keti → "Keti TEST" → Keti, saved both times.
   - **Found and fixed:** changing a referent / office to a new name left that name in the lookup table after changing back ("Keti TEST", unused). `set_text` now removes a referent / office no company uses any more (`_drop_if_unused`); tested on a scratch database (new name and back, office, moving to another name and back: lookup counts unchanged).
   - The test artifacts were removed from the real database: the unused referent "Keti TEST", the 4 `change_log` rows of the test, and row 119's `updated_at` / `updated_by` set back to the import state (like all other rows).
3. **Leftovers:** PostgreSQL: only the 165 companies of the list (165 `company`, 165 `company_year`, 1,980 snapshot cells = 165 × 12, 13 referents, 8 offices, 9 import issues, 1 PB-1 link; no orphans, no unused lookups, no cells outside the company rows). SQLite `edits.db`: 0 GFI edits; the **4 empty PB-1 records** (FRIGOLAKTA, Uporedo E14, Preliminarni C35 / C37 / C42, made by the click bug of 2026-11-11, no values) were deleted after a backup (`backend/data/edits.db.bak-20261112-cleanup`). Kept: 19 default comments (settings) and the SQLite PB-1 link (the same as in PostgreSQL: FRIGOLAKTA, row 119).
4. **PB-1 for every company:** PB-1 is not stored per company; every company's form is built from `2025 PB-1.xls` plus its own amounts / comments. Built for all 165 companies × 3 tabs from the database: 0 errors, the same shape for all (Poreski bilans 3 head + 80 + 4 summary rows, Uporedo 20, Preliminarni 33), file values and the loss banner only for FRIGOLAKTA (row 119), every head row shows its own company name, 0 edited cells, 0 entered amounts; the PDF builds. No PB-1 leftovers.
5. **Whole:** `alembic check` clean (0006); integrity queries all 0 (orphans, dangling lookups, duplicate rows, names company vs company year, rows without 12 cells, inactive rows, constructed years, `change_log`); database output == Excel output; Excel files unchanged (2026-10-29); no errors in today's log; Migracija ready: next year 2026 from 2025, registry 165 companies, all proposed. Scratch database dropped (only `income_tax_reporting` and `postgres` remain).

### Open / next tasks
- User: construct 2026 on the Migracija page.
- The backup `backend/data/edits.db.bak-20261112-cleanup` can be deleted once the user agrees.
- Backup `backend/data/edits.db.bak-20261112-cleanup` deleted (user's approval).
- Checked on a scratch database (dropped afterwards; the real database still has only 2025): after constructing 2026 (162 of 165 companies), Migracija offers **2027 from 2026**; its registry lists all 165 companies: the 162 of 2026 proposed, the 3 only in 2025 shown unchecked and selectable (their details from 2025); constructing 2027 with all 165 works, then 2028 is offered.

---

## 2026-11-12: Session 31: 2026 constructed; PB-1 forms of constructed years

### Review after the user constructed 2026
- `source_file` 2026: constructed from 2025 ("2026 (iz 2025)", by nikola); all **165** companies (all active), the same `company` identity and Excel row as in 2025; `gfi_column` identical to 2025; 1,980 snapshot cells; NAZIV / referent / office equal to 2025, all statuses 0; `change_log` empty; no unused lookups; 2025 untouched. App output for 2026: 165 rows, details equal 2025, statuses and formulas 0, statistics 0, no edits.

### PB-1 for constructed years (user's requirements)
- Every company of a constructed year gets the **same three PB-1 tabs**, with everything set up for them (head rows and fills, summary table, comments panel, formulas, tax loss, months, PDF), all amounts 0. Created **by the migration step**, not as a hard-coded fallback: `ensure_pb1_form` (in `construct_year`) records a constructed `pb1` `source_file` ("2026 PB-1 (iz 2025)", `based_on_year`).
- `pb1_template(year)` (app/pb1.py): the year's own `<year> PB-1.xls`, or for a constructed 'pb1' source the form of the year it was built from (followed back to a workbook: 2027 → 2026 → 2025). A form from another year's workbook has no file values for anyone (FRIGOLAKTA's 2025 amounts are not in 2026) and its read-only texts have their years moved on (`shift_years`: "PB 1 2026", "Uporedo 2026 i 2025", "Porez na dobit za 2026", "Preliminarni rezultati 2026. godine"; company names are never changed). Edits, comments and settings of 2026 are kept apart from 2025 (keyed by year).
- **As in the 2025 view in the browser, not only the workbook** (user's note): the form-level settings of the source year are taken over at construction (`copy_pb1_form_settings` in `edits_store`): the shared template edits (konto, comments changed for every company) and the default comments (settings, source "year 2025"). Company amounts and company comments are not carried over.
- Migracija page: each year shows its PB-1 form ("PB-1: 2025 PB-1.xls" / "2026 PB-1 (iz 2025)"); the description mentions the PB-1 form.
- The existing 2026 got its PB-1 form by running the same step once (`ensure_pb1_form(2026, 2025)`): 19 default comments taken over, 0 template edits (2025 has none).

### Test results
- Scratch database: PB-1 migration suite 19 checks passed: the status lists the PB-1 forms; 2026 PB-1 for all 165 × 3 tabs, same structure as 2025, all amounts 0; FRIGOLAKTA 2026 without file values or loss, 2025 unchanged; years moved on in tab titles, headers and texts; head (name, months, label, fills); 2025 settings taken over (a konto edit and a changed default comment), a 2025 company comment not; formulas; 2026 edits and comments apart from 2025; the loss rule in 2026; PDF; 2027 via 2026 ("PB 1 2027", "Uporedo 2027 i 2026"). The **2026 view equals the 2025 view cell by cell for all 165 × 3 tabs** (flags, formats, fills, shading, texts with years moved on), except the differences that come from 2025's values (FRIGOLAKTA's tax locked by its 2025 loss). Migration suite 27 and PB-1 suite 73 checks passed.
- Real database (read-only comparison): 2026 PB-1 for all 165 × 3 tabs, 0 differences to the 2025 view, 0 non-zero amounts; PDF 200. Browser: FRIGOLAKTA 2026 — tabs "Poreski bilans | Uporedo 2026 i 2025 | Preliminarni rezultat", head "PB 1 2026 | Meseci poslovanja | 12 | 0,00 | 0,00", 80 rows, comments panel, the three company buttons, no loss banner.

---

## 2026-11-13: Session 32: Everything in PostgreSQL, no more contact with the Excel files

User's rule: from the introduction of PostgreSQL, everything is stored in it and the app no longer touches the Excel files. Before this session PostgreSQL held only the GFI data; the PB-1 form was read from `2025 PB-1.xls` on every request, PB-1 edits / company values / default comments were in SQLite `edits.db`, the user was hard-coded and sessions were in memory.

### Completed
- **Schema** (migration `0007`, `alembic check` clean; downgrade refuses while any of the new tables holds data):
  - PB-1 workbook snapshot under a `source_file` of kind 'pb1' (origin 'workbook'): `pb1_sheet` (tab, sheet name, order, used range), `pb1_sheet_column` (Excel widths), `pb1_source_cell` (every cell with a value or a format: kind empty/text/number/bool/error, value, number format, bold, fill; CHECK: one value matching the kind).
  - `pb1_template_edit` (year, tab, row, col: shared by every company), `pb1_company_edit` (company_year, tab, row, col: amounts, comments, months; FK RESTRICT), `pb1_comment_default` (year, tab, row; source "workbook" / "year <y>"). Each edit keeps the value shown before the first edit (original_*), as in SQLite.
  - `app_user` (username, password hash, active; the user `nikola` carried over with the same hash), `user_session` (only the SHA-256 of the cookie token).
- **`app/pb1_workbook.py`:** the reader works on `SheetCells` (cells, used range, widths) instead of xlrd objects, so the same code builds the form from the file or from the database (`build_pb1_workbook`). Checked: the refactored reader gives exactly the old result (repr equal).
- **`app/pb1_store.py` (new):** `PostgresPb1Store` (form from the snapshot, cached per source_file; constructed years follow `based_on_year` back to an imported form; edits, company values and defaults in the new tables) and `ExcelPb1Store` (file + SQLite, the fallback without a database). `app/pb1.py` uses only the store; `app/migration.py` builds a constructed year's PB-1 form from the database only (`form_source`, `copy_form_settings`).
- **`app/pb1_import.py` (new):** `python -m app.pb1_import <year> [--dry-run] [--replace]`. Stores the snapshot, checks form from database == form from file, carries over all SQLite PB-1 data of that workbook for every year using the form (2025, 2026, 2027), completes the year's default comments from the workbook, compares the PB-1 link, then builds **every company's tables in every year and tab twice** (file + SQLite vs. database) and commits only if all are equal. `--replace` refuses while PB-1 values are stored; `gfi_import --replace` now also refuses while PB-1 values of that year's companies exist.
- **`app/users.py` / `app/auth.py`:** users and sessions from PostgreSQL (sessions survive a backend restart; logout deletes the session); built-in user + memory only without a database.
- `computed_cells` cache keyed by the loaded form object instead of the file name.
- Docs: README (Data files, Database steps 6–7, users), CLAUDE.md (layout, commands, data rules: PostgreSQL is the only data store), `.env.example`, `edits_store` docstring, startup log line.

### Real database (done in this session)
- `alembic upgrade head` (0006 → 0007), `pb1_import 2025 --dry-run`, then the import: 3 sheets, 41 column widths, 1,371 cells; carried over 0 template edits, 1 company value (2027, 1. OKTOBAR, Poreski bilans C33 = 1.000), 57 default comments (19 each for 2025, 2026, 2027); PB-1 link the same in SQLite and PostgreSQL; 993 tables verified equal (165 + 165 + 1 companies × 3 tabs).
- SQLite `edits.db` was only read (unchanged; it stays as a backup and is no longer used).

### Test results
- **Baseline before any change:** every PB-1 table (993) dumped from the original code. After the import, the app reading the real database with `GFI_DATA_DIR` pointed to an **empty folder** produced the same 993 tables: **0 differences**.
- Scratch copy of the database (`pg_dump` → `income_tax_reporting_scratch`, dropped afterwards), the backend run by uvicorn with an empty data folder: 37 checks passed: login from `app_user`, wrong password 401, session stored only as SHA-256, years / GFI 2025 from the database, PB-1 all tabs for FRIGOLAKTA with values, loss banner, head rows and fills, 2026 form, PDF; an amount saved / read / not seen by another company / reverted (row removed); a template konto edit seen by every company and reverted; a company rate 7% with the default 5% for others; GFI `--replace` refused while PB-1 values exist; Migracija status from the database, constructing 2028 with 19 default comments and a working PB-1 form; the session survives a backend restart, logout removes it; `edits.db` unchanged; the data folder stayed empty. Also: `pb1_import --replace` refused, downgrade refused, the Excel + SQLite fallback still equal to the baseline (9 of 9 tables, on a copy of `edits.db`).

### Changes
- With `DATABASE_URL` set the app reads no Excel file and no SQLite file. Only the imports read them.
- Logged-in browser sessions from before this change were in memory; everyone has to log in once again.

### Open / next tasks
- User: log in again and check Home, Company Registry and PB-1 (FRIGOLAKTA) in the browser.
- 2027 exists with 1 company (1. OKTOBAR, made 2026-11-12 17:41 by nikola) and one PB-1 value; the user hasn't said yet whether it was a test. A constructed year can't be deleted in the app.
- Still in code, not data: the PB-1 formulas (`pb1_formulas.FORMULAS`, extracted from the 2025 workbook), the form layout rules (`PB1_TABS`) and text corrections (`pb1_texts`).
- Possible later: a change history for PB-1 edits (GFI has `change_log`), session expiry, user management.

---

## 2026-11-13: Session 33: Excel / SQLite mode removed; the app never touches the Excel files

User's decision: the two Excel files stay in the folder, but the app must have no contact with them (only an explicit, user-requested import reads them); deleting them must not affect the app. The fallback mode (no `DATABASE_URL` → Excel + SQLite) is removed, so the separation is guaranteed by the code, not by a setting.

### Completed
- Removed: `ExcelGfiStore`, `ExcelPb1Store`, `app/edits_store.py` (SQLite), the built-in user and in-memory sessions, the GFI / PB-1 store protocols and every `database_enabled()` branch in the app. `GfiStore` and `Pb1Store` are the PostgreSQL classes (formerly `PostgresGfiStore` / `PostgresPb1Store`).
- **Without `DATABASE_URL` the backend refuses to start** (CRITICAL "DATABASE_URL is not set …; not starting").
- Excel reading moved to import-only modules: `app/gfi_workbook.py` (openpyxl; also the data folder lookup, moved from `reporting_years.py`) and the new `app/pb1_file.py` (xlrd). The table types are in the new `app/gfi_table.py`; `app/pb1_workbook.py` builds the form from `SheetCells` without any Excel library. `reporting_years.py` is only the API.
- Imports: `gfi_import` and `pb1_import` no longer read SQLite (its data was carried over in sessions 29 and 32). `pb1_import` verifies every company's tables with the form from the file vs. from the database (same stored edits); the read caches (`load_source_table`, `load_pb1_workbook`) are gone.
- `backend/data/edits.db` is left untouched on disk as a backup; nothing reads or writes it. Docs: README, CLAUDE.md, `.env.example` (`DATABASE_PATH` removed).

### Test results
- Loading the app (`app.main`) loads **no** `openpyxl`, `xlrd` or `sqlite3`; only the import commands load the Excel libraries.
- Real database, data folder pointed to an empty folder: all 993 PB-1 tables equal to the baseline of the original code (0 differences).
- Scratch copy of the database, backend run by uvicorn with an empty data folder and no SQLite file: 43 checks passed (login and sessions, Home and Registry edits incl. a number and a referent, PB-1 all tabs, PDF, amount / template / comment edits, Migracija constructing 2028 with its PB-1 form, session after restart, logout; no SQLite file created; folder stayed empty). `pb1_import --replace` refused (PB-1 values stored); `gfi_import 2025 --replace --dry-run` passed its verification against the workbook.
- Backend started without `DATABASE_URL`: refused (exit code 3).
- Import from zero into an empty database: `alembic upgrade head`, `gfi_import 2025` (verification passed), `pb1_import 2025` (19 default comments, 495 tables verified): the 2025 tables equal the baseline (0 differences of 495).

### Open / next tasks
- User: log in again and check the app in the browser.
- 2027 with 1 company (1. OKTOBAR) and one PB-1 value: keep or remove (user to decide).

---

## 2026-11-13: Session 34: Old SQLite database deleted; PostgreSQL is the only store

User's request: remove the old database completely, after checking that nothing is lost, so that the only way for the system to remember anything is PostgreSQL. This closes the database setup.

### Completed
- **Audit before deleting** (read-only): the old store was one file, `backend/data/edits.db` (no other SQLite files or backups in the project). Its 4 tables held 59 rows: `cell_edits` 0, `pb1_links` 1 (2025 PB-1 → FRIGOLAKTA, row 119), `pb1_edits` 1 (2027, 1. OKTOBAR, Poreski bilans C33 = 1000), `pb1_comment_defaults` 57 (19 each for 2025, 2026, 2027); no views or triggers. Every row was found in PostgreSQL with the same value, original value, user and time (0 problems).
- **Deleted:** `backend/data/edits.db` (SHA-256 84cf5171…ac4f2) and the empty `backend/data/` folder; `backend/data/` removed from `.gitignore`.
- **Only PostgreSQL accepted:** `app/db.py` refuses a `DATABASE_URL` that is not PostgreSQL (the SQLite test branch is gone); `BigId` in `app/models.py` is a plain `BigInteger` (the old migrations keep their historical SQLite variant; `alembic check` clean). The app loads no `sqlite3`.
- Docs: README, CLAUDE.md (anything to remember: a model in `app/models.py` + an Alembic migration, nothing else).

### Test results
- `DATABASE_URL=sqlite:///…` → "DATABASE_URL must be a PostgreSQL database, not sqlite" (no file created).
- After the deletion, the real database with the data folder pointed to an empty folder: all 993 PB-1 tables equal to the baseline of the original code (0 differences); the running backend healthy, no errors in the log.

### Open / next tasks
- User: log in again and check the app in the browser.
- 2027 with 1 company (1. OKTOBAR) and one PB-1 value: keep or remove (user to decide).

---

## 2026-11-13: Session 35: Deleting the latest constructed year (Migracija)

Requested by the user: a red button that deletes a year constructed on the Migracija page completely, after a confirmation ("Da li stvarno želite da obrišete …?"); only on the latest year, because only that one makes sense to delete (it may be the wrong one).

### Completed
- **Backend** (`app/migration.py`): `delete_year` + `DELETE /api/migration/years/{year}`. Allowed only for the latest year and only if it was constructed (409 otherwise: "Only the latest year …", "… comes from a workbook …"; 404 unknown year; 409 if another year is built from it). Removes, in one transaction: the year's PB-1 company values, template edits and default comments, the PB-1 link, its source files (cascade: columns, snapshot cells, company years, import issues; also a PB-1 form), the reporting year; then companies / referents / offices no year uses any more. `change_log` is kept (project rule: history is always kept); its rows of that year keep year/row/values with `company_year_id` NULL. Logged as WARNING with the counts. `YearInfo.deletable` marks the one deletable year.
- **Frontend** (`MigrationPage`): a red `destructive` "Obriši…" button (Trash2) only on the deletable year's row; it opens an `AlertDialog` (added with the shadcn CLI; its `cn` import fixed again and the stray `cn` package uninstalled; the CLI's question to overwrite `button.tsx` answered no): "Da li stvarno želite da obrišete <year>?", what is deleted (companies with all values, PB-1 form with all entered amounts and comments), "cannot be undone", "edit history is kept"; buttons "Otkaži" and the red "Obriši <year>" with a spinner; errors shown in the dialog. Afterwards a message with the counts, the year list on the page and the Reporting year selector reload (a selected deleted year falls back to the newest).
- An unsaved autosave change for a deleted year is rejected (404) and dropped with the usual message.

### Test results
- Scratch copy of the real database, backend run by uvicorn: 22 checks passed: only 2027 deletable; 2026 / 2025 / unknown refused (409 / 409 / 404); 2027 deleted (1 company, 20 PB-1 values: 1 company value + 19 default comments); nothing of 2027 left, no orphan cells; its 2 `change_log` rows kept; exactly 1 company year and 12 cells removed; companies / referents / offices unchanged; 2025 and 2026 unchanged (Home + PB-1 tables identical); years 2026, 2025 with next 2027; selector without 2027; then 2026 deletable; 2027 constructed again (165) with a working PB-1 form and deleted again; 2026 deleted; 2025 (workbook) not deletable and refused, intact. Scratch dropped.
- `tsc` passes. Not checked in the browser (no login in this session).
- The real database is unchanged: 2027 is still there; the user decides whether to delete it with the new button.

### Open / next tasks
- User: try the button in the browser (on 2027 if it should go).

### Addendum: deletion leaves nothing and changes nothing else (2026-11-13)
User's requirement: the deletion must be consistent: nothing of the year left behind, nothing else disturbed.
- **History:** the year's `change_log` rows are deleted too (before: kept, which left rows behind). The dialog says so ("… i istorija izmena te godine. Ostale godine ostaju nepromenjene.").
- **Shared company details:** NAZIV and PIB are also stored on `company`, shared by all years, so an edit in the deleted year had changed them for every year. `_undo_shared_details` restores them from `change_log` before deleting: the last change made in another year, else the value before the first change (later edits in other years are kept).
- **Bug found by the test and fixed:** `copy_form_settings` (session 32) lost the rate defaults (5%, 5%, 0,1%, 0,5%) when constructing a year: their `Decimal` was not taken as a number, so they were stored empty. Fixed (`_joined`, `to_decimal` accepts `Decimal`). The real database was not affected (2026 / 2027 got their defaults from the SQLite carry-over; all rates checked). Migration `0008`: CHECK `pb1_comment_default` has exactly one value (number or text); applied to the real database, `alembic check` clean.
- **Tests (scratch copy of the real database, uvicorn), every row of every table compared:**
  - A, the real deletion of 2027: only 2027's rows disappear (change_log 2, company_year 1, gfi_column 12, pb1_comment_default 19, pb1_company_edit 1, reporting_year 1, source_cell 12, source_file 2); nothing else added or modified.
  - B, round trip: construct 2027 (165), defaults equal 2026 incl. rates; edits of every kind (numbers, new referent, new office, two renames, PIB, PB-1 amount, template konto, company rate, Uporedo amount, 2 companies hidden / 1 back), delete: **the whole database is identical to the state before construction** (0 differing rows in every table).
  - C: a PIB edit in 2027, then in 2026; deleting 2027 keeps the 2026 edit.
  - 35 checks passed; the delete suite (22, now expecting the history removed) and the general suite (42) pass. `tsc` passes.

---

## 2026-11-13: Session 36: Constructed years behave exactly like their source year

The user noticed that 2026 (constructed 2026-11-12) didn't keep some agreed behavior, and set the rule: a construction follows every established rule, so nothing in the new year behaves differently; things added later must be carried by the next construction as they are in the current state (they apply to imported and constructed years alike, and each year is the base for the next). Saved in memory and CLAUDE.md.

### Found (2025 vs the 2026 constructed with the old code, cell by cell through the API)
- 44 status cells empty in 2025 (Preliminarni 8, GFI uradjen 8, PB-1, PB-2 14, Predat 14) were 0 in 2026: Home could edit them (Home edits only cells holding a number) and colored them red.
- 24 PIBs stored as numbers in 2025 were text in 2026 (different alignment in the Registry); 2 blank (" ") office cells were empty instead.
- The `editable` / `formula` / `text` flags and formats were the same.

### Completed
- `_copy_company` (app/migration.py) builds a company's row as a copy of its source row: every snapshot cell is the source year's original cell (kind, value, format, formula flag); then only the agreed changes: status and formula columns holding a number → 0 (empty / text stay as they are, `company_year` status None for them); company details = current values, the source cell copied as it is when unchanged (PIB as number stays a number; a changed digits-only PIB that was a number stays a number); unmapped columns copied.
- **Table policies:** `YEAR_TABLES` / `GLOBAL_TABLES` in `app/migration.py` say for every table what construction and deletion do with it; `check_table_policies()` runs at backend startup and refuses to start when a table has no policy (or a listed one doesn't exist), so a table added later can't be missed by the Migracija.
- CLAUDE.md (Migracija rules), memory `migration-preserves-behavior`.

### Test results (scratch copies of the real database, uvicorn)
- Old 2026 deleted and constructed again: **2025 vs new 2026 identical in every cell** except the 1,111 status numbers set to 0 (same columns, rows, flags, formats, value kinds; the same 221 empty cells; the same 781 cells editable on Home); 2027 built from the new 2026 identical to 2026 the same way; PB-1 form of the new 2026 as before.
- Round trip construct → edits of every kind → delete: database identical (B), later 2026 PIB edit kept (C): 27 checks passed; general suite 42 passed; an unclassified table is refused by `check_table_policies`.

### Open / next tasks
- The real 2026 was constructed with the old code (the differences above). It holds no user data (no edits, no PB-1 values, no history): to be deleted and constructed again with the new code, after the user's OK.

### Addendum: check before the user constructs 2026 again (2026-11-13)
- The user deleted 2026 (19:03), constructed it with the new code (19:03:31) and deleted it again (19:04). Real database now: only 2025 (165 companies, 1,980 cells, 13 referents, 8 offices, PB-1 snapshot 1,371 cells, link FRIGOLAKTA, 19 default comments with the rates), nothing of any other year, no orphans. The running backend has the new construction code (loaded 18:57:54).
- Rehearsal on a scratch copy of exactly this state, through the API as the browser does it: Migracija offers 2026 from 2025; the dialog lists 165 companies, all proposed; 2026 constructed; 2025 vs 2026 identical in every cell except the 1,111 status numbers → 0; the same 781 cells editable on Home; no cell marked edited; status shows the constructed PB-1 form; the PB-1 tables of all 165 companies × 3 tabs equal this morning's 2026 forms; default comments equal 2025 (rates included); deleting it leaves the database identical to before. 14 checks passed.
- Test harness note: the scratch test servers (port 8011) are now stopped with their whole process tree (`taskkill /T`); leftovers from earlier runs were stopped (only processes started by these tests, never the app on port 8000).
- **The user constructed 2026 (19:15:46, nikola, 165 companies). Real database checked read-only, with the data folder pointed to an empty folder: 19 checks passed**: same columns and rows as 2025; every cell behaves like 2025, only the 1,111 status numbers are 0; the same 781 cells editable on Home and the same 221 empty cells; no cell edited, statistics 0; Migracija: 2025 + 2026 (constructed from 2025, PB-1 form "2026 PB-1 (iz 2025)", the deletable one), next 2027; each company keeps its identity and row; NAZIV / REFERENT / office carried; referents 13, offices 8; 1,980 cells, 12 columns; no edits, PB-1 values or history; 19 default comments equal 2025 incl. rates; one PB-1 link (2025 FRIGOLAKTA); no orphans; PB-1 of all companies for 2025 and 2026 (990 tables) equal to this morning's.

---

## 2026-11-13: Session 37: Pointing-hand cursor on everything clickable

User's request, kept as a permanent rule (CLAUDE.md design guidelines, memory `ui-pointer-cursor`): when the mouse is over something clickable it shows the pointing hand, as usual on the web, never the default arrow (Tailwind v4 gives buttons the arrow).

### Completed
- `src/index.css`, base layer: `cursor: pointer` for enabled buttons, `[role=button|tab|checkbox|switch|combobox]` (not aria-disabled), `summary`, `label[for]`, enabled `select`, `a[href]`. In the base layer so a component's own cursor class still wins (sidebar rail resize cursors, `cursor-not-allowed` on disabled fields).
- Outside the layers (shadcn sets `cursor-default` on them as a utility): dropdown menu items (plain, checkbox, radio, sub-trigger) and select items, when not disabled. The vendored components are not edited.
- Table cells that open an editor on click (Home / Registry `CompanyTable`, PB-1 `Pb1Table`) and the PB-1 comments: `cursor-pointer` while not editing (Home / Registry had the text cursor before). Read-only cells keep the arrow.

### Test results
- `tsc` and build pass; the built CSS contains the rules. Not checked in the browser (no login in this session): the user checks it.

---

## 2026-11-14: Session 38: UI language rule (passive UI English, messages Serbian)

The sidebar and the app mixed languages ("General / Home / Companies / Company Registry" next to "Administracija / Migracija"; PB-1 buttons and Migracija page in Serbian, save status and errors in English). User's decision, kept as a rule (CLAUDE.md project rule 4, memory `ui-language-rule`): **everything passive in English** (navigation, titles, button / tab / field labels, placeholders, app-made headers, badges, counters, aria labels); **every message addressed to the user in Serbian** (errors, warnings, success / info alerts, confirmation questions and explanations, save status, loading text, empty states, validation, explanatory tooltips, page / card descriptions, backend messages shown in the UI). Data (Excel headers, PB-1 texts, sheet names, company names) is not translated; code, logs and docs stay English.

### Completed
- **Sidebar:** Administration → Migration (was Administracija → Migracija); General / Home / Companies / Company Registry unchanged.
- **English labels:** Migration page (title, "Next year: …", "Construct …", "Years", "constructed from …", "… companies", "PB-1: none", "Edit companies…", "Open", "Delete…", dialog buttons "Cancel" / "Delete …"), company dialog (search placeholder, "Select all", "Clear all", "Selected X of Y · shown Z", "Cancel", titles "Companies for / in …", "Construct …", "Save selection"), PB-1 company actions ("Save changes", "Download PDF", "Print PDF"), comments panel "Comments".
- **Serbian messages:** save status ("Čuvanje…", "Sve izmene su sačuvane", "Sačuvano u …", "N nesačuvanih izmena je zadržano" with Serbian plural forms, "novi pokušaj…"), autosave errors, cell tooltips ("Kliknite za izmenu", "Izmenjeno. Vrednost iz Excela: …", "Formula (samo za čitanje)", "Prazno u Excelu (samo za čitanje)", "Red u Excelu: …", "Kolona …", "Redni broj u listi firmi", "PB-1 · Uporedo (tekuća i prethodna godina)"), validation, load errors, empty state ("Još nema nijedne godine u bazi."), statistics "… je ukupno 0", Login description and errors, session expired, Company Registry description, server-error fallbacks ("Greška na serveru (HTTP …).").
- **Backend:** every `HTTPException` / Migracija / PB-1 error message the UI can show is Serbian (auth, cell edits, company details, Migracija construct / change / delete, PB-1 fields, PDF). Logs stay English.
- Docs: CLAUDE.md (rule 4, labels in the Migracija / PB-1 sections), README.

### Test results
- `tsc` and build pass; general suite on a scratch copy 42 checks passed; sample backend messages checked ("Može se obrisati samo poslednja godina (2026).", "PB-1 polje C86 se računa formulom.", …). Not checked in the browser (no login in this session).

---

## 2026-11-14: Session 39: Approved editability, page by page (locked) — Home

User's decision: which fields can be changed is defined now, once, page by page and field by field; it applies to every view, company and year (so every Migracija carries it on), and is never changed except on the user's explicit request (CLAUDE.md "Approved editability (locked)", memory `editable-fields-locked`).

### Home (approved; only one change)
- Kept as it is: `#`, Naziv (PIB), REFERENT, office read-only; kom … PB-1, PB-2 Predat editable as numbers only in cells holding a number in the year's original; formula columns read-only; Actions open the PB-1 tabs; statistics display only.
- **Changed:** GFI ZA RAD and PB-1,PB-2 za rad are shaded on Home (`bg-muted/60`, new `shadeFormula` prop of `DataCell`, set for the Home variant; applied to cells with `formula`), so they read as computed by formula, not filled in. Status colors (1 green / 0 red) stay. Company Registry unchanged.
- `tsc` and build pass. Not checked in the browser (no login in this session).

### Open / next tasks
- Next pages with the user: Company Registry, PB-1 (three tabs, comments), then the automatic check of the approved definition.

### Edit Company Data (formerly Company Registry), approved 2026-11-14
- **Renamed** so the name says important fields are edited here: sidebar item, page title and address are now "Edit Company Data" / `/edit-company-data` (the old `/company-registry` redirects), page `EditCompanyDataPage` (file renamed with `git mv`), sidebar icon `SquarePen` (was `Building2`); the Serbian description says what is edited here (name, PIB, referent, office only here, plus the status columns incl. empty cells). Code comments, CLAUDE.md, README and memory updated. The internal variant stays `"registry"`.
- **Formula columns not shown** on this page: GFI ZA RAD and PB-1,PB-2 za rad (`FORMULA_HEADERS` in `CompanyTable`); the column widths are shared again by the remaining numeric columns. Home keeps them (shaded).
- **Editability kept as it is and locked** (user: the other fields, also the ones editable on Home, may stay editable here): details as text only here, statuses as numbers incl. empty cells, `#` read-only (CLAUDE.md "Approved editability").
- `tsc` and build pass. Not checked in the browser (no login in this session).

### kom removed; kom = 1 for every company (2026-11-14)
User's decision: the kom column goes (it was hidden on Home and left on Edit Company Data) and may be removed from the database too; so the background formula keeps working, kom is **1 for every company, globally** (not stored per company).
- Before deciding, the user was shown that kom feeds GFI ZA RAD = kom − GFI uradjen and the Home statistics (share of the kom total), and that 2026 had kom 0 for every company.
- **Code:** `KOM = 1` in `app/models.py`; `FORMULA_FIELDS` operands may be constants: GFI ZA RAD = KOM − GFI uradjen; `kom` removed from `NUMERIC_FIELDS`, `HEADER_FIELDS` and `CompanyYear`; statistics base = KOM × number of companies (`TableStats` now only `base_total` + `columns`; the cards read "x % of N companies"); `company_list` drops the workbook's kom column at import. Frontend: no kom column anywhere (Edit Company Data numeric columns start at Preliminarni).
- **Migration 0009** (irreversible, downgrade refuses): removed `company_year.kom`, the kom `gfi_column` rows with their `source_cell` snapshot cells, kom `change_log` rows (none). Applied to the real database; `alembic check` clean. Before it, kom was 0 in 2025 for 12 companies (Excel rows 45 LUKA ORLANDIC, 69 DEYA, 71 PLATE, 78 SEB, 79 MHARMONIJA, 160 EGEA DOO, 161 TPM, 162 Trem DOO, 163 ANĐELA MARINKOVIĆ PR, 164 Sanja Aleksić PR, 165 TERMO SIMAX, 166 DAGOTTA d.o.o.), 1 for the other 153, and 0 for all of 2026.
- **Effects:** GFI ZA RAD of those 12 companies in 2025 is now 1 (they have GFI uradjen 0), so its 2025 total is 34 (was 22); statistics 2025: 13 / 131 / 34 of 165 companies; 2026: GFI ZA RAD 1 for every company (165), as nothing is done yet. Home editable cells 616 per year (the 165 kom cells, hidden on Home, are gone).
- **Tests (scratch copies):** before / after 0009 every other cell unchanged, GFI ZA RAD = 1 − GFI uradjen in every row, statistics base 165 (12 checks); import from zero into an empty database (11 columns, verification passed; PB-1 495 tables); construct 2026 again equals 2025 (formulas computed), 2027 from it (15 checks); construct → edit → delete round trip identical (27); general suite (42). Real database after 0009: PB-1 of all companies for 2025 and 2026 equal to the morning's (990 tables, 0 differences).

### Input rules for company details and statuses (approved 2026-11-14)
- **Rules** (Home and Edit Company Data alike): NAZIV upper case, not empty; PIB digits only, 9 (PIB) or 13 (JMBG) digits, empty allowed; REFERENT and office upper case; Preliminarni, GFI uradjen, PB-1, PB-2, Predat only 0 or 1, empty allowed. The user's addition: invalid input is not accepted — the border turns red and the field goes back to its old value.
- **Backend:** `clean_text` upper-cases NAZIV / REFERENT / office and checks PIB (`PIB_INPUT` = 9 or 13 digits); `check_status_value` refuses anything but 0 / 1 / empty for the status columns (422, Serbian messages).
- **Frontend (`CellEditor` in `CompanyTable`):** `acceptInput` while typing: upper case for NAZIV / REFERENT / office, digits only and at most 13 for PIB, only one 0 / 1 for statuses (a refused character is not typed in: red flash 600 ms); `numeric` keyboard and `maxLength` for PIB and statuses; on Enter / blur an invalid value (empty NAZIV, PIB not 9 / 13 digits) turns the border red with the reason as tooltip, then after 900 ms the field goes back to its old value (read-only meanwhile). Unchanged values are not sent, so opening a field never stores anything.
- Existing data checked: PIBs all 9 / 13 digits or empty; statuses all 0 / 1 / empty; not upper case: 19 company names per year, referents Dragan, Keti, Kristina, office Slavija (left as they are; the user decides).
- Tests: scratch copy, backend via uvicorn: 19 checks passed (upper case for NAZIV / REFERENT / office, empty NAZIV refused, PIB 8 / 10 digits and letters refused, 9 / 13 / empty accepted, statuses 2 / 0.5 / −1 refused, 0 / 1 / empty accepted, formula column still read-only). `tsc` and build pass. The editor's typing behaviour is not checked in the browser (no login in this session).

### Empty values: "-" for text details, 0 for statuses (approved 2026-11-14)
User's rule: an empty PIB / REFERENT / office is shown only as "-" (REFERENT included, user's answer); the status columns (Preliminarni, GFI uradjen, PB-1, PB-2, Predat) can't be empty: without a value they are 0. Chosen for the existing data (user's answer): write 0 into the database, also in the snapshot, so those cells behave as 0 everywhere (editable on Home too).
- **Migration 0010:** every empty status cell → 0 in `company_year` and in `source_cell`; then NOT NULL + CHECK (0 or 1) on the four status columns (downgrade removes the constraints, the zeros stay). Before it: 8 Preliminarni, 8 GFI uradjen, 14 PB-1, PB-2, 14 Predat empty cells in 2025 and in 2026 each. Applied to the real database; `alembic check` clean.
- **Import / construction:** `gfi_import` stores empty status cells as 0 and stops on any other value than 0 / 1 (`_statuses_not_empty`); a construction gives every status cell 0.
- **Edits:** a cleared status is saved as 0 (`status_value` in the backend, `parseStatus` in the editor); "-" entered in PIB / REFERENT / office means empty (`EMPTY_MARK`; NAZIV "-" is a name). Home shows "-" below the name for an empty PIB (9- and 13-digit PIBs shown).
- **Effects:** every status cell is editable on Home now (660 per year); statistics unchanged.
- **Tests (scratch copies):** before / after 0010 only the 44 empty status cells per year became 0, statistics unchanged, every status cell editable on Home, the database refuses NULL and 2 (9 checks); input rules 23 checks (empty status → 0, "-" → empty for REFERENT / PIB); construct equivalence 15; construct → edit → delete round trip 27; general 42 (adjusted: reverting "Keti" now stores "KETI", so the GFI `--replace` is refused because of a changed value); import from zero: no empty status anywhere. Real database: no empty status, statistics 2025 14 / 131 / 34 (the user's own edit of today 20:40, 1. OKTOBAR Preliminarni 0 → 1, is the 14th), PB-1 of all companies unchanged (990 tables).

### Existing company details to upper case (2026-11-14)
User's decision: convert everything to upper case so the data is consistent.
- **Migration 0011** (Python `str.upper()`, independent of the database locale): `company.name`, `company_year.name`, referent and office lookups, and the snapshot texts of the NAZIV / REFERENT / office columns → upper case, so nothing shows as edited. Lookups that became duplicates were merged: referent "Kristina" into "KRISTINA", office "Slavija" into "SLAVIJA"; referent "-" and office "-" (from the workbook, 4 companies each per year) are now empty (shown as "-" anyway). `pb1_link.pb1_company` (the name in the PB-1 file) and `change_log` are unchanged. Downgrade does nothing. Applied to the real database; `alembic check` clean.
- **Import:** `gfi_import` upper-cases NAZIV / REFERENT / office and stores a "-" referent / office as empty (`_details_upper_case`), so a new workbook matches.
- **Real database after it:** 0 values not in upper case; referents BILJA, DRAGAN, JASMINA, JELENA DELEVIC, KARARINA, KATARINA, KETI, KRISTINA, LIKVIDACIJA, LUKA, ОТКAZ (11, was 13); offices ADMIN, CASH, DO 30/06, FER, LJILJA, SLAVIJA (6, was 8); no stored "-"; no cell marked edited; statistics unchanged (2025 13 / 131 / 34: the user's own Preliminarni edit of 20:40 was reverted by the user at 21:05, see change_log).
- **Found, not changed (for the user):** referent "ОТКAZ" mixes Cyrillic О, Т, К with Latin A, Z; "KARARINA" (1 company) next to "KATARINA" (1 company) looks like a typo; two different companies are both named "TERMO SIMAX" (already so in the workbook).
- **Tests (scratch copies):** before / after 0011 only NAZIV (19) / REFERENT (22) / office (5) texts changed per year, all upper case, nothing marked edited, statistics unchanged (10 checks); PB-1: 114 tables differ, only in the company name (19 companies × 3 tabs × 2 years); import from zero: upper case at once, same 11 referents / 6 offices, PB-1 link FRIGOLAKTA; construct equivalence 15, round trip 27, general 42, input rules 23.

### Two referent fixes (2026-11-14)
User's decision: fix the two findings, leave the two "TERMO SIMAX" companies as they are (they are different companies: Excel row 150 without PIB, referent KRISTINA, no office; row 165 PIB 101679655, DRAGAN, SLAVIJA).
- **Migration 0012:** referent "ОТКAZ" (Cyrillic О, Т, К + Latin A, Z) → "OTKAZ" (Latin); "KARARINA" merged into "KATARINA"; also in the snapshot texts, so nothing shows as edited. Applied to the real database (`alembic check` clean): 10 referents, no Cyrillic letters left in names / referents / offices, 0 cells edited.
- Scratch test first: exactly 8 cells per year changed (7 × OTKAZ: rows 44, 48, 50, 53, 54, 116, 142; 1 × KATARINA: row 155), statistics unchanged.
- Note: the workbook itself still has the old spellings; only a re-import of 2025 would bring them back (not planned).

### Compliance audit of the real database and the Home / Edit Company Data data (2026-11-14)
- TERMO SIMAX row 150: left as it is (user); its PIB is empty in the database, which the pages show as "-" (the agreed rule; a "-" entered is stored as empty), so nothing to change.
- Read-only audit, 21 checks passed: NAZIV never empty / "-", all upper case, no stray spaces (495 values); PIB 9 or 13 digits or empty (3 empty, 2 JMBG); referents (10) and offices (6) upper case, not empty, no "-", no duplicates, none unused; no Cyrillic letters; statuses only 0 / 1, never empty; kom stored nowhere; the import snapshot follows the same rules (2,640 cells); for 2025 and 2026 every row: details editable as text, statuses editable 0 / 1, formula columns read-only and correct (GFI ZA RAD = 1 − GFI uradjen, PB-1,PB-2 za rad = PB-1, PB-2 − Predat), no stored "-", no edited cell; statistics of 165 companies. Empty details per year (shown as "-"): PIB 3, REFERENT 8, office 11.

### No tooltips on the Home table headers (2026-11-14)
- User's request: hovering a header on Home shows no message. Removed the header tooltips "Kolona <letter>" (every column) and "Redni broj u listi firmi" (`#`) in `CompanyTable`; Edit Company Data had none. Recorded in CLAUDE.md (Home approved rules). Then also the "Red u Excelu: N" tooltip of the `#` cells in Home rows was removed (user). The edit tooltips of the data cells ("Kliknite za izmenu", "Izmenjeno. Vrednost iz Excela: …", "Formula (samo za čitanje)", "Prazno u Excelu (samo za čitanje)") stay. `tsc` and build pass; not checked in the browser.

### No mention of Excel in the UI (2026-11-14)
User's rule: the app's texts never mention Excel. Rephrased: cell tooltips "Izmenjeno. Prvobitna vrednost: …" (was "… Vrednost iz Excela: …") and "Prazno (samo za čitanje)" (was "Prazno u Excelu …"); Migration page "Uvezene godine i godine napravljene ovde."; backend messages "Godina … je uvezena; ovde se menjaju samo napravljene godine." / "… može se obrisati samo napravljena godina.". Recorded in CLAUDE.md (rule 4). Still visible as data: source file names ("2025 GFI TOKK 1.xlsx" under the Home / Edit Company Data title and on the Migration page, "2025 PB-1.xls" on the Migration page and in the PB-1 badge "Values from …"). `tsc`, build pass.
- Then the file names too (user: the user doesn't need to see them; we know internally): Home / Edit Company Data subtitle "<n> companies" (was "… · 2025 GFI TOKK 1.xlsx"); Migration year badge "imported" (was the file name) or "constructed from <year>", and "· PB-1 form" / "· no PB-1 form" (was "PB-1: <file or constructed name>"); PB-1 badge "Imported values" (was "Values from 2025 PB-1.xls"). The API keeps returning the names (internal use). CLAUDE.md updated. `tsc`, build pass.

---

## 2026-11-15: Session 40: Two themes only (light, dark)

User's request: only a light and a dark theme, no "System". `ThemeProvider`: `Theme = "light" | "dark"`; without a stored choice (or an old stored "system") the operating system's preference is taken when the page loads; no live following of the OS. `ThemeSwitch`: options Light / Dark. `index.html` pre-paint script matches. CLAUDE.md and README updated. `tsc` and build pass; not checked in the browser.

### Home statistics above the table (2026-11-15)
User's request: move the statistics from the bottom to the top, laid out across the page as before. `GfiTableView` renders `GfiStats` above `CompanyTable` (Home only, `mb-4`), same full-width grid of three cards. So the cards and the table fit the screen together and the cards stay visible, the Home table's scroll box is 8rem shorter (`max-h-[calc(100svh-20rem)]`, Edit Company Data unchanged). Docs / comments updated. `tsc`, build pass; not checked in the browser (no login in this session), the height is estimated from the card size.
- Then, as the user meant: the statistics stay stuck at the top while the whole page scrolls: the cards' wrapper is `sm:sticky sm:top-16 sm:z-30 bg-background pb-4` (right under the sticky 4rem page header; the table scrolls underneath). Not sticky below `sm`, where the three cards are stacked. `tsc`, build pass; not checked in the browser.
- Then (user: the outer scrollbar barely moved; show more of the table, the statistics floating at the top): the Home table's scroll box is `max-h-[calc(100svh-14rem)]` (was 20rem), so scrolling the page moves the title / year selector away and the table fills the screen below the sticky cards (4rem header + about 8rem cards + bottom padding). `tsc`, build pass; not checked in the browser.

---

## 2026-11-15: Session 41: PB-1 Poreski bilans head rows without columns E and F

User's decision (structure first, for every company): the three head rows of tab 1 (title / company name with Klasa 5 | Klasa 6 / class totals) keep their place, but their last two columns go, with their values (also from the database); the head ends with Klasa 6.
- **Found before changing:** E1 (4,874,508) and F1 (=E1*2) are used by nothing; but E3 / F3 were where Klasa 5 / Klasa 6 were typed in (C3 = E3 + J15, D3 = F3 + J19, J15 = 0, J19 empty), and Klasa 5 / 6 feed rows 5, 7, lines 22–25 (D30–D33) and so the tax base. User's answer: Klasa 5 / 6 are entered directly.
- **Code:** `head_dropped_columns = "EF"` for Poreski bilans (`app/pb1_workbook.py`): those head cells are empty, so the head table (page and PDF) ends with the Klasa 6 column; formulas C3, D3 and F1 removed from `FORMULAS` (`app/pb1_formulas.py`), so C3 / D3 are amount fields entered per company (editable, file values for FRIGOLAKTA: 2,808,783.39 / 1,778,299.20).
- **Migration 0013:** removed the E1, F1, E3, F3 cells of the Poreski bilans snapshot (1,371 → 1,367 cells) and any stored edit of them (none). Irreversible (downgrade refuses). Applied to the real database.
- **Checks:** all 990 PB-1 tables compared with the previous state: only E1 / F1 / E3 / F3 emptied in every head, C3 / D3 changed from formula to an entered amount with the same value (FRIGOLAKTA), and for companies without Klasa 6 five pure reference formulas (=D3) now give an empty result instead of 0.0 (shown 0,00 as before; ~20 other formulas already did so); every other cell, the loss and the tax identical. Scratch: after 0013 identical to the code change alone (0 / 990); construct equivalence 15, round trip 27, general 42. Real database after 0013: 0 differences to the expected; FRIGOLAKTA loss −782,907.45 unchanged.

### Styled Uporedo and Preliminarni rezultat tabs (2026-11-15)
User's request: make tabs 2 and 3 nicer and more readable, free hand, for every company and year.
- **New `src/components/Pb1Styled.tsx`** (shadcn `Card`, tokens only; looks only, every field still goes through `FieldCell`, now exported from `Pb1Table` with optional `adornment` / `className`, so editing, formulas, colors of negatives and the corner marker are unchanged):
  - `Pb1ComparisonTable` (Uporedo): one card table with a sticky header; the current year's header emphasized, the previous year's muted; Index cells with a trend arrow and a small bar (`chart-2`, 100 % at half the track, capped at 200 %); section rows shaded with a top rule; spacer rows thin (their fields stay).
  - `Pb1PreliminaryView` (Preliminarni rezultat): the sheet's parts as cards, found from its structure: left the main calculation (title row → card title, the "# | Opis | RSD" row → its header); right one card per section heading of the right table (Uvecanje / Umanjenje poreske osnovice po Poreskom bilansu, Poreske olaksice), a group whose numbering restarts at 1 separated by a line (Odlozena poreska sredstva / obaveze), "Ukupno …" rows emphasized; below, one card per heading (Podbilansi bilansa uspeha, Troskovi koji se ne priznaju u poreskom bilansu). Column D (an empty spacer column) is not shown.
  - `Pb1Page` uses them for the two tabs; Poreski bilans unchanged; the PDF unchanged.
- **Visual check** on a scratch copy of the database (backend 8011 + Vite 5174 with a temporary config, Chrome): FRIGOLAKTA 2025 Uporedo and Preliminarni rendered as intended. Found and fixed afterwards: in the right-hand cards two rows were shaded because the sheet row's shading comes from the left table (now the right cards emphasize only their "Ukupno" rows); Uporedo's spacer row rendered as a full row (now thin, fields kept). The fixes were not seen in the browser: the system stopped the scratch servers for low memory; scratch database, temporary config and leftover Vite process removed. `tsc`, build pass.
- **To confirm with the user:** column D of Preliminarni (empty, 33 fields editable as shared text) is no longer shown, so those empty fields can't be edited there; part of the PB-1 editability review that follows.

### Preliminarni rezultat: Podbilansi under the main calculation (2026-11-15)
- User: Uporedo looks good as it is. In Preliminarni rezultat the "Podbilansi bilansa uspeha" card moves up, right under the "Preliminarni rezultat <year>. godine" card in the left column (no reason to keep them apart); the other lower card(s) (Troskovi koji se ne priznaju …) stay below. `Pb1PreliminaryView`: the first lower section is stacked in the left column, the rest as before. `tsc` passes; not checked in the browser.
- The user sets the order of the remaining open items (column D, PB-1 editability, commit); don't raise them unasked.
- Then (user): "Troskovi koji se ne priznaju u poreskom bilansu" moves up too, right under Podbilansi in the left column, so both columns end at about the same height. All lower cards are now stacked in the left column; nothing is below the two columns. `tsc`, build pass; not checked in the browser.

### PB-1 "Generate report" (2026-11-15)
User's request: the two PDF buttons become one, "Generate report", which opens the PDF in a new tab next to the app; the PDF may be styled freely with any library; it contains only the three tabs of the chosen company, **no comments**.
- **Frontend (`Pb1CompanyActions`):** buttons "Save changes" and "Generate report" (`FileText`, `chart-2` tint). The new tab is opened inside the click (showing "Izveštaj se pravi…"), then the changes are flushed and the tab goes to `.../pb1-pdf?inline=true`, so the browser's PDF viewer keeps the file name ("PB-1 <year> <company>.pdf"). A blocked pop-up or a failed save closes the tab and shows a Serbian error. Props `companyName` / `onUnauthorized` removed.
- **Backend (`app/pb1_pdf.py`, rewritten, still ReportLab):** A4 landscape report; running header (app name, "PB-1 · year · company") and footer ("Generated <date time>", "Page x of y", two-pass canvas); title block (company, "PB-1 report · year · PIB"), red "Gubitak!" box; numbered section per tab. Poreski bilans: head values as tiles (Meseci poslovanja, Klasa 5, Klasa 6, found from the head rows' label / value layout), the form table (dark header repeated on every page, hairline rows, tinted section rows with an accent rule, negative amounts red; the comment column left out), the closing rows as a result panel with the amounts under their column. Uporedo: current year header accented and its column tinted, Index drawn with a trend arrow and a bar (100 % = half the track), empty rows as thin gaps. Preliminarni rezultat: the page's cards (same structure logic as `Pb1PreliminaryView`), two columns on one page with its section header, stacked full width if they don't fit. Font: Segoe UI first (Arial, DejaVu, Liberation as before).
- **Checked:** FRIGOLAKTA 2025 rendered and looked at page by page (7 pages; first try left the Preliminarni header alone on a page: height budget and card padding fixed); FRIGOLAKTA 2026, DAGOTTA 2025, TERMO SIMAX 2026 build without error. `tsc` passes. The button flow (new tab, viewer) not checked in the browser.
- User approved the report ("odlično, sviđa mi se"). New rule: future additions to the three PB-1 tabs are carried into the report when they matter (CLAUDE.md, memory `pb1-report-follows-tabs`).

---

## 2026-11-15: Session 42: Global PB-1 comments and the Global Settings page

User's decision: the comments are no longer per company (default + company override); they are global, the same for every company **and every year** (rules for the form's sections), and are edited only on a new Global Settings page in the sidebar, which collects everything that applies to the whole system.
- **Data (migration 0014, irreversible):** new table `pb1_comment` (tab, row; a rate as a number or a text; source, updated_by/at) made from `pb1_comment_default`, which is dropped. Before it the migration checks that every year has the same comment for a row (2025 and 2026: the same 19). Company comments (`pb1_company_edit`, Poreski bilans F below the head rows) removed: there were none. Applied to the real database; `alembic check` clean.
- **Backend:** `pb1_edit_kind` makes the comment column read-only on the PB-1 page (a save is refused, 409); `_cell_view` shows the global comment for every year and company (no year shift applied to comments); `Pb1EditKind` without "comment". `Pb1Store.comments` / `save_comment`; `seed_comments` (import: rows without one only); `copy_form_settings` copies only the template edits; Migracija: `pb1_comment` is a global table (kept by construction and deletion), the delete no longer touches comments. New `app/global_settings.py`: `GET /api/settings/pb1-comments` (rows of the latest year's Poreski bilans with a description, as `Pb1RowOut`), `PUT /api/settings/pb1-comments/{row}` (rate rows: a number, else 422 "Stopa mora biti broj."; texts: spaces normalized; empty removes; unknown row 404).
- **Frontend:** `GlobalSettingsPage` (`/global-settings`): card "PB-1 comments" with the same comment list as on the PB-1 page (`Pb1Comments`, now taking only rows / summary / comment_column, an optional `note` and `className`), editable by click; each change saved at once, with "Čuvanje…" / "Sačuvano." and an error alert that reverts the value. The PB-1 page shows the comments read-only with the note "Zajednički za sve firme i godine; menjaju se u Global Settings.". Sidebar: "Global Settings" (icon `Settings`) pinned at the bottom, above the user menu (user's request; `footerNavItems`).
- **Checked (real database, functions called directly):** 19 comments in `pb1_comment`, the old table gone; the settings API returns 84 rows, 19 with a comment, rates as numbers; FRIGOLAKTA 2025 and 2026 show the 19 comments, none editable on the PB-1 page, a PB-1 save of F30 refused; rate of line 25 (row 33) set to 1 %: E33 recomputed in 2025 (247,576.74 → 238,685.25), then reverted, everything equal to before; text on a rate 422, unknown row 404. `tsc` and build pass. The pages were not checked in the browser.
- **PDF report:** unchanged (comments stay out, user's rule).

### Open / next tasks
- Only Poreski bilans has a comment column. If the other two tabs should get comments too ("rules for the sections of the three tabs"), that needs the user's decision on where they are shown.
- User: Global Settings is fine. Added a "Save changes" button (top right, success tint, as on the PB-1 page): it waits for the saves under way and sends again every change that could not be saved; such a change now stays shown (count "Nesačuvanih izmena: N", alert "… Kliknite „Save changes” da pokušate ponovo.") instead of being reverted; a value the server refuses (4xx, e.g. text for a rate) still goes back to the saved one. `tsc`, build pass; not checked in the browser.
- User: no comments for Uporedo / Preliminarni rezultat for now; only the Poreski bilans set (open item above closed).
- Then (user): the button moved from the page's top right into the "PB-1 comments" card, right above the comment list, with the save status next to it. `tsc`, build pass; not checked in the browser.
- PB-1 button renamed "Generate report" -> "Generate PDF report" (user).
- User: the comment section beside the Poreski bilans table is removed from the PB-1 page (the comments are on Global Settings now); the form table takes the middle of the page (`mx-auto w-full max-w-7xl`), head and summary tables with it. The API still sends the comments (the formulas use the rates); `Pb1Comments` is used only by Global Settings. `tsc`, build pass; not checked in the browser.
- **Comments on mouse-over** (user): on Poreski bilans, moving the mouse over a row that has a global comment pops the comment up beside the row (shadcn `Tooltip`, right side, popover colors, no arrow: "Comment · # · Opis", then the comment; rates formatted, e.g. 5,00%). Only rows with a real comment (not empty, not "-"); form and summary rows. No highlight or other mouse reaction is added.
- **No blank comments** (user): a comment of only spaces (one or more, tabs too) or "-" is no comment: Global Settings sends it as empty, the backend removes the comment instead of storing it, and **migration 0015** adds CHECK `ck_pb1_comment_text_not_blank` (`value_text !~ '^\s*-?\s*$'`) to `pb1_comment` (applied; `alembic check` clean). Tested on the real database: "   ", " - ", tab → removed; a direct blank insert refused by the database; row 34 restored afterwards (value and source "workbook"), 19 comments as before. `tsc`, build pass; the tooltip not checked in the browser.
- Then (user): the Poreski bilans table spans the full width again, as the other two tabs (the `max-w-7xl` wrapper removed). The comment no longer uses a Radix tooltip beside the row (it went left of the table and was cut at the window edge): `CommentTipLayer` shows it in a box above and to the right of the mouse pointer while the mouse is over the row, following it, kept inside the window (below the pointer near the top, shifted left near the right edge); own state, so the table doesn't re-render on mouse moves. The three head rows (title / company, Klasa 5 | Klasa 6 / totals) now start at the form table's left edge (`flushLeft` on `AlignedTable`; widths unchanged). `tsc`, build pass; not checked in the browser.
- Fix (user: near the right edge the comment wrapped badly toward the bottom of the screen): the fixed box was shrink-wrapped to the space left of it, so near the right edge it became a tall, narrow column; now `w-max max-w-xs` (same width anywhere) and the position is also kept above the window's bottom edge. `tsc`, build pass; not checked in the browser.
- Then (user): with no room on the right, the comment goes above and to the LEFT of the pointer (instead of being pushed against the right edge). `tsc`, build pass; not checked in the browser.
- **Poreski bilans closing rows at the top** (user): the four shaded closing rows (V. Poreska osnovica, 69 Poreska osnovica, Porez 15%, Mesecna akontacija) are no longer a table below the form: `SummaryBox` shows them at the top right, beside the head rows (one `flex-wrap justify-between` row), always in sight; only the columns holding something (description and amount): the line-number column (69) and the three empty right columns are gone. Fields, formulas, the loss rule and the mouse-over comments are unchanged.
- **Report follows** (rule `pb1-report-follows-tabs`): the PDF's result panel at the end of Poreski bilans is replaced by three tiles in the head strip (Meseci poslovanja, Klasa 5, Klasa 6, Poreska osnovica (55+61) > 0, Porez 15%, Mesecna akontacija; negative red), so the results are on the first page; the tile width now counts the gaps correctly (6 tiles fill exactly the 269 mm). FRIGOLAKTA 2025 regenerated and checked page by page (7 pages). `tsc` passes; the page not checked in the browser.
- Then (user): the head rows' first column (title / company name) is only as wide as its longest text (`compactFirstColumn`, at least 8 characters), C / D keep their form widths in characters; head and closing rows are always side by side (no wrap), the closing-rows box right next to the head rows, the rest of the width left free for later additions. The width measuring of the form table (`useColumnWidths`, `widths` / `flushLeft` of `AlignedTable`) is gone: nothing lines up with measured columns any more. `tsc`, build pass; not checked in the browser.

## 2026-11-16: Session 43: PB-1 field editor never widens its table

- User: opening a field in the closing-rows box made the box much wider. Cause: the box's table has no fixed column widths (sized by its content), and a browser input has a built-in width of about 20 characters, so the amount column grew to it while the field was open. Fix: the PB-1 field editor's input has `size={1}` and the textarea `cols={1}`, so the field only fills its cell; tables with fixed widths (form, head rows, cards) are not affected. `tsc`, build pass; not checked in the browser.

### PB-1 tab 1: head rows and closing-rows box defined (2026-11-16)
User's decisions (the user defines the PB-1 fields in their own order, starting with tab 1):
- **Head rows:** editable only Klasa 5 / Klasa 6 (C3, D3), as before; everything else read-only (unchanged).
- **Closing-rows box:** editable only the field right of "V. Poreska osnovica" (C85), **a company amount** (user's answer; before: an empty shared template number). `AmountFix(85, "B Poreska osnovica", "C")`: the workbook's text is "B Poreska osnovica" (the app shows the correction "V. Poreska osnovica"; the fix matches the original). Nothing uses its value yet.
- **Porez 15% (C87) is computed** (user's answer): `=IF(C86>0,C86*0.15,0)` added to `FORMULAS` (it was typed in the workbook); so it is read-only for every company; Mesecna akontacija (C88 = C87/D1) follows. The workbook check still passes (FRIGOLAKTA's file value 0 with a negative base).
- **Locked:** the hidden D / E / G cells of the closing rows (they were editable shared template fields): `pb1_edit_kind` allows only amount fields from `summary_start` on.
- **Checked (real database, reverted):** FRIGOLAKTA 2025 / 2026 and DAGOTTA 2025: editable in head + box only C3, D3, C85; DAGOTTA C85 = 1,234.50 and Klasa 6 = 1,000,000 → base 1,000,000, Porez 150,000, akontacija 12,500, FRIGOLAKTA's C85 unaffected; D85, E86, G87, C87 refused (409); both edits removed again (no stored edit left). The PDF gets a "V. Poreska osnovica" tile (0,00 unless entered) with the other closing values.
- Next: the form table of tab 1 (rows 5–84), as the user defines it.

### PB-1 tab 1: hidden box columns not stored; section rows empty (2026-11-16)
- **Box:** what isn't shown is not kept: the closing rows' columns A (69), D, E, G are dropped (`summary_dropped_columns = "ADEG"`).
- **Section rows** (bold description: A. Poslovna dobit i gubitak, I…IX, B. Kapitalni dobici i gubici; 11 rows) are read-only and empty (`section_rows_empty`): only `#`, Opis and the comment column remain. C6 (=D3, "I Finansijski rezultat u Bilansu uspeha prihod 6" repeated Klasa 6) removed from `FORMULAS` and dropped; it was used by nothing. **C5 kept for now** (`section_kept`): it is the year's loss (Klasa 6 − Klasa 5 when negative) and an input of Oporeziva dobit (C74); the user is asked where it goes.
- **Mechanism:** `_drop_cells` in `app/pb1_workbook.py` replaces those cells by empty `Pb1Cell(dropped=True)` (rows keep every column) and lists them in `Pb1Sheet.dropped` (also the head's E/F); `pb1_edit_kind` returns None for them; the calculator reads them as empty (never the file value); `pb1_import` no longer stores them.
- **Migration 0016** (irreversible): removed those 59 positions (rows 5, 6, 10, 13, 46, 61, 66, 69, 71, 73, 78: C/D/E/G, row 5 without C; 85–88: A/D/E/G) from every Poreski bilans snapshot: 41 stored cells (6 with a value: C6 1,778,299.20, D13 0, A85–A88 incl. 69); no edits stored there. Applied; `alembic check` clean.
- **Checked:** FRIGOLAKTA 2025 / 2026, DAGOTTA 2025: the 11 section rows show only description (row 5 its C5), nothing editable there; the box rows hold only description and amount; Poreska osnovica unchanged (FRIGOLAKTA −782,907.45); workbook formula check passes (73 computed cells); backend starts.
- **C5 moved to a fourth head row** (user: keep the locked rows consistent): row "A. Poslovna dobit i gubitak" is now empty like the other section rows; its value (the year's loss, Klasa 6 − Klasa 5 when negative, 0 otherwise; still an input of Oporeziva dobit, so it stays computed and stored: `section_hidden` / `Pb1Cell.hidden`) is shown in an extra head row under Klasa 5 / Klasa 6: label "Gubitak (Klasa 6 - 5)" in the Klasa 5 column (fill #ffcc00 like the label row), value in the Klasa 6 column (fill #ffcc99 like the Klasa 6 value), read-only (`head_result` in the spec, `_head_result_row`). Dropped / hidden cells now render empty and read-only in `build_pb1_table`. FRIGOLAKTA 2025: −1,030,484.19, base unchanged (−782,907.45); 2026 / DAGOTTA 0; a save of C5 refused (409).
- **PDF:** the new row becomes a tile; with 8 tiles the gap is 3 mm and the values use one size that fits the longest on a line (max 12 pt). Report builds for FRIGOLAKTA 2025.
- Then (user): the two empty cells under the company name are gone: in the head table the first column's cell covers the empty, read-only cells below it (`mergeFirstDown` on `AlignedTable`, `mergeDown`, new `rowSpan` of `FieldCell` / `rowSpans` of `Pb1RowView`; vertically centred). So the company name spans rows 2–4 next to Klasa 5 / Klasa 6, their values and the Gubitak row. `tsc`, build pass; not checked in the browser.
- Then (user): the Gubitak value cell gets its own colour: light rose #ffcccc (Excel palette; the fill is the 5th item of `head_result`).

### PB-1 tab 1: the form lines defined (2026-11-16)
User's rules for the remaining fields of Poreski bilans (everything but `#`, Opis, section rows and formulas stays editable):
- **C, D, E: company amounts, numbers only.** `form_values_are_amounts` makes every value-column cell of the form lines an amount field (before: 25 / 48 / 5 amounts and 44 / 21 / 64 empty shared template numbers; E37's " " counts as empty). Empty fields show `0,00` (page and PDF). On save an amount is rounded to two decimals (backend; the editor rounds too, e.g. 1234,567 → 1.234,57). Text is refused (422).
- **Editor (`FieldEditor`) like Home:** a character a number can't hold is not typed in, the border flashes red (600 ms); an invalid value on Enter / blur turns the border red with the tooltip, then the old value comes back (900 ms, field read-only meanwhile).
- **Konto (G):** edited as free text (numbers kept as typed, e.g. "5627"), shared by every company as before; empty shown as "-" (page: `dash_empty` column flag; PDF too); "-" or only spaces means empty.
- **Checked (real database, everything reverted; no PB-1 edits were stored before):** tab 1 FRIGOLAKTA: C/D/E 65/64/65 editable amounts + 4/5/4 formulas, Konto 69 text fields; base unchanged (−782,907.45); DAGOTTA: D12 1234.567 → 1234.57, C8 saved for the company only (FRIGOLAKTA's C8 stays empty), "abc" refused, Konto "ABC 12" saved and 5627 restored, "-" on an empty Konto = no change; afterwards 0 company / 0 template edits. `tsc`, build pass; PDFs build (FRIGOLAKTA, DAGOTTA). The editor's typing behaviour not checked in the browser.
- **Tab 1 is now fully defined** (head, box, section rows, form lines). Next: tab 2 (Uporedo), as the user defines it.
- Fix (user): the "-" of an empty Konto was also shown in the section rows, whose cells are locked and must stay empty. Now only editable Konto fields show "-" (page: `canEdit`; PDF: `cell.editable`). `tsc`, build pass; PDF builds.
- **Locked fields showing 0,00** (user listed lines 1, 21, 22–25, 57, 59, 62): they are workbook formulas. Audit of every form formula of the three tabs (recursively through helper formulas): only **D29** (line 21, Ostvareni troskovi = `=+K29`, a helper outside the form that only the file's company has) could not compute for other companies; its formula is removed and it is a company amount now (FRIGOLAKTA keeps the file's 52,549.77, the others 0,00 editable). All other formulas compute from the form; their zeros are real results (line 1 AOP 223 = Klasa 6 − Klasa 5 when positive, 0 for FRIGOLAKTA's loss; line 57 = line 55; 22–25 = Klasa 6 × rate). The user accepted line 59.
- **No parentheses for negatives** (user, line 62 showed (782.907,45)): amounts whose format writes negatives in parentheses are sent with `#,##0.00;[Red]-#,##0.00` (`_shown_format`), so -782.907,45 in red like the others; checked: no amount in parentheses left on any tab (FRIGOLAKTA 2025). Base unchanged (−782,907.45).
- **Tab 1 closed** (user). Last change: no bold numbers on Poreski bilans (user): `plain_numbers` in the spec; the API sends `bold` false for amounts and numbers there (E30–E33 Prekoracenje and the closing values were bold from the sheet); texts keep their bold. Checked: no bold number left on tab 1 (FRIGOLAKTA 2025); the page and the PDF follow the API.
- **Tab 2 (Uporedo):** overview of the current fields sent to the user (formulas / company inputs per row and column; noted: some Index cells are inputs, line 9 tax is typed while tab 1 now computes it); waiting for the user's rules.

## 2026-11-17: Session 44: PB-1 tab 2 (Uporedo)

### Completed
- **Header borders:** the Uporedo header cells get the same vertical lines as the body columns (`HEAD_BORDER` in `Pb1Styled.tsx`).
- **Read-only:** `#`, Opis and Index (`readonly_columns=frozenset("BE")` for `uporedo` in `app/pb1_workbook.py`; `#` was already read-only as a narrow column). No Uporedo edits were stored, so nothing is lost.
- Checked (real database, FRIGOLAKTA 2025 / 2026): only the 2025 / 2024 columns (C, D) stay editable; a save of E18 is refused (409). `tsc` passes; not checked in the browser.
- PDF report: unchanged (editability and the page's header lines don't concern it).

### Index computed in every line; C / D company amounts (2026-11-17)
- **Index:** the 8 lines without a workbook formula (E10, E11, E14, E17, E18, E21, E22, E25) get `=+C/D` like the others; listed in `ADDED_FORMULAS` (`app/pb1_formulas.py`) and left out of the workbook check (the file holds " " there). The check still passes (Uporedo 39 computed cells). A division by 0 (#DIV/0!) is shown as 0,00.
- **<year> / <year-1>:** `form_values_are_amounts=True` for Uporedo: every C / D field of a line is a company amount (numbers only, rounded to two decimals, 0,00 when empty); the editor's red border / revert applies. `_form_values_as_amounts` now skips spacer rows (no description, no amount), so rows 19 and 24 stay thin gaps (Poreski bilans unchanged: C/D/E 65/65/65 editable, Konto 69).
- **Locked by formula (FRIGOLAKTA 2025):** C (<year>) lines 1, 2, bruto dobit, 6, 7, 8, 11, 12, 13, 14, 15, 18, 19 (C6/C7 = Klasa 6/5, C9/C10/C16 from Preliminarni rezultat); D (<year-1>) bruto dobit, 8, 11, 13, 14, 15, 18, 19; line 9 (porez) is locked in both columns when the base is negative (loss rule).
- **Checked (real database, reverted):** DAGOTTA 2025 D14 1234.567 → 1,234.57, C14 100 → Index 8.10 %; text refused (422); afterwards 0 company / 0 template edits. PDFs build (FRIGOLAKTA, DAGOTTA). `tsc` passes; not checked in the browser.
- **PDF:** nothing to add (same values; the Index of the new lines comes through `build_pb1_table`).

### Locked fields audit; Index trend in every line (2026-11-17)
- **Audit (real database, every active company year: 330 Uporedo forms):** every read-only C / D / E field of a line with a description is a formula; no field is locked for any other reason (line 9 of a company with a negative base is locked by the loss rule, flagged as computed).
- **Index trend everywhere** (user): the arrow and the bar are shown in every line; an Index of 0 or one that can't be computed (#DIV/0!, shown 0,00) gets the level arrow (`Minus`) and an empty bar (`IndexTrend` in `Pb1Styled.tsx`). The PDF's `IndexCell` does the same (report follows the tabs). `tsc` passes; PDFs build (FRIGOLAKTA, DAGOTTA 2025); neither the page nor the PDF looked at.

- Then (user): the bars sit at the Index cell's left edge, all in one line (the adornment is laid out `justify-between`: marker left, value right), and have a thin outline in the text colour (`outline-foreground`) so an empty bar is visible. PDF `IndexCell` the same (bar at the left edge, arrow after it, dark outline). Seen in the browser (FRIGOLAKTA 2025 Uporedo): bars aligned, outlined, header lines shown. `tsc` passes; PDF builds (not looked at).

## 2026-11-17: Session 45: PB-1 tab 3 (Preliminarni rezultat)

### Completed
- **Header lines:** only the "# | Opis | RSD" row under "Preliminarni rezultati <year>. godine" gets vertical lines between its cells (`SectionCard` header, `HEAD_BORDER`); nothing else changed.
- **Read-only:** headers, `#` and Opis (already so) plus the value cells of the section heading rows (G2, G12, G19, C34, C41: `readonly_cells`, new spec field) and the hidden spacer column D (`readonly_columns="BDF"`).
- **Not bold:** the value right of "Prekoracenje reprezentacije" (G3; `plain_cells`, new spec field). The bold numbers of lines 11, 13, 15 (shaded rows) stay.
- **Formulas (locked):** C lines 1, 2, 3, Bruto dobit, 6, 7, 8, 11, 13, 14, 15, 16, 17, 18, 19; G right table 1, 3, 4, 5, 6, Ukupno uvecanje, Umanjenje 1, 2, Ukupno umanjenje, Ukupno poreske olaksice. Line 9 (porez, C14) is typed, locked only by the loss rule (FRIGOLAKTA).
- Seen in the browser (FRIGOLAKTA 2025): header lines and G3 normal weight. `tsc` passes. PDF: unchanged (the API's bold flag already reaches it; header lines are page looks).

### Number fields of tab 3 (2026-11-17)
- User's rule: the remaining editable fields of the number columns accept numbers only (red border otherwise), two decimals with rounding, 0,00 when empty. **Already true, no code change:** every editable field shown on the tab is an amount field (left C, right G, lower cards C); the other editable number cells (C20, C25, C27, C28, G28, G34–G42) are not shown on the page. Checked on DAGOTTA 2025 (reverted, 0 edits left): text refused (422) in G4, C17, C35; 1234.567 → 1,234.57.

### Every negative number red (2026-11-17)
- User's rule: on all three PB-1 tabs every negative number is red (inputs and formulas alike), a clear mark of a loss. Before, only numbers whose sheet format had [Red] were red (e.g. the head row "Gubitak (Klasa 6 - 5)" was not).
- Page: `shownNumber` in `Pb1Table` (used by `display`): any number < 0 is red and always has its minus sign (a format whose negative section has none, e.g. `#,##0;[Red]#,##0`, gets "-" in front). PDF: `format_value` marks every negative red (also General numbers, with the minus), `_cell_para` and the Index text follow.
- Checked: FRIGOLAKTA 2025 has 14 negative numbers on the three tabs, all red with a minus in the PDF's formatting; the page seen in the browser (head row Gubitak now red). `tsc` passes; PDF builds.
- **The PB-1 input rules are now defined for all three tabs** (user).

## 2026-11-17: Session 46: PB-1 tab 1: accounting and tax result

User's addition to Poreski bilans: after Klasa 5 / 6 the accounting result (profit or loss), and right under it the tax result, which takes over the "Gubitak!" banner (removed from the top); both right of the closing-rows box, the box and the two results one section. The PDF follows.
### Completed
- **Backend:** `Pb1Results` (`accounting`, `tax`: value rounded to two decimals, status profit / loss / zero) in `Pb1Table.results` and `Pb1CellUpdateResult.results` (`_results`: Klasa 6 D3 − Klasa 5 C3; Poreska osnovica C86). FRIGOLAKTA 2025: −1,030,484.19 loss / −782,907.45 loss; DAGOTTA: 0 / 0 zero.
- **Page:** the banner above the tabs is gone (all tabs). On Poreski bilans the box and two `ResultTile`s (label, badge Dobitak green / Gubitak red / Nula muted, amount red when negative; the tax tile with "Porez i mesečna akontacija su 0." on a loss) in one framed `bg-card` section right of the head rows. The results update with every save (`use-pb1`).
- **PDF:** no "Gubitak!" box at the top; Poreski bilans: head tiles in one strip, then one framed section with the closing-row tiles and the two result tiles (status line coloured, the loss note). Builds for FRIGOLAKTA and DAGOTTA; not looked at (no PDF renderer here).
- `tsc` passes. **Not seen in the browser:** Chrome froze on every PB-1 tab (also Uporedo, not changed) with about 400 MB of 3.5 GB memory free; to be checked by the user.

## 2026-11-17: Session 47: PB-1 Preliminary and Final reports

User's request: a styled switch Preliminary / Final; on Preliminary a "done" button that switches to Final; the two are separate reports with separate math; in the database a separate copy for each. Answers: Final is created by its own button from the preliminary report; the preliminary report is locked once done (viewable); Final can't be opened before; "done" sets Home Preliminarni to 1.
### Completed
- **Schema (migration 0017, applied, `alembic check` clean):** `pb1_company_edit.report` ('preliminary' / 'final', part of the key, CHECK; existing values preliminary: there were none); new `pb1_report_state` (company_year, preliminary_done_by/at, final_created_by/at; CHECKs: pairs, final only after done). Downgrade refuses while final values / states exist. Migracija: `pb1_report_state` policy (not carried, deleted with the year); `delete_year` removes it.
- **Backend (`app/pb1.py`, `app/pb1_store.py`):** `Pb1Form.report` / `state` / `locked`; `load_pb1_form(report=None)` (default final once done); the file's amounts only in the preliminary report; final values only from its own stored copy (`_cell_view`); a locked report shows nothing editable and refuses saves (409, Serbian). `mark_preliminary_done` (also Home Preliminarni = 1 via `GfiStore.save`, so `change_log` has it), `create_final_report` (copies every company value of the three tabs as shown, `Pb1Store.create_final`). Routes `POST .../pb1-report/preliminary-done`, `POST .../pb1-report/final`; `report` query on GET tab, PUT cell, PDF. API `Pb1Table`: `report`, `preliminary_done`, `final_created`, `locked`. Amount rounding is now half up (`Decimal`), as in the editor (round() gave 1000.55 for 1000.555).
- **Frontend:** `Pb1ReportSwitch` (segmented pill switch with a sliding thumb, Final disabled until done, lock icon on a done Preliminary; "Mark as done" with an `AlertDialog`, flushes the queue first) and `Pb1CreateFinal` (card with "Create from preliminary"); `Pb1Page` keeps `?report=` across tabs, hides the actions while the final report doesn't exist; `usePb1(report)`; the autosave queue carries the report (`Pb1Target.report`, in the URL and the key; old queued changes = preliminary). The PDF button sends the report shown.
- **PDF:** title "Preliminary / Final PB-1 report"; the running header and the file name name the report.
- **Tests (one transaction, rolled back; real database unchanged: 0 PB-1 values, 0 states, 0 history rows):** 34/34 on FRIGOLAKTA and DAGOTTA 2025: default preliminary; final refused before done; done sets Home 1; preliminary locked (nothing editable, save 409); final locked until created; created once (second 409); final equals preliminary on all three tabs and results; a final change leaves the preliminary unchanged and changes the final results (separate math); back to the copied value stays stored, unmarked; both reports stored separately. PDFs build for both reports. `tsc` passes. **Not seen in the browser** (memory low, Chrome froze before).

### Final report: Mark as done / Unlock (2026-11-17)
- User agreed with the proposal: the final report is marked as done like the preliminary one (locked, Home "PB-1, PB-2" = 1, so "PB-1,PB-2 za rad" becomes 0), and can be unlocked again, the inverse (editable, Home "PB-1, PB-2" = 0).
- **Migration 0018** (applied, `alembic check` clean): `pb1_report_state.final_done_by/at` with CHECKs (pair; only after created). `ReportState.final_done`; `Pb1Form.locked` also while the final report is done (save 409 "Konačni izveštaj je gotov i zaključan; otključajte ga za izmene."); `set_final_done` (Home via `_set_home_status`, generalized from the preliminary one); routes `final-done`, `final-unlock`; API `final_done`.
- **Frontend:** `Pb1ReportSwitch` on Final: "Mark as done" (chart-3 tint) or, when done, "Unlock" (chart-1 tint, `LockOpen`), each with its own Serbian confirmation; lock icon on the Final option while done; the page reloads after each.
- **Tests (rolled back):** 44/44 (also: done refused before created; done locks everything and sets Home PB-1, PB-2 = 1; save refused; unlock sets it to 0 and saving works again). The real database keeps the user's own state (2025, 1. OKTOBAR: preliminary done, final created). `tsc` passes. Not seen in the browser.
- Submitting the report (Home "PB-1, PB-2 Predat"): a proposal was given to the user; nothing built.

### Submitting the report, and the history of the steps (2026-11-17)
User accepted the whole proposal; the submission keeps its date and time, and the consecutive steps are listed (proposal: a timeline). Whether Home's status columns stay editable by hand is left for later.
- **Migration 0019** (applied, `alembic check` clean): `pb1_report_state.submitted_by/at` (CHECKs: pair; only after the final is done); new `pb1_report_event` (company_year, event CHECK, happened_at, happened_by), filled from the states already stored (the user's 1. OKTOBAR 2025: preliminary done, final created, final done). Migracija policy: not carried, deleted with the year.
- **Backend:** every step writes an event (`_event` in `Pb1Store`); `set_submitted` (only a done final report; Home "PB-1, PB-2 Predat" 1 / 0), unlocking refused while submitted; `report_history` (newest first); routes `POST .../pb1-report/submitted`, `.../submission-withdrawn`, `GET .../pb1-report/history`; API `submitted_at`.
- **Frontend:** on a done final report "Mark as submitted" (success tint, `Send`) next to "Unlock"; when submitted a green badge "Submitted · 17.11.2026. 14:32" and "Withdraw submission" (destructive outline, `Undo2`), Unlock hidden; each with a Serbian confirmation (the withdrawal with a warning). "History" button (right of the switch) opens a side panel (`Sheet`) with a vertical timeline: icon per step (coloured by kind), English label, date and time (dd.mm.yyyy. hh:mm) and user, newest at the top; reloaded after each step.
- **PDF:** a submitted report has "Submitted dd.mm.yyyy. hh:mm" in its title line.
- **Tests (rolled back):** 58/58 (also: submit refused before done; submitted sets Predat 1 and time, the table carries it, unlock refused; withdraw sets Predat 0, stays locked; unlock again; history of 8 steps in the right order, newest first). Real database: only the user's own state and its 3 events. `tsc` passes. Not seen in the browser.

### Open / next tasks
- No way back once the preliminary report is done (user's choice: locked, viewable). Setting Home Preliminarni back to 0 does not unlock it.

## 2026-11-17: Session 48: Home view only; the status columns follow the PB-1 steps; GFI step

User's decisions: nothing on Home is changed by hand any more (every year and company); the four status columns depend only on the button steps; GFI uradjen becomes a step of the same flow (proposal accepted: between the preliminary and the final report); existing values aligned with the PB-1 steps; Home view only and shaded.
### Completed
- **Flow:** preliminary done (Preliminarni) -> GFI done (GFI uradjen) -> final created -> final done (PB-1, PB-2) -> submitted (Predat); inverses: Reopen GFI (only before the final report exists), Unlock (not while submitted), Withdraw submission.
- **Migration 0020** (applied; irreversible): `pb1_report_state.gfi_done_by/at` with CHECKs (pair; after the preliminary; final only after GFI); the existing final report (1. OKTOBAR 2025) got its GFI step at its creation time; event types `gfi_done` / `gfi_reopened` (+ backfilled event); every status value of every company year set from the steps, each change in `change_log` ('migration 0020'): 2025 Preliminarni 13, GFI uradjen 130, PB-1, PB-2 144, Predat 1 values 1 -> 0; now 2025 = 1 / 1 / 1 / 1 (only 1. OKTOBAR), 2026 all 0.
- **Backend:** `edit_kind` returns None for the status columns (`PUT /cells` 409); `load_table` shows their current value (never an edit against the snapshot); `gfi_import` stores them as 0 (snapshot keeps the workbook), `--replace` ignores them and refuses while PB-1 report steps are stored; `set_gfi_done` + routes `gfi-done` / `gfi-reopen`; `create_final_report` needs GFI done; API `gfi_done`.
- **Frontend:** Home view only, every data cell shaded (`shadeAll`), Serbian description; Edit Company Data: status columns read-only and shaded, description updated; `Pb1CreateFinal` shows the two steps (1. GFI: Mark GFI as done / Reopen GFI with confirmations; 2. Create from preliminary, disabled until GFI is done); History labels for the GFI events.
- **Tests (rolled back):** 70/70 (GFI before final, reopen and again, reopen refused after the final exists; Home 2025 / 2026: no status cell editable or marked changed, manual edit refused 409; the whole earlier flow). Migration policies ok; real database: the user's state (1 report state, 7 events), nothing from the tests. Seen in the browser: Home 2026 with the description and shaded cells (`bg-muted/60`, as the formula columns before; light). `tsc` passes.
- Then (user): no hover box on Home: Home cells don't react to the mouse (`viewOnly` in `CompanyTable`: no enlarged preview, highlight or tooltip). As the preview was the only way to read a cut value, long values on Home now wrap ("NEMANJA STAJIĆ PR SMASH CRIB BURGERS" was the one cut). Checked in the browser (2026): 165 rows, no preview box, nothing cut. Edit Company Data unchanged (user: it is right as it is).

## 2026-11-17: Session 49: App mark and browser tab icon

- User: the browser tab showed the default globe (no favicon); wanted the menu icon there, and a nicer one. Options shown on a temporary preview page (9 lucide icons; removed afterwards); user chose **Landmark** (4) with colors.
- `AppLogo` component: Landmark on a blue tile (`--brand`), white columns (`--brand-foreground`), golden roof (`--brand-accent`); tokens added for light and dark. Replaces the dark Workflow tile in the sidebar and on Login. `public/favicon.svg` (same mark) linked in `index.html`.
- Seen in the browser: the sidebar mark; favicon.svg served and linked (the automated tab shows the extension's own icon, so the tab icon itself is for the user to see). `tsc` passes.
- PB-1 page: the values badge next to the save status ("Imported values" / "N values entered" / "No PB-1 values yet") removed (user: no real purpose; it was shown only on the preliminary report since the two reports exist). The API still sends `has_values` / `entered` (internal). `tsc` passes.

## 2026-11-17: Session 50: Search field in the header

- User: a search bar fixed at the top right, in sight even when scrolled to the bottom; PB-1 tab 1 (the other two tabs are clear enough), and also Home and Edit Company Data.
- `HeaderSearch` (portal into a slot of the sticky `Header`, provider in `AuthenticatedLayout`); `src/lib/search.ts` (lower case, no diacritics, đ = dj).
- Home / Edit Company Data (`GfiTableView` -> `CompanyTable` `query`): filters companies by NAZIV, PIB, REFERENT, office; # keeps the list position; subtitle "x of 165 companies"; "Nijedna firma ne odgovara pretrazi." when none.
- PB-1 Poreski bilans (`Pb1Page` -> `Pb1Table` `marks`, `data-pb1-row`): rows whose #, Opis or Konto match are marked (`bg-brand-accent/15`, the focused one `/45`) and the focused one is scrolled into the middle; counter "2 / 17", Enter / Shift+Enter, arrow buttons, Escape / X clears.
- Seen in the browser: FRIGOLAKTA 2025 "porez" 17 matches, stepping works, the field stays at the top right with the page scrolled; Home 2026 "frigo" -> 2 of 165 (rows 118, 136). `tsc` passes. PDF: not concerned.

## 2026-11-17: Session 51: Poreski bilans strip above the table

- User: arrange everything above the main table more nicely, without wrapping; the strip stays (not taller) and moves with the page as a whole; the blurred page header must not cover it when scrolling.
- `Pb1Table`: the strip (head rows | framed section with the closing rows and the two results) is one `flex-nowrap` line over the full width, sticky under the page header (`sm:sticky sm:top-16 bg-background`); the section takes the free width; `ResultTile` compact (label + badge left, amount + note right, `whitespace-nowrap`), the two stacked within the strip's height. The form table: `max-h-[calc(100svh-18rem)]` (was 16rem) so at the bottom of the page its top stays below the strip.
- Seen in the browser (FRIGOLAKTA 2025): top of the page and scrolled down: the strip is wholly visible under the header, the table and its header row below it, nothing wraps. `tsc` passes. PDF: not concerned (page layout only).
- Then (user: the scrolling is right): the two result tiles side by side, each a normal-width tile (`w-64`: label and badge on top, larger amount below, the note under it), spaced evenly over the free width (`justify-evenly gap-6`); and the report switch line now holds Save changes / Generate PDF report too (after a separator; `actions` prop of `Pb1ReportSwitch`), History at the right end; one line less above the tabs. Seen in the browser (FRIGOLAKTA 2025). `tsc` passes.

## 2026-11-17: Session 52: Prekoracenje = Ostvareni - Priznati

User's rules: Prekoracenje is everywhere Ostvareni troskovi - Priznati troskovi (e.g. 10k recognized, 50k actual -> 40k, red); answers: lines 22–25 get their columns swapped (Recommended), a negative difference is shown (not 0), and the rule applies in every line even where only one column is used. Then: lines 22–25 limits are 5 %, 5 %, 0,1 %, 0,5 % of total revenue (already so: rate × Klasa 6, rates from the global comments).
### Completed
- **Formulas:** E = D - C for the 69 form lines (`OVERRUN_ROWS`, `ADDED_FORMULAS`, not compared with the workbook); C30–C33 = D3 × F30–F33 (limits, were D30–D33); C74 adds only positive E30–E33 (`IF(E>0,E,0)`), Preliminarni G3 = positive E33, so the tax base is unchanged. The workbook formula check still passes (81 computed cells on Poreski bilans).
- **Migration 0021** (applied; reversible by swapping again): C and D of rows 30–33 swapped in `pb1_source_cell` (every snapshot), `pb1_company_edit` (both reports) and `pb1_template_edit`. FRIGOLAKTA 2025 row 33: C 8.891,50 (limit), D 256.468,24 (entered), E 247.576,74; base -782.907,45 and results unchanged; G3 247.576,74.
- **Red:** `Pb1Column.overrun` (page: `FieldCell` red for a positive value in that column, follows the recomputed formulas at once) and `Pb1CellOut.red` (PDF). Negative overruns red as every negative number.
- **Tests (rolled back):** 6/6 on DAGOTTA (limits 50.000 / 50.000 / 1.000 / 5.000 for Klasa 6 = 1.000.000; E30 = -50.000; reprezentacija 20.000 -> E33 15.000 and the base +15.000 only; G3 15.000; a plain line 700 - 1.000 = -300). Seen in the browser (FRIGOLAKTA). PDF builds. `tsc` passes.
- Note: lines whose C is a formula total (e.g. 69 Oporeziva dobit, row 74) now show E = -C as well (the rule applies everywhere, user's answer).

## 2026-11-17: Session 53: Green negative overruns; Poreska osnovica = sum of overruns; box heading

- **Green:** a negative Prekoracenje (under the limit) is green, a positive one red (page `FieldCell` from the column flag; PDF `green` / `red` cell flags).
- **Poreska osnovica** (user: the sum of all overruns along the lines; tax 15 % and monthly advance as before). Answers: the total lines 57, 59, 62 are left out (their E dropped, not stored: migration 0022) and only positive overruns count. C86 = sum of `IF(E>0,E,0)` over `OVERRUN_ROWS` (66 lines). Formulas depending on added / changed ones are no longer compared with the workbook (`unverified_formulas`: C74, C77, C86–C88, J/M86–88, and the Uporedo / Preliminarni cells fed by G3); the check passes (Poreski bilans 78 computed cells).
- FRIGOLAKTA 2025: base 352.676,28 = lines 20 and 21 (amortization, 52.549,77 each: only Ostvareni filled) + line 25 reprezentacija 247.576,74; Porez 15 % 52.901,44; Mesecna akontacija 4.408,45; tax result now Dobitak (was the loss -782.907,45 from C77 + C80). Pointed out to the user: line 21 (tax amortization) is a deduction in the official logic, here it adds.
- **Box heading:** user: the first row of the box is a heading. "V. Poreska osnovica" has no value any more (C85 dropped, `AmountFix(85)` removed; migration 0023, the snapshot cell was empty, no edits). The PDF follows (no tile for it).
- Not changed: Uporedo and Preliminarni rezultat keep their own base formulas.
- Seen in the browser (FRIGOLAKTA). PDF builds. `tsc` passes.
- Then (user): the box heading "V. Poreska osnovica" is one cell over the box width (no inner border line) and darker than the other rows (`bg-foreground/10`; `SummaryBox`: a row without any amount or editable field). Seen in the browser. `tsc` passes.
- Then (user): the heading reads "Poreska osnovica" without "V." (it doesn't fit the numbering A., B.): `CORRECTIONS` in `app/pb1_texts.py`.

## 2026-11-22: Session 54: Prekoracenje never negative

User's rule change (Poreski bilans): Prekoracenje is 0 whenever Ostvareni troskovi is below Priznati troskovi (also when Ostvareni is 0): Priznati is what is allowed without a penalty, so spending less means no overrun, not a negative one.
### Completed
- **Formula:** E = `IF(D-C>0,D-C,0)` for the 66 `OVERRUN_ROWS` (`app/pb1_formulas.py`). Poreska osnovica (sum of the overruns), C74 and Preliminarni G3 unchanged (their `IF(E>0,…)` now always takes E).
- **Colours:** the green for a negative overrun is gone (page `FieldCell`, API `Pb1CellOut.green`, PDF); a positive overrun stays red.
- **Checked:** FRIGOLAKTA 2025 (both reports): no negative Prekoracenje left, base 352.676,28, Porez 52.901,44, akontacija 4.408,45 (unchanged); 1. OKTOBAR, DAGOTTA: all 0. Calculator: C 10.000 / D 0 -> 0; limit 5.000 / D 3.000 -> 0; C 10.000 / D 50.000 -> 40.000. No stored data changed (formulas only). `tsc` passes. Not seen in the browser.
- **PDF:** follows (same values; no green any more).
- **PDF report built** for FRIGOLAKTA 2025 (preliminary) after the change; its values come from `build_pb1_table`, the green colour removed from `pb1_pdf.py`. Text not read back (no PDF reader here).
- **Rule widened** (user): every change the user requests and that is made on the regular pages (also changed rules, formulas, colours, not only additions) goes into the PDF report in the same piece of work (CLAUDE.md "The report follows the pages").

## 2026-11-22: Session 55: Poreski bilans follows the official form (numbers and descriptions)

- User: our `#` must follow the official line numbers and the descriptions the official form; the user gave the current PB1 (ePorezi PP-PDP export, Cyrillic, not in the repo); texts in Latin script, shorter where it reads better.
- Finding: the workbook's `#` already follows the current numbering (1–69, line 69 = Poreska osnovica) except around the provisions: the second "31" is official 32, the workbook's 32 (row 41, "Iskorišćena dugoročna rezervisanja koja nisu bila priznata …") is not in the current form, its 33 is official 33. The formula texts in the descriptions (e.g. "Oporeziva dobit … do 51", "(52-54)", "(55+61)") were from an older form version.
### Completed
- `app/pb1_official.py`: official number + Latin description per Excel row (68 lines, 13 section headings, the closing row 86 "Poreska osnovica (62+68) > 0"), each with the workbook's line number as a check; `_apply_official_lines` in `_read_sheet` (`app/pb1_workbook.py`), after the typo corrections; WARNING and skip on a mismatch. Display only: the workbook, the snapshot and the global comments are unchanged; formulas unchanged (the Dobit / overrun rules come next, from the user).
- Notable text changes: A. Dobitak i gubitak pre oporezivanja; I Rezultat u Bilansu uspeha; line 1 / 3 Dobitak / Gubitak poslovne godine (AOP 223 / 224 kept); line 55 "rashodi" (the workbook said "prihod"); IX Dobit usklađena na način propisan Zakonom; 59 Dobit (…), 60 Gubitak (…) with the current formula texts; 61 "do visine dobiti"; 62 Ostatak dobiti (59-61); 65–68 with current numbers; 86 Poreska osnovica (62+68) > 0.
- Row 41 keeps its text and has no number (user to decide: remove it or not; it is +D41 in the C74 formula).
- Checked: FRIGOLAKTA 2025 and 2026: every entry applied, no WARNING; PDF builds (the report follows: it reads the same table).
### Open
- Global comments still name old line numbers ("Placeno r.b. 16", "r.b. 26", "r.b. 30", "r.b. 32"); they are the user's, edited on Global Settings.
- The Dobit (59) rule from the user; lines 59–68 as calculation steps (no Prekoracenje), Poreska osnovica = 62 + 68.

### Row 41 removed (2026-11-22)
- User: the row without a number (the workbook's 32, "Iskorišćena dugoročna rezervisanja koja nisu bila priznata …") is not needed; removed so that 33 follows 32. User also approved every new description.
- `Pb1TabSpec.dropped_rows` (row + start of the original description, checked when the file is read; WARNING and kept on a mismatch); `_removed_rows` in `_read_sheet`: skipped while reading (it doesn't end the form, the snapshot has no cells there), every cell of it in `Pb1Sheet.dropped` (not stored by `pb1_import`). D41 out of C74, row 41 out of `OVERRUN_ROWS` (65 lines).
- **Migration 0024** (applied, irreversible, `alembic check` clean): row 41 deleted from `pb1_source_cell` (8 cells), `pb1_company_edit` (one 0 copied into the 1. OKTOBAR final report), `pb1_template_edit` (none) and `pb1_comment` ("Placeno r.b. 30 iz prethodne godine", from the workbook).
- Checked: FRIGOLAKTA 2025: rows 39 / 40 / 42 / 43 = 31 / 32 / 33 / 34, the rest of the form unchanged; results unchanged (base 352.676,28); PDF builds (follows: same table); app imports.
- **Found, existed before (not changed):** reading `2025 PB-1.xls` directly (`pb1_import --dry-run`) reports 4 formula differences C30–C33 (the limits moved from D to C by migration 0021 are in the database only; the file still has them in D), so a fresh import would switch the computed cells off for that workbook. **Not to be fixed** (user, 2026-11-22): the workbooks are not imported again; they were only the starting point, the form is developed in the app from now on.

### Superfluous cells of Poreski bilans: opinion given (2026-11-22, nothing changed)
- User asked which cells are superfluous; they will ask their supervisor before anything is removed. Lines 1-50, 57, 58 are out of scope (they enter the Dobit formula, every field stays; their rule comes later); only 51-56 and the lines after 58.
- Opinion: 51-56 (transfer pricing, arm's-length interest) are informational, not in the Dobit formula: one amount each is enough; Prekoracenje superfluous (and today it would wrongly raise the base, as these rows are in `OVERRUN_ROWS`), and one of Priznati / Ostvareni. 59-68: one amount each (C, computed or entered); Ostvareni superfluous in all, Prekoracenje in 60, 61, 63-68 (59 and 62 have none already; also in `OVERRUN_ROWS` today). Closing rows (Poreska osnovica, Porez 15%, Mesecna akontacija): nothing superfluous.
- Open: the supervisor's answer.

### Column headers renamed (2026-11-22)
- User: Poreski bilans headers "Priznati troskovi" -> "Priznati iznosi", "Ostvareni troskovi" -> "Ostvareni iznosi" (`header_overrides` of the tab). The PDF follows (it takes the headers from the same table); PDF builds for FRIGOLAKTA 2025. Other tabs unchanged.

## 2026-11-23: Session 56: Everything the user sees in Serbian

User's instruction: the whole application in Serbian (Latin, with č ć đ š ž), homogeneous, for the users who will work in it; the PDF too; code the user doesn't see (identifiers, etc.) stays as it is.
### Completed
- **Frontend:** every English label translated: sidebar (Opšte / Početna, Firme / Izmena podataka firmi, Administracija / Migracija, Globalna podešavanja, subtitle Administrator), page titles, Login (Prijava, Korisničko ime, Lozinka, Prijavi se), Odjavi se, theme (Svetla / Tamna), Izveštajna godina, searches (Pretraga firmi / obrasca, aria labels), counters with the Serbian plural (`src/lib/plural.ts`: "165 firmi", "2 od 165 firmi", "x % od 165 firmi"), Home column "Akcije", PB-1 (Preliminarni / Konačni, Označi kao gotov, Označi GFI kao gotov, Ponovo otvori GFI, Napravi iz preliminarnog, Otključaj, Označi kao predat, Predato ·, Povuci predaju, Istorija + its step labels, Sačuvaj izmene, Napravi PDF izveštaj, Nazad, Komentar), Migracija (Sledeća godina, Napravi, Godine, uvezena / napravljena iz, PB-1 obrazac / bez PB-1 obrasca, Izmeni firme…, Otvori, Obriši…, Firme za / u, Sačuvaj izbor), Globalna podešavanja (PB-1 komentari, Sačuvaj izmene), dialogs (Otkaži). Serbian messages that named pages in English ("Na Home", "Edit Company Data") now say Početna / Izmena podataka firmi. Vendored ui: sr-only "Zatvori", sidebar rail tooltip "Prikaži ili sakrij meni", mobile sheet title.
- **App name:** "Izveštavanje o porezu na dobit" (sidebar, Login, browser tab, `lang="sr"`, FastAPI title, PDF).
- **PDF:** "Preliminarni / Konačni PB-1 izveštaj", "Predato …", running header, footer "Strana x od y", "Napravljen …", file name "PB-1 <year> <company> preliminarni / konačni.pdf". Builds for FRIGOLAKTA 2025 (not looked at).
- Backend messages were already Serbian; data (Excel headers such as "Index", sheet names) untranslated.
- CLAUDE.md rule 4 rewritten (with the English working name -> Serbian label list). `tsc` passes.

## 2026-11-25: Session 57: Poreska osnovica from the overruns of lines 1–50, 57, 58

User's rule (building on: overruns 0 where none, never negative): the formula of line 59 (Dobit) names the lines of interest, 1–50, 57 and 58; only their overruns form the tax base. The other lines' overruns are not of interest for now (later).
### Completed
- `BASE_OVERRUN_ROWS` in `app/pb1_formulas.py` (52 lines: rows 7–60 without the section headings and the removed row 41, plus rows 70 and 72); C86 = the sum of their overruns. The overruns of lines 51–56 and 60–68 stay shown, counted nowhere.
- Line 57 (row 70) had no Prekoracenje (dropped 2026-11-17 as a "total line"); it is part of the rule, so E70 is back (`dropped_cells`, `OVERRUN_ROWS`): computed `=IF(D70-C70>0,…)`, D70 entered (C70 = C67 formula). No migration (the cell was empty; nothing stored).
- Checked (2025 / 2026, FRIGOLAKTA and 1. OKTOBAR, both reports): base = the sum of those overruns; FRIGOLAKTA 2025 unchanged (352.676,28: its overruns are in lines 20, 21, 25), Porez 52.901,44, akontacija 4.408,45; E70 shown everywhere. Not seen in the browser.
- **PDF:** follows without code changes (it reads the same table: base, tax and the new E70 of line 57); built for FRIGOLAKTA 2025 final.
- Then (user, for a consistent look): lines 59 and 62 (rows 74, 77) show 0,00 in Prekoracenje: a fixed read-only `=0` (`ZERO_OVERRUN_ROWS`), out of `dropped_cells`. Checked 2025 FRIGOLAKTA / 2026 1. OKTOBAR, both reports: E70 / E74 / E77 = 0,00, read-only; base unchanged. PDF follows (same table), builds.
- Then (user): the formula of line 59 Dobit, `1-2-4+5 do 17-18-19+20-21+22 do 26-27+28+29-30+31+32-33+34-35-36+37 do 44-45 do 50+57+58`, is the rule of the tax base, applied to the overruns, and gives their colour: a "+" line's overrun red (as before), a "-" line's green.
  - `MINUS_OVERRUN_ROWS` (lines 2, 4, 18, 19, 21, 27, 30, 33, 35, 36, 45–50); C86 = signed sum over `BASE_OVERRUN_ROWS`, which no longer has line 3 (row 9: in the line 60 formula, not 59). Line 7 is in it ("5 do 17" in the official text; the user's expanded list skipped 7: confirmed by the user, a slip in the list; 7 is "+").
  - Cell flags: `Pb1CellOut.minus` (page, colour from the live value: `text-success` / `text-destructive` in `FieldCell`), `red` / `green` (PDF: `GREEN` in `_cell_para`).
  - Checked: FRIGOLAKTA 2025 (both reports): base 52.549,77 (line 20, +) − 52.549,77 (line 21, −) + 247.576,74 (line 25) = **247.576,74** (was 352.676,28), Porez 37.136,51, akontacija 3.094,71; line 21 green, 20 and 25 red; 1. OKTOBAR 2025, FRIGOLAKTA 2026: 0. PDF builds (colours and base follow). `tsc` passes. Not seen in the browser.
- Then (user): line 59 Dobit, column Prekoracenje (E74, was the fixed 0,00) shows the tax base sum (`E74` = the same signed formula as C86; read-only; red when positive, as the column). Poreska osnovica unchanged. Line 59 Priznati iznosi (C74, the workbook formula: Klasa 6 − 5 loss + amounts of many lines + overruns of 22–25; FRIGOLAKTA 2025 −782.907,45 = −1.030.484,19 + 52.549,77 − 52.549,77 + 247.576,74) left as it is on purpose: the user asks the supervisor about it. Checked FRIGOLAKTA 2025 (both reports: 247.576,74), 1. OKTOBAR 2026 (0). PDF builds (follows).
- Then (user, with a sketch `D:\Desktop\primer.png`): the shaded Roman-numeral section headings that hold at least one line of the line 59 formula show, in Prekoracenje, the section's netted subtotal (signed as in line 59: "-" lines subtract). `SECTION_SUBTOTALS` (I = +1 −2, II = −4 +5, III = 6–36 signed, IV = 37–50 signed, VII = +57, VIII = +58; V, VI, IX have none and stay empty); `Pb1TabSpec.section_shown` keeps those cells in the section rows (no migration: computed, nothing stored). Not coloured (user: subtotals need no colour; a negative one is red as every negative number). Then (user: they must stand apart): **bold** on the page and in the PDF (`bold` set for the `subtotal` cells; the lines' numbers stay normal weight).
  - Checked: FRIGOLAKTA 2025 III = 247.576,74, the others 0; rolled-back test on 1. OKTOBAR 2026: line 37 Ostvareni 300 (+, red), line 45 Ostvareni 1.000 (−, green) -> IV = −700, line 59 Prekoracenje = osnovica = −700, Porez 0, Poreski rezultat Gubitak. PDF builds. `tsc` passes. Not seen in the browser.
- Then (user): a negative subtotal is not red either (it would mix with the overrun colours): subtotals are never coloured; instead a soft background of their own, distinct from the grey section rows: `bg-brand/15` (soft blue of the app mark) on the page, `SUBTOTAL_BG` #dfe8fb in the PDF (bold, text colour fixed). Seen in the browser (FRIGOLAKTA 2025 final: II 0,00 and III 247.576,74 bold on the soft blue). PDF builds (not looked at: no PDF renderer here). `tsc` passes.
- Then (user, after reading the supervisor's notes; background kept): subtotals are coloured by their sign: positive red, negative green with the minus, 0 uncoloured (page `FieldCell`; API `red` / `green` for the PDF). Rolled-back test (1. OKTOBAR 2026): III = 500 red, IV = −700 green, I = 0 plain; all bold. PDF builds. `tsc` passes.
- Then (user): line 60 Gubitak, column Prekoracenje (E75) = the formula of line 60 on the overruns, `3+2+4-5 -6 … -16 -17+18+19-20+21-22 … -26+27-28-29+30-31-32+33-34+35+36-37 … -43 -44+45 … +50-57-58` (line 3 plus the line 59 lines without line 1, every sign inverted; `LOSS_OVERRUN_ROWS`). Row 75 left `OVERRUN_ROWS` (its D - C overrun replaced). Read-only, may be negative; colour as line 59 (positive red, negative red as every negative number). Checked: the formula rebuilt from the official line numbers equals the user's text sign by sign; FRIGOLAKTA 2025: 59 = 247.576,74, 60 = −247.576,74; rolled-back test (line 45 = 1.000, line 3 = 200): 59 = −1.000, 60 = 1.200. PDF builds. Not seen in the browser.
- Then (user): colours stay those of line 59; line 3 (not in line 59, "+" in the line 60 formula) is green too (`GREEN_OVERRUN_ROWS` = the "-" lines of 59 + row 9). Rolled-back test: line 1 red, lines 2 and 3 green. PDF follows (cell `green`).
- Then (user): fields with a fixed value that can't be changed are grey on all three tabs, in a shade distinct from the other grey fields: every formula cell gets `bg-locked` (new `@utility` in `src/index.css`: muted grey with a fine diagonal hatch from the foreground token; light and dark), except section subtotals (soft blue) and head cells with a sheet fill (`FieldCell`, so also tabs 2 and 3 through `Pb1Styled`). PDF: `LOCKED_BG` #e6e6e9 in `_form_table` (Poreski bilans, Uporedo) and `_card` (Preliminarni rezultat); the head / closing-row tiles unchanged. FRIGOLAKTA 2025: 79 / 41 / 26 such cells. Seen in the browser (Poreski bilans lines 18–25: Priznati of 22–25 and the Prekoracenje column hatched; Preliminarni rezultat cards). PDF builds (not looked at). `tsc` passes.
### Open
- What to do with the overruns of lines 3, 51–56 and 61–68, and with 62 (user asks their supervisor).
- Line 60 Gubitak: Priznati iznosi and Ostvareni iznosi are plain amount fields (no formula); left as they are.
- Line 59 Priznati iznosi (old workbook formula, −782.907,45 for FRIGOLAKTA 2025): the supervisor's answer.

## 2026-11-25: Session 58: Page layout: main tables higher

User: the tables went too low (aesthetics above them); first Home and Edit Company Data, then the PB-1 page. Reference height (user): where the PB-1 report switch starts, measured 204 px from the top of the window (1536 × 703 px; page header ends at 64 px). Measured before: Edit Company Data table at 265 px, Home 402 px, PB-1 Poreski bilans main table 548 px. Nothing changed without the user's instruction.
### Completed
- **Edit Company Data:** the table starts at 205 px (was 265): the year selector and save status had wrapped below the heading; now right of it (`compact` in `GfiTableView`: `md:flex-nowrap`, left block `min-w-0 flex-1`), the description `text-sm`. The table fills the window to the bottom padding (`max-h-[calc(100svh-14.5rem)]`, was 12rem: the page scrolled). Seen in the browser (205 px, page height = window height). `tsc` passes.
- Then (user): the year selector (with its label) level with the first line of the description (`md:mt-6`); the table stays at 205 px. Seen in the browser.
- **Home** (user: the same, compress what is above the table): the table starts at 205 px (was 402). The heading block as on Edit Company Data (`compact` now for both variants); the three statistics cards are one compact line after the company count ("165 firmi · Preliminarni 0 (0,0%) · GFI uradjen 0 (0,0%) · GFI ZA RAD 165 (100,0%)", `GfiStats` rewritten, same API values; the sticky card strip removed); the table fills the window (`max-h-[calc(100svh-14.5rem)]`, was 14rem; the page doesn't scroll). Seen in the browser (2026). `tsc` passes.
- Then (user: height good, the last line not): "165 firmi" moved beside the title; the statistics are a strip of three low cards over the full width right below the description (`GfiStats`: label, total, a share bar in chart-1..3, share %), 160–204 px, the table at 204 px. Scrolling the page: the heading goes away, the strip stays stuck under the page header (`sm:sticky sm:top-16`) and the table box fills the window below it (`max-h-[calc(100svh-8.25rem)]`): table top 109 px when scrolled, never shorter than at the top. Seen in the browser (top and scrolled). `tsc` passes.
- Then (user): Edit Company Data like Home: scrolling the page takes the text away and the table grows: its box is as tall as the window below the page header (`max-h-[calc(100svh-6rem)]`, was 14.5rem): at the top 205 px, scrolled 73 px (about 20 companies instead of 13). Seen in the browser. `tsc` passes.
- **PB-1 page** (user: many components above the table, to be gone through and then compressed, step by step):
  - Confirmed: Klasa 5 / Klasa 6 amounts are editable while the report is open (2025 final yes; done preliminary, not-created final no; 2026 preliminary yes).
  - Klasa 5 value red (expenses), Klasa 6 green (revenue), no sign added: `Pb1TabSpec.cell_tones`, `Pb1CellOut.tone` (page `FieldCell`; PDF head tiles: `_head_figures` passes the colour). "Gubitak (Klasa 6 - 5)" untouched: `=IF(D3<C3,D3-C3,0)`, only a loss is shown (negative: red with minus); a profit gives 0,00 (not green: pointed out to the user). Seen in the browser (FRIGOLAKTA 2025). PDF builds. `tsc` passes.
  - Then (user): the head row shows the whole balance: "Saldo (Klasa 6 - 5)" = D3 − C3 (`head_result` address "D3-C3", `_head_result_value`), a profit green, a loss red with its minus (`tone="balance"`; page by the live sign, PDF tile too); it is also sent with every cell update (`_computed_values`, row 4) so it follows Klasa 5 / 6 at once. C5 (loss only) unchanged, so line 59 Priznati stays −782.907,45. Checked: FRIGOLAKTA 2025 −1.030.484,19 red; rolled-back test Klasa 5 = 1.000, Klasa 6 = 1.500 -> 500,00 green, in the update result. Seen in the browser. PDF builds. `tsc` passes.
  - Then (user): the head table restructured to 2 × 4: Klasa 5 | Klasa 6 | Saldo (Klasa 6 - 5) | Meseci poslovanja, values under the labels; the title / company name column removed; the strong sheet colours removed (label row `bg-muted/60`, values on the card background; Klasa 5 red, Klasa 6 green, Saldo by sign, Saldo hatched as a computed field). API `head_figures` (label + value cell, found as in the PDF: a text with an amount right of it or below it; months last); `HeadFigures` in `Pb1Table` (fields through `FieldCell`, Klasa 5 / 6 editable as before). PDF: `_head_figures` now uses the API list (same order as the page). Seen in the browser (FRIGOLAKTA 2025). PDF builds. `tsc` passes.
  - Then (user: everything above the strip stays, but regrouped to see the room for the strip): one row Back | company name | "PB-1 · tab · year · PIB" | save status; the next row the report switch with its steps, Save changes / Generate PDF report and the tabs (new `tabs` prop of `Pb1ReportSwitch`, separators `mx-2`, was `mx-12`), History at the right end. Measured (1536 × 703): the switch at 136 px (was 204), the strip 190–371 px (was 362–), the main table at 384 px (was 548). Seen in the browser. `tsc` passes.
  - Then (user): the Saldo column is the same figure as Knjigovodstveni rezultat: dropped from the head (`head_result=None`; head 2 × 3: Klasa 5 | Klasa 6 | Meseci poslovanja), its rules moved to the tile "Knjigovodstveni rezultat (6 - 5)": above 0 green, below 0 red with the minus (badge kept). "Poreski rezultat": no badge, no colour (`ResultTile plain`; the loss note muted). The Poreska osnovica box without its heading row: only Poreska osnovica (62+68) > 0, Porez 15%, Mesecna akontacija (`SummaryBox`). PDF: result tiles the same (accounting coloured with status, tax plain with the loss note only), head tiles without Saldo, summary tiles had no heading already. Measured: strip 190–334 px, main table at 347 px. Seen in the browser. PDF builds. `tsc` passes.
  - Then (user: with the final report locked the tabs wrapped; not everything in one row): History moved to the top row (Back | name | line ... save status, History), the switch row keeps the switch, its steps and Save / PDF. **The strip** (stuck when scrolled): the tabs with the head table (Klasa 5 | Klasa 6 | Meseci poslovanja) under them; then, stretched to that height, "Knjigovodstveni rezultat (6 - 5)", "Poreski rezultat (poreska osnovica)", and Porez 15% / Mesecna akontacija one under the other (`closingFigures`); the closing-rows box is gone (the base is not written twice; `SummaryBox` unused). On Uporedo / Preliminarni rezultat (and before the final report exists) the tabs stay above the content. The form table `max-h-[calc(100svh-14.25rem)]`: measured at 1536 × 703 the strip 190–320 px and the table at 332 px at the top; scrolled, the strip sticks at 64–194 px and **the table starts at 204 px**, filling the window. PDF the same order: the accounting result, the tax result "(poreska osnovica)", Porez 15%, Mesecna akontacija (the base tile dropped). Seen in the browser (Poreski bilans top and scrolled, Uporedo). PDF builds. `tsc` passes.
  - Then (user): History back to the switch row (right end); a line (`Separator`) after that row, separating the page's actions from the strip; "Porez 15%" reads "Porez (15%)" (`CORRECTIONS` in `app/pb1_texts.py`; page and PDF); **the strip on all three tabs**: `Pb1Strip` (moved out of `Pb1Table`) is rendered by `Pb1Page` above every tab with the Poreski bilans data (on Uporedo / Preliminarni rezultat a second `usePb1` loads the Poreski bilans tab of the same report; `usePb1(..., enabled)` so it isn't loaded twice on Poreski bilans; Klasa 5 / 6 editable there too, saved to the Poreski bilans tab). Before the final report exists only the tabs are shown. Seen in the browser on all three tabs. PDF builds. `tsc` passes.
  - Then (user: raise the table to the agreed height, compress what is above without breaking the structure; frame the strip): page top padding `pt-3`, switch row `mt-2`, switch buttons `py-1`, the separator line replaced by a frame around the strip (`rounded-lg border bg-muted/50 p-1.5`, tiles `bg-card` inside; the outer sticky band stays `bg-background`), head table rows `h-7` / `py-1`, tiles `py-2`; form table `max-h-[calc(100svh-13.5rem)]`. Measured (1536 × 703): title 78–110, switch 120–158, strip 158–287, **the table at 287 px at the top** (was 332), **192 px when scrolled** (strip stuck at 64–194). 204 px at the top is not reachable with two rows above the strip (64 header + 70 rows + 129 strip + gaps): pointed out to the user with options. Seen in the browser. `tsc` passes.
  - Then (user: reach the agreed height; results narrower, value in the middle; a richer look allowed; if needed the head table right of the tabs and the results one under the other): the strip is one low line in its frame: the tabs (two-line titles, `w-24`, text-xs) with the head table right of them (rows `h-6` / `py-0.5`, cells `px-2`); the two results one under the other as `ResultRow`s (icon (lucide Scale / Landmark), label left, the amount centred, coloured left edge: accounting green / red / neutral by sign, tax brand blue; accounting keeps its badge; the tax loss note "Porez i akontacija su 0."); Porez (15%) / Mesecna akontacija with icons (Percent / CalendarClock). Rows never narrower than their content (`min-w-max`), so nothing overlaps (it did on FRIGOLAKTA in between). Above: page `pt-1`, title `text-xl` and Back `h-7`, the switch smaller (`p-0.5`, `py-0.5`), the switch row's small buttons `h-7`. Measured (1536 × 703): **the form table at 203 px at the top** (user: right, don't raise it more), no horizontal scroll (1423 / 1423 px). PDF: the loss note text the same. Seen in the browser. PDF builds. `tsc` passes.
  - Then (user): in the result rows the amounts at the right edge, the badge "Gubitak" left of the amount (`ResultRow`: label | badge or note | amount), so both amounts line up. Table still at 203 px, no horizontal scroll. Seen in the browser. `tsc` passes.
  - Klasa 5 / 6 not editable on FRIGOLAKTA 2025: the final report is marked done (history: final_done by the user at 04:12 and again 04:25 on 2026-11-25), so the whole report is locked by the existing rule; nothing changed. Checked: open reports (2026 preliminary) have Klasa 5 / 6 editable.
  - Then (user): LAYOUT RULES written into the `Pb1Strip` comment (and CLAUDE.md) so the strip holds with other numbers and lengths; scrolling the page keeps only the strip in sight and the table grows by that height: `max-h-[calc(100svh-10rem)]` (was 13.5rem): measured top 202 px, scrolled: strip 64–137, table at 136 px. Seen in the browser. `tsc` passes.
  - Then (user): the tabs more visible: a border round the tab list and round every tab (`border-border`, the chosen one `border-foreground/25`), `w-22`; no sideways scrolling: the frame's and the head table's `overflow-x-auto` removed, spare width kept by smaller gaps (result rows `gap-2 px-2.5`, closing rows `px-2.5`): with 1. OKTOBAR 2026 the line needs about 1.140 of 1.423 px; editing Klasa 5 / 6 shows the whole value: `FieldCell wideEditor` -> `FieldEditor overlay` (absolute over the cell, anchored right, width = typed length + 3 ch, at least the cell; an invisible copy of the shown value keeps the cell's size). Checked in the browser on 1. OKTOBAR 2026 preliminary: typed 123456789012,34 into Klasa 5, the whole value visible over the cell, nothing moved; cancelled with Escape (still 0,00, nothing saved). Table at 203 px. LAYOUT RULES in `Pb1Strip` updated (no scroll, no clipping). `tsc` passes. The final screenshot of the tabs timed out (Chrome renderer); the tab borders not looked at.

## 2026-11-25: Session 59: Adding a company

User: add a new company to the existing table of a chosen year, on Edit Company Data through a popup; it goes to the end of the table as the last row; it must show everywhere, PDF included.
### Completed
- **Backend:** `add_company` (`app/migration.py`, `NewCompany` / `AddedCompany`), route `POST /api/reporting-years/{year}/companies` (`app/companies.py`). Details through `clean_text` (NAZIV required, upper case; PIB 9 / 13 digits or empty; REFERENT / office upper case; "-" = empty), referent / office through `lookup_id`. The row number is the highest row of any year + 1 (no collision with a later construction); the snapshot cells are built by `_copy_company` from the year's last row (column kinds, formats, formula flags), with the new details and every status 0, so the row behaves like every other. A NAZIV already in that year: 409. No schema change, no new table (Migracija policies unchanged).
- **Frontend:** `AddCompanyDialog` ("Dodaj firmu", chart-1 tint, beside the year selector, Edit Company Data only): Naziv, PIB, Referent, Kancelarija with the table's input rules (upper case while typing, PIB digits only, red message for a wrong length), Serbian messages; after adding, the table reloads and scrolls to the new last row.
- **Checked:** rolled back: refused duplicate name (409), PIB "12ab" (422), empty name (422); the company is in the registry for the next Migracija. Committed then removed (database identical before / after, 10 tables counted): 2026 got row 167 "TEST NOVA FIRMA DOO" as the last of 166 rows, formats equal to the row above, statuses 0; its PB-1 form opens (preliminary, open, Klasa 5 editable), the PDF builds. In the browser: the dialog opens, typing is upper case; closed without adding. `tsc` passes. **PDF:** nothing to change: it is made per company from its PB-1 form, so a new company has one.
- **Deleting companies** (user: a popup where one or more companies are chosen, not a button per row; asked: permanently, only companies without data): `year_companies` / `delete_companies` (`app/migration.py`), routes `GET /api/reporting-years/{year}/companies/registry`, `POST .../companies/delete`; `DeleteCompaniesDialog` ("Obriši firme…", destructive outline, beside "Dodaj firmu"): search, checkboxes with # / name / PIB · referent · office, blocked companies disabled with their reason, "Izabrano: N firmi", "Obriši" -> confirmation "Trajno obrisati N firmi?" listing the names -> delete, table reload. Blocking: PB-1 amounts, report state / events, PB-1 link, a status not 0, `change_log` edits by people (the 291 "migration 0020" entries are ignored: before that 149 of the 2025 companies would have been blocked; now 2025: 163 deletable, 1. OKTOBAR (report steps) and FRIGOLAKTA (PB-1 amounts) blocked; 2026: all 165).
- **Checked:** two test companies added (one with a new referent and office) and deleted with `delete_companies`: database identical before / after (10 tables; the new referent / office removed too); deleting 1. OKTOBAR 2025 refused (409, nothing deleted). Browser: the dialog opens with the list, closed without deleting; Edit Company Data table still at 205 px with both buttons. `tsc` passes. PDF: not concerned.

## 2026-11-25: Session 60: Company types PDP and PPDG-1S (logic)

User: two company types: PDP (the lines so far) and PPDG-1S, whose lines come from the ePorezi PPDG-1S page (`D:\Desktop\ppdg-1s.html`, a saved page with a taxpayer's personal data: nothing of it copied except the form's line texts); every other rule mirrored from PDP, the difference being the sums of line 59 / 60 (PB2: 51 / 52). Answers: tabs 2 and 3 as PDP, linked; tax 10 %; line 24 no limit; all existing companies PDP; choosing the type on the pages comes next (the user will add a PPDG company and review).
### Completed
- **Lines:** the page holds two wordings per line (`labelv2a` / `labelv2b`, one hidden); the user's text ("A. Dobitak …") is the `labelv2b` one, used where it exists. 60 lines + 10 headings from "A." to line 60, transliterated to Latin into `app/pb1_ppdg_lines.py` (generated once; "27.Zakona" spacing fixed). The "unnumbered" sentences seen first are the continuations of lines 35, 38, 43.
- **Schema:** migration 0025 `company_year.form_type` ('pdp' default, CHECK pdp / ppdg; applied, `alembic check` clean; downgrade refuses while a PPDG company exists). Migracija `_copy_company` carries it; `add_company` takes `form_type` (validated).
- **Form:** `app/pb1_ppdg.py` (see CLAUDE.md "Company types"): `ppdg_workbook`, `PPDG_FORMULAS`, `FormVariant`; `app/pb1.py` uses `variant_of(pb1)` for formulas, loss rules, tax base, green / subtotal rows, and skips the workbook check for PPDG; `load_pb1_form` picks it by `Pb1Store.form_type`; no file values for PPDG.
- **Checked:** PDP unchanged (FRIGOLAKTA 2025 both reports: base 247.576,74, porez 37.136,51, lines 59 / 60, subtotal III; tabs 2 / 3 rows). PPDG: a test company "PROBA PPDG" (2026) committed, values entered through `save_pb1_cell`, then removed (database identical, 10 tables): 70 rows (60 lines), closing "Poreska osnovica (54+60) ≥ 0" / "Porez (10%)"; Klasa 5 1.000.000, Klasa 6 2.000.000; line 27 limit 10.000, D 20.000 -> overrun 10.000 red; line 7 3.000; line 3 500 green; line 2 100 green; base 12.500 = E51, E52 -12.400, E54 0, subtotals II -500 / III 13.000; Porez 1.250; Preliminarni G3 = 10.000 (line 27), C5 = Klasa 6; the three tabs' PDF builds. Not seen in the browser (no PPDG company exists yet).
- Then (user): the type is chosen when adding a company: "Tip firme" select (PDP / PPDG-1S, default PDP) in "Dodaj firmu", sent as `form_type`; Edit Company Data has a "Tip" column after the office column, PDP / PPDG-1S, read-only and shaded like the status columns (the API adds it: key "TIP", `_with_types`; widths NAZIV 20 %, Tip 7 %); Home leaves it out. Checked in the browser: every company PDP, the column shaded as the statuses, Home without it, the dialog shows "Tip firme" (closed without adding). `tsc` passes.
- Then (user): the Tip cells and header right-aligned like the columns right of it (`rightAligned` in `DataCell`). Seen in the browser. `tsc` passes.
- Then (user): the Tip column on Home too, at the same place (after the office column), right-aligned and shaded (Home's filter removed). Seen in the browser (2026: every company PDP). `tsc` passes.
- Then (user): PPDG-1S tabs 2 and 3 speak of the income tax at 10 %: `_income_tax_texts` in `app/pb1_ppdg.py` replaces "porez(a) na dobit" with "porez(a) na dohodak" and "15%" with "10%" in their texts (Uporedo 13, 15, 17, 18, 20; Preliminarni 14, 16, 18, 19, 21); "Dobit perioda" / "Neto dobit" (profit, not tax) unchanged; PDP unchanged ("Porez na dobit za godinu (15%x8)"). The tax amounts there are entered (no formula), so nothing to compute. The PDF follows (same tables).
- Then (user): a type filter on Home, a button left of the header search (`TypeFilterButton`; `HeaderSearch` got a `leading` slot): three states, each click the next in a fixed order, back to the start after three: "Sve firme" (default, neutral outline) -> "PDP" (chart-1 tint) -> "PPDG-1S" (chart-2 tint); `CompanyTable typeFilter` filters by the Tip cell together with the search; the count "x od N firmi", the empty message too. Checked in the browser: 2026 (no PPDG company): all 165 / PDP 165 / PPDG-1S 0 / all; 2025 with the user's "TESTNA FIRMA" (PPDG-1S, row 167): 166 / 165 PDP / 1 (TESTNA FIRMA) / 166. The statistics strip stays over all companies. `tsc` passes.
- Seen in the browser: the user's PPDG-1S company "TESTNA FIRMA" (2025, row 167, preliminary): tab 1 the PB2 lines (headings, subtotals blue in I-IV, VII; limits hatched in 23, 25, 26, 27, not 24; lines 51, 52, 54 with their sums; B to line 60), the strip with "Porez (10%)", sticky when scrolled; tab 2 "Porez na dohodak za godinu (10%x8)", "Konacni porez na dohodak"; tab 3 "Porez na dohodak za 2025 (10%x8)". Nothing changed.
- Then (user: the tax 10 % everywhere, in texts and in the computation): for PPDG-1S nothing showed 15 % any more (strip formula 10 %, tab texts changed); the remaining part was the tax of tabs 2 and 3, typed in (as in the PDP workbook): now computed for PPDG-1S: Uporedo C13 = IF(C12>0,C12*0.1,0), D13 the same for the previous year, Preliminarni C14 = IF(C13>0,C13*0.1,0) (read-only, saving refused; the monthly advances follow through their formulas). PDP unchanged (15 %, typed in; profit tax). Checked with a temporary PPDG company (removed, database identical): Klasa 5 1.000.000, Klasa 6 1.500.000 -> base 500.000, tax 50.000 in both tabs, Uporedo advance 4.166,67; PDP Uporedo C13 still editable.
- Then (user: only PPDG, PDP stays 15 %; tabs 2 and 3 must be exactly as in PDP, editable fields included; only the texts say 10 %): the computed tax of tabs 2 and 3 taken back (typed in and editable again). Compared cell by cell with a PDP company (2025, SQUARE4LIVING vs TESTNA FIRMA, preliminary): no field differs (editable / formula / amount / number / bold); editable fields Uporedo 19 = 19, Preliminarni 33 = 33; only the texts of Uporedo rows 13, 15, 17, 18, 20 and Preliminarni rows 14, 16, 18, 19, 21 differ (porez na dohodak, 10%). The strip's Porez (10%) stays computed (tab 1, as PDP's 15 %).
### Open
- The PDF title says "PB-1 izveštaj" for both types.
- The PB-1 page: the user's review of the PPDG-1S company.

## 2026-12-12: Session 61: Setting up a new machine
User: run the program on this machine (nothing installed: no venv, no node_modules, no `.env`; PostgreSQL 18 service running).
### Completed
- Backend venv with **Python 3.15** (`py -3.15`); 3.12 can't import `app.pb1` (`Pb1Loss` used in an annotation before its class: works only with lazy annotations, Python 3.14+). README prerequisite changed to 3.14+. `npm install` in `frontend/`.
- PostgreSQL: role `income_tax` (generated password, only in `backend/.env`) and database `income_tax_reporting`; `alembic upgrade head` (0001-0025), `alembic check` clean.
- **`gfi_import` fixed:** its verification compared the status columns with the workbook's values, while the import stores them as 0 (rule of 2026-11-17); the expected table is now built with every status 0 (`_statuses_zero`; formulas follow), the snapshot still keeps the workbook values. Imported 2025: 165 companies, 9 import issues (PIBs, as before).
- **PB-1 import fixed** (it had not been run since migrations 0013-0024): `app/pb1_file.py` reads Poreski bilans rows 30-33 with C and D swapped (`_swap_limit_columns`, as migration 0021 did to the stored data), so the 150 formulas verify against the file again; `pb1_import` accepts that the file has cells the snapshot leaves out (A41, B41, D41, F41, C6, D13, E1, E3, F1, F3, A85-A88: removed by 0013, 0016, 0022-0024), requires the form and every stored value to be equal, logs them, and uses the stored values for the table check. Imported 2025: 1320 cells, 18 global comments (the 19th was on removed row 41), PB-1 linked to FRIGOLAKTA (row 119), 495 tables verified.
- Both dev servers started; `/api/health` answers directly and through the Vite proxy.
### Open
- The login user `nikola` comes from migration 0007 with its old password hash; the password is the user's.
- This database has only the imported 2025 (no 2026 construction, no edits from the other machine).

## 2026-12-12: Session 62: Head figures emphasized
User: the container with Klasa 5, Klasa 6 and Meseci poslovanja should be emphasized.
### Completed
- Page (`HeadFigures` in `Pb1Table`): brand-blue frame (`border-brand/60`) with a soft ring and shadow (`ring-2 ring-brand/20 shadow-sm`, take no room: the strip's height and layout unchanged), label row brand-tinted (`bg-brand/10`, labels `text-brand font-semibold`). The values keep their weight and colours (numbers on Poreski bilans are never bold). Tokens only, light and dark.
- **PDF:** the head tiles follow (`_figure_strip(..., emphasized=True)`): 1.4 pt frame in the app mark's blue (`BRAND` #2563eb), label bold blue on `SUBTOTAL_BG`; the result tiles unchanged.
- Checked: `tsc` passes; the PDF of FRIGOLAKTA 2025 builds (200). Not seen in the browser (the extension was not connected).
- Then (user): the results narrower in favour of the Klasa 5 / 6 table, not stuck to it; the Klasa table larger; room for X.XXX.XXX,XX in Klasa 5 / 6 / Meseci and in Porez 15% / Mesecna akontacija. `Pb1Strip`: the results column has its content width (`flex-1` -> `ms-auto shrink-0`), so the free width is a gap between the head table and the results; `HeadFigures`: values `text-base`, cells `min-w-[calc(12ch+1.5rem)] px-3`; closing amounts `min-w-[12ch] text-end`, tile `gap-3 px-3`. LAYOUT RULES rule 2 updated. `tsc` passes. **Not seen in the browser** (extension not connected): the strip must still fit one line at 1536 px (spare was about 280 px; this uses about 180 px) and keep the table at about 203 px. **PDF:** nothing to change: its tiles already size the value font to the longest amount and share the width.
- Then (user): the Klasa 5 / 6 table larger still: as tall as the strip (`self-stretch`, table `h-full`: the height of the two result rows, the strip does not grow), values `text-lg` centred, cells `min-w-[calc(14ch+2rem)] px-4`. `tsc` passes; not seen in the browser. PDF: nothing to change.

## 2026-12-12: Session 63: Fetching the report from TIM automatizacija (frontend only)
User: for every company (PDP and PPDG-1S) the report is fetched from TIM automatizacija; before the form is enabled a popup with a button to fetch it, a loading indicator while fetching. Answers: TIM is an HTTP API; **only the frontend now, the rest (API, what the report fills in) is provided later**; once per company year; re-fetch allowed, hand edits kept.
### Completed
- `src/hooks/use-tim-report.ts` (`useTimReport(year, row)`: fetched / fetching / error / fetchReport). `requestTimReport` is the single place to connect the backend; **for now it is simulated** (1,5 s delay) and the fetched state is kept in memory for the session only (reloading the page asks again; nothing stored).
- `src/components/TimReportGate.tsx`: `TimReportGate` wraps the strip and the form on `Pb1Page` (all three tabs, both reports, also the "create final" steps): until fetched they are dimmed, blurred and `inert`, under a popup card (brand icon, "Izveštaj iz TIM automatizacije", text, full-width "Preuzmi izveštaj"; while fetching a spinner, "Preuzimanje izveštaja…" and a status line; an error in a destructive Alert). Back and the report switch stay usable. `TimRefetchButton` ("Ponovo preuzmi", brand tint, spinning icon while fetching, error beside it) left of Save / PDF once fetched. After a fetch both PB-1 loads (tab + strip) are reloaded.
- `tsc` passes. Not seen in the browser (extension not connected). PDF: not concerned.
### Open
- Backend: the TIM HTTP API (URL, authentication, response), a route (e.g. `POST /api/reporting-years/{year}/companies/{row}/tim-report`) that fetches it and stores what it fills in (keeping hand edits on re-fetch), the fetched state per company year in PostgreSQL (model + migration + Migracija policy) returned with the PB-1 data; then `requestTimReport` / `isFetched` switch to it.
- The PB-1 response has no company type; the popup is the same for PDP and PPDG-1S.
- Then (user): the popup larger and the background darker: a black backdrop (`bg-black/70`, like the shadcn dialog overlay) over the locked strip and form (form blurred 2 px under it); the card `max-w-2xl`, `py-8 px-8`, icon tile 56 px, title `text-2xl`, text `text-base`, the button `h-12 text-base`. `tsc` passes; not seen in the browser.
- Then (user): the popup centred, two checkboxes "Sintetika" (checked by default) and "Analitika" (the whole synthetic and / or analytic report), title "Preuzimanje stanja u poslovnim knjigama". Centred in the visible part below the report switch: a sticky box (`top-16`, `h-[calc(100svh-12rem)]`, flex centre) inside the backdrop, the locked area at least that tall; Back and the switch stay usable. The checkboxes as bordered tiles (`Label` + `Checkbox`, the chosen one brand-tinted), at least one required ("Izaberite bar jedan izveštaj.", button disabled). `useTimReport`: `TimReportParts` { synthetic, analytic }, `fetchReport(parts)` passes them to `requestTimReport` (still simulated) and remembers them; "Ponovo preuzmi" fetches the same parts (named in its tooltip). `tsc` passes; not seen in the browser.

## 2026-12-13: Session 64: TIM automatizacija connected (backend)
User: implement fetching the synthetic / analytic report through the API of TIM automatizacija (the sibling project `tim-automation`, its `/api/v1`); its server address (IP or web address) goes into the settings.
### Completed
- **Schema:** migration 0026: `app_setting` (global key -> value; Global Settings) and `tim_report` (per company year and part synthetic / analytic: TIM company id and name, row count, the answer as JSONB, who / when; cascade with `company_year`). Migracija policies: `tim_report` not carried, removed with the year; `app_setting` global. `alembic check` clean.
- **Backend** `app/tim.py`: settings routes `GET` / `PUT /api/settings/tim` (address normalized: `192.168.1.20:8765` -> `http://192.168.1.20:8765`, `/api/v1` stripped, only http / https; the key is never returned or logged, only a 14-character hint and live / sandbox), `POST /api/settings/tim/check` (TIM `GET /ja`: key valid and has `kartice:citanje`). Company routes `GET` / `POST .../companies/{row}/tim-report`: TIM `GET /firme`, the company matched by PIB (name only when the PIB is missing or shared, exact on letters and digits), then `GET /firme/{id}/kartice/sintetika|analitika?godina=<year>` per chosen part (timeout 330 s); stored only when every chosen part was read; TIM errors passed on in Serbian (401/403 key refused, 404, 503 unreachable / busy, 504 timeout). Uses only the standard library (urllib); no new dependency.
- **Frontend:** `useTimReport` calls the backend (state loaded from the server, so a fetched company year stays unlocked after a reload; the simulation removed); `TimReportGate` shows "Provera stanja izveštaja…" while the state loads, the server's message on failure, and says a fetch can take minutes; "Ponovo preuzmi" tooltip lists what is stored (rows, time, user, TIM company). Global Settings: card "TIM automatizacija" under the comments (`TimSettingsCard`: Adresa servera, API ključ (password field, hint "Postavljen: tim_test_…", badge live / sandbox), Sačuvaj, Proveri vezu (saves first), Ukloni ključ, last change).
- **Checked** against a mock of the TIM API (same answer format as `routes_kartice.py`, scratchpad, stopped): not configured 409; bad address 422; wrong key -> "TIM automatizacija je odbila API ključ: …"; right key -> "Veza radi. …"; FRIGOLAKTA 2025 fetched both parts (matched by PIB), re-fetch of sintetika replaced only it; a company not in TIM 404; unknown row 404; no part 422; unreachable server 503. Found and fixed: the settings answer read rows after their session closed. The key never appears in `logs/app.log`. Test rows removed (both tables empty). Running backend reloaded: the three routes answer 401 without login. `tsc` passes. **Not tried in the browser and not against the real TIM server.** PDF: not concerned.
### Open
- Enter the real TIM address and a key (`tim_test_…` for the sandbox first) on Global Settings and try a fetch.
- What the fetched report fills in on the PB-1 form (which konto -> which field) is still to be defined by the user; the data is stored and ready.
- The API key is stored in the database in plain text (it has to be sent to TIM); anyone with database access can read it.

## 2026-12-13: Session 65: Konta from the synthetic report (preview and picker)
User: once the synthetic report is fetched, a preview of its konta (popup, opened by a button on the page), and in the column "Ostvareni iznosi" a button for choosing amounts from the konta.
### Completed
- **Backend** (`app/tim.py`): `GET /api/reporting-years/{year}/companies/{row}/tim-report/synthetic` (`synthetic_accounts`): the stored synthetic report as konta (TIM's konto groups with their footer sums per amount column, their analytic rows, TIM's totals); 404 "Sintetika još nije preuzeta…" without one. No schema change.
- **Frontend:** `src/components/TimAccounts.tsx`: `useTimAccounts` (loaded when a synthetic report is stored, again after "Ponovo preuzmi"), `TimAccountsPreview` ("Pregled konta" button + popup, `sm:max-w-6xl`: search, konto rows opening to their analytics, negative amounts red, totals), `TimKontoPicker` ("Izbor iz konta": konto amounts as toggle buttons, chosen chips with remove, current value and sum, "Upiši zbir u polje" -> `onCommit`). `Pb1Table` / `Pb1RowView` got `pick` (`Pb1Pick`): a `PickButton` (ListPlus) as the adornment of the editable amount fields of that column (stops the click, so the field's editor doesn't open); `Pb1Page` passes the column whose header is "Ostvareni iznosi" (Poreski bilans only, only with a stored synthetic report).
- **Checked:** the conversion on TIM's own format (its sandbox + `routes_kartice.shape`, loaded with stubs) and read-only on the user's real fetched report (HARMONIJA CATERING ORIGINAL 2025: 28 konta, 80 analytic rows after dropping the empty rows of konta without analytics, totals balanced). `tsc` passes; both dev servers serve the new code. **Not seen in the browser** (extension not connected).
- **Mistake:** a test against a mock TIM server overwrote and then removed the user's own TIM settings (`luka`, saved minutes before). The address `http://127.0.0.1:8765` was restored from the log; **the API key could not be restored and has to be entered again** on Global Settings. The user's fetched reports were not touched.
### Open
- The user enters the TIM API key again.
- Whether the picker should add to the field's value instead of replacing it, remember the chosen konta per field, or take analytic rows too (now: konto sums only, replacing).
- Then (user): when the synthetic report's total balance is not 0,00, a red message at its beginning. Backend: `balance` in the `/synthetic` answer (`total_balance`: TIM's total Saldo, else Duguje - Potražuje, rounded to 0,01; WARNING in the log). Frontend: `BalanceAlert` (destructive Alert with a warning icon: "Sintetika nije u ravnoteži. Ukupan saldo je X, a mora biti 0,00. Proverite knjiženja u TiM ERP-u i preuzmite izveštaj ponovo.") at the top of "Pregled konta" and of "Izbor iz konta". Checked read-only on the user's reports: HARMONIJA 2025 balance 0,00 (no message), **HARMONIJA 2026 balance 0,01 (message shown)**. `tsc` passes; not seen in the browser.
- Then (user): Klasa 5 and Klasa 6 of the downloaded report (all konta 5–6 and 6–7). Backend: `classes` in the `/synthetic` answer (`class_totals`, `TimClasses`): Klasa 5 = Duguje of konta starting with 5, Klasa 6 = Potražuje of konta starting with 6, result = 6 - 5, with the konto counts. The turnover is used because a closed year has every class 5 / 6 Saldo 0 (HARMONIJA 2025 is closed to class 7, 2026 open). Checked read-only: 2025 Klasa 5 6.945.861,23, Klasa 6 7.272.340,00, result 326.478,77 = the profit on konto 7200 (Duguje 326.478,77); 2026 6.431.325,61 / 5.694.344,00 / -736.981,61. Frontend: `ClassTiles` at the top of "Pregled konta" (under the balance message), Klasa 5 red, Klasa 6 green, result by its sign; konto table `max-h-[calc(100svh-25rem)]` so the popup fits. `tsc` passes; not seen in the browser.
- Open: whether Klasa 5 / 6 should also be shown on the PB-1 page or filled into the head fields Klasa 5 / Klasa 6; storno entries on the other side (a credit on class 5, a debit on class 6) are not subtracted.
- Then (user): Klasa 5 and Klasa 6 populated automatically. `fill_classes` (`app/tim.py`) runs after every fetch with the synthetic report and writes `class_totals` into Poreski bilans C3 / D3 through `save_pb1_cell`, in the preliminary report and in the final one, each only if it can be edited (otherwise the reason is returned in `filled`); a re-fetch overwrites them. Frontend: the popup text says Klasa 5 i 6 are filled from the sintetika, the "Ponovo preuzmi" tooltip that they are written again, and a muted note beside it when a locked report kept its values. Checked on an untouched company (2026, row 3 BEAUTY FACTORY: no PB-1 data, every company-year table counted before): preliminary filled 6.431.325,61 / 5.694.344,00, the form's Knjigovodstveni rezultat -736.981,61 (loss); final skipped ("Konačni izveštaj još nije napravljen."); the two test rows removed, the company back to 0 rows everywhere. The user's settings and reports were not touched. `tsc` passes; not seen in the browser.
- Open: the companies fetched before this change (HARMONIJA 2025 / 2026) get Klasa 5 / 6 with "Ponovo preuzmi".

## 2026-12-13: Session 66: Simulation of additional expenses and incomes
User: an icon in the Klasa 5 and Klasa 6 fields to simulate additional expenses or incomes and see what the results might be.
### Completed
- **Backend** (`app/pb1.py`): `_calculator` takes `overrides` (input cells replaced, nothing stored); `simulate_pb1` / `POST /api/reporting-years/{year}/companies/{row}/pb1-simulation?report=` (`Pb1SimulationIn` expenses / income): the current and the simulated Klasa 5, Klasa 6, Knjigovodstveni rezultat, Poreska osnovica, Porez and Mesecna akontacija (tax and advance = the two closing rows after the variant's tax base, labels as the page shows them, so PPDG-1S gets "Porez (10%)"), and whether the base is a tax loss before / after. Works on locked reports (read only).
- **Frontend:** `SimulateButton` (lucide Calculator) as the adornment of Klasa 5 / Klasa 6 in `HeadFigures` (value stays right; the cells' min width already had room, the strip's width unchanged); `Pb1Simulation` dialog (two line editors, results table with Trenutno / Simulacija / Razlika, debounced 300 ms, "Poništi stavke", a note when the tax loss starts / ends, a note that the base is computed from the overruns); `Pb1Page` keeps which side is open.
- **Checked** read-only (nothing stored): FRIGOLAKTA 2025 preliminary current = the known values (base 247.576,74, Porez 37.136,51, akontacija 3.094,71); +100.000 expenses: Klasa 5 and the accounting result move by 100.000, base / tax unchanged; +500.000 income: accounting +500.000, base 245.076,74 (-2.500: the limit lines' Priznati iznosi rise with Klasa 6, so their overruns fall), Porez 36.761,51, akontacija 3.063,46. The route answers 401 without login; `tsc` passes. **Not seen in the browser** (extension not connected): the icon in the strip (layout rules: nothing wraps at 1536 px) still to be looked at. PDF: not concerned (nothing is stored).
### Open
- The form's tax base is the sum of the overruns, not the accounting profit: extra expenses don't change the tax. If the user expects the tax to follow the accounting result, that is a rule of the form to decide (not changed).
- Applying a simulation to the form ("Primeni") is not offered; nothing of it is stored.
- Then (user): numbers in XX.XXX,XX format. The shown amounts already were (`formatNumber` "#,##0.00"); the simulation's Iznos inputs were raw text. New `formatAmountTyping` (live: thousands ".", decimal ",", at most two decimals, leading minus, a "." typed at the end becomes ",", other characters dropped) and `formatAmountDone` (on leaving: two decimals, e.g. 1.000.000,00) in `src/lib/excel-format.ts`, used by `Pb1Simulation`. Checked with tsx: 1000000 -> 1.000.000, 1234,567 -> 1.234,56, -25000 -> -25.000, ",5" -> 0,5, "1234." -> 1.234,; on leaving 1.234,5 -> 1.234,50. `tsc` passes; not seen in the browser.
- Open: the PB-1 field editors (Klasa 5 / 6 and every amount field) still show the plain number while editing (e.g. 1234567,89); the same formatting can be applied there if wanted.
- Then (user): the simulation included in the expenses (the form shows it) and a very visible label while it runs. Backend: `Pb1Simulation` (expenses, income), `build_pb1_table(form, simulation)` (`_simulation_overrides`: C3 / D3 + additions; values of C3 / D3 replaced and flagged `simulated`; every cell `editable=False`; `Pb1Table.simulation`), `GET .../pb1/{tab}?sim_expenses=&sim_income=` (finite numbers only, 422 otherwise); `simulate_pb1` unchanged. Frontend: `usePb1(..., simulation)` (query params, reload on change); `Pb1Page` owns the lines (`simLines`, reset on another company / report), sends their sums debounced 400 ms to both loads; `SimulationBanner` fixed at the bottom (golden frame, pulsing dot, "Simulacija u toku", +rashodi red / +prihodi green, "Izmeni simulaciju", "Završi simulaciju"; shown while the popup is closed); a golden outline round the strip and form; Klasa 5 / 6 cells golden with a ring. The popup: "Završi simulaciju" and "Prikaži na obrascu".
- Checked read-only (FRIGOLAKTA 2025 preliminary, +100.000 expenses, +500.000 income): C3 2.808.783,39 -> 2.908.783,39 and D3 1.778.299,20 -> 2.278.299,20 flagged simulated; accounting -1.030.484,19 -> -630.484,19; base 245.076,74, Porez 36.761,51, akontacija 3.063,46 = the popup's figures; Uporedo follows (C6 / C7 / C8 and their Index); no cell editable; a zero simulation gives the normal, editable form. Nothing stored. Without login the route answers 401. `tsc` passes. **Not seen in the browser** (extension not connected): the bar's position over the page and the outline round the sticky strip still to be looked at. PDF: not concerned (built from the real values).

## 2026-12-13: Session 67: Lines 1 and 3 from Klasa 5 / Klasa 6
User: line 1 takes Klasa 6 - Klasa 5 and Ostvareni iznos is populated as well; when the result is negative line 3 gets the amount (Klasa 5 - Klasa 6); those fields not editable by hand.
### Completed
- PDP (`app/pb1_formulas.py`, `PROFIT_LOSS_FORMULAS`): C7 / D7 `=IF(D3>C3,D3-C3,0)`, C9 / D9 `=IF(C3>D3,C3-D3,0)` (D7, C9, D9 new, in `ADDED_FORMULAS`; C7 unchanged). PPDG-1S (`app/pb1_ppdg.py`): the same in line 1 (row 107) and line 2 Gubitak (row 108). As formula cells they are read-only and hatched on the page, follow Klasa 5 / 6 at once (also a simulation and a TIM fetch), and are in the PDF. Their overruns (E) are 0; the tax base doesn't change through them.
- Interpreted "klasa5 - klasa6 < 0" as the loss case (Klasa 6 - Klasa 5 < 0), as the form's line 3 Gubitak is.
- Checked read-only: the workbook formula check passes (89 computed cells, no ERROR); FRIGOLAKTA 2025 (loss): line 1 0, line 3 1.030.484,19 in C and D, base 247.576,74 unchanged; 1. OKTOBAR 2025 (profit): line 1 35.920.000,00 in C and D, line 3 0, base 50.000,00 unchanged; with a simulation +5.000.000 expenses line 3 6.030.484,19; PPDG formulas with K5 1.000 / K6 3.500 -> line 1 2.500, K5 5.000 / K6 2.000 -> line 2 3.000; the PDF builds. No migration, nothing stored or deleted.
- Found: 1. OKTOBAR 2025 preliminary had D7 typed by the user (35.820.000,00); it is now replaced on screen by the formula (35.920.000,00); the stored value is kept, unused.

## 2026-12-13: Session 68: Editing during a simulation, only Ostvareni iznosi in the closing lines, line 69 tax base
User: fields editable while simulating; lines 1, 3, 59, 60, 61, 62 keep only the middle column; a third section "V. Poreska osnovica" with line 69 (62+68) > 0 as the taxable amount; last rows hidden by the banner; table font +3 px. Decisions (user, asked): lines 59 / 60 show today's overrun sums; line 69 is the tax base; 65, 66, 68 computed; PPDG-1S the same.
### Completed
- Simulation: every field stays editable (saved as a real value) except Klasa 5 / 6; `usePb1` reloads the simulated form after a save. Popup texts updated.
- Form: lines 1, 3, 59-68 show only Ostvareni iznosi (`hidden_cells`; also 63-68 by the user's choice). New formulas D74 (line 59 = the signed overrun sum, was the tax base), D75 (loss sum), D77 = 59-61, D81, D82, D84; C86 (tax base) = line 69 = 62+68 when positive. Preliminarni G13 reads line 61 from D76. Rows 85 / 86 shown as section "V. Poreska osnovica" and line 69 at the end of the form (`closing_lines`); the strip's Porez / akontacija unchanged. PPDG-1S: lines 1, 2, 51-60 and line 61 the same way.
- Layout: table font 17 px; room for the simulation banner (`pb-32`, `--sim-reserve` in the table max heights).
- PDF: follows (built from the table: hidden cells empty, section V in the form table; the closing tiles no longer skip their first figure, which was the base).
- Checked read-only: workbook formula check passes (83 computed cells, no new ERROR); FRIGOLAKTA 2025: line 3 1.030.484,19, line 59 247.576,74, line 60 -247.576,74, line 62 and 69 247.576,74, Porez 37.136,51 (unchanged, no capital gains / previous losses); 1. OKTOBAR 2025: line 69 50.000,00, Porez 7.500,00; PPDG sample values (line 51 1.000, 53 100, 55 500, 56 200, 59 50 -> 54 900, 57 300, 60 250, base 1.150); simulation +500.000 income: D3 not editable, other fields editable; PDF builds; tsc OK. No stored value was in a hidden cell (checked), nothing stored or deleted.
### Open / next tasks
- The tax base can't be negative any more, so a tax loss (LOSS_RULES, "Porez i mesečna akontacija su 0.") never shows; the loss is line 60. Not checked in the browser.
- Then (user): line 59 stayed 0,00 in a simulation with income > expenses (it summed only overruns, and line 1's overrun is always 0). Now line 59 = line 1's amount (D7) + the other lines' overruns, line 60 = line 3's amount (D9) + the others' loss sum; PPDG-1S lines 51 / 52 with lines 1 / 2. This makes the accounting profit taxable. Checked read-only: HARMONIJA 2026 sim (+100.000 / +2.000.000): line 59 and 69 1.163.018,39, Porez 174.452,76; FRIGOLAKTA 2025 real unchanged (line 1 = 0); 1. OKTOBAR 2025 real: line 59 / 69 35.970.000,00, Porez 5.395.500,00 (was 7.500,00). The PDF follows (built from the table).
- Then (user): lines 4 / 5 from the synthetic report: a fetch with the synthetic report writes line 4 (D11) = Potražuje of konta 670x and line 5 (D12) = Duguje of konta 570x into every editable report, like Klasa 5 / 6 (PPDG-1S: lines 3 / 4). Checked: unit sums (6700 + 6701 Potražuje, 5700 Duguje; 6710 / 5790 not counted); HARMONIJA has no such konta (0,00); no fetch done (it writes to the database). Line numbers on Poreski bilans centred horizontally and vertically. PDF unchanged (its # column stays as it was; not requested).

## 2026-12-13: Session 69: Konto picker with checkboxes and kept choices; line 62 only its value
### Completed
- Line 62 (row 77): its Konto hidden too, so only the value in Ostvareni iznosi remains (PPDG-1S line 54 the same). C and E were already empty.
- "Izbor iz konta": a checkbox per konto (instead of clickable amounts) and a select of the summed column; default konta per field from its Konto column (and 670x / 570x for lines 4 / 5), marked "podrazumevano"; the choice is stored per company field when the sum is written (`pb1_konto_choice`, migration 0027, global policy: per company, cascade) and reset with "Vrati podrazumevana konta". API GET / PUT / DELETE `.../tim-report/konto-choice/{tab}/{cell_row}/{column}` (`app/tim.py`).
- Both konto popups (preview and picker) always fill the window height; the table takes the rest.
- Checked: alembic upgrade + check clean; defaults on HARMONIJA 2026 (line 10 -> 5627; line 28 -> 4890, 4895 Potražuje; lines 4 / 5 670 / 570 with no such konta); PUT stored and was seen from 2025 (same company), DELETE back to defaults, bad column 422; the test row removed (table empty as before); tsc OK. Not checked in the browser.
- PDF: unchanged (the picker isn't in it; line 62's Konto was empty there).
- Then (user): "Izbor iz konta" got tabs Svi / Rashodi (5) / Prihodi (6) (the footer sums the tab's konta) and a range box: "45-46" checks konta 4500-4599 (the start's prefix up to, not including, the end's), "5627" / "554" every konto starting with it, several at once ("45-46, 5627"); "Odznači raspon" unchecks; an invalid token is named in red. Checked: range parsing on sample konta (45-46 -> 4500, 4535, 4599, not 4600; 554 -> 5540, 5541; 5-6 -> class 5; 46-45 and "abc" refused); tsc OK. Not checked in the browser. PDF unchanged.
- Then (user): "Izbor iz konta" opens on Rashodi for lines of III Usklađivanje rashoda and on Prihodi for IV Usklađivanje prihoda (`default_group`, from the line's section heading); new default summed column "Rashodi Duguje, prihodi Potražuje" (`auto`: class 5 Duguje, class 6 Potražuje, others Saldo; per konto in the sum and the table's highlight); the field's default konta always listed above the table with their ranges (554 -> 5540–5549) and the konta found. Checked on HARMONIJA 2026: line 10 (5627) and line 24 (554) rashodi / auto, line 28 ("480 489 Potrazni saldo") Potražuje, IV lines prihodi, lines 4 / 5 svi with Potražuje / Duguje; PUT "auto" stored and reset (table empty again); tsc OK. Not checked in the browser. PDF unchanged.
- Then (user): line 4 also takes konta 672x (Potražuje) and line 5 572x (Duguje), in the automatic fill after a fetch and as default konta of the picker (`SALE_LINES`). Checked: sums on sample konta (6700 + 6720 = 150, 6710 not; 5700 + 5721 = 37, 5710 not); defaults of lines 4 / 5 on HARMONIJA 2026: 670, 672 / 570, 572.
- Then (user): "by default populate values in the table when you have the report": every fetch with the synthetic report now writes, besides Klasa 5 / 6, every Ostvareni iznosi field that has konta (kept choice, else defaults; `field_values`, `konto_sum` in `app/tim.py`; lines 4 / 5 are part of it, `sale_totals` removed), into each editable report. Checked on HARMONIJA's 2026 konta: 11 fields (line 10 = 75,99, line 28 = 1.316.544,40 Potražuje of 4890 + 4895, the others 0,00); written end to end into the empty 2026 row 3 (preliminary; final not created), tax base then 1.316.620,39; the test values removed (company back to 0 edits). Texts on the gate / refetch tooltip updated. Open: already fetched reports get the values only with "Ponovo preuzmi" (needs the TIM key again).
- Then (user): "Izbor iz konta" has "Upiši bez minusa": the sum is written without its sign (-500.000,00 -> 500.000,00), "Upisuje se: …" shows the value written; kept with the field's choice (`pb1_konto_choice.absolute`, migration 0028, default false) and used by the automatic fill (`field_values`). Checked: alembic upgrade + check clean; konta 3400 + 3410 Saldo -301.422,57 -> fill -301.422,57 / with the option 301.422,57; the test choice removed. The user's own choice (FER VREDNOST 2026 row 125, line 28: 4890, 4893, 4895 Saldo, 18:04) untouched. tsc OK.
- Then (user): "Izbor iz konta" got three more tabs: Aktiva (classes 0–2), Pasiva (class 4) and Kapital (class 3); Kapital is its own tab, so Pasiva shows class 4 only. Each tab sums its konta in the footer ("Ukupno aktiva (klase 0–2)" …; `GROUPS` in `TimAccounts.tsx`). tsc OK; not checked in the browser.
- Then (user): the tab titles without the classes: Svi, Rashodi, Prihodi, Aktiva, Pasiva, Kapital (the totals row still names the classes).
- Then (user): line 60 = the negative amount of line 59, not shown when line 59 is not negative. Line 59 now also subtracts line 3 (D74 = D7 - D9 + overruns: one result as in the official 59 / 60), line 60 `=IF(D74<0,-D74,0)` shown empty at 0 (`blank_zero_cells`, `Pb1CellOut(formula=True)`); PPDG-1S lines 51 / 52 the same. Checked read-only: FRIGOLAKTA 2025 59 = -782.907,45, 60 = 782.907,45, 62 / 69 / Porez 0 (was 247.576,74 / 37.136,51 because line 3 wasn't subtracted); 1. OKTOBAR 59 = 35.970.000,00, 60 empty; HARMONIJA 2026 59 = -736.981,61, 60 = 736.981,61; PPDG 51 / 52 likewise; formula check passes (83 cells); PDF builds (line 60 empty there too).

## 2026-12-13: Session 70: The simulation is kept; Home shows it
User: the simulation should stay when the report is closed and go on next time; the company list shows that a simulation is under way.
### Completed
- `pb1_simulation` (migration 0029; YEAR_TABLES: not carried, cascade with company_year): per company year and report the lines (side, description, amount text, value) and the sums. API `GET` / `PUT .../pb1-simulation/lines?report=` (`simulation_lines`, `save_simulation_lines`; no lines = removed). `Pb1Page` loads the lines of the open report and stores every change (600 ms debounce, `keepalive` when the page / report is left); empty lines are not stored.
- Home: `GET /companies` returns `simulations` (row -> reports with a non-zero simulation); the Actions column shows a golden pulsing "Sim." button (`SimulationMark`) that opens the report.
- Checked: alembic upgrade + check clean; save / list / read / end on 2026 row 3 (test rows removed, table empty); company list marker on and off; bad report 422; tsc OK. Not checked in the browser. PDF unchanged (the simulation is never in the report).
- Fix (user: nothing was kept): the page took the report from `data.report`, which the API leaves out when it is the default ("preliminary", `response_model_exclude_defaults`), so on a preliminary report the simulation was never loaded or stored (the log had only the calculations, no "kept"). Now `loadedReport = data ? report : undefined` (the resolved report). tsc OK; not checked in the browser.

## 2026-12-13: Session 71: Work steps before the form (Preuzimanje, Provera salda), company type change
User: a page for fetching the report before PB-1 / PPDG-1S, with a specification per Aktiva, Pasiva, Kapital, Rashodi, Prihodi; a next page with the konto balances (class 4 with a debit balance = missing expenses) where the amount can be included in the expenses as a simulation entry, in its own section of the simulation popup; then the form; links between them from the form; the company type changeable, carefully.
### Completed
- Backend: `TimAccountsOut.groups` (`group_totals`) and `findings` (`balance_findings`, class 4 with Saldo > 0); `Pb1SimulationLine.origin` / `konto` (JSONB, no migration); `app/company_info.py`: `GET .../info`, `PUT .../form-type` (refused once the preliminary report is done; `change_log` col TIP).
- Frontend: pages `CompanyFetchPage` (`/preuzimanje`) and `CompanyBalancePage` (`/salda`); `CompanySteps` / `CompanyStepHeader` / `NextStepButton`; `CompanyTypeCard` (select + confirmation `AlertDialog`); `TimFetchCard` taken out of `TimReportGate`; `useCompanyInfo`; konta components of `TimAccounts.tsx` exported (`AccountsTable` with `className`, `KontoGroupTabs`, `SearchBox`, `BalanceAlert`, `ClassTiles`); `Pb1Simulation`: section "Rashodi iz provere salda", stored lines keep origin / konto, the text no longer says the simulation isn't kept; `Pb1Page`: step bar in the header, form label PB-1 / PPDG-1S, redirect to step 1 while nothing is fetched.
- Checked: FER VREDNOST 2026: groups Aktiva 33, Kapital 4, Pasiva 26, Rashodi 46, Prihodi 5 konta; findings 4360 (5.973,23), 4720 (265,35), 4790 (3.197,26). Type change PDP -> PPDG-1S on 2026 row 3 in a rolled-back transaction (one change_log row; nothing kept). tsc OK; Vite serves every new module. **Not checked in the browser** (extension not connected).
- PDF unchanged (the steps and the simulation are not part of the report).
### Open / next tasks
- Further balance rules for Provera salda (e.g. other classes) to be defined by the user.
- The final report's simulation can be filled on step 2 before the final report exists; it shows once the final report is created.

## 2026-12-13: Session 72: Download page only downloads; type change in the settings
User: the first page only downloads the report and is restyled; the company type is changed in the settings, not on the download page.
### Completed
- `CompanyFetchPage` rewritten: one centred panel (status bar: fetched / not, the TIM company; part cards with what is stored per part; the fetch button with a progress bar; "Upisano u obrazac" per report; footer "Dalje: Provera salda"). No specification and no type there.
- The specification (Klasa tiles, group cards) moved to step 2 `CompanyBalancePage`; a group card selects the group of the konta list there.
- Type change: `CompanyTypeCard` removed; `CompanyTypeDialog` (`CompanyTypeButton` in the Tip cell of Izmena podataka firmi, `CompanyTable` `onTypeChanged`, `GfiTableView` reloads). shadcn `radio-group` added (its `cn` import fixed, the stray `cn` package uninstalled).
- tsc OK; Vite serves the modules. Not checked in the browser (extension not connected). Note: the backend's `--reload` hung after a broken intermediate save of `tim.py` ("Reloading..." without a new start), so the old code kept serving and the user still saw the Analitika column; the backend was restarted and serves the new code (checked in /openapi.json).

## 2026-12-13: Session 73: Empty konto fields filled when the form opens
User: Ostvareni iznosi fields with konta still empty (e.g. "Kamate zbog neblagovremeno plaćenih poreza …").
### Cause
The automatic fill runs only on a fetch; HARMONIJA 2026 (fetched 16:53) and 2025 (16:15) were fetched before it existed. Line 10 of HARMONIJA 2026 was then written by hand from the picker (18:51); line 28 (row 36, 1.316.544,40) stayed empty; 2025 also had no Klasa 5 / 6. FER VREDNOST and RACING (fetched later) were complete. The final reports are not filled while not created (the final report copies the preliminary one).
### Completed
- `fill_missing` + `POST .../tim-report/fill-missing` (app/tim.py): only empty fields, editable reports, non-zero sums. `Pb1Page` calls it when the form opens and reloads if anything was written.
- Dry run (save stubbed, nothing written): HARMONIJA 2026 -> D36 1.316.544,40; HARMONIJA 2025 -> C3 6.945.861,23, D3 7.272.340,00, D36 1.027.132,38; FER VREDNOST, RACING -> nothing. tsc OK. Not checked in the browser.

## 2026-12-13: Session 74: Analytic cards per konto instead of the whole analytic report
User: remove the analytic report from the download; clicking a konto's value fetches its analytic entries (a request per konto); konta already fetched are fetched again with a new download, and kept track of.
### Completed
- `tim_konto_analytic` (migration 0030; YEAR_TABLES: not carried, cascade). `app/tim.py`: `fetch_konto_analytic` / `konto_analytic`, `GET` / `POST .../tim-report/analytic/{konto}` (TIM analitika with `konto=`), entries with their analytic (TIM group under the konto); `fetch_tim_report` fetches every stored konto again (`analytic_refetched` / `analytic_failed`); `TimReportOut.analytic_konta`, `TimAccountsOut.analytic`.
- Frontend: `KontoAnalyticDialog`; `AccountsTable analyticFor` (values are buttons, "kartica" mark); Pregled konta, Izbor iz konta, Provera salda use it; download page: Sintetika only + the list of fetched cards and the refetch result; `fetchReport` sends synthetic only; Analitika removed from the old gate card.
- Checked against the live TIM server: FER VREDNOST 2026 konto 5627 (1 entry, 31,00), konto 4350 (425 entries, grouped by komitent); both test cards removed again (table empty). alembic upgrade / check clean; tsc OK; Vite serves the modules. The refetch on a new download was not run (it would replace the stored synthetic report and fill the form); not checked in the browser.

## 2026-12-13: Session 75: Lines 59-62 as "XX.XXX,XX RSD"
User: lines 59-62 formatted as XX.XXX,XX RSD; nothing in their Priznati iznosi.
### Completed
- `Pb1TabSpec.unit_cells` (PDP D74-D77; PPDG-1S D of lines 51-54), `Pb1CellOut.unit`; page `display()` and PDF `_cell_para` append " RSD". Priznati iznosi of lines 59-62 was already sent empty for every company (checked all 330 company years); nothing else changed there.
- tsc OK. PDF build and browser not checked (usage limit reached).

---

## 2026-12-14: Konto opens its analytic card; minimal footer of "Izbor iz konta"

### Completed
- Konta tables (Pregled konta, Izbor iz konta, Provera salda): clicking the konto number opens its analytic card (`KontoAnalyticDialog`), as the amounts do; the chevron alone opens the synthetic analytic rows (`AccountsTable`).
- "Izbor iz konta": the sum box and the dialog footer merged into one clean bar: "Vrati podrazumevana konta" (ghost) left; right "Bez minusa", "<n> konta · sada <current>" over the amount written (large, red if negative), Otkaži, "Upiši u polje". The repeated column name and the separate sum / written lines are gone (`TimKontoPicker`, `kontaCount`).
- Borders: the konta table (synthetic report, all three popups / pages) and the analytic card table have vertical lines between all cells (header, rows, totals), the last column without one.
- Analytic card: "Konto <number> · <name>" is the first header row of its table (sticky with the column headers, normal size); title "Analitička kartica", description the fetch info. Duguje, Potražuje and Saldo are styled apart: tinted header (`bg-brand/10 text-brand`), cells `bg-brand/5 font-medium`, totals `bg-brand/10`.
- Analytic card: the column "Analitika" is not shown any more (`HIDDEN_COLUMNS` in `KontoAnalytic.tsx`; still stored, not searched); "Ukupno" now sits in the Nalog column.
- Analytic card: the mouse resting on a Nalog (350 ms) opens a larger hover card with the financial order from TiM ERP: number, vrsta · podvrsta, Datum, Dokument, Status, Opis, its stavke (Konto, Analitika, Duguje, Potražuje, the card's konto highlighted) with totals and saldo, linked documents, Kreirao / Izmenio. Backend `GET /api/reporting-years/{year}/companies/{row}/tim-report/nalog/{nalog}` (`fetch_order` in `app/tim.py`) calls TIM `GET /api/v1/firme/{id}/nalozi?nalog=&godina=&maks_starost=3600` (TIM's own cache of an hour); nothing stored in our database, the page keeps the orders read while the card is open. Checked live: ZARO00001 (row 10, 2026) read in 1,3 s with 11 stavke. Added shadcn `hover-card` (fixed its `cn` import; the stray `cn` package uninstalled).
- Analytic card grouped by analytic (komitent, magacin, tekući račun): backend `_analytic_out` returns `analytics` (key, kind, code, name, count, in TIM's order; empty when the konto has none) and every row's analytic in `_analitika` (replaces the hidden "Analitika" text column; `HIDDEN_COLUMNS` removed). The page shows the analytics as subtables of the one table: no Analitika column and no side list (user's correction, 2026-12-14); a heading row per analytic (code · name (entries) and its Duguje / Potražuje / Saldo; a click picks it), its entries below. The picker is a searchable combobox right beside the konto's name in the table's first header row (`AnalyticPicker`; shadcn `popover` + `command` added, `cmdk` installed, their `cn` imports fixed and the stray `cn` package removed; the CLI's prompt to overwrite `dialog.tsx` was declined): "Komitent" (Magacin, Tekući račun) + the combobox with "Sve (50)" and every analytic (code + name); one picked shows only its subtable and the Ukupno of it. Checked on stored cards: 2040 50 komitenti / 149 entries, 2410 2 tekuća računa, 6142 1 magacin, 5200 none (plain table). Not checked in the browser (extension not connected).
- `npx tsc -p .` passes.

### Changes
- Button "Upiši zbir u polje" -> "Upiši u polje", checkbox "Upiši bez minusa" -> "Bez minusa". PDF report: nothing to change (konto popups are not in the report).

### Open / next tasks
- None new.

---

## 2026-12-14: Picking single analytic entries in "Izbor iz konta"

### Completed
- The analytic card opened from "Izbor iz konta" (click on a konto) has checkboxes: per entry, per analytic heading (komitent …) and for all shown entries; its first header row shows "Označeno n od N · <column> <sum>". A konto with only some entries picked shows "−" in the picker plus a "n stavki" badge (opens the card); all entries = the whole konto, none = unchecked; clicking a "−" konto checks it whole. The sum of the popup counts the picked entries.
- Backend: entry ids (`card_entries`, from the entry's values; repeats "#2"), `entry_amount` (PS order -> Duguje PS / Potražuje PS, others Duguje / Potražuje, Saldo = D - P), `konto_sum(..., entries, cards)`, `stored_cards`; the choice keeps `entries` (KontoChoiceIn/Out, `pb1_konto_choice.entries`, migration 0031 applied, `alembic check` clean); the automatic fill (`field_values`) sums the picked entries too.
- Verified: for all 22 stored cards (company year 504) and all 5 synthetic columns, picking every entry gives exactly the konto's synthetic sum; ids unique. `npx tsc -p .` passes. Not clicked through in the browser (extension not connected); no test write into the user's stored konto choices.

### Changes
- `KontoAnalyticDialog` gets `selection` / `onLoaded`; `AccountsTable` gets `partial`, `cardSelection`, `onCardLoaded`; `TimKontoPicker` keeps `entries` and the loaded cards' rows. The PDF report: nothing to change.
- The backend's `--reload` hangs here after a change ("Reloading..." and no new start): restart the backend after backend edits.

- The analytic card opened from the picker offers the same choice of the column summed as the picker ("Sabira se": Duguje, Potražuje, Saldo, Duguje PS, Potražuje PS, Rashodi Duguje / prihodi Potražuje; `ColumnSelect`, one shared value) beside "Označeno n od N · <sum>"; the card column it comes from is highlighted in the header.

### Open / next tasks
- A partial pick refers to one year's entries; carried to another year (the choice is per company) it adds nothing for that konto.

---

## 2026-12-14: Line 59 Dobit or line 60 Gubitak, never both

### Completed
- Poreski bilans: line 59 Dobit (D74) is shown empty while it is negative, i.e. while line 60 Gubitak shows the loss; line 60 was already empty without a loss. A result of exactly 0 shows 0,00 in line 59 only. PPDG-1S: lines 51 / 52 the same.
- New spec field `blank_negative_cells` (`Pb1TabSpec`, app/pb1_workbook.py; PDP (74, D), PPDG-1S (164, D)), applied in `build_pb1_table` (app/pb1.py) next to `blank_zero_cells`. D74 keeps the signed result, so D75 (line 60) and D77 (line 62) compute as before.
- Checked on every company year with PB-1 values: HARMONIJA 2026 preliminary (loss) 59 empty / 60 648.666,73; 1. OKTOBAR, SPORTSKO UDRUZENJE RACING, FER VREDNOST (profit) 59 value / 60 empty. No PPDG-1S company has values yet (rule in its spec checked).
- PDF report: built from the same table, so it follows (HARMONIJA PDF built without errors).

---

## 2026-12-14: One save notice, top right, fading out

### Completed
- "Sve izmene su sačuvane" was shown twice on PB-1 (autosave indicator + the message of "Sačuvaj izmene"). Now only `SaveStatus` shows it: a small notice fixed in the top right corner under the page header (all pages that use it: PB-1, Home, Izmena podataka firmi). "Sačuvano" fades out after 3 s; "Čuvanje…" and errors stay; a save confirmed before the page was opened is not shown again.
- `Pb1CompanyActions`: no success message any more (errors still shown). `useCellAutosave.flush` sets "saved" again when nothing is left, so "Sačuvaj izmene" brings the notice back.
- The error's button "Retry" is now "Pokušaj ponovo" (Serbian UI rule).
- `npx tsc -p .` passes. Not seen in the browser (extension not connected). Global Settings keeps its own save line in the PB-1 comments card (separate, immediate saves).
- "Izbor iz konta": the description under the title ("Ostvareni iznosi · <line>. Označite konta koja se sabiraju; izbor se pamti za ovo polje firme." and "Sačuvan izbor: …") removed at the user's request; kept only for screen readers (`sr-only`).

---

## 2026-12-14: Priznati iznosi without calculations in lines 56-62

### Completed
- Poreski bilans, column Priznati iznosi (C): no formula left in lines 56-62. Removed the workbook formulas C70 (line 57 = +C67), C74 (line 59, old Oporeziva dobit; hidden) and C77 (line 62 = C74 - C76; hidden) (`PRIZNATI_WITHOUT_FORMULA` in `app/pb1_formulas.py`). Line 57 Priznati is now a typed amount like lines 56 and 58; lines 59-62 Priznati stay not shown. Nothing else read these cells (C86 is line 69 since 2026-12-13); only E70 (overrun D70 - C70) reads C70.
- PPDG-1S: no Priznati formulas in its lines 48-54, nothing to change.
- Checked on every company year with PB-1 values or a PB-1 link (FRIGOLAKTA 2025 shows the workbook's 0 in C70, editable; the others empty, editable); the workbook formula check logs no error. PDF: built from the same table, follows. No stored edits existed in C70 / C74 / C77.

---

## 2026-12-14: Line 59 / 60 rule also after a change (fix)

### Completed
- The user still saw a value in line 59 next to line 60 in Ostvareni iznosi. Cause: the rule (59 empty while 60 shows the loss, 60 empty without a loss) was applied only when the form was loaded; after every saved field the page got the recomputed cells (`_computed_values`) without it, so line 59 showed its negative result again (and line 60 0,00).
- Fix: one rule `_blank` in `app/pb1.py`, used on load and in `_computed_values`; new flag `blank` on `Pb1CellOut` and `Pb1ComputedCell` (value None then). The cell keeps its amount format and unit, so a later change can show its value again. Frontend: `Pb1Cell.blank`, `displayValue` shows nothing, `use-pb1` patches `blank` with the value. PDF: `_cell_para` leaves a blank cell empty.
- Verified both paths: HARMONIJA 2026 (loss 736.905,62): 59 empty / 60 value; SPORTSKO UDRUZENJE RACING 2026 and 1. OKTOBAR 2025 (profit): 59 value / 60 empty, on load and in the values returned after a save. PDFs built. `npx tsc -p .` passes; backend restarted (new field in /openapi.json).

---

## 2026-12-14: Unlock the preliminary report, discard the final report

### Completed
- Preliminary report: "Otključaj" (confirmation) on a locked preliminary report: editable again, Home "Preliminarni" = 0, event `preliminary_unlocked`. Only while no final report exists and GFI is not marked as done (the database keeps GFI after the preliminary report); otherwise the button is disabled and the text beside it says what to do first (discard the final report / reopen GFI).
- Final report: "Odbaci konačni izveštaj" (red, confirmation warning that it is permanent) on a final report that is not marked as done nor submitted: every value of the final report and its simulation are deleted, the state goes back to "Napravi iz preliminarnog", event `final_discarded`.
- Backend: `Pb1Store.unlock_preliminary` / `discard_final` (app/pb1_store.py), `unlock_preliminary` / `discard_final_report` + routes `pb1-report/preliminary-unlock`, `pb1-report/final-discard` (app/pb1.py); `PB1_REPORT_EVENTS` + migration 0032 (CHECK of pb1_report_event.event), applied, `alembic check` clean. History panel labels for both. `npx tsc -p .` passes, backend restarted (routes in /openapi.json). PDF: nothing to change.

### Incident (my test, restored)
- I tested the flow on HARMONIJA CATERING ORIGINAL (2026, row 10) inside a transaction meant to be rolled back, but the PB-1 / GFI stores open their own sessions, so the steps were committed (18:06:29): final report marked done, unlocked, discarded (31 values deleted), GFI reopened, preliminary unlocked, Home statuses changed, 5 events + 4 change_log rows by user 't'.
- Restored at once: report state from the luka events (preliminary done 18:02:42, GFI done 18:03:19, final created 18:03:25, not done), the 31 final values (the final report had no edits of its own since its creation and the preliminary report was locked, so they are exactly `_preliminary_values`; original = value, by luka at the creation time), Home 1 / 1 / 0, the 't' rows deleted. Checked: final and preliminary reports equal in all 933 cells, no 't' rows left.
- Rule (memory): never run write paths against the dev database for a test.

---

## 2026-12-14: No "RSD" in lines 59-62

### Completed
- Poreski bilans, Ostvareni iznosi: lines 59-62 no longer show " RSD" after the value (`unit_cells` removed from the PDP spec; PPDG-1S lines 51-54 the same). Page and PDF (both read the cell's `unit`). Checked: rows 74-77 have no unit. Backend restarted.

---

## 2026-12-14: Line 69 updated at once (fix)

### Completed
- Line 69 Poreska osnovica stayed 0 on the page after line 68 (or another line it depends on) was changed, until the page was reloaded. Cause: line 69 is the closing row C86 shown as a form line with its value in column D (`_closing_line`), but the recomputed cells sent with every save (`_computed_values`) named only C86, so the page updated a hidden cell. Fix: for the closing rows shown as lines (`closing_lines`), the recomputed value is sent for column D too. PPDG-1S (its closing line) the same.
- Checked: HARMONIJA 2026 preliminary (line 63 = 35.000,00): line 68 = 35.000,00, line 69 = 35.000,00 on load and in the values sent after a save (rows 86 C and D); Porez 15% 5.250,00, Mesečna akontacija 437,50. Backend restarted.

---

## 2026-12-14: Year emphasized after the company name

### Completed
- PB-1 page and the step pages (Preuzimanje, Provera salda): the year is a badge right after the company name in the heading (`YearBadge` in `CompanySteps.tsx`: brand tint, semibold, tabular numbers) and no longer in the grey line below (form · tab · PIB). `npx tsc -p .` passes. PDF: unchanged (its title already names the year).

---

## 2026-12-14: "Predaja izveštaja" page (7 steps), step 1 Pregled

### Completed
- On the final report marked as done, "Označi kao predat" is replaced by "Predaja izveštaja" (saves, then opens `/companies/:year/:row/predaja/:step`, `SubmissionPage.tsx`): seven steps in a list on the left, the step in a card, previous / next buttons; header with "Nazad na obrazac", company name + year badge, form and PIB, the "Predato" badge.
- Step 1 Pregled: report steps as badges, a note while the final report is not done, four tiles (Bruto dobit / gubitak, Poreska osnovica, Porez (15% / 10%), Mesečna akontacija), the table Preliminarni | Konačni | Razlika. Backend `GET .../pb1-submission/overview` (`submission_overview`, `_report_figures` in app/pb1.py; read only). Checked read-only on HARMONIJA 2026 (both reports, base 35.000,00, tax 5.250,00) and SPORTSKO 2026 (only preliminary).
- Step 7 Potpisivanje i kompletiranje holds "Označi kao predat" (same confirmation, only when the final report is done). Steps 2-6: placeholders.
- `npx tsc -p .` passes; backend restarted (route served). PDF: unchanged (the page is not part of the report).

### Open / next tasks
- Steps 2-6 and the rest of step 7 to be defined by the user, one by one. Not clicked through in the browser (Chrome extension not connected).

---

## 2026-12-14: Submission step 2, closing classes 5 and 6 to class 7 (TIM)

### Completed
- Backend `app/tim_closing.py` (router `.../tim-closing`, registered in main.py): `GET` = TIM's overview of "Zatvaranje klasa 5 i 6" (date, warnings, existing ZAT_KL_56); `POST` {datum, potvrdi_upozorenja} = TIM makes the order ("Pravi nalog"), then a second request reads it back from TIM's order list (`dokument=ZAT_KL_56`, `maks_starost=0`) as the confirmation (`confirmed`). `class_seven`: the order's class 7 items summed per konto. `_call` in app/tim.py now takes `method` and a JSON `body`; TIM's 409 stays 409.
- Frontend `ClosingStep` (SubmissionClosing.tsx) in step 2: overview loaded on open, warnings, date + "Zatvori i pored upozorenja" + "Napravi nalog zatvaranja" with a confirmation; after it the order details with the confirmation badge, "Stavke finansijskog naloga", and "Iznosi preneti na klasu 7".
- Checked: the overview against the live TIM for HARMONIJA 2026 (4.5 s: date 31.12.2026, 3 warnings (1 order not balanced, 269 not finished, 3 documents not posted), no ZAT_KL_56 yet). The order itself was NOT made by me (it writes into TiM ERP: the user's action). `class_seven` checked on a sample order. `npx tsc -p .` passes; backend restarted.

### Open / next tasks
- Making the order and its confirmation not tried yet (first real run by the user). Deleting ZAT_KL_56 (TIM DELETE) not offered.

---

## 2026-12-14: Step 2, existing order first, deleting it

### Completed
- Opening step 2 first checks TiM ERP's order list for "Broj dokumenta" = ZAT_KL_56 (`_find_order`, no cache); when it exists only its data is shown (no warnings, the closing window is not read). Checked live on HARMONIJA 2026: found OK00001 (made by the user at 19:11, 17 items, 12.125.669,61 each side) in 1.0 s.
- Order view: the document number in an emphasized box, the facts (Nalog, Datum, Status, Vrsta, Kreirao) with more space in a framed row.
- "Obriši nalog": `DELETE .../tim-closing` -> TIM `DELETE /firme/{id}/zatvaranje-klasa-5-6` (only "u pripremi"), confirmation dialog, then the overview again. Not run by me (it deletes in TiM ERP).
- `npx tsc -p .` passes; backend restarted (GET / POST / DELETE served).

---

## 2026-12-14: Checkmark for a done submission step

### Completed
- Predaja izveštaja: a done step shows a green check instead of its number in the step list and a "Završeno" badge in its title. Step 2 is done while the order ZAT_KL_56 exists: `GET .../tim-closing/status` (`closing_status`, only the order-list check) when the page opens, updated by the step after every overview, making or deleting. Step 7 is done once the report is submitted. Checked live: HARMONIJA 2026 -> exists, OK00001. `npx tsc -p .` passes; backend restarted.

---

## 2026-12-14: Step 2 layout

### Completed
- "Osveži pregled", the "Broj dokumenta ZAT_KL_56" box and "Obriši nalog" moved into the step's title row (portal into the card title: `titleSlot` from SubmissionPage). The line "Salda klasa 5 i 6 se prenose na klasu 7 …" removed; the order's Opis is now one of the facts. Tables smaller: text-xs, compact cells, side by side on wide screens (Stavke 3/5, klasa 7 2/5). `npx tsc -p .` passes.
- Font size of the two step 2 tables back to normal (`text-sm`, user); the compact cells and the side-by-side layout stay.
- Step 2 "Stavke finansijskog naloga": the Analitika column removed (user).
- Step 2: TiM ERP's warnings before the closing are a red table (heading with the total count, # | Upozorenje | Broj dokumenata, counts bold red) instead of a plain list (user).

---

## 2026-12-14: Submission step 3, Zatvaranje tekuće godine

### Completed
- Backend `app/year_closing.py` (`build_closing`, `_spec`, `year_closing`; route `GET .../pb1-submission/year-closing?book=&tax=`, registered in main.py): the class 7 amounts of ZAT_KL_56 (step 2, live from TiM ERP; else the PB-1 accounting result on 7100) and the tax of the PB-1 / PPDG-1S form (final report once made, else preliminary) -> the order 7100/7110 -> 7200 -> 7210 (tax) + 7230 (rest) -> 3410 / 3510, 7210 -> 4810; the specification before / order / after per konto. Simulation: `book` and / or `tax` replace the real ones.
- Frontend `YearClosingStep` (step 3): the class 7 amounts of step 2, the simulation (inputs + four combination presets), tiles, the order grouped by its steps, the synthetic specification of class 7 after the order (and 3410 / 3510 / 4810).
- Checked (pure function, read-only): book profit + tax, book profit no tax, book loss + tax (3510 = 575.000 for loss 500.000 + tax 75.000), book loss no tax, profit smaller than tax: every order balanced, every class 7 konto 0 after it. Real data HARMONIJA 2026 (order OK00003): result 326.478,77, tax 5.250,00, 3410 321.228,77, 4810 5.250,00, order 979.436,31 each side. `npx tsc -p .` passes; backend restarted.

### Open / next tasks
- Booking the order in TiM ERP: TIM has no API for it yet (only ZAT_KL_56). Konto names in the order are ours (KONTO_NAMES), not read from TiM ERP.
- Step 3: hovering a row marks every row of the same konto in all its tables (class 7 from step 2, the order, both specifications): golden background with a golden left edge (user).
- Step 3: besides the same-konto rows (kept), hovering frames the counterpart values (blue ring, bold): the other side of the same posting in the order (e.g. hovering 7200 in posting 2 frames 7210 and 7230 Potražuje; in a loss 7210 frames 7230 Duguje) and those konta's "Nalog" cells in the specification (user).
- Step 3 layout: the class 7 amounts of step 2 are konto chips in the title row (konto + saldo; tooltip Duguje / Potražuje and the order); the simulation is behind a "Simulacija" toggle in the title row (off: panel hidden, real data).
- Fix: counterparts were found per step, so 7110 (75,99) framed both 7200 rows of step 1. Every order item now carries its `posting` (backend `ClosingItem.posting`: each 7100 / 7110 pair its own, 7200 / 7210 / 7230 one, 3410|3510 and 4810 one each); counterparts are the other side of the same posting. Checked on HARMONIJA data: 7110 posting 2 = 7200 D 75,99 only. Backend restarted, `npx tsc -p .` passes.
- Step 3: the class 7 state of step 2 is a small table again ("Klasa 7 pre naloga": konto + name, Duguje, Potražuje, Saldo), now in the title row (instead of chips); hovering its rows marks the konto like elsewhere. Tiles: Knjigovodstveni rezultat, Poreski rezultat (new: the form's tax base, backend `tax_base`, `form_label`), Porez na dobit, Dobit / Gubitak posle poreza. Checked HARMONIJA 2026 (no ZAT_KL_56 at the moment, so the PB-1 result on 7100): -736.981,61 / 35.000,00 / 5.250,00 / -742.231,61 (to 3510).
- Step 3: the title table at full size (normal font and padding, `shrink-0`, no wrapping inside; the title row wraps instead). The tile "Poreski rezultat (poreska osnovica)" says where it comes from (form, report, line 69 / PPDG-1S 61; backend `report_label`); checked: equal to the PB-1 strip value in both reports (HARMONIJA 2026: 35.000,00).
- Step 3 hover narrowed (user: "highlights everything"): an order row marks only itself and frames the counterparts of its own posting (no other rows of that konto in the order), plus its konto's row in the title table and specifications; a summary row marks only that konto's summary rows; no frames in the specifications any more.
- Step 3 specifications: a thick line (3 px, `GROUP_END`) between Konto/Naziv | Pre naloga | Nalog | Posle knjiženja | Saldo, in the headers, rows and totals (user).
- Step 3 title table "Klasa 7 pre naloga" larger: text-base, roomier cells (px-3, py-1.5 / py-2 header), amount columns at least 9 rem, saldo semibold, a light shadow (user).
- Step 3: its description "Prenos klase 7 na kapital i obavezu za porez" removed (card and step list; an empty description is not rendered) (user).
- Step 3: the capital row 3410 (profit) / 3510 (loss) glows in the order and in the specification: pulsing green / red background (1,6 s), bold, coloured text; keyframes and utilities in index.css (tokens, no animation with prefers-reduced-motion). Build checked: the CSS is generated (user).
- Step 3 order: in every posting the konto being closed comes first and the ending account last (7100 -> 7200, 7110 -> 7200, 7230 -> 3410 / 3510, 7210 -> 4810), whatever its side (`_close` sorts by the `against` konto). Checked: loss case 7230 then 3510, profit case 7230 then 3410. Backend restarted (user).

---

## 2026-12-14: Step 3 substeps, financial order draft

### Completed
- Step 3's description is back in the step list only ("Prenos klase 7 na kapital i obavezu za porez"; `cardDescription: false`, not in the card).
- Step 3 has two substeps (tabs): 1. Pregled (the existing content), 2. Finansijski nalog (`OrderDraft`): Broj dokumenta (ZAT_GOD), Datum naloga (31.12.), Opis, the order's facts, its postings in one line each (from -> to, amount), and "Napravi finansijski nalog" (disabled, with the note that the API is being prepared). Real data only; switching to substep 2 turns the simulation off. `npx tsc -p .` passes.

### Open / next tasks
- The API for making the year-closing order in TiM ERP (TIM automatizacija) and then wiring the button; whether Broj dokumenta / Datum / Opis should be stored.
- Step 3, substep 2: "Knjiženja naloga" shows the order's items as they will be booked (#, Konto, Naziv, Duguje, Potražuje, totals), each posting starting with a stronger line, the 3410 / 3510 row glowing (user).
- Step 3: the title table "Klasa 7 pre naloga" is hidden while the substep "Finansijski nalog" is open (shown on Pregled only) (user).
- Step 3, Pregled: a big "Pravljenje naloga" button at the end (centred, large) opens the substep "Finansijski nalog" (simulation off, scrolled to the top) (user).
- Step 3, substep 2 "Finansijski nalog": the fields Vrsta dokumenta and Podvrsta of the TiM ERP order (selects with TiM ERP's own lists, the same that TIM automatizacija checks a new order against: 26 Vrste, Podvrsta depends on Vrsta and resets on change, disabled when there is only one; default Ostala knjiženja / Nema), before Broj dokumenta (user). Not stored yet, like the other fields. `npx tsc -p .` passes.

---

## 2026-12-14: Step 3, the year-closing order made in TiM ERP

### Completed
- Backend `app/year_closing.py`: `GET` / `POST` / `DELETE .../pb1-submission/year-closing/order` (document default ZAT_GOD) through TIM automatizacija: GET = TIM `GET /firme/{id}/nalozi?dokument=&maks_starost=0` (exists or not); POST = TIM `POST /firme/{id}/nalozi` {vrsta, podvrsta, datum, dokument, opis, stavke} with the items of the real order (never the simulation), **no analytic codes** (user: these konta have none), refused while ZAT_KL_56 (step 2) is missing or the order has no items / doesn't balance; read back from the order list afterwards; DELETE = TIM `DELETE /firme/{id}/nalozi?dokument=` (only "u pripremi"). `tim_closing._find_order` takes the document number. Nothing stored.
- TIM automatizacija (sibling project, uncommitted): new route `DELETE /firme/{id}/nalozi?dokument=&vrsta=&godina=&bilo_koji_status=` (scope nalozi:unos; `pages/fin_nalozi.remove` -> `order_form.delete_existing`; sandbox too); its CLAUDE.md updated. **The running TIM server must be restarted** to serve it (checked: its openapi lists only get, post for /nalozi).
- Frontend: `SubmissionPage` reads the order when it opens (`yearOrder`); step 3 gets the checkmark while it exists; `YearClosingStep` opens on substep 2 "Finansijski nalog" while it exists (the tab shows a check too). Substep 2: no order = the form + "Napravi finansijski nalog" (confirmation; disabled with the reason while checking, without ZAT_KL_56, or invalid input); order exists = its data (Broj dokumenta, Nalog, Vrsta · Podvrsta, Datum, Status, Opis, Kreirao, its items with totals) and "Obriši nalog" (red, confirmation) + "Osveži".
- Checked: routes served by our backend (openapi); GET against the local TIM (2026, HARMONIJAEVENT: exists false). Making / deleting not run (it writes to TiM ERP). `npx tsc -p .` passes.

### Open / next tasks
- Restart TIM automatizacija for the DELETE route; the API key needs the scope `nalozi:unos` (else TIM answers 403, shown as "TIM automatizacija je odbila API ključ").
- The order is looked up by the document typed (default ZAT_GOD); the step's checkmark on opening checks ZAT_GOD only (another document number is not remembered).
- Step 3, substep 2: "Obriši nalog" and "Osveži" moved to the top, into the step's title row (portal `titleSlot`, small, like step 2) (user). `npx tsc -p .` passes.
- Predaja izveštaja: "Prethodni korak" / "Sledeći korak" are a bar stuck to the bottom of the window (`sticky bottom-3`, framed, shadow): large buttons naming the step ("3. Zatvaranje tekuće godine"), the next one filled in the brand colour, "Korak x od 7" with progress dots in the middle (current brand, done green; from md up) (user: "a lot more visible"). `npx tsc -p .` passes.
- Predaja izveštaja: the step list has a background (framed `bg-muted/60` panel, sticky under the header from md up; the current step a card with a brand border) (user).
- Step 1 "Pregled" gets its checkmark once "Sledeći korak" is clicked on it (user): kept in `pb1_report_state.overview_done_by/at` (migration 0033, applied; `alembic check` clean), `POST .../pb1-submission/overview-done` (`set_overview_done` in `app/pb1.py`; the first time counts), `overview_done` in the overview answer. Backend serves it (openapi checked); `npx tsc -p .` passes.
- Predaja izveštaja: step 1 "Pregled" counts as done as soon as any later step is done (derived in `done`, nothing stored) (user).
- The step list is full height: its panel (`bg-muted/60`, framed) stretches along the step card and is at least as tall as the window below the page header (`md:min-h-[calc(100svh-7.5rem)]`; no longer sticky) (user). `npx tsc -p .` passes.
- Step 2's "Obriši nalog" (ZAT_KL_56) is not possible while step 3's order ZAT_GOD exists (user): the button is disabled with "Najpre obrišite nalog ZAT_GOD (korak 3)." beside it (`ClosingStep deleteBlocked`, from `yearOrder`), and the backend refuses it with 409 (`delete_closing` reads ZAT_GOD first). Backend restarted (its reload hung again); `npx tsc -p .` passes.
- Predaja izveštaja: step 2 renamed "Zatvaranje klasa 5 i 6" (was "Knjigovodstveno zatvaranje klasa 5 i 6"; step list, card title, next / previous bar) (user).
- Predaja izveštaja: a loading bar above the step list and the step (user): a spinning icon, what is loading ("Učitavanje pregleda izveštaja…", "Provera naloga ZAT_KL_56 / ZAT_GOD u TiM ERP-u…", "TiM ERP pravi / briše nalog…", "Računanje naloga zatvaranja tekuće godine…"; joined with " · ") and a stripe sliding along its bottom edge (`animate-progress-slide` in index.css, still with reduced motion); its room (`min-h-10`) is kept so nothing moves. The steps report their work through `onBusy(source, label)` (ClosingStep "closing", YearClosingStep "year", OrderDraft "year-order"); a step that is loading shows a spinner instead of its number in the step list. `npx tsc -p .` and a build pass.
- Predaja izveštaja: the loading bar is rendered only while something loads (no reserved room any more; the page moves when it comes and goes) (user).
- Predaja izveštaja opened without a step (from the form, `/predaja`) goes to the last finished step (user): once the overview and the checks of ZAT_KL_56 / ZAT_GOD are back, it replaces the URL with that step (none finished = 1. Pregled); until then the card shows a skeleton and no step is marked current. An explicit step in the URL (step list, next / previous) is kept. `npx tsc -p .` passes.
- Predaja izveštaja: the loading indicator moved into the page header, left of the theme switch (the header slot of the search field, new `HeaderSlotContent` in `HeaderSearch.tsx`), so showing / hiding it moves nothing on the page (user): a pill with a spinning icon, the first thing loading, "+n" for more (all in its tooltip) and the sliding stripe. Prettier also re-wrapped the long lines of `HeaderSearch.tsx` (formatting only). `npx tsc -p .` passes.
- Predaja izveštaja: while the step statuses are read (and the last finished step is chosen), the card shows a moving waiting screen instead of the skeleton (user): `WaitingScreen`: a large spinner, one message at a time in random order (what is loading now plus a few fixed ones, e.g. "Sabiram klase 5 i 6"), each sliding in from below every 1,7 s with a shine moving along the text, and three bouncing dots, on a soft brand gradient; keyframes `waiting-slide-in` / `waiting-shine` / `waiting-dot` in index.css (tokens only, still with reduced motion). `npx tsc -p .` and a build pass.
- Predaja izveštaja: TiM ERP is no longer asked on every step change (user): the page is one route (`/predaja/:step?` in App.tsx), so changing the step keeps it, and it reads once, when Predaja is entered: the overview, step 2's closing overview (`GET .../tim-closing`, instead of `/status`), step 3's real year closing (`GET .../year-closing`) and the order ZAT_GOD. The steps get these copies (`ClosingStep cached` / `onData`, `YearClosingStep cachedReal` / `onReal` / `realPending`) and read again only on their buttons: step 2 "Osveži pregled", making, deleting; step 3 a new "Osveži" on Pregled (title row) and "Osveži" of the order; a simulation still asks the backend. When step 2 makes or deletes ZAT_KL_56, step 3's real data is read again (it is computed from it). Entering Predaja again (from the form) reads everything anew. `npx tsc -p .` and a build pass.

---

## 2026-12-15: Section subtotals removed, capital gains from the sale of property

### Completed
- Poreski bilans, both forms: the shaded section headings (I, II, III, IV, VII, VIII) no longer compute or show a subtotal in Prekoracenje (user). Display only: the tax base never read them.
- Capital gains / losses in Ostvareni iznosi are taken from the sale of property (user): PPDG-1S line 55 = line 3, line 56 = line 4; PDP line 63 = line 4, line 64 = line 5. Computed, read-only (user's choice).
- PDF report: follows both (no subtotals, the new values); built for one PDP and one PPDG-1S company.
- Checked: all 330 company years (every report, three tabs) compared before and after on a read-only connection: only these cells and what depends on them changed. `npx tsc -p .` passes. Not checked in the browser.

### Changes
- Removed: `SECTION_SUBTOTALS`, `SUBTOTALS`, `section_shown`, `subtotal_rows`, the cell flag `subtotal` (API, page, PDF).
- `_computed_values` no longer sends the values of hidden cells after a save (the page would have shown e.g. the Prekoracenje of line 55 until a reload).

### Open / next tasks
- HARMONIJA CATERING ORIGINAL 2026 (row 10, both reports) had 35.000,00 typed in line 63 while line 4 is empty: line 63 is now 0, so its tax went from 5.250,00 to 0. The typed value is still stored, not used.

---

## 2026-12-15: Mesecna akontacija without capital gains

### Completed
- Mesecna akontacija is computed from the regular business profit only (PDP line 62 x 15 %, PPDG-1S line 54 x 10 %, / months), whether or not there is a capital gain; the tax stays due on business profit + capital gain (line 69 / 61) (user). A business loss with a capital gain: tax due, advance 0.
- Uporedo (this year) and Preliminarni rezultat: their advance comes from the tax typed there, less the tax on capital gains (line 68 / 60), never below 0. Uporedo's previous year has no capital gains data: unchanged.
- The strip, the PDF, the simulation and the Predaja overview read the same cells, so they follow; the overview's hint says "Porez na redovnu dobit, bez kapitalnog dobitka / 12 meseci".
- Checked: calculated cases for both forms (loss + gain, profit + gain, profit only) and all 330 company years before / after, read-only. Not checked in the browser.
- Predaja izveštaja, step 1 Pregled: the explanation "Akontacija poreza za <year+1>. godinu" under the tiles (user): the rule, a sentence for the company's case (gain without profit / both / profit only / none) and a table splitting the tax and the advance into regular profit and capital gain (`advance_parts` in the overview answer, from the report shown). The advance tile's hint shortened to fit its line. PDF report: nothing to change (Predaja is not in it). `npx tsc -p .` passes; not checked in the browser.
- Predaja izveštaja: a step can be opened only when every step before it is finished (user): locked steps in the list (lock icon, tooltip with the step to finish), "Sledeći korak" disabled with the reason, a locked step's address goes to the step to finish first; the card waits until the statuses are read. Finished steps always open. Steps 4-6 are not implemented (`pending`), so they don't lock step 7; remove the flag when each is built. "Sledeći korak" on step 1 stays there with an error if marking it fails. Frontend only: the backend's `pb1-report/submitted` doesn't check the TiM ERP orders. `npx tsc -p .` and a build pass; not checked in the browser.

---

## 2026-12-15: Submission step "GPDG" for PPDG-1S companies

### Completed
- Predaja izveštaja of PPDG-1S companies has a step "GPDG" (Godišnji porez na dohodak građana) after Pregled (user): the PPDG-1S tax base and tax combined with the person's other income, calculated by čl. 87-89a (`app/gpdg.py`). Form, autosave, calculation table; finished with "Sledeći korak". PDP unchanged (7 steps).
- Migration 0034 (applied, `alembic check` clean): table `pb1_gpdg`, `reporting_year.average_annual_wage` (one official value per year for every company). A company with GPDG data can't be deleted.
- Checked: the calculation with test cases (both rates, deduction limit, under 40, non-resident, credit); the logic of saving, finishing and refusals with an in-memory stand-in for the database session (a real save to PostgreSQL not run); reading on the live database; `npx tsc -p .` and a build pass. Not checked in the browser. PDF report: nothing to change.

### Changes
- Messages that named steps by number ("korak 2", "korak 3") name the step itself: the numbers differ between PDP and PPDG-1S.

### Open / next tasks
- The user will give a report with the person's income to be loaded into the lines of the form.
- To confirm with the user: the business income includes the capital gain (line 61 = 54 + 60).

---

## 2026-12-15: GPDG, the official average wage

### Completed
- The average annual wage of the GPDG step is fetched from the Statistical Office of Serbia (`app/average_wage.py`; user): gross monthly average x 12 of the year, or of the year before while it is not published (then marked as provisional and replaced by itself once published). 2026 now uses 2025: 151.086 x 12 = 1.813.032,00. Net / gross checked against the published non-taxable amounts of 2023, 2024 and 2025.
- Migration 0035 (applied, `alembic check` clean): `reporting_year.average_wage_source_year`.
- A submitted report keeps the wage it was submitted with (`pb1_gpdg.data.submitted_wage`).
- Checked: reading the live data; the rules with an in-memory stand-in for the database session (a real save to PostgreSQL not run); `npx tsc -p .` and a build pass. Not checked in the browser.

---

## 2026-12-15: Submission step "Ukupna obaveza za porez" (PPDG-1S)

### Completed
- Predaja izveštaja of PPDG-1S companies: a step after GPDG with the specification of the total tax due (user): PPDG-1S (regular profit, capital gain) + GPDG (10 % part, 15 % part, credit), three tiles, notes (advances paid not subtracted, next year's advance not included, no other income typed in, provisional wage). Finished with "Sledeći korak". PDP unchanged.
- Migration 0036 (applied, `alembic check` clean): `pb1_gpdg.total_done_by/at`.
- Checked: JBNEVENA read-only on the live database, finishing with an in-memory stand-in; `npx tsc -p .` and a build pass. Not checked in the browser. PDF report: nothing to change.
- "Štampaj PDF" in the step's title row (user): the specification as a one-page PDF in a new browser tab (`app/tax_total_pdf.py`, `GET .../gpdg/total/pdf`), same amounts and notes as on the page, in the look of the PB-1 report (its page header moved into `_page_decorator`, shared). Built for JBNEVENA (read-only) and looked at; the PB-1 PDF still builds. `npx tsc -p .` passes.
- The GPDG part of the specification (page and PDF) shows how the base is reached: Dohodak, Neoporezivi iznos (three average annual wages), Lični odbici, Poreska osnovica (user: the non-taxable amount). `npx tsc -p .` passes; the PDF looked at.

---

## 2026-12-15: GPDG step, non-taxable amount at the top and PDF

### Completed
- GPDG step: four tiles at the top (Dohodak, Neoporezivi iznos, Poreska osnovica, Godišnji porez za plaćanje) and "Štampaj PDF" in the title row (user): key figures, the person's data, income per kind and the calculation (`app/gpdg_pdf.py`, `GET .../gpdg/pdf`); it saves the last changes first and opens in a new tab.
- Checked: PDF built for JBNEVENA (read-only) and looked at; `npx tsc -p .` and a build pass. Not checked in the browser.
- The PDF reports of PPDG-1S companies (the form's report, GPDG, the total tax) are titled "Izveštavanje o porezu na dohodak građana" in the page header, footer and file properties (user); PDP reports unchanged. Built and checked for both types.

---

## 2026-12-16: PPDG-1S amortization lines 21 and 22

**Completed**
- PPDG-1S Poreski bilans (user): line 21 "Ukupan iznos amortizacije obračunat u finansijskim izveštajima" adds its whole amount to the tax base, line 22 "Ukupan iznos amortizacije koji se priznaje za poreske svrhe" (accepted by PURS) deducts its whole amount. Before, both counted only by their overrun max(Ostvareni - Priznati, 0), so a line 22 with the same amount in Priznati and Ostvareni (JBNEVENA 2026 final: 2.180.767,67 in both) deducted nothing. Now their Prekoracenje = Ostvareni (`WHOLE_AMOUNT_LINES`, `=IF(D<>0,D,0)`), signs in line 51 / 52 unchanged (+21, -22), their Priznati iznosi hidden (`Pb1Cell.hidden`; JBNEVENA's stored C130 kept, unused).
- Verified through the API on JBNEVENA 2026: final report lines 21 / 22 Prekoracenje 2.184.111,17 / 2.180.767,67, Poreska osnovica 56.650.479,65 (net +3.343,50 from amortization). PDF of the final report builds (same `build_pb1_table`, so it shows the same values; no PDF code change needed). PDP unchanged.

**Changes**
- `backend/app/pb1_ppdg.py`: `WHOLE_AMOUNT_LINES`, the E formulas of lines 21 / 22, Priznati hidden on them. CLAUDE.md: the rule in the PPDG-1S paragraph.

**Open / next tasks**
- PDP has the same pair (line 20 amortization in the financial statements +, line 21 for tax purposes -) still counted by overrun; to be decided by the user.

---

## 2026-12-19: Predzaključne radnje, knjigovodstvena amortizacija (frontend and backend, TIM not connected yet)

### Completed
- New first work step of a company year **"Predzaključne radnje"** (`/companies/:year/:row/predzakljucne`, `PreClosingPage`), before Preuzimanje → Provera salda → the form; always open (it doesn't need the report). In `CompanySteps` (`CompanyStep` "predzakljucne"). It has one tab per action; the first is **Knjigovodstvena amortizacija** (`PreClosingDepreciation`): every booked depreciation calculation of the year in TiM ERP ("Obračuni knjigovodstvene amortizacije, otpis, korekcija": Datum, Vrsta, Status, Nab. vrednost, Ispr. vrednosti) with its "Stavke obračuna" (Šifra, Naziv, Količina, Nabavna vrednost, Ispravka vrednosti, totals), and tiles for the booked depreciation (sum of Ispr. vrednosti of the "Amortizacija" calculations), the number of calculations and the last date. If the year has none: "Napravi obračun amortizacije" with a date field (default: the last day of the current month in the year; must be the last day of a month in the year; a later date covers several months, 31.12. the whole year) and a confirmation dialog. "Osveži iz TiM ERP-a" reads again; on first opening it reads at once.
- Backend `app/tim_amortization.py` (`GET .../tim-amortization` = stored read, `POST .../refresh`, `POST ...` {datum}); what was read is stored in the new table `tim_amortization` (migration 0037, per company year, JSONB, replaced by a new read; `YEAR_TABLES`: not carried, cascade).
- **The TIM side doesn't exist yet** (user: connect the two apps later). The module calls a planned TIM API, described in its docstring: `GET /firme/{id}/amortizacija?godina=` and `POST` the same with {datum} (TIM: Unos, Sačuvaj, Opcije > Automatsko pravljenje stavki > "Napravi stavke" in iframe IF1, then read the items). While TIM answers 404 the page shows "Još nije povezano" (501).
- Checked: `alembic upgrade head` (0037) and `alembic check` pass; the routes are in `/openapi.json`; date checks and totals tested on sample data (no database writes); `npx tsc -p .` passes. Not checked in the browser. PDF report: nothing to change (the step isn't part of the report).

### Open / next tasks
- Done the same day (see below): tim-automation has the routes.
- Whether the booked depreciation fills PB-1 line 20 (PPDG-1S 21), and whether the tax depreciation (TiM ERP "Obračuni poreske amortizacije") becomes the next tab and fills line 21 (PPDG-1S 22).
- The other Predzaključne radnje the user is going to name.

- **Connected to TIM automatizacija** (same day; tim-automation `public_api/routes_amortizacija.py`, scope `amortizacija:obracun`, still uncommitted there): the routes match the planned contract (paths, `{datum}` body, field names under `podaci`). Changed here: the temporary 404 → 501 "Još nije povezano" mapping is removed (a 404 from TIM now means the key may not read the company) and so is the page's "not connected" notice; TIM's 400 / 422 refusals (e.g. `nema_stavki`, a wrong date) reach the user as 422 with TIM's message (`_call` in `app/tim.py`, for every TIM call; 409 `obracun_postoji` / `obracun_u_toku` stay 409); `zbir_stavki_slaze` is kept and a calculation whose items don't add up shows "Zbir stavki se ne slaže sa obračunom"; if the read back after making a calculation fails, the new calculation is added to the stored list instead of losing it. Checked: a TIM-shaped answer (from its sandbox code) parsed, routes live after a restart, `npx tsc -p .` passes. Not run against TIM (live or sandbox) and not checked in the browser.
- Predzaključne radnje page content is a centred column, at most 1024 px wide (`max-w-5xl`, user).

- **Knjiženje amortizacije** (user, same day; tim-automation `POST /firme/{id}/amortizacija/knjizenje`, scope `amortizacija:knjizenje`, still uncommitted there): every calculation not yet booked (status other than "knjiženo") has "Proknjiži…" on its card. The dialog first opens TiM ERP's window "Knjiženje" without pressing anything (`samo_pregled`) and shows its fields and the button that will be pressed; "Proknjiži" then books it. Backend `POST .../tim-amortization/booking-preview` and `.../booking` {id} in `app/tim_amortization.py`.
- **The financial order of the booking** (user): after booking, the order numbers in TiM ERP's links on the calculation (`veze`, e.g. OSAM00012; `order_numbers`) are read with `fetch_order` (TIM `GET /firme/{id}/nalozi?nalog=`, scope `nalozi:citanje`) and stored with the booking in `tim_amortization.data["knjizenja"][calc id]` (who, when, links, orders, TiM ERP's messages); a later read of the calculations keeps them (TIM's GET has no links). Shown under the booked calculation as "Finansijski nalog knjiženja" with the existing `OrderView` (now exported from `KontoAnalytic.tsx`): facts, items, totals. If no order number is found or the order can't be read, the reason and the link texts are shown. Calculations booked directly in TiM ERP show no order (GET doesn't return the links).
- Checked: id checks, order number extraction and returning stored bookings tested without database writes; routes live after a restart; `npx tsc -p .` passes. Not run against TIM and not checked in the browser. The link text format of TiM ERP is assumed to contain the order number: to confirm on the first real booking.

- **Brisanje obračuna amortizacije** (user, same day; tim-automation `DELETE /firme/{id}/amortizacija?godina=&id=`, scope `amortizacija:obracun`): "Obriši…" (red outline) on every calculation card, with a confirmation dialog; backend `DELETE .../tim-amortization?id=` (`delete_amortization`): TIM deletes the calculation and its items, then the year is read again and its stored booking is dropped (without a read back the calculation is taken out of the stored list). TIM refuses a calculation that has a financial order or is booked (409 `ima_finansijski_nalog`, its message shown); the button is then disabled with the reason as its tooltip, from TIM's new per-calculation fields `moze_se_obrisati` and `finansijski_nalog` (kept in `AmortizationCalc`). The card also shows the order number as a badge "Nalog …" when TIM reports one (also for calculations booked directly in TiM ERP). When the last calculation is deleted the page offers "Napravi obračun amortizacije" again.
- Checked: routes live after a restart (GET, POST, DELETE), `npx tsc -p .` passes. Not run against TIM and not checked in the browser.

- **Poništi knjiženje** (user, same day; tim-automation now deletes an order by its number: `DELETE /firme/{id}/nalozi?nalog=&godina=`, scope `nalozi:unos`): a booked calculation (an order number from TIM's `finansijski_nalog`, else the order read at booking) has "Poništi knjiženje…" with a confirmation; backend `POST .../tim-amortization/unbook` {id} (`unbook_amortization`): deletes that order in TiM ERP (only "u pripremi"; TIM's 409 for another status is shown; `bilo_koji_status` is never sent), reads the calculations again, drops the stored booking and returns a notice (order not found / deleted and the calculation can now be deleted or booked again / deleted but TiM ERP still shows it booked). Deleting the calculation stays a separate step ("Obriši…", whose disabled tooltip now says "prvo poništite knjiženje"). The user's case (1. OKTOBAR 2026, calculation 31.12.2026 booked from the app, order OS00001 "u pripremi", read-only check) can be undone this way. Whether TiM ERP sets the calculation back to unbooked after its order is deleted is TiM ERP's decision: to be seen on the first real use.
- Checked: routes live after a restart, `npx tsc -p .` passes. Not run against TIM and not checked in the browser.

- **"Obriši…" = poništavanje knjiženja + brisanje, one request** (user, same day): `DELETE .../tim-amortization?id=` (`delete_amortization`) now, for a booked calculation (its order number known from TIM's `finansijski_nalog` or the stored booking), first deletes the financial order (TIM `DELETE /nalozi?nalog=`, only "u pripremi"; refused = nothing changed), then the calculation (TIM `DELETE /amortizacija?id=`), reads the year again and drops the stored booking; the notice says what was done. If the order was deleted but the calculation wasn't, the error says so and the page reloads the stored state. The button is enabled for booked calculations (disabled only when a booked one has no known order: "osvežite obračune"); its dialog lists the two steps and its button reads "Poništi knjiženje i obriši". "Poništi knjiženje…" alone stays (undo without deleting, e.g. to book again).
- Checked: imports, routes live after a restart, `npx tsc -p .` passes. Not run against TIM and not checked in the browser.

- **"Poništi knjiženje…" removed** (user, same day: only "Obriši"): the separate button, its dialog, the hook call and the backend route `POST .../tim-amortization/unbook` are gone; undoing a booking happens only as the first step of "Obriši…". Checked: routes after a restart (unbook gone), `npx tsc -p .` passes.
- No calculations yet: a month selector "Mesec" (Januar ... Decembar <year>.) beside the date field; picking a month sets the date to that month's last day (`lastDayOf`), and the date field stays and moves the month with it (user). Checked: `npx tsc -p .` passes, app restarted. Not checked in the browser.
- The "new calculation" panel is now at the top of the tab (above the tiles) and shown whenever the year is not depreciated through December, not only without calculations (user): with calculations it is titled "Novi obračun amortizacije (obračunato do <date>)", offers only the months after the last depreciation calculation (earlier months disabled, date min, validation), and counts the months it covers from there. Checked: `npx tsc -p .` passes, app restarted. Not checked in the browser.
- Calculation card: the buttons Proknjiži… / Obriši… are one dropdown "Akcije" (shadcn DropdownMenu; Proknjiži… disabled when booked, Obriši… red, disabled with its reason). Adding made super simple (user): one row "Nova amortizacija" | Mesec | date | "Dodaj" ("Pravi se…" while working), no explanatory texts and no confirmation dialog (a calculation can be deleted again), short error beside it. Checked: `npx tsc -p .` passes, app restarted. Not checked in the browser.
- Tile "Poslednji obračun": a flashing red indicator (pinging dot + pulsing text "Nije obračunato za N meseci") while the year's depreciation does not reach December (user). Checked: `npx tsc -p .` passes, app restarted. Not checked in the browser.

- **Osnovna sredstva** (user, same day): Predzaključne radnje loads the company's fixed assets register from TiM ERP as soon as the page is shown (`useTimAssets` in `PreClosingPage`, whichever tab is open). Backend `app/tim_assets.py`: `GET .../tim-assets?offset=` -> TIM `GET /firme/{id}/osnovna-sredstva?godina=&pomak=` (tim-automation `routes_sredstva.py`, scope `sredstva:citanje`; with details, TiM ERP opens asset by asset, what doesn't fit its time budget comes with the next page, `sledeci_pomak`); the frontend reads page after page and shows the assets as they come. Nothing is stored (each opening reads again). Tab "Osnovna sredstva" (`PreClosingAssets`): spinner in the tab and "Učitavanje osnovnih sredstava iz TiM ERP-a (n od N)" while loading, skeleton before the first page, search, table Šifra | Naziv | Grupa | Stopa | Nabavna | Ispravka | Sadašnja vrednost with TIM's totals, "Osveži". Checked: route live after a restart, `npx tsc -p .` passes. Not run against TIM and not checked in the browser.
- Predzaključne radnje restructured (user): one group tab "Osnovna sredstva" (spinner while the register loads, count after) with two subtabs in a framed box: "Registar sredstava" (the register) and "Knjigovodstvena amortizacija" (the calculations, opened by default). Checked: `npx tsc -p .` passes, app restarted. Not checked in the browser.

- **Osnovna sredstva read once a day** (user, same day): the register is stored per company year in `tim_fixed_assets` (migration 0038, applied; `alembic check` clean; policy in `YEAR_TABLES`: not carried, cascade). `GET .../tim-assets` returns the stored copy (with `fetched_at` / `fetched_by`, `complete`); `POST .../tim-assets/fetch?offset=` reads one TIM page and stores it (offset 0 replaces, later offsets add). The page shows the stored copy and reads TiM ERP only when it is missing or not from today (a read of today that was cut off goes on from `next_offset`); "Preuzmi ponovo" reads it anew; "Preuzeto <date time> · <user>" beside it. Checked: routes live after a restart, `npx tsc -p .` passes. Not run against TIM and not checked in the browser.

- **Osnovna sredstva against the books** (user, same day): panel "Stanje na kontima" at the top of "Registar sredstava" (`AssetsReconciliation`, `useAssetsReconciliation`). Once the register is loaded, `GET .../tim-assets/reconciliation` (`reconciliation` in `app/tim_assets.py`) groups the assets by the konta they name for their purchase value (`konta.nabavna_vrednost`, compared with the konto's debit balance) and their depreciation (`konta.ispravka_vrednosti`, credit balance as positive) and compares the program's sums with the balance of each konto's analytic card (stored `tim_konto_analytic`, Saldo = Duguje - Potražuje of every entry, `entry_amount`). The cards are fetched from TiM ERP when missing or not from today (one request per konto through the existing `POST .../tim-report/analytic/{konto}`, progress "Preuzimanje analitike konta …"), "Preuzmi analitiku ponovo" fetches them all anew. Table Konto | Vrednost | Sredstava | Osnovna sredstva | Stanje na kontu | Razlika, a difference red (row tinted), equal "0,00 ✓" green; badge "Slaže se sa knjigama" / "Razlika na n konta"; a konto opens its analytic card (`KontoAnalyticDialog`). The expense konto (`konta.trosak`) is not compared (other expenses are booked there too). Checked read-only on 1. OKTOBAR 2026: konta 0220 / 0230 (nabavna) and 0229 / 0239 (ispravka) found, cards not fetched yet. Routes live after a restart, `npx tsc -p .` passes. Not run against TIM and not checked in the browser.
- Register table split in two (user): header group "Osnovna sredstva (program)" (Šifra … Sadašnja vrednost) and, after a thick line, "Finansijsko knjigovodstvo (konta)" (brand-tinted: the asset's konto of Nabavna vrednost, Ispravka vrednosti, Trošak). Each konto opens its analytic card; a konto whose balance differs from the program (from "Stanje na kontima") is red on a red-tinted cell. The comparison hook moved up to `PreClosingAssets` (one card dialog for panel and table). Checked: `npx tsc -p .` passes, app restarted. Not checked in the browser.
- Book amounts per asset (user): the analytic cards of the fixed asset konta group their entries by analytic "osnovno sredstvo" (code = asset šifra; checked on 1. OKTOBAR 2026), so `reconciliation` also returns `by_asset` (`_saldo_by_asset`: Saldo of the asset's entries, ispravka as credit balance); the per-asset sums equal the cards' balances. The register's books group is now Konto nabavne | Nabavna vrednost | Konto ispravke | Ispravka vrednosti | Konto troška; an amount that differs from the program is red on a red-tinted cell (tooltip with the difference), the totals row sums the book amounts. Real data shows differences on the ispravka konta (0229: -130.709,56; 0239: -219.628,98: the program's depreciation not in the books). Checked: `npx tsc -p .` passes, app restarted. Not checked in the browser.
- Register books group (user): only the konta of Nabavna vrednost and Ispravka vrednosti with their amounts (Konto troška removed), plus a last column "Veza": green check when the asset's book amounts equal the program, red "Ne slaže se" with the reasons as tooltip (a difference per value, a missing konto, no entries of the asset on its nabavna konto), "-" while the books are not known. The page uses the whole width while "Registar sredstava" is open (`max-w-none`; the amortization subtab stays `max-w-5xl`). Checked: `npx tsc -p .` passes, app restarted. Not checked in the browser.
- Register books group (user): konto columns removed; now Nabavna vrednost | Ispravka vrednosti | Sadašnja vrednost (= nabavna - ispravka in the books, compared with the program's) | Veza. Clicking a book amount opens the asset's state in the financial books (`AssetBooksDialog`; `GET .../tim-assets/asset/{sifra}`, `asset_books`): its entries (Nalog, Dokument, Datum, Duguje, Potražuje) on every konto whose analytic card is stored, a table per konto with Saldo and sums. Checked read-only: OS0004 on 0230 (542.000,00) and 0239 (-535.225,00). Routes live after a restart, `npx tsc -p .` passes. Not checked in the browser.
- Panel "Stanje na kontima" removed (user; `AssetsReconciliation.tsx` deleted, with the konto card dialog it opened). The comparison hook still runs (the table's book amounts and Veza come from it): its progress ("Preuzimanje stanja konta … iz finansija…") and errors are shown in the table's toolbar. Checked: `npx tsc -p .` passes, app restarted. Not checked in the browser.
- Asset popup (user): a Saldo column per entry (the konto's running balance, Duguje - Potražuje up to that entry; negative red) with the konto's Saldo in its total row, and a final framed row "Ukupno na svim kontima (n)" with Duguje, Potražuje and Saldo summed over every konto. Checked: `npx tsc -p .` passes, app restarted. Not checked in the browser.
- Asset popup (user): every table (each konto and the grand total) has the same fixed column widths (`COLUMNS` colgroup, `table-fixed`), so the amounts line up; the grand total row has no labels in its amount cells, its Duguje / Potražuje / Saldo sit under the konto tables' columns. Checked: `npx tsc -p .` passes, app restarted. Not checked in the browser.
- Asset popup (user): under each book total the program's value in the Saldo column (the asset's nabavna konto: "Nabavna vrednost u programu osnovnih sredstava"; its ispravka konto: "Ispravka vrednosti …" as a credit, negative), under the grand total "Sadašnja vrednost u programu …"; when books and program differ a red row "Razlika (knjige - program)" follows (`ProgramRows`). The program's values and konta come with the clicked row (`AssetBooksTarget`). Checked: `npx tsc -p .` passes, app restarted. Not checked in the browser.
- Unbooked depreciation left out (user): the program's values of an asset no longer count the items (`stavke_obracuna`) of the year's calculations that are not booked (status not "knjiženo", matched by date and kind with the stored `tim_amortization`; `program_values`, `_unbooked` in `app/tim_assets.py`; `by_asset.program_*`, `excluded`). The register shows and compares these values (an * on Ispravka vrednosti with the left-out calculations as tooltip; the OS totals are their sums); the popup says what was left out. Checked read-only on 1. OKTOBAR 2026: the calculation of 31.07.2026 (u pripremi, e.g. OS0004 6.775,00) left out, all four konta (0220, 0229, 0230, 0239) now equal the books. Checked: `npx tsc -p .` passes, app restarted. Not checked in the browser.
- Program items popup (user): clicking the program's Ispravka vrednosti opens "Stavke obračuna u programu osnovnih sredstava" (`AssetProgramDialog`): Datum | Vrsta | Status obračuna | Nabavna | Ispravka; the status of the matching calculation in TiM ERP (green when booked, red "… · ne računa se" otherwise, the item struck through), totals "Sve stavke" and "Ukupno bez neproknjiženih obračuna". Backend `by_asset.items` (`ProgramItem`: each item with its calculation's status and `counted`). Checked read-only: OS0004 = Početna vrednost 2025, Amortizacija 31.12.2025, Amortizacija 31.07.2026 (u pripremi, left out). `npx tsc -p .` passes, app restarted. Not checked in the browser.
- Subtab "Registar sredstava" renamed "Pregled sredstava" (user). Checked: `npx tsc -p .` passes, app restarted.
- Predzaključne radnje opens on Osnovna sredstva › "Pregled sredstava" (user; was Knjigovodstvena amortizacija). Checked: `npx tsc -p .` passes, app restarted.

---

## 2026-12-20: Osnovna sredstva, details of what does not agree and sorting

**Completed**
- "Pregled sredstava" (user): assets that do not agree with the financial books show the reasons in the Veza column (before only a tooltip): per value the konto, no konto in the program / no entries on the konto / the difference (knjige - program), and the asset's entries on other asset konta. A red summary above the table: "Ne slaže se sa finansijskim stanjem: n od N sredstava" and per value the number of assets and their total difference.
- Every column sorts by a click on its header (second click reverses; empty values last). Default: the assets that do not agree first, the largest difference on top.
- Checked read-only on the stored data: 2026 row 2 all 20 agree; row 80 272 of 518 do not (44 differences under 1 RSD); cases equal / difference / no entries / card not fetched / no konto on made-up values. `npx tsc -p .` passes. Not checked in the browser.
- Then (user, same day): the reasons are no longer written in the row (only the tooltip of "Ne slaže se"); new column Razlika (knjige - program, one amount per value that differs; a net amount would be 0,00 for 109 of the 272 assets of row 80; sorted by size) and Veza, both outside "Finansijsko knjigovodstvo"; "% poreske amortizacije" beside Stopa (`_tax_rate`: the rate in `grupa_poreske_amortizacije`, "Grupa 3 (15%)" -> 15; "-" without a group); the Grupa column removed (the search no longer looks in it). `npx tsc -p .` passes, rates checked read-only on the stored assets. Not checked in the browser.
- **"Amortizacija do"** (user, same day): a date field at the right end of the toolbar; depreciation after it is left out of the program's values and of the booked entries (both popups show those items struck through, "ne računa se"). Stored per company year (`tim_fixed_assets.amortization_until`, migration 0039, applied; `alembic check` clean); default today, at most 31.12. of the year; range 31.12. of the year before to 31.12. of the year.
- **False differences fixed** (found with it): the unbooked calculation of 31.12.2026 was subtracted from TiM ERP's total, which never held it (the total has only the items up to the day of reading). The values are now the sum of the counted items; summing the items up to today gives TiM ERP's totals for all 538 stored assets. 2026 row 80: 272 -> 164 assets that do not agree (115 without entries on the nabavna konto, 45 differences under 1 RSD); row 2 all agree.
- Checked read-only with the dates 31.12.2025, 29.06.2026, 30.06.2026, 31.12.2026 (asset 1011: the booking of 30.06.2026 counted only from that day on). `npx tsc -p .` passes. Saving the date (PUT) not run, since it writes to the live database; not checked in the browser.
- Then (user, same day): "% poreske amortizacije" renamed "Poreska stopa"; the table fits the page without a horizontal scroll (`table-fixed`, column widths in percent, smaller text, headers and long names wrap; below `md` it keeps 60rem). Text widths measured in headless Chrome for a 1536 px window; the page itself not checked in the browser.
- Then (user, same day): Stopa and Poreska stopa are highlighted golden in the rows where they differ (tooltip says so; no rate counts as 0). `npx tsc -p .` passes. Not checked in the browser.
- Then (user, same day): the asset name (Naziv) is bold and larger (`text-sm`), every other row has a discreet background (`even:bg-muted/40`), the code (Šifra) much larger (`text-lg`, semibold, centred, column 5 %).
- Then (user, same day): in the asset popup (`AssetBooksDialog`) the mouse resting on a Nalog shows the financial order from TiM ERP, as in the analytic card (shared `useOrders` / `NalogHover` in `KontoAnalytic.tsx`); the asset's own lines are marked; a long order scrolls inside the card (both popups). `npx tsc -p .` passes. No order read from TiM ERP and not checked in the browser.
- Then (user, same day): the red summary above the table removed; the total differences stay in the totals row. `npx tsc -p .` passes. Not checked in the browser.
- Then (user, same day): a copy button beside every Šifra (`CopyButton`, a green check once copied; works over plain http on the local network too, where the clipboard API is missing); Šifra column 6.6 %. `npx tsc -p .` passes. Not checked in the browser.
- **PDF of the table** (user, same day): "Štampaj PDF" in the toolbar opens "Pregled osnovnih sredstava" in a new tab (`app/assets_pdf.py`, `GET .../tim-assets/pdf`): A4 landscape in the look of the other reports, every column of the page, its marks (rates golden, differences red), the totals row (not while searching, as on the page), the order and search shown on the page, the "Amortizacija do" date. Checked read-only: the order equals the browser's (`Intl.Collator`) in 144 combinations of column, direction and search on both stored registers; 518 assets = 21 pages in 0,5 s; pages looked at as images; the route is live and refuses without login (401). `npx tsc -p .` passes. The button not clicked in the browser.
- **Written-off assets hidden** (user, same day): filter "U upotrebi" (default) / "Otpisana" / "Sva" with counts beside the search; an asset with `datum_otpisa` is shown only by the last two, its row faded, "Otpisano <date>" under its name. Totals and count are those of the filter; the PDF follows it (`show`) and says how many are left out. 2026 row 80: 124 of 518 written off, 119 of the 164 that do not agree; 45 remain. Checked: order and filter equal the browser's in 432 combinations, PDF pages looked at as images, `npx tsc -p .` passes. Not checked in the browser.
- **Grouped by the konto of Nabavna vrednost** (user, same day): a heading row per konto ("0230 · Postrojenja i oprema", without the word "Konto"; the name from its analytic card, count, sums of the program and the books, Razlika, "Ne slaže se: n"), in the konto's order, assets without a konto last; the sorting holds inside a group. Checkbox "Grupiši po kontu" (on by default) turns it off; the PDF follows it (`group`). Checked: the groups' sums equal the totals on both stored registers, PDF pages looked at as images, `npx tsc -p .` passes. Not checked in the browser.
- PDF, column Veza (user, same day): icons instead of words (`LinkIcon`): a green circled check = agrees, a red warning triangle = does not (grey for written-off assets), with the number of assets in a konto's row; the column is narrower. Pages looked at as images.
- The header group "Osnovna sredstva (program)" holds only Nabavna / Ispravka / Sadašnja vrednost, as the books group (user, same day); Šifra, Naziv, Stopa and Poreska stopa stand outside it, a thick line between; page and PDF. `npx tsc -p .` passes; the page not checked in the browser.
- Each of the program's three values (Nabavna, Ispravka, Sadašnja vrednost) opens the popup "Stavke obračuna" (user, same day; before only Ispravka); the popup ends with a row "Sadašnja vrednost". `npx tsc -p .` passes. Not checked in the browser.
- Rates (user, same day): when the book rate is above the tax rate, both cells are red (more severe); below it they stay golden; page (with a tooltip) and PDF (with a note). `npx tsc -p .` passes, PDF pages looked at as images. The page not checked in the browser.

**Changes**
- `app/tim_assets.py`: `_check`, `Problem`, `by_asset.status` / `problems`: the judgement moved from the page to the backend. A depreciation konto without entries while the program has depreciation is now "Ne slaže se" (was "-"); no entries and 0 in the program agree (was "-"); a konto whose card is not fetched stays "-".
- `PreClosingAssets`: `SortHead`, `ProblemLine`; the search now ignores case and diacritics (an upper-case query found nothing before).
- PDF report: nothing to change (this page is not in it).

**Open / next tasks**
- None.

### Suggested corrections of fixed assets and their order (2026-12-20)
- **Completed:** "Predlozi usklađivanja" on Pregled sredstava (`AssetFixDialog`, `app/assets_fix.py`): what to book per asset
  that does not agree, ready ones (rounding, up to 1,00) apart from those to check, and one financial order in TiM ERP for the
  checked ones. Table `tim_asset_order` (migration 0040, applied to the local database).
- **Checked:** on the stored data (2026 row 80: 44 suggestions, 38 ready, 6 to check; every one balances and brings the books to
  the program); the order flow with TiM ERP and database writes replaced by stand-ins (refusals, changed state, no answer).
- **Not checked:** no order was made in TiM ERP. The dialog was only rendered on its own in headless Chrome (real
  suggestions, fake server), not used inside the app.
- **PDF:** unchanged (suggestions are an action, not part of the table).
- **Open:** other databases need `alembic upgrade head` (0040); the counter konta 5400 / 5790 / 6790 are our default, to be
  confirmed by the user.

---

## 2026-12-20: Session 76: Stages of a company year, tasks, Home by stage

### Completed
- Four stages per company year (Predzaključne radnje, PB-1 / PPDG-1S, Zaključne radnje, Završeno), derived from the report steps; only the end of stage 1 is stored. Finished for one company or several at once, reopened while the preliminary report isn't done. The form is read-only until stage 1 is finished.
- Home: a tab with its count per stage and "Sve firme"; "Po zadacima" shows the companies against every task.
- "Zadaci" on Predzaključne radnje: 33 tasks by konto class with state, note, user and date; the list is edited on Global Settings.
- 97 companies of Dragan's tracking table added to **2026** (rows 167-263; 45 "LZ" as PPDG-1S, 52 as PDP; referent DRAGAN, no office), through `add_company`, all in one transaction. None was in the app before (name or PIB). 2026 now has 262 companies.
- Tested on a private copy of the database: migration up / down / up, the whole chain of steps and back, locks, task list, construct + delete of 2027 (every table identical after), and a headless browser walk over the new pages without page errors. `tsc` and `alembic check` pass. Then applied to the live database.

### Changes
- Migration 0041: `pb1_report_state.preclosing_done_by/at`, events `preclosing_done` / `preclosing_reopened`, tables `preclosing_task`, `company_task`. The two companies with a finished preliminary report (HARMONIJA CATERING ORIGINAL, JBNEVENA, both 2026) got stage 1 finished ('migration 0041').
- New: `app/stages.py`, `use-stages.ts`, `PreClosingTasks`, `StageTable`, `TaskMatrix`, `TaskSettingsCard`. `GfiStats` removed; `GfiTableView` serves only Edit Company Data.
- "Predaja izveštaja" is named "Zaključne radnje"; unlocking the final report warns that closing orders may already exist in TiM ERP.
- The PDF reports: nothing changed (no value or rule of the form changed).
- Predzaključne radnje: the page container has the full width on every tab; the content of Knjigovodstvena amortizacija stays narrow (62rem) and centred in it, its title at the table's left edge and "Osveži iz TiM ERP-a" at its right edge (user). "Završi predzaključne radnje" is also at the right end of the tabs row, besides the bottom of the page (user).

### Open / next tasks
- Next, as agreed: automatic checks of tasks from the TIM data, then suggested orders (341 to 340, 351 to 350, supplier debit balances to group 15), then stock against the stock records (needs a new TIM connection).
- The counter konta 5400 / 5790 / 6790 of "Predlozi usklađivanja" wait for the user's confirmation.
- The strip of the PB-1 page is wider than the page at 1536 px when a vertical scrollbar is shown (130-153 px sideways, measured in a headless browser); it was so before this work.
- Other computers: `alembic upgrade head` (0039-0041).

---

## 2026-12-20: Session 77: Depreciation compared with the fixed assets

### Completed
- Knjigovodstvena amortizacija: "Poređenje sa osnovnim sredstvima" (user): per asset what should be depreciated in the year against what TiM ERP's calculations hold, with what is missing (`app/amortization_check.py`, `DepreciationCheck.tsx`). Read-only, from the stored register and calculations.
- The rule was checked against every depreciation item of 2026 in the three stored registers (all agree to the cent). Found in the real data: LJIG, six assets activated in November 2026 without December and asset 1624 without a rate; 1. OKTOBAR, July missing for OS0005, OS0019, OS0020.
- "Dodaj obračun od … za ostala sredstva" (user): one more calculation on the same date in TiM ERP with its items made automatically, for the assets the last one lacks; existing ones stay (`add_missing` in `app/amortization_check.py`; tim-automation: `POST /amortizacija` takes `dodatni`, needs its restart). Checked with stand-ins for TiM ERP only; the button itself not run against the real one. A second calculation on 31.07.2026 that appeared in TiM ERP for 1. OKTOBAR (not made by the app) brought the total to exactly the expected 407.599,12, so TiM ERP leaves out the assets already depreciated.
- A click on an asset in Knjigovodstvena amortizacija opens Pregled sredstava at its row, marked (user).
- Alarm when the fixed assets' konta hold amounts without an analytic code (user): on Preuzimanje and Predzaključne radnje > Osnovna sredstva, with the konta, amounts and orders to correct.
- New subtab Osnovna sredstva > Poreska amortizacija (user): the tables of OA-1, OA and POA, the total recognized amount, and the three forms as PDF files from a "Štampaj PDF" menu, made by the backend (the first version printed HTML pages from the browser; replaced at the user's request). Sample data for now, marked as such; the numbers match the forms given by the user. POA has more room to sign under "Šef računovodstva" / "Direktor" (user).
- The message after deleting an order or a calculation disappears after 6 seconds (user).
- Depreciation calculations that are not booked are flagged: "u pripremi" golden, "vraćeno" red, with a notice on top of the tab that lists them (user).
- A new depreciation calculation is scrolled to and highlighted for 3 seconds (also one added for the remaining assets; its note is shown on the calculation). The financial order is no longer under the calculation but in a hover card on its number in the heading (user).
- Booked depreciation calculation: "Obriši nalog…" deletes only the financial order, the calculation stays (user); "Obriši…" is now "Obriši obračun…". Tested with stand-ins; nothing was deleted in TiM ERP.
- "Preuzmi ponovo" in Pregled sredstava reads the register and then the synthetic report with the konto cards (before, cards of today stayed as they were); the same runs after booking a depreciation calculation (user). Tested with stand-in answers only.
- Depreciation calculations are listed newest first, and the heading of a booked one is one row (status and order number in one badge) (user).
- Booking a depreciation calculation (TIM API 1.6.0, `pregled_naloga`): the dialog shows the financial order that will be made (konto, analitika, duguje, potražuje, totals) and warns when it doesn't balance or differs from the calculation; the window is asked for once per opening (was twice in development). Tested with stand-in answers; nothing was booked.
- Comparison, Meseci: an asset whose value runs out counts only the months it lasts and says "Potpuno amortizovano" (user: OS0004 showed 6, it is 1; its amount was right).
- Home: a click on a company's name opens it, at the page of its stage (user).
- "Nazad" (and the browser's back) shows the previous view as it was left: tab, filters, search, sorting, scroll position (user; `BackButton`, `lib/view-state.ts`; "Nazad na obrazac" of Zaključne radnje is "Nazad" too).
- Page viewed in a headless browser with mocked answers; `tsc` passes.

### Open / next tasks
- Poreska amortizacija is connected to TiM ERP (migration 0042, tasks marked automatically, Zaključak amortizacije), tested with a fake TIM on a database copy; **not yet tried live**: the API key needs the scope `amortizacija:poreska`. Sedište and Opština for the forms are still unknown; line 2 of POA is always 0,00 (TIM gives none).
- Write-offs during the year are depreciated up to the month of the write-off; no stored asset has one in 2026, so TiM ERP's own behaviour there is not confirmed.
- The PDF reports: nothing changed (the comparison is not part of them).

---

## 2026-12-20: Session 78: Poreska amortizacija tried live

### Completed
- The new TIM API key (`tim_live_4dYBY…`) has the scope `amortizacija:poreska` (checked with TIM `GET /ja`), so the open item of session 77 is done.
- Read live from TiM ERP, read only (nothing stored, nothing made in TiM ERP), for the three companies with a fixed assets register (2026): LJIG has no tax depreciation calculation yet ("Napravi obračun poreske amortizacije" will be offered); JBNEVENA one calculation, total 2.180.767,67 (19 assets from 2019, groups II-V empty); 1. OKTOBAR one, 693.902,06 (10 assets from 2019).
- The app's computation (`_result`) on these answers gives TiM ERP's totals exactly; 1. OKTOBAR: book depreciation 693.902,06 = recognized, so the tax base doesn't change (tax depreciation 946.404,47, recognized only up to the book amount). The three PDF forms (OA, OA-1, POA) were built from the real data and look right.

### Changes
- `_groups` in `app/tax_depreciation.py`: an empty group's "otuđeno" was -0.0 (could print as "-0,00"); now 0.

### Open / next tasks
- "Napravi obračun poreske amortizacije" (POST, makes a calculation in TiM ERP) not run by me: to be tried by the user, e.g. on LJIG.
- Sedište and Opština for the forms are still unknown; line 2 of POA is always 0,00.
- `start-app.ps1` doesn't stop a leftover uvicorn worker (it runs under the base Python, not the venv path), so after stopping the reloader the old worker can keep port 8000 with old code.
- The PDF reports: nothing changed.

---

## 2026-12-20: Session 79: Poreska amortizacija linked to the fixed assets register

### Completed
- Every asset in the OA-1 and POA tables of Poreska amortizacija now has its code from the fixed assets register (Pregled sredstava) in a new "Šifra" column; a click on the row opens the asset in Pregled sredstava, marked (user).
- TiM ERP's tax depreciation tables (and TIM automatizacija's API) give only the asset's name, cut at 60 characters; the hidden page offers no code. So the link is by name (`_link` in `app/tax_depreciation.py`): exact, or the cut name as prefix; several register assets with the name are narrowed by the purchase value at the end of the year and by codes already given; never guessed. An open one shows "-" (not in the register) or "? (codes)" (ambiguous) in red with the reason as tooltip.
- Checked on live data (read only): 1. OKTOBAR 10 / 10 and JBNEVENA 19 / 19 assets linked to the right code, including the cut names (e.g. "Stan A7.1 trosoban … Omladinskih brig" -> OS0009).
- The check "book depreciation changed after the tax calculation" uses the code where linked (book items have it); before, a name cut by TiM ERP would never match the book item's full name and the asset would be reported as changed.
- `tsc` passes; both servers restarted and checked.
- Column widths of the OA-1 and POA tables (user): Šifra narrower (5rem), the amount columns a fixed 7rem (room for 9.999.999,99; were 10 % each, so in POA the columns added up to 104 % and Naziv was squeezed), #, Dana, Meseci, Stopa narrower; Naziv takes the rest and grows with the screen. Minimum table widths 76rem (OA-1) and 88rem (POA). OA (groups) and Zaključak unchanged.

- A click on an asset's name in the OA-1 / POA tables opens a side panel (user; `TaxAssetSheet`, shadcn Sheet, right side) with all the asset's data: its row of the tax calculation, then everything of its card in TiM ERP's register (Šifra, Naziv, Količina, Grupa, Poreska grupa, Stopa / Poreska stopa, dates of purchase / activation / write-off / disposal, Dobavljač, Organizaciona jedinica, Kreirao / Izmenio; Nabavna, Ispravka at the start of the year, Ispravka, Sadašnja vrednost; the three konta; Početno stanje; Stavke obračuna with totals, the year's rows tinted; Napomena; any field without a label under "Ostali podaci", so nothing is left out), a badge U upotrebi / Otpisano and "Prikaži u pregledu sredstava". Data from the stored register the page already holds (no new request). The row as a whole no longer opens Pregled sredstava: the code does, the name opens the panel. An unlinked asset shows its tax row and why the register data is missing. `tsc` passes; not seen in the browser.

### Changes
- API: `code`, `candidates` on the OA-1 / POA assets, `code` on `outdated`, `has_register` on the answer.
- The PDF forms: nothing changed (the official OA-1 / POA layouts have no code column).

### Open / next tasks
- Not yet looked at in the browser with real data on the page (no tax depreciation stored in the database yet: "Osveži iz TiM ERP-a" on the tab stores it).

---

## 2026-12-20: Session 80: "Usaglasiti osnovna sredstva sa finansijama" checked automatically

### Completed
- The task `assets_books` of Predzaključne radnje is finished by the app when the fixed assets agree with the books, as Pregled sredstava shows it (user): register read completely and not empty, every asset konto's analytic card fetched, every konto's balance equal to the program's sum, every asset "Slaže se" (written-off assets count too). Otherwise the task shows why: "Osnovna sredstva nisu preuzeta do kraja", "Nema osnovnih sredstava", "Nisu preuzete kartice konta: …", "Ne slaže se (sredstava: n, konta: m)". As with the other automatic tasks, it only finishes an open task and reopens only one it finished itself; a state set by a person stays; only in stage 1.
- Checked on live data, read only: 1. OKTOBAR agrees (already marked done by a person, so unchanged), LJIG doesn't (163 assets, 7 konta), JBNEVENA's asset konto cards (0110, 0119, 0220, 0229, 0230, 0239) are not fetched yet.

### Changes
- `reconciliation` in `app/tim_assets.py` split: `reconcile(session, cy)` does the work (used by the task), the old function wraps it.
- `sync_tasks` now also runs after a register page is stored (`fetch_assets`), after "Amortizacija do" is changed (`set_until`) and after a konto's analytic card is stored (`_fetch_konto` in `app/tim.py`, so also on every report fetch and after a correction order re-reads the konta).
- `sync_tasks` also runs when a company's task list is loaded (`get_company_tasks` in `app/stages.py`), so opening Zadaci brings the automatic tasks up to date (the user had set this task of 1. OKTOBAR open to see it checked).
- The PDF reports: nothing changed.

### Open / next tasks
- The write path (the task actually set to done) not run by me: on the dev database it would write; the sync logic itself is the one of the other two automatic tasks. Opening Zadaci of 1. OKTOBAR should now mark it done.

---

## 2026-12-20: Session 81: Depreciation in the Poreski bilans from Predzaključne radnje

### Completed
- The two depreciation lines of the form are filled automatically (user): PDP line 20 / PPDG-1S line 21 (Ukupan iznos amortizacije obračunat u finansijskim izveštajima) = the book depreciation of Knjigovodstvena amortizacija; PDP line 21 / PPDG-1S line 22 (… koji se priznaje za poreske svrhe) = the tax depreciation recognized (OA-1 + OA + POA) of Poreska amortizacija. Ostvareni iznosi, so the overrun (D - C, C empty) carries them into the tax base as before (+20 / -21).
- Written into every report not marked as done, also while Predzaključne radnje are open, after every depreciation action (read from TiM ERP, make, book, delete a calculation or its order, add a calculation for the remaining assets) and when the form is opened (these two lines whenever they differ). A line whose source has nothing (never read, no calculation) is left alone; the konto-based fill no longer writes them.
- On the form the two fields show a mark and are not typed into: a click opens "Amortizacija u poreskom bilansu" (`Pb1DepreciationDialog`): the two amounts and their difference (what it does to the tax base), the book calculations (date, kind, status, order, amount; unbooked ones flagged), the tax depreciation by form (OA-1, OA, POA, recognized total, the tax amount before the POA cap), TiM ERP's warnings, and buttons to the two subtabs of Predzaključne radnje.
- Checked read only on live data: 1. OKTOBAR book 693.902,06 = recognized 693.902,06 (difference 0); LJIG book 11.688.511,41, no tax calculation yet (only line 20 filled); JBNEVENA (PPDG-1S, rows 129 / 130 = lines 21 / 22) nothing read yet. While I worked, the dev server reloaded the new code and opening the form of 1. OKTOBAR wrote both lines into its preliminary report (19:28, user luka): the feature working live.
- `tsc` passes; both servers restarted, the new endpoint served.

### Changes
- New `app/pb1_depreciation.py` (`GET .../pb1-depreciation`, `fill_depreciation`, `wanted_values`), `use-pb1-depreciation.ts`, `Pb1DepreciationDialog.tsx`; `Pb1Table` prop `linked`, `FieldCell` props `onActivate` / `title`.
- `fill_missing` (app/tim.py) now also fills while Predzaključne radnje are open (it skipped every report then, though the fetch's own fill writes then too) and writes automatically (`automatic=True`).
- The PDF reports: the two lines show the values written (no change to the report itself).

### Open / next tasks
- A value typed by hand into these two lines before is overwritten by the depreciation once its source has a value.
- When every depreciation calculation is deleted, line 20 keeps its last value (nothing to write); to be decided whether it should become 0.

---

## 2026-12-22: GPDG kalkulator (standalone)

### Completed
- New page **GPDG kalkulator** (`/gpdg-calculator`, sidebar group "Alati", icon Calculator; `GpdgCalculatorPage`): the yearly personal income tax (čl. 87-89a) for any person and any year (2020 to the current year, default the previous year), outside the PPDG-1S submission steps, for regular use (user). Every income, also the one from self-employment (labelled "Prihod od samostalne delatnosti (oporeziva dobit)"), is typed in. The calculation updates as you type. "Novi obračun" clears the inputs but keeps the year and wage. "Ime i prezime" is optional and is used only for the PDF title.
- Backend `app/gpdg_calculator.py`: `POST /api/gpdg-calculator` (the calculation), `GET /api/gpdg-calculator/average-wage?year=&refresh=` (the wage kept for that reporting year if there is one, else the official RZS one; nothing is written, so the companies' wage is never changed from here), `POST /api/gpdg-calculator/pdf` (the GPDG PDF layout, without PIB, with a note that every income was typed in; the page opens it in a new tab as a blob).
- **Nothing is stored** in the database. The inputs are kept while moving around the app (`useViewState`) and are lost on a page reload.
- Verified: `tsc` passes; the calculation was checked by hand (2025, 8.000.000 business + 3.000.000 wages, 1 dependent → due 296.373,64); the wage lookup works (2025 from the DB, 2024 from RZS); the PDF builds; the endpoints are registered and refuse requests without a login (401). Not checked in the browser: the Chrome extension was not connected.

### Changes
- `app/gpdg.py` `calculate_lines`: with `business_base=None` the business income is typed in (calculator); the submission step is unchanged.
- `app/gpdg_pdf.py` `build_gpdg_pdf`: optional `source_note` and `show_pib` (the step's PDF is unchanged).
- `SubmissionGpdg.tsx`: exports its types, `AmountInput`, `ResultTable`, helpers, and the new `GpdgTiles` (extracted, same look), so the calculator reuses them.

### Open / next tasks
- Possibly: saving named calculations (would need a table + migration).

---

## 2026-12-22: Pregled sredstava: an asset's register card and books for a chosen year

### Completed
- In **Pregled sredstava**, a click on an asset's **code or name** opens a popup (`AssetCardDialog`). It shows the asset's **Kartica OS** (register items) on the left and its **financial state** (entries on its purchase-value and value-adjustment konta) on the right (user).
- **Year picker** (from the asset's activation year to the reporting year or the current year; default the reporting year). For the chosen year, TiM ERP is read for that asset only:
  - register: TIM `GET /firme/{id}/osnovna-sredstva?godina=&sifra=`;
  - books: TIM `GET /firme/{id}/kartice/analitika?godina=&konto=&analitika=<code>`, one request per konto.
- Register items dated after 31.12. of the chosen year are **faded** and left out of "Stanje na dan 31.12.<year>". Each konto table ends with its state on that day. The top right shows, for Nabavna, Ispravka and Sadašnja vrednost, "Slaže se" or the difference (books − register).
- Backend `app/asset_card.py`: `GET .../tim-assets/asset/{sifra}/register?godina=` and `GET .../tim-assets/asset/{sifra}/books?godina=&nabavna=&ispravka=`. **Nothing is stored.** The page keeps what was read while the app is open; "Osveži iz TiM ERP-a" reads it again. The order hover card on a Nalog works only for the reporting year, because orders are read in that year's TiM ERP.
- Verified against TiM ERP (row 2, 2026, read only): OS0005 for 2025 shows register 2.838.053,06 / 2.412.345,10, equal to the konta 0230 / 0239. Its three 2026 depreciation items are marked as not counted. `tsc` passes. Not checked in the browser: the Chrome extension was not connected.

### Changes
- `PreClosingAssets.tsx`: the code and name cells are buttons that open the popup. The copy button stays next to the code.

### Open / next tasks
- **Fix (user: "why fetch again when the values are already loaded?")**: for the **reporting year** the popup now uses what is already stored: the register of Pregled sredstava (`tim_fixed_assets`, with its items) and the konta's stored analytic cards (`tim_konto_analytic`, the asset's entries picked from them). TiM ERP is asked only for another year, for a konto whose card isn't stored, or on "Osveži iz TiM ERP-a" (`refresh=true`). Each panel says whether its data was already fetched or was read from TiM ERP now, and when. Checked: OS0005 for 2026 comes from the saved data in 0,13 s without a TIM call; the books equal the register.
- The books are read for the konta of the stored register. If an asset's konta were different in another year, the books panel would read the current konta.

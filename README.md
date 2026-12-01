# Pashu Mitra (पशु मित्र / ପଶୁ ମିତ୍ର)

**Pashu Mitra** is a zero-dependency Node.js livestock disease surveillance, clinical triage, and **1962 Mobile Veterinary Unit (MVU)** dispatch platform built for rural farmers, field veterinarians, and state animal husbandry administrators. It runs offline-first on mobile phones, integrates live keyless weather/geocoding/clinic APIs, and ships with a 143-test security and end-to-end verification suite.

---

## Key Highlights

- **Zero External Node Dependencies:** Built purely on Node.js (`>= 20.0.0`) built-in modules (`http`, `https`, `crypto`, `fs`, `path`). No `node_modules` supply-chain bloat.
- **3 Integrated Role Modes:** Mobile-first **Farmer Shell** (`/` or `/stitch`), **Veterinarian Command Queue & Field Map** (`/stitch` → Vet), and **Admin Governance Console** (`/admin`).
- **Clinical Safety & Honest AI:** Species-gated Bayesian symptom triage (`ai/triageEngine.js`) with hard red-flag overrides (`died`, `bleeding`, `breathing_problem`, `cannot_walk`), **Agro-Climatic Endemic vs. Anomaly** stratification, pure-Node WAV cough screening, and optional Gemini / Ollama / ConvNeXt-Tiny vision backends.
- **Keyless Live Geospatial & Weather Context:** Real-time **Open-Meteo** weather + NRC Heat Stress (THI), **OpenStreetMap Nominatim** geocoding, **Overpass** nearby vet clinics, Haversine + **2-opt MVU route optimization**, and one-tap **Google Maps** turn-by-turn navigation (`https://www.google.com/maps/dir/?api=1`).
- **Offline-First PWA & 4-Language Accessibility:** Works in **English (`en`), Hindi (`hi`), Odia (`or`), and Marathi (`mr`)** with cached Material Symbols icons (`public/sw.js`), voice narration/intake (`public/js/voice-accessibility.js`), and an offline report Outbox.

---

## Workflow Screenshots

| Farmer Sign-In (`01.html`) | Farmer Home (`05.html`) | Farmer Case History (`14.html`) |
| :---: | :---: | :---: |
| ![Farmer Sign-In](docs/screenshots/01_mobile.png) | ![Farmer Home](docs/screenshots/05_mobile.png) | ![Farmer Case History](docs/screenshots/14_mobile.png) |

| Vet Triage Queue & Profile (`23.html`) | Admin Governance Console (`29.html`) |
| :---: | :---: |
| ![Vet Triage Queue](docs/screenshots/23_mobile.png) | ![Admin Console](docs/screenshots/29_desktop.png) |

---

## System & Role Workflows

```mermaid
flowchart LR
    F["Farmer (/stitch)"] -->|"1. Register / Sign In + GPS"| R["POST /api/reports\n(Bayesian Triage + Climate Fit)"]
    R -->|"2. Alert only Verified Vets"| V["Veterinarian (23.html)"]
    V0["New Vet Registration\n(status: pending)"] -->|"Blocked (403) from\npatient PII"| A["Admin Console (/admin)"]
    A -->|"3. Verify Credentials\n(TOTP MFA)"| V
    V -->|"4. 2-opt MVU Route +\nGoogle Maps + Rx Note"| F
    A -->|"5. Export Bharat Pashudhan\n& NADRES CSV"| G["State / DAHD Reporting"]
```

### 1. Farmer Mode (`http://localhost:8080/stitch` or `/`)
- **Sign In / Create Account (`01.html`, `02.html`):** Enter your 10-digit Indian mobile number (`+91`, `0`, and spaces are normalized automatically). In **Demo mode**, the 6-digit OTP appears on screen; in **Live mode**, sign in with **Password** (+ optional TOTP authenticator).
- **Home Dashboard (`05.html`):** View live **Weather & THI (Heat Stress)**, switch between **EN / हिन्दी / ଓଡ଼ିଆ / मराठी**, or open the **Voice & Audio** accessibility dock.
- **6-Step Sick Animal Report (`06.html`–`12.html`):**
  1. Select species (`cow`, `buffalo`, `goat`, `sheep`, `pig`, `poultry`) or pick from **My Herd** (`16.html`, 12-digit Verhoeff-validated Pashu Aadhaar).
  2. Select symptoms (`fever`, `skin_lumps`, `mouth_blisters`, `less_milk`, etc.) or speak/type in EN/HI/OR/MR.
  3. Choose duration (`today`, `2_3_days`, `more_than_3_days`, `more_than_week`).
  4. Optionally attach a resized photo or record a 5-second cough audio clip.
  5. Detect GPS or search your village/district via Nominatim.
  6. Review the real-time symptom triage preview and submit (or queue offline in **Outbox** `13.html`).
- **Find Vet & Distance (`18.html`):** Lists Admin-verified doctors and live OpenStreetMap clinics sorted by **Haversine distance (`km`)** from your farm/GPS pin, with **Call** (`tel:`) and **Google Maps Directions**.

### 2. Veterinarian Mode (`http://localhost:8080/stitch` → Vet)
- **Verification Gate (`23.html`):** Newly registered vets start in `pending` status and **cannot view farmer PII or reports (`403`)** until an Admin approves them.
- **Clinic Pin & Profile:** Enter clinic details or tap **Use current GPS** (`23.html`), then click **Save profile**. Once approved, tap **Refresh status & queue**.
- **Triage, Field Map & Copilot (`23.html`–`28.html`):** Filter cases (`All`, `Emergency`, `Scheduled`, `Attended`), view the Leaflet field map (`24.html`), run **2-opt MVU route optimization**, open **Navigate in Google Maps** (`24.html`/`25.html`), inspect pregnancy/zoonotic PPE checklists, record treatment notes (`26.html`), publish 4-language advisories (`27.html`), and close cases (`28.html`).

### 3. Admin Governance Console (`http://localhost:8080/admin` / `04.html`)
- **MFA Login (`04.html`):** Sign in with the Admin email, password, and RFC 6238 TOTP code generated by `node create-admin.js`.
- **Vet Verification (`30.html`, `31.html`):** Approve (`verified`) or reject (`rejected` with reason) pending veterinarians.
- **Operations & Security (`32.html`–`36.html`):** Manage reports/alerts, register verified clinics with coordinates, search/disable/reactivate accounts (instantly revoking active sessions), inspect **Security Events** & **Audit Logs**, and download formula-safe CSVs (`reports`, `bharat_pashudhan`, `nadres`).

---

## Quick Start (After Downloading GitHub ZIP)

### Prerequisites
- **Node.js `>= 20.0.0`** (tested on Node `v25.9.0`) — [nodejs.org](https://nodejs.org/)
- **Optional (only for local photo classifier or training):** Python `3.10+` with `torch`, `torchvision`, `timm`, `pillow`
- **Optional (only for local LLM vision):** [Ollama](https://ollama.com/) with `gemma3:4b`

### 1. macOS & Linux Setup

```bash
unzip pashu-main.zip && cd pashu-mitra   # or inside cloned repo
cp .env.example .env

# Option A: Quick Demo Sandbox (pre-seeded farmers, vets, cases + on-screen OTP)
node seed.js --demo
APP_MODE=demo node server.js

# Option B: Clean Live Mode (zero fake data; requires creating an Admin)
node create-admin.js "State Admin" admin@example.com --mfa
npm start
```

### 2. Windows Setup (PowerShell & Command Prompt)

> **Windows Compatibility Note:** `package.json` scripts like `npm run start:demo` use POSIX syntax (`APP_MODE=demo node server.js`), which **does not work** directly in Windows `cmd.exe` or PowerShell. Use the Windows commands below instead:

**Windows PowerShell:**
```powershell
cd pashu-mitra
Copy-Item .env.example .env

# Option A: Demo Sandbox
node seed.js --demo
$env:APP_MODE="demo"; node server.js

# Option B: Clean Live Mode
node create-admin.js "State Admin" admin@example.com --mfa
$env:APP_MODE="live"; node server.js
```

**Windows Command Prompt (`cmd.exe`):**
```cmd
cd pashu-mitra
copy .env.example .env

:: Option A: Demo Sandbox
node seed.js --demo
set APP_MODE=demo && node server.js

:: Option B: Clean Live Mode
node create-admin.js "State Admin" admin@example.com --mfa
set APP_MODE=live && node server.js
```

**Windows Notes for Other Components:**
- **Git / Symlinks / File Permissions:** `lib/store.js` uses `0o600` file modes on POSIX; on Windows NTFS Node ignores POSIX `chmod` bits safely.
- **Python Photo Classifier (`scripts/photo-classifier-server.py`):** Works on Windows Python `3.10–3.12` (`pip install torch torchvision timm pillow`). It automatically uses NVIDIA CUDA if available, or CPU otherwise (Apple MPS is macOS-only).
- **Ollama on Windows:** Install Ollama for Windows, run `ollama pull gemma3:4b`, and set `OLLAMA_VISION_URL=http://127.0.0.1:11434` in `.env`.

### Demo Accounts (When running with `APP_MODE=demo` & `seed.js --demo`)

| Role | Credentials | Notes |
| --- | --- | --- |
| **Farmer** | `9861100001` | Use **Sign in with SMS** (OTP displays on screen in demo mode) |
| **Verified Veterinarian** | `9861200001` | Pre-verified with clinic pin; sees cases immediately |
| **Pending Veterinarian** | `9861200004` | Blocked (`403`) until Admin approves in `/admin` |
| **Demo Administrator** | `admin@pashumitra.local` / `Admin@12345` | Sign in at `http://localhost:8080/admin` |

Reset demo data anytime (stop server first): `node seed.js --demo --force`.

---

## Environment Variables (`.env`) & API Keys

Copy `.env.example` to `.env` (**never commit `.env` or paste real keys into Git**). `server.js` loads `.env` automatically on startup.

| Variable | Default / Example | Required? | Purpose |
| --- | --- | --- | --- |
| `PORT` / `HOST` | `8080` / `0.0.0.0` | No | HTTP server bind address |
| `APP_MODE` | `live` (`live` \| `demo`) | No | `live` starts clean & fails closed on OTP; `demo` uses `db.demo.json` |
| `AI_PROVIDER` | `gemini` (`gemini` \| `openai` \| `anthropic`) | No | Optional LLM for `POST /api/ai/climate-chat` |
| `AI_MODEL` | `gemini-1.5-flash` | No | Model name for chosen LLM provider |
| `GEMINI_API_KEY` | *(generate your own)* | **Optional** | Get a free key at [Google AI Studio](https://aistudio.google.com/apikey) and paste into `.env`. Falls back to local weather rules if blank. |
| `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` | *(leave blank if using Gemini)* | No | Alternative LLM providers |
| `PHOTO_REVIEW_PROVIDER` | `ollama` (`ollama` \| `convnext`) | No | Selects local Ollama vision or ConvNeXt-Tiny classifier |
| `PHOTO_CLASSIFIER_URL` | `http://127.0.0.1:8081` | No | URL for `scripts/photo-classifier-server.py` |
| `CONFIDENCE_THRESHOLD` | `0.65` | No | Minimum ConvNeXt probability; below this returns `unclear` instead of guessing |
| `OLLAMA_VISION_URL` / `OLLAMA_VISION_MODEL` | `http://127.0.0.1:11434` / `gemma3:4b` | No | Local Ollama vision server |
| `ENABLE_LIVE_PHOTO_REVIEW` | `false` | No | Keep `false` until veterinary validation |
| `SMS_PROVIDER` | *(blank)* (`fast2sms` \| `twilio` \| `msg91`) | No | Optional paid SMS OTP; leave blank to use Password + TOTP |
| `EMAIL_SMTP_HOST` / `EMAIL_USER` / `EMAIL_PASS` | *(blank)* (port `465` TLS) | No | Optional free Email OTP (e.g., Gmail App Password) or `RESEND_API_KEY` + `EMAIL_FROM` |
| `OPEN_METEO_ENABLED` / `OVERPASS_ENABLED` | `true` / `true` | No | Toggle live Open-Meteo & Overpass APIs |
| `TRUST_PROXY` | `false` | No | Set `true` only behind a trusted reverse proxy |

---

## Project Structure

```text
pashu-mitra/
├── server.js                  # Zero-dep HTTP server, static routing, auth/RBAC, REST API
├── create-admin.js            # CLI to create scrypt + RFC 6238 TOTP admin accounts
├── seed.js                    # Opt-in --demo sandbox data generator
├── package.json               # Zero runtime dependencies; npm test / verify scripts
├── Dockerfile & compose.yaml  # Non-root node:22-alpine container + persistent /app/data volume
├── .env.example               # Template for .env configuration
├── lib/
│   ├── store.js               # Atomic tmp->rename JSON DB (data/db.json) & /uploads/ storage
│   ├── security.js            # Async scrypt, salted HMAC OTP, TOTP, SHA-256 sessions, CSV guard
│   └── validators.js          # normalizeIndianPhone(), prototype-pollution, magic-byte image checks
├── ai/
│   ├── index.js               # AI & live-context route dispatcher
│   ├── triageEngine.js        # Species-gated Bayesian triage + red-flag & climate invariants
│   ├── liveContextService.js  # Open-Meteo THI, Agro-Climatic regime, Nominatim, Overpass
│   ├── nlpSymptomParser.js    # Multilingual (en/hi/or/mr/Romanized) symptom & species parser
│   ├── bioacousticScreener.js # Pure-Node WAV parser & RMS/ZCR/crest-factor respiratory screener
│   ├── imageScreener.js       # Strict JPEG/PNG/WebP format validator
│   ├── farmerPhoto.js         # Allowlisted Ollama (gemma3:4b) & ConvNeXt-Tiny vision adapter
│   ├── outbreakForecaster.js  # 5 km Haversine DBSCAN clustering, EWMA, Rt trajectory
│   ├── mvuDispatcher.js       # Priority queue & 2-opt MVU route optimizer
│   ├── vetCopilot.js          # Pregnancy, zoonotic PPE, withdrawal & carcass checklist
│   ├── pashuAadhaarGuard.js   # 12-digit Verhoeff check-digit validator
│   ├── advisorySummarizer.js  # 4-language alert drafter
│   └── providerGateway.js     # Prompt-injection & secret-redaction LLM gateway
├── public/
│   ├── stitch/                # 36 Stitch HTML screens (01-36), compat.css, common.js, entry.js, workflows.js
│   ├── js/                    # api.js, i18n.js, clinic-directory.js, photo-review.js, voice-accessibility.js
│   ├── audio/animals/         # HTTP 206 Range-streamed animal reference sounds
│   ├── assets/                # Brand SVGs, species icons, PWA icons
│   ├── vendor/                # Local Leaflet + MarkerCluster (works offline)
│   ├── sw.js                  # Service worker caching farmer shell + Google Fonts / Material Symbols
│   └── manifest.webmanifest   # PWA manifest
├── scripts/
│   ├── evaluate-photo-model.js    # Held-out farmGroup-isolated baseline evaluator
│   ├── train-photo-classifier.py  # ConvNeXt-Tiny trainer (CUDA / Apple MPS / CPU)
│   └── photo-classifier-server.py # Local HTTP inference server for pashu_convnext_tiny.pt
├── db/
│   └── schema.sql             # PostgreSQL DDL reference if migrating off JSON
├── models/
│   └── convnext_eval.json     # Held-out evaluation metrics (92.7% on 275 test photos)
└── tests/
    ├── unit/                  # Unit suites (security, store, validators, farmer-photo, evaluator)
    └── e2e/                   # Tier 1–5 end-to-end suites (143 total tests)
```

---

## API Routes Reference

| Method & Path | Role / Auth | Description |
| --- | --- | --- |
| `GET /api/health` | Public | App mode (`live`/`demo`), configured providers, live APIs |
| `POST /api/auth/register` | Public | Register Farmer or Vet (`pending`), normalizes Indian phone |
| `POST /api/auth/login` | Public | Password (+ TOTP if enabled) sign-in |
| `POST /api/auth/request-otp` / `verify-otp` | Public | OTP sign-in (fails closed `503` in `live` without SMS) |
| `POST /api/auth/logout` | Any Auth | Revokes current session token |
| `POST /api/admin/login` | Public | Admin email + password + TOTP MFA sign-in |
| `GET /api/me` | Any Auth | Current authenticated user profile |
| `GET/POST /api/animals` | Farmer | My Herd registry with Verhoeff-validated Pashu Aadhaar |
| `POST /api/reports` | Farmer | Submit sick-animal case (triage + photo upload + climate context) |
| `GET /api/reports` | Farmer / Verified Vet / Admin | Farmer's own reports or all reports for verified vets |
| `PATCH /api/reports/:id` / `:id/assign` | Verified Vet / Admin | Update status, add treatment note, assign vet |
| `POST /api/reports/phone-in` | Verified Vet / Admin | Log 1962 IVR phone-in case |
| `GET /api/vets` | Any Auth | Verified vets sorted by Haversine `distanceKm` |
| `GET/PATCH /api/vets/me/profile` | Vet | Update clinic info/GPS pin or resubmit rejected credentials |
| `GET /api/weather/thi` | Any Auth | Live Open-Meteo weather, NRC THI & Agro-Climatic regime |
| `GET /api/geo/search` & `/api/geo/reverse` | Any Auth | Server-side Nominatim geocoding proxy |
| `GET /api/facilities/nearby` | Any Auth | Admin-verified clinics + live OSM Overpass clinics |
| `GET /api/hotspots` & `GET /api/ai/forecast` | Verified Vet / Admin | 5 km DBSCAN outbreak clusters, EWMA & Rt |
| `GET /api/dispatch/queue` & `POST /api/dispatch/optimize-route` | Verified Vet / Admin | Priority queue & 2-opt MVU route optimizer |
| `POST /api/ai/triage-preview` | Any Auth | Real-time Bayesian triage preview before submit |
| `POST /api/ai/voice-intake` | Any Auth | Multilingual symptom/species extraction |
| `POST /api/ai/analyze-image` & `analyze-audio` | Any Auth | Photo format/vision check & WAV cough screener |
| `POST /api/ai/climate-chat` | Farmer | Herd care guidance (Gemini/LLM or local weather rules) |
| `GET/POST /api/ai/vet-copilot/:id` & `POST /api/ai/draft-alert` | Verified Vet / Admin | Clinical checklist & 4-language advisory drafts |
| `GET /api/admin/vets`, `PATCH /api/admin/vets/:id/status` | Admin | Approve or reject vet credentials |
| `GET /api/admin/users`, `PATCH .../disable\|reactivate` | Admin | Manage accounts & revoke sessions |
| `GET/POST /api/admin/facilities` | Admin | Manage verified clinics |
| `GET /api/admin/security-events`, `audit-log`, `export` | Admin | Telemetry & CSV exports (`reports`, `bharat_pashudhan`, `nadres`) |

---

## AI Photo Datasets & Model Weights (Not Uploaded to GitHub)

Large dataset zips (`data/`) and the 106 MB trained PyTorch checkpoint (`models/pashu_convnext_tiny.pt`) are excluded in `.gitignore` because GitHub rejects files over 100 MB. Anyone downloading the repo can reproduce or host them easily:

1. **Download the Open-Access Datasets (No Login Required):**
   - **Lumpy Skin Images Dataset (Mendeley Data, CC BY 4.0):** https://data.mendeley.com/datasets/w36hpf86j2/1
   - **FMD Cattle Dataset (Zenodo, CC BY 4.0):** https://zenodo.org/records/7779246
   Unzip them into `data/photo-study/lsd/` and `data/photo-study/fmd/`.
2. **Run the Zero-Shot `gemma3:4b` Baseline (via Ollama):**
   ```bash
   ollama pull gemma3:4b
   node scripts/evaluate-photo-model.js data/photo-study/labels-sample.json gemma3:4b
   ```
3. **Train `convnext_tiny` (Mac MPS, NVIDIA CUDA, or Google Colab T4 GPU):**
   ```bash
   pip install torch torchvision timm pillow
   EPOCHS=4 BATCH_SIZE=16 python3 -u scripts/train-photo-classifier.py
   ```
   *(Saves `models/pashu_convnext_tiny.pt` and `models/convnext_eval.json` — achieved **92.7%** on 275 held-out test images and **90.0%** vs. **63.3%** `gemma3:4b` on the 30-image benchmark.)*
4. **Serve the Trained Model Locally:**
   ```bash
   python3 scripts/photo-classifier-server.py
   ```
   Then set `PHOTO_REVIEW_PROVIDER=convnext` and `PHOTO_CLASSIFIER_URL=http://127.0.0.1:8081` in `.env`. *(If sharing pre-trained `.pt` weights with teammates, host `pashu_convnext_tiny.pt` on Hugging Face Hub or GitHub Releases and place it at `models/pashu_convnext_tiny.pt`.)*

---

## Docker & Deployment

```bash
# Build & run locally with persistent storage
docker build -t pashu-mitra .
docker run -p 8080:8080 --env-file .env -v pashu_data:/app/data pashu-mitra

# Or with Docker Compose
docker compose up -d
```

- **Hugging Face Spaces (Docker SDK):** Create a Space with SDK `Docker`, `app_port: 8080`, add secrets in Space Settings, and mount persistent `/data` with `DATA_DIR=/data` (use `APP_MODE=demo` only for sample previews).

---

## Verification & Test Suites

```bash
npm test          # Unit tests (tests/unit/*.test.js)
npm run test:e2e  # Tier 1–5 end-to-end suites (tests/e2e/tier*.test.js)
npm run verify    # Full unit + E2E verification (145 tests)
```

*(On Windows PowerShell/CMD, run `node --test tests/unit/*.test.js tests/e2e/tier*.test.js` directly.)* Every test spawns an isolated temporary server and storage directory so live and demo databases remain untouched.

---

## What to Check (Pre-Demo & Production Checklist)

Before running a live judge demo or deploying to production, verify the following items:

1. **Automated Suite & Server Health:**
   - Run `npm run verify` and confirm **145/145** tests pass.
   - Hit `GET /api/health` and confirm `ok: true`, `appMode`, `photoReviewAvailable`, and `emailOtpConfigured` / `smsConfigured` match your `.env`.
2. **External Credentials (`.env`):**
   - **Gemini AI (`GEMINI_API_KEY`):** Without a key, `POST /api/ai/climate-chat` falls back to local weather/THI rules + ICAR/DAHD citations. Add your own key in `.env` to test live LLM replies.
   - **Email / SMS OTP (`EMAIL_SMTP_HOST` or `SMS_PROVIDER`):** In `APP_MODE=live`, OTP requests fail closed (`503`) unless SMTP (`EMAIL_SMTP_HOST`, `EMAIL_USER`, `EMAIL_PASS`) or an SMS provider is configured.
3. **ConvNeXt Photo Server (Optional):**
   - If using `PHOTO_REVIEW_PROVIDER=convnext`, verify `models/pashu_convnext_tiny.pt` exists and `python3 scripts/photo-classifier-server.py` responds on `http://127.0.0.1:8081/health`. Predictions below `CONFIDENCE_THRESHOLD` (`0.65`) safely return `unclear`.
4. **Physical Mobile Device Over HTTPS:**
   - Automated E2E tests run in headless Chromium on desktop/mobile viewports; **camera capture, OS-level GPS permission denial, and real offline-to-online Service Worker Outbox sync** should be verified on a real Android/iOS phone behind HTTPS (required by browsers for `navigator.geolocation` and Service Workers outside `localhost`).
5. **Database Scaling (Beyond Hackathon / Single-Node):**
   - Single-process deployments use atomic JSON persistence (`data/db.json` via `lib/store.js`). For multi-instance horizontal scaling or high concurrent writes, provision PostgreSQL using the schema blueprint in `db/schema.sql`.

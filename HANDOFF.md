# Pashu Mitra — LLM Engineering Handoff

> **Last updated:** 2026-12-01 · **GitHub (`main`):** `https://github.com/Gaurav711cgu/pashu.git` · **Tests:** `npm run verify` → **146/146 passing (21 suites)**

---

## 1. Architecture & Runtime Overview

- **Zero-dependency Node.js backend** (`server.js`, Node 20+): serves REST APIs, static Stitch UI (`/`, `/stitch/01.html`–`36.html`, `/admin` → `04.html`), and auth-gated `/uploads/` on the same origin (`http://localhost:8080`).
- **Persistence:** Atomic JSON store (`lib/store.js` → `data/db.json` in `APP_MODE=live`, `data/db.demo.json` in `APP_MODE=demo`). `db/schema.sql` is the PostgreSQL blueprint for future horizontal scaling.
- **Auth & RBAC:**
  - **Farmers & Vets:** Password + optional RFC 6238 TOTP MFA (`/stitch/01.html`, `/stitch/02.html`), SMS OTP (if `SMS_PROVIDER` is configured), or zero-dependency Email OTP (`channel: 'email'` via TLS SMTP port 465 or `RESEND_API_KEY`). Vets register in `pending` state and are blocked (`403`) from clinical/dispatch endpoints until an Admin verifies them.
  - **Admins:** Created **only** via CLI (`node create-admin.js "Full Name" email@example.com --mfa`), logged in at `/stitch/04.html` (`POST /api/admin/login`).
- **Frontend (`public/stitch/`):**
  - `01.html`–`36.html` hydrated by `common.js`, `entry.js`, `workflows.js`, `photo.js`, `compat.css`, and self-hosted `public/stitch/fonts/material-symbols-outlined.woff2` (`font/woff2` MIME type in `server.js`).
  - `public/sw.js` (`pashu-shell-v5`) precaches the offline Farmer shell and local icon font.
  - Screens `13–16`, `19–22`, `24–28`, `31–36` use `hydrateStitch(...)` in `public/stitch/workflows.js` (preserving native Stitch headers/static panels while mounting live `#stitch-live-panel` controls).

---

## 2. AI & Analytics Modules (`ai/` & `scripts/`)

| Module | File(s) | Behavior & Status |
| --- | --- | --- |
| **Visual Lesion Screener** | `scripts/train-photo-classifier.py`, `scripts/photo-classifier-server.py`, `ai/farmerPhoto.js` | 4-class `convnext_tiny` (`no_clear_finding`, `visible_swelling`, `visible_wound`, `unclear`) trained on Mendeley LSD + Zenodo FMD + degraded `unclear` samples (`84.6%` on 344 held-out images; `96.7%` on 30-image benchmark). `CONFIDENCE_THRESHOLD=0.65` abstains as `unclear`. **Note:** `possible_bleeding` and `no_animal` still need real labeled field/non-animal photos. |
| **Herd Care Chat + RAG + Vet Summary** | `ai/husbandryKnowledge.js`, `ai/providerGateway.js`, `server.js` (`/api/ai/climate-chat`) | Red-flag illness queries bypass LLM advice, refer to a vet, and generate `vetSummary` (`structuredNote` + one-click **"Use in Sick Animal Report"** pre-fill on `19.html`). Husbandry queries fetch Open-Meteo THI + BM25/keyword ICAR/DAHD/NDDB citations + `history[]` + `gemini-2.5-flash` (`thinkingConfig: { thinkingBudget: 0 }`). |
| **Syndromic Triage & Calibration** | `ai/triageEngine.js`, `scripts/calibrate-triage.js` | Species-conditioned weighted log-odds + red-flag invariants + `confirmedDiagnosis` outcome capture (`28.html`, `PATCH /api/reports/:id`, CSV export). Run `node scripts/calibrate-triage.js` to write `data/triage_calibration.json` (auto-loaded by `triageEngine.js`). |
| **Bioacoustics & Outbreaks** | `ai/bioacousticScreener.js`, `ai/outbreakForecaster.js` | Thresholded WAV DSP (`rmsDb`, `zcr`) and 5–15 km Haversine spatial clustering + EWMA / $R_t$ trend (honestly framed as DSP & spatial analytics, not ML). |

---

## 3. Quick Commands for Next Session

```bash
# Run full test suite (must stay 100% green after any edit)
npm run verify

# Start main server (reads .env, binds 0.0.0.0:8080 for Mac + LAN phone)
HOST=0.0.0.0 node --env-file=.env server.js

# Start local ConvNeXt-Tiny photo classifier sidecar (127.0.0.1:8081)
python3 -u scripts/photo-classifier-server.py

# Create an Admin account (stop server first if editing live DB)
node create-admin.js "Admin Name" admin@odisha.gov.in --mfa

# Calibrate triage weights from vet-confirmed diagnoses
node scripts/calibrate-triage.js
```

---

## 4. Remaining Work (Prioritized)

1. **Physical Mobile HTTPS Field Test:** Verify real camera capture, OS GPS permission prompts/denial, and Service Worker offline-to-online Outbox sync on Android/iOS behind HTTPS (`cloudflared tunnel --url http://localhost:8080`).
2. **PostgreSQL Adapter:** Implement a Postgres store backend matching `db/schema.sql` to replace `lib/store.js` single-file JSON for multi-instance production deployments.
3. **Real Field Datasets for `possible_bleeding` & `no_animal`:** Collect consented veterinary bleeding and non-animal photos and retrain `scripts/train-photo-classifier.py`.
4. **Legacy UI Deprecation (Optional):** `public/index.html`, `admin.html`, `app.js`, `map.js`, `admin.js`, `css/` are still contract-tested by `T1-E8` and `T4-S7` (`tests/e2e/tier4-scenarios.test.js`) — update those tests if removing legacy UI files.

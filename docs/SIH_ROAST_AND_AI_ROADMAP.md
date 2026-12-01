# Pashu Mitra — Pre-Overhaul Technical Roast & Production AI Roadmap

**Document Scope:** Honest architectural critique of the initial Smart India Hackathon (SIH) prototype, summary of the M1/M2/M3 security/AI/UX overhaul, provenance guarantees, and the concrete roadmap to national deployment alongside **Bhashini**, **Bharat Pashudhan (NDLM / INAPH)**, **ICAR-NIVEDI NADRES v2**, and **1962 Mobile Veterinary Units (MVU)**.

---

## 1. Honest Technical Roast of the Pre-Overhaul Prototype

Before the M1–M3 overhaul, the prototype suffered from severe engineering, clinical-safety, and operational defects that would fail an adversarial production audit:

1. **Fake Randomness & Silent Mock Fallbacks (`Math.random()`):**
   - Phone-in cases and new veterinarian signups silently fabricated random coordinates around Odisha using `Math.random()`. Unlocated rural reports polluted spatial clustering and sent MVUs to nonexistent coordinates.
   - Weather and clinical advice claimed `"AI"` provenance even when running deterministic `if/else` templates in demo mode.
2. **Stored XSS & Unvalidated Media Uploads:**
   - Farmer names, village strings, and alert text were interpolated directly into `innerHTML` without `escapeHtml()`.
   - Base64 photo uploads were stored inline inside `db.json` without MIME/magic-byte verification (`SVG`/`HTML` polyglot risk) or authenticated `/uploads/` access control.
3. **Broken Auth, Unbounded Sessions & Prototype Pollution:**
   - OTP codes were exposed in API responses regardless of mode; sessions lacked expiration/revocation; admin and vet routes lacked strict server-side `verificationStatus === 'verified'` and `role === 'admin'` guards; and JSON payloads did not block `__proto__` / `constructor` keys.
4. **CSV Formula Injection & Double-Fetch Exports:**
   - Admin CSV exports did not neutralize leading `=`, `+`, `-`, `@`, `\t`, `\r` formula characters, and `admin.js` executed a duplicate JSON fetch before downloading CSV blobs without checking `res.ok`.
5. **UI / Accessibility / Dark-Mode Failures:**
   - `viewport` metadata previously restricted zoom (`maximum-scale=1`), `.voice-fab` collided with `.pm-voice-controls`, `i18n.js` wiped `<b>` prefix tags via `textContent` assignment, and dark mode broke white-on-indigo contrast when `--indigo-900` was overridden without isolating `--header-bg`.
   - Several Vet Console and Admin tabs had contract mismatches (`POST` vs `GET /api/ai/vet-copilot/:reportId`, missing `security` tab loader, missing `api.js` inclusion in `admin.html`).

---

## 2. M1 / M2 / M3 Engineering Overhaul Summary

| Track | Key Implemented Fixes & Modules |
|---|---|
| **M1 — Security, Store & Core API** | Atomic tmp→rename JSON persistence (`lib/store.js`) with `.bak` recovery and `0o600` permissions; async `crypto.scrypt` password hashing, salted HMAC OTPs (`503 sms_not_configured` fail-closed in `APP_MODE=live`), RFC 6238 TOTP MFA, SHA-256 hashed expiring sessions, rate limiting & lockout (`lib/security.js`); strict phone/coord/image/payload validation & prototype-pollution guards (`lib/validators.js`); `sanitizeCsvCell()` across `users`, `reports`, `bharat_pashudhan`, and `nadres` exports; `db/schema.sql` PostgreSQL DDL reference. |
| **M2 — 11-Module AI & Live Context Engine** | Modular `ai/` engine (`ai/index.js` + 11 submodules): `liveContextService` (Open-Meteo NRC Fahrenheit THI & 14-day rainfall agro-climatic regimes, Nominatim forward/reverse geocode, Overpass OSM clinic search with `503`/offline fallbacks), `triageEngine` (species-conditioned Naive-Bayes across 12+ diseases + critical red-flag invariants), `imageScreener` + optional gated local Ollama `farmerPhoto`, `bioacousticScreener` (pure Node PCM WAV RMS/ZCR/spectral burst check), `outbreakForecaster` (5 km Haversine DBSCAN-lite, EWMA, AnomalyZ, $R_t$), `mvuDispatcher` (priority queue + 2-opt route optimizer), `vetCopilot` (pregnancy, milk/meat withdrawal, zoonotic PPE, carcass disposal guardrails), `pashuAadhaarGuard` (Verhoeff check-digit), `nlpSymptomParser` (en/hi/or/mr), `advisorySummarizer`, and `providerGateway` (prompt-injection & key-leakage guard). |
| **M3 — 3-Mode Frontend, Voice Overlay & Assets** | Semantic `DESIGN.md` tokens with `html[data-theme="dark"]` AA contrast (`--indigo-900: #eef1ff` + `--header-bg: #1b2559`), zero `Math.random()`, `escapeHtml()` & `safePhotoSrc()` everywhere (`public/js/api.js`), `pm_offline_queue` sync, 6-step Farmer Wizard (`skin_lumps`, `mouth_blisters`, 5s PCM WAV audio check, `<canvas>` photo resize, Nominatim + Leaflet pin-drop), My Herd Verhoeff validation, `.pm-accessibility-dock` + `voice-accessibility.js` + 6 `.mp3` animal sounds (`206 Range`), Vet Split Console (outbreak banner, priority queue, offline SVG scatter plot, Clinical Decision Support, MVU 2-opt route planner, multilingual alert drafter), and Admin Governance Console (strict `role === 'admin'`, Security Events tab, Bharat Pashudhan/NADRES CSV exports). |

---

## 3. Honest Provenance Model

Every automated output in Pashu Mitra displays its exact provenance rather than pretending every heuristic is an LLM:
- **Symptom Triage:** `Clinical Triage Engine (Local)` — deterministic species-conditioned Bayesian scoring + clinical red-flag rules.
- **Weather & THI:** `Open-Meteo` live observations (never fabricated when offline).
- **Geocoding & Clinics:** `Nominatim` / `OSM Live` clearly separated from `Admin Verified` registry entries (`vet-verified-seal.svg`).
- **Audio & Image Screening:** `Acoustic Signal Check (Local DSP)` and `Photo format check (local)` (with optional gated local Ollama `gemma3:4b` visual observations when `ENABLE_LIVE_PHOTO_REVIEW=true`).
- **Clinical Support & Advisories:** `Clinical Protocol Rules` / `Cluster Template`, optionally augmented by `providerGateway` when an external key is explicitly configured in `live` mode.

---

## 4. Production Roadmap (Post-SIH Pilot -> State/National Scale)

1. **Bhashini (ULCA) Voice & Translation Integration:**
   - Replace browser `SpeechRecognition` / `speechSynthesis` (`or-IN` fallback to `hi-IN`) with server-proxied **Bhashini ASR, NMT, and TTS** pipelines for low-resource Odia, Marathi, Sambalpuri, and tribal dialects over 2G/3G audio streams.
2. **Bharat Pashudhan (NDLM / INAPH) & NADRES v2 Interoperability:**
   - Upgrade local `bharat_pashudhan` and `nadres` CSV exports to signed OAuth2/mTLS REST/FHIR-style sync connectors with NDLM ear-tag verification and ICAR-NIVEDI district syndromic feeds.
3. **Storage & Media Hardening:**
   - Migrate `lib/store.js` atomic JSON persistence to PostgreSQL + PostGIS using `db/schema.sql`, and move `/uploads/` to encrypted object storage with signed short-lived URLs.
4. **Veterinary-Validated Multimodal Models:**
   - Collect consented, veterinarian-labeled field images (FMD oral/hoof lesions, Lumpy Skin Disease nodules, mastitis) and respiratory cough recordings across independent farm splits, gated by held-out sensitivity/specificity evaluation (`scripts/evaluate-photo-model.js`) before enabling clinical decision hints in live deployments.
5. **1962 MVU Telephony & IVR Webhook Bridge:**
   - Connect state 1962 toll-free SIP/IVR trunks (Exotel/Ozonetel/NIC) directly into `POST /api/reports/phone-in` with caller-ID normalization and automated SMS/voice dispatch updates.

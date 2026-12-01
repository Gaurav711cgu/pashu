# Design System & 3-Mode Architecture: Pashu Mitra

**Platform:** Pashu Mitra — Livestock Disease Surveillance & Veterinary Support  
**Alignment:** DAHD (LHDCP), Bharat Pashudhan (NDLM / INAPH), ICAR-NIVEDI NADRES v2, 1962 Mobile Veterinary Units (MVU)  
**Target Shells:** Farmer Mobile Shell (`.phone-shell`, `<= 480px`), Veterinarian Command Split View (Desktop + Tablet/Mobile), Admin Governance Console (Desktop + Tablet)

---

## 1. Visual System & Anti-AI-Slop Design Tokens

### 1.1 Aesthetic Direction: Grounded Rural-Veterinary Utility
Pashu Mitra looks and reads like an official state animal husbandry field register paired with clear roadside signage. Farmers open it outdoors under harsh sunlight, often with low connectivity and one free thumb. Veterinarians and district officers scan triage queues and outbreak maps under time pressure.

* **Surface character:** Warm parchment cream (`#fbf8f1`) and crisp white ledger cards (`#ffffff`) framed by deep clinical indigo (`#1b2559`) headers and Odisha-inspired ikat borders (`.ikat-bar`).
* **Accent discipline:** Harvest mustard (`#d49b27`) highlights primary field actions and active selections; terracotta clay (`#c25e3b`) and forest pine (`#1f6f54`) anchor veterinary and ecological states.
* **Depth & geometry:** Flat borders (`1px`–`2px solid`) do the heavy structural work. Elevation relies on tight, directional indigo-tinted shadows (`--shadow-card`, `--shadow-pop`), never blurry translucent layers.
  * Inputs and small tags use subtly rounded corners (`9px`).
  * Action cards, modals, and list rows use medium rounded corners (`14px`).
  * Phone-shell tiles, large primary buttons, and auth cards use generously rounded corners (`20px`).
  * Status pills, risk badges, and filter chips use pill-shaped geometry (`999px`).

### 1.2 Color Palette & Semantic Dark Mode Tokens (WCAG AA Contrast)
Every UI component reads from semantic CSS variables rather than raw palette colors so dark mode maintains `>= 4.5:1` text contrast across headers, form inputs, summary cards, and tables.

| Token | Light Mode Value | Dark Mode Value | Descriptive Name | Functional Role |
|---|---|---|---|---|
| `--indigo-900` | `#1b2559` | `#1b2559` | Deep Clinical Indigo | Top bars, admin sidebar, auth backdrop top stop |
| `--indigo-700` | `#2c3a7a` | `#3b4da3` | Mid Clinical Indigo | Primary CTA fills, active tabs, map tool active state |
| `--indigo-500` | `#3d4fa0` | `#6b7ee0` | Slate Indigo | Input focus rings, secondary accent borders |
| `--mustard-500` | `#d49b27` | `#e5b449` | Harvest Mustard | Secondary high-visibility CTAs, selected cards, ikat weave |
| `--mustard-600` | `#b88218` | `#f0c465` | Burnished Mustard | Hover states, selected card text on warm cream |
| `--terracotta-600` | `#c25e3b` | `#e07d5b` | Terracotta Clay | Livestock field callouts, heat/vector advisory accents |
| `--forest-600` | `#1f6f54` | `#3da882` | Forest Pine | Verified badges, healthy/comfort THI state, herd tags |
| `--surface` | `#ffffff` | `#1b1e2e` | Crisp Ledger Paper / Deep Slate | Card backgrounds, `.phone-shell`, vet sidebar, modal body |
| `--surface-alt` | `#fbf8f1` | `#10121c` | Warm Parchment Cream / Night Ink | Page canvas, table headers, stat chip wells |
| `--surface-tint` | `#f4efe4` | `#24283b` | Soft Straw / Muted Slate | Hover rows, selected option tint, tag chips |
| `--heading` | `#1b2559` | `#eef1ff` | Indigo Ink / Crisp Frost | All headings (`h1`–`h3`, `.subhead`, `.nav-back`, `.med-card summary`) |
| `--ink` | `#1a1a1f` | `#f0f1f5` | Charcoal Ink / Soft Ivory | Primary body copy, table cells, modal definitions |
| `--ink-muted` | `#55565f` | `#b7b9c9` | Slate Gray / Mist Gray | Subtitles, metadata timestamps, chart axis labels |
| `--input-bg` | `#fbf8f1` | `#141724` | Input Parchment / Recessed Night | `<input>`, `<select>`, `<textarea>` backgrounds |
| `--input-ink` | `#1a1a1f` | `#f0f1f5` | Input Text | Text and placeholder contrast inside all form controls |
| `--accent-ink` | `#2c3a7a` | `#9fb0ff` | Link Indigo / Soft Periwinkle | Ghost button labels, `.back-link`, expandable details summary |
| `--border` | `#e7e3d8` | `#2e3247` | Warm Stone / Night Seam | Card borders, table gridlines, input strokes |

#### 4-Tier Triage Risk Palette (1:1 Mapping Across All 3 Modes)
| Risk Level | Token | Hex (Light / Dark) | Used On |
|---|---|---|---|
| **Low** | `--risk-low` | `#1f6f54` / `#3da882` | Risk badge, map pin, stat chip, left border on case card |
| **Moderate** | `--risk-moderate` | `#d49b27` / `#e5b449` | Risk badge, map pin, stat chip, pending vet pill |
| **High** | `--risk-high` | `#c25e3b` / `#e07a25` | Risk badge, map pin, stat chip, outbreak watch banner |
| **Critical** | `--risk-critical` | `#c62828` / `#ef5350` | Risk badge, map pin, 1962 emergency tile, alert border, danger CTA |

### 1.3 Typography & Layout Proportions
* **Display (`--font-display`):** `'Baloo 2', 'Segoe UI', system-ui, sans-serif` (weights `600`, `700`, `800`) — rounded letterforms suited to Devanagari/Odia/Latin rural signage.
* **Body (`--font-body`):** `'Inter', 'Segoe UI', system-ui, sans-serif` (weights `400`, `500`, `600`, `700`).
* **Monospace (`--font-mono`):** `'JetBrains Mono', ui-monospace, monospace` (weight `600`) — 6-digit OTPs, 12-digit Pashu Aadhaar ear tags, GPS coordinates, and KPI counters.
* **Responsive Shell Rules:**
  * **Farmer Mode (`#view-farmer`):** Centered `.phone-shell` (`max-width: 480px; margin: 0 auto; min-height: 100vh`) with `padding-bottom: 88px` so scrolled content never hides behind the bottom accessibility dock. Viewport meta allows pinch-to-zoom (`width=device-width, initial-scale=1.0` — NO `maximum-scale=1`).
  * **Veterinarian Mode (`#view-vet`):** Split grid (`380px` left triage sidebar + `1fr` right map canvas) on desktop `> 900px`; stacks cleanly on tablet/mobile (`<= 900px`) with sticky map toolbar and `60vh` map panel.
  * **Admin Mode (`admin.html`):** Fixed `240px` dark indigo navigation rail + fluid `1fr` workspace on desktop; collapses to a sticky horizontal/scrollable header nav on `<= 800px` with horizontal table scroll containers.

### 1.4 Anti-AI-Slop Rules & Honest Provenance Labeling
These rules are mandatory across CSS, HTML, JS, and all `i18n.js` strings:
1. **No AI-gradient clichés:** Zero purple/violet/cyan-neon gradients (`#8b5cf6`, `#a855f7`, `#6366f1` glow effects). Only solid flat fills or the grounded `#1b2559 -> #2c3a7a` clinical indigo header stop.
2. **No glassmorphism slop:** Zero `backdrop-filter: blur(...)` translucent cards. Cards use opaque `--surface` with crisp `1px`–`2px` `--border`.
3. **No sparkle/robot gimmicks:** Zero `✨` sparkle icons, zero `🤖` robot faces, zero `"AI Magic"`, `"Smart AI"`, or `"Ask AI"` button labels.
4. **Calm clinical renaming:**

| Old / Gimmicky Label | Approved Clinical Label | Provenance Tag (Displayed Honestly) |
|---|---|---|
| `Ask Climate Care AI` | `Weather & Care Guide` | `Local Weather Rules (Open-Meteo)` or `External LLM (<model>)` |
| `Climate Care AI` | `Weather & Herd Care Guide` | `Local Weather Rules` / `External LLM` |
| `AI Diagnosis` | `Symptom Assessment` | `Clinical Triage Engine (Local)` |
| `AI Photo Scan` | `Photo Quality & Visual Check` | `Visual Pre-Screen (Local)` / `External Vision LLM` |
| `AI Cough Check` | `Respiratory Audio Screening` | `Acoustic Signal Check (Local DSP)` / `External Audio LLM` |
| `Vet AI Copilot` | `Clinical Decision Support` | `Clinical Protocol Rules` / `External LLM Summary` |
| `AI Alert Draft` | `Draft Outbreak Advisory` | `Cluster Template` / `External LLM Draft` |

5. **Mandatory Trust Badges:**
   * Clinic / Vet cards: `Admin Verified` (Forest Pine badge) vs `OSM Live` (Indigo badge).
   * The local sample-data preview exposes on-screen verification codes only when the server advertises local OTP support.

### 1.5 Button & Iconography Hierarchy + Bottom Accessibility Dock
All interactive targets on mobile and tablet enforce a minimum **`44x44px`** hit box with `touch-action: manipulation` and visible `:focus-visible` `3px` outlines.

| Tier | CSS Class | Visual Treatment | Usage |
|---|---|---|---|
| **Primary** | `.btn-primary` | Solid `--indigo-700`, `#fff` text, `14px` radius, min-height `48px` (`56px` for `.btn-lg`) | Submit report, Send OTP / Sign in, Save facility, Verify vet |
| **Secondary** | `.btn-gold` / `.btn-ghost` | `.btn-gold`: Harvest Mustard `#d49b27`, `#1b2559` text; `.btn-ghost`: transparent + `2px` `--indigo-700` border | GPS capture, Voice dictation, Skip photo, Back / Directions, Export CSV |
| **Danger** | `.btn-danger` | Solid `--risk-critical`, `#fff` text | Call 1962 Emergency, Reject vet, Disable account, Discard |
| **Quiet / Inline** | `.tbl-btn`, `.back-link`, `.nav-back button` | Text or `1px` `--border` compact pill (`min-height: 36px` desktop table / `44px` mobile) | Table row actions (`View`, `Disable`), modal close, step back |
| **Icon / Audio** | `.icon-btn`, `.pm-speaker-btn` | Circular `44x44px` header utility button or `44x44px` inline `🔊` button | Theme switch, Notification bell, Logout, Animal sound preview, Read-this-card aloud |

**Unified Non-Overlapping Bottom Accessibility Dock (`.pm-accessibility-dock`):**
* Replaces the colliding `.voice-fab` and `.pm-voice-controls`.
* Anchored inside `#view-farmer` only (`right: calc(50% - 240px + 14px)` on desktop, `right: 14px; bottom: 14px` on `<= 500px`, `z-index: 900` — hidden on `#view-vet` and `#view-role`).
* Contains two clearly separated `48x48px` buttons inside one clean pill bar (`background: var(--surface); border: 2px solid var(--indigo-700); box-shadow: var(--shadow-pop)`):
  1. **Read Screen Aloud (`🔊` / `⏹ Stop`):** Reads visible `[data-speak]` instructions in `en-IN` / `hi-IN` / `mr-IN` / `or-IN` (with automatic `hi-IN` fallback notice if `or-IN` voice is absent on device).
  2. **Voice Intake (`🎙️`):** Opens the Voice Intake sheet where the farmer speaks a symptom or request and routes directly into the wizard or Weather & Care Guide via `POST /api/ai/voice-intake`.

---

## 2. Concrete Logo & Brand Asset Checklist (For User Download / Supply)

Create the folder tree `public/assets/{brand,badges,species,icons}/`. Until a file is placed at its exact path, every `<img>` renders inside an inline `<svg>` fallback wrapper (or `onerror` handler hiding the broken image and revealing the crisp inline SVG fallback) so zero broken-image icons ever appear.

| Asset ID | Exact Destination Path | Format & Dimensions | Visual Brief | Where Used | Graceful Fallback (Built-in Until Provided) |
|---|---|---|---|---|---|
| **PM-LOGO-MAIN** | `public/assets/brand/pashu-mitra-logo.svg` *(and `@2x` `.png`)* | SVG + PNG `512x512` (transparent background) | Clinical indigo (`#1b2559`) shield/medallion framing a clean silhouette of a cow + goat with a subtle mustard (`#d49b27`) medical cross or stethoscope curve. Clean vector lines, no gradients. | Auth screen, Role Picker, Vet Topbar, Admin Login & Sidebar | Inline SVG medallion with `#d49b27` circle + crisp cow/cross vector mark |
| **PM-LOGO-MONO** | `public/assets/brand/pashu-mitra-logo-mono.svg` *(and `.png`)* | SVG + PNG `512x512` (transparent, single-color `#ffffff` & `#1b2559` variants) | Flat monochrome version of the primary emblem for dark indigo headers and printable export headers. | Farmer `.top-header`, Vet `.vet-topbar`, Dark Mode auth, Export headers | Inline monochrome SVG (`currentColor`) matching header text |
| **BADGE-1962** | `public/assets/badges/1962-mvu-badge.svg` *(and `.png`)* | SVG + PNG `160x64` (transparent) | Official-style pill/emblem reading `1962 · MVU` in deep indigo/red with a minimalist veterinary van silhouette. *(Optional/placeholder until official state artwork is supplied.)* | Emergency 1962 screen, Farmer Emergency strip, Vet MVU Route modal | Clean CSS/SVG pill badge (`1962 MVU`) with telephone glyph |
| **BADGE-BP** | `public/assets/badges/bharat-pashudhan-badge.svg` *(and `.png`)* | SVG + PNG `160x64` (transparent) | Compact badge with ear-tag motif (`12-digit Pashu Aadhaar`) in forest green (`#1f6f54`) & indigo. *(Optional/placeholder until official DAHD emblem is supplied.)* | My Herd / Pashu Aadhaar screen, Admin Bharat Pashudhan Export card | Inline SVG ear-tag outline + `Pashu Aadhaar / NDLM` label |
| **SP-COW** | `public/assets/species/species-cow.svg` | SVG `96x96` (transparent) | Simple, high-contrast line+fill side profile of an Indian cow (gir/zebu hump subtle, `#1b2559` stroke, warm cream fill). | Wizard Step 1, Case cards, Herd Registry, Vet filters | Inline SVG / clean Unicode fallback (`🐄`) only if SVG absent |
| **SP-BUFFALO** | `public/assets/species/species-buffalo.svg` | SVG `96x96` (transparent) | Distinct curved-horn water buffalo silhouette (`#1b2559` stroke, slate fill). | Wizard Step 1, Case cards, Herd Registry | Inline SVG / `🐃` fallback |
| **SP-GOAT** | `public/assets/species/species-goat.svg` | SVG `96x96` (transparent) | Crisp side profile of an Indian goat (`#1b2559` stroke, warm tan fill). | Wizard Step 1, Case cards, Herd Registry | Inline SVG / `🐐` fallback |
| **SP-SHEEP** | `public/assets/species/species-sheep.svg` | SVG `96x96` (transparent) | Rounded fleece silhouette of a sheep (`#1b2559` stroke, cream fill). | Wizard Step 1, Case cards, Herd Registry | Inline SVG / `🐑` fallback |
| **SP-PIG** | `public/assets/species/species-pig.svg` | SVG `96x96` (transparent) | Compact side profile of a pig (`#1b2559` stroke, terracotta tint). | Wizard Step 1, Case cards | Inline SVG / `🐖` fallback |
| **SP-POULTRY** | `public/assets/species/species-poultry.svg` | SVG `96x96` (transparent) | Side profile of a hen/rooster (`#1b2559` stroke, mustard comb). | Wizard Step 1, Case cards | Inline SVG / `🐔` fallback |
| **VET-SEAL** | `public/assets/badges/vet-verified-seal.svg` *(and `.png`)* | SVG + PNG `64x64` (transparent) | Forest green (`#1f6f54`) scalloped seal with crisp white checkmark. | Farmer Find Vet (`Admin Verified` cards), Admin Vet Verification tab | Inline SVG checkmark seal + `Admin Verified` pill |
| **FAVICON** | `public/assets/icons/favicon.svg` + `public/favicon.ico` | SVG (`any`) + ICO (`32x32`) | Simplified Pashu Mitra shield mark readable at `16x16` and `32x32`. | `index.html`, `admin.html` `<head>` | Data-URI SVG favicon fallback in `<head>` |
| **PWA-192** | `public/assets/icons/icon-192.png` | PNG `192x192` (opaque `#1b2559` rounded/square pad) | Primary emblem centered on `#1b2559` background for Android home screen install. | `manifest.webmanifest` / mobile shortcut | Referenced safely; manifest degrades gracefully |
| **PWA-512** | `public/assets/icons/icon-512.png` | PNG `512x512` (opaque `#1b2559` pad) | High-res splash/PWA install icon. | `manifest.webmanifest` | Referenced safely; manifest degrades gracefully |

> **Asset Delivery Note for User:** SVG files should use `viewBox="0 0 96 96"` (or `0 0 512 512`), explicit `width`/`height` removed or responsive, and zero embedded `<script>` tags (to pass strict CSP `img-src 'self' data:`). PNG exports should use `8-bit/channel RGBA` transparent backgrounds (`icon-192.png` and `icon-512.png` on `#1b2559` solid square).

---

## 3. Complete Page-by-Page & End-to-End User Journeys (Frontend + Backend)

### Mode 1: Farmer Mode (Mobile `.phone-shell`, `max-width: 480px`)

```
[Role Picker + Language]
   │
   ▼
[Auth: Password/TOTP OR SMS OTP] ──► (400 if invalid phone e.g. 11-digit not starting 0)
   │
   ▼
[Farmer Home: THI Strip + 8 Tiles + Unread Bell + Accessibility Dock]
   ├──► [1. Report Sick Animal (6-Step Wizard)] ──► [Assessment Result] ──► [Find Vet / Home]
   ├──► [2. My Cases (Status Timeline)]
   ├──► [3. Find Veterinarian (Admin Verified + OSM Live)]
   ├──► [4. Weather & Herd Care Guide (Open-Meteo THI + Chat + Red-Flag Guard)]
   ├──► [5. My Herd / Pashu Aadhaar (12-digit Verhoeff Tag Registry)]
   ├──► [6. Disease Alerts (Multilingual Advisories)]
   ├──► [7. Medicine Reference (Species-Filtered + Safe Markup)]
   └──► [8. Emergency 1962 Help (Toll-free Call + Nearest Clinics)]
```

#### Step 1A — Entry, Language & Runtime Mode (`#view-role`)
* **Frontend:**
  * Language selector (`EN` / `हि` / `ଓଡ` / `म`) updates `localStorage.pm_lang` and runs `applyStaticTranslations()` without destroying inline `<b>` tags.
  * Boots by calling `GET /api/health`. If `appMode === 'demo'` (or `X-App-Mode: demo`), renders the top `SANDBOX / DEMO DATA` banner across all views.
  * Two large role cards (`I am a Farmer`, `I am a Veterinarian`) with `>= 72px` height and clear iconography.
* **Backend:**
  * `GET /api/health` -> `{ ok: true, appMode: 'live'|'demo', aiMode, configuredProviders, liveApis: ['open-meteo','nominatim','overpass'], smsConfigured, version }`.

#### Step 1B — Authentication (`#view-auth`, `#view-otp`)
* **Frontend:**
  * **Phone Validation UX:** Input accepts `+91 98611 00001`, `9861100001`, or `09861100001`. Client & server reject invalid 11-digit numbers (e.g., `98611000011`) or non-`[6-9]` starting numbers with an explicit inline error: *"Enter a valid 10-digit Indian mobile number (optional +91 or leading 0)."*
  * **Two Auth Paths (Zero-SMS Default + Optional SMS OTP):**
    1. **Password / Account Tab (Works 100% Live with Zero SMS Keys):** Register (`Name`, `Phone`, `Password`, optional TOTP setup) or Sign In (`Phone`, `Password`, optional 6-digit TOTP code).
    2. **SMS OTP Tab:** Shown cleanly. When `smsConfigured: false` in `live` mode, informs the user SMS OTP is disabled and directs them to Password Login (never exposes `demoOtp`). In `demo` mode (`APP_MODE=demo`), displays the sandbox OTP box clearly labeled `SANDBOX TEST OTP`.
* **Backend:**
  * `POST /api/auth/register` -> `normalizeIndianPhone()`, async `crypto.scrypt` password hash, creates `farmer` (or `pending` `vet`), issues 256-bit hashed session token (`expiresAt`: 24h).
  * `POST /api/auth/login` -> IP + phone rate limit, `verifyPassword()`, optional RFC 6238 TOTP check.
  * `POST /api/auth/request-otp` & `POST /api/auth/verify-otp` -> `crypto.randomInt`, per-OTP salted HMAC-SHA256, `503 { error: 'sms_not_configured', smsAvailable: false }` in live mode without SMS keys.

#### Step 1C — Farmer Home (`#farmer-page-home`)
* **Frontend:**
  * **Top Bar:** Greeting (`Namaskar, <FirstName>`), Language Switcher, Theme Toggle (`🌙`/`☀️`), Notification Bell with numeric unread badge, Logout (`⏻` clears `Auth`, `reportDraft`, `climateChat`, and `allReports`).
  * **Live Weather & THI Strip:** Auto-loads from browser coords or saved district via `GET /api/weather/thi?lat=...&lng=...`. Displays e.g. `33°C · 68% RH · THI 84 (Moderate Heat Stress)`. If offline, shows `"Weather unavailable offline"` cleanly.
  * **Action Grid (`.tile-grid`, 2 columns inside `480px` shell):**
    * Full-width primary hero tile: **Report Sick Animal** (Terracotta/Indigo highlight).
    * Full-width weather tile: **Weather & Herd Care Guide** (`Weather & Care Guide`).
    * 2-col tiles: **My Cases**, **Find Veterinarian**, **Disease Alerts**, **My Herd (Pashu Aadhaar)**, **Medicine Info**, **Emergency 1962** (red danger border).
  * **Offline Sync Pill:** If `localStorage.pm_offline_queue` has pending reports, displays `"X report(s) waiting to sync"` with a manual `Sync Now` button (auto-syncs on `online` event).
  * **Bottom Accessibility Dock:** Unified `🔊 Read Screen` + `🎙️ Voice Intake` pill.

#### Step 1D — Report Sick Animal 6-Step Wizard (`#farmer-page-report` -> `#farmer-page-result`)
Every step >= 2 renders a **Step Back (`← Previous`)** button alongside the step progress bar (`.step-dots`), and every heading/instruction carries `data-speak` for one-tap TTS.

* **Step 1 — Select Animal & Herd Tag:**
  * 6 species cards (`Cow`, `Buffalo`, `Goat`, `Sheep`, `Pig`, `Poultry`) with SVG species artwork (`public/assets/species/*.svg` + fallback).
  * Each card includes a standalone **`🔊` Animal Sound Preview** button (`44x44px`, `e.stopPropagation()`) playing `audio/animals/<species>.mp3` (`206 Range` supported) without advancing the step.
  * Optional dropdown `"Select from My Herd (Pashu Aadhaar)"` populated from `GET /api/animals`.
* **Step 2 — Symptoms, Voice Dictation & Respiratory Audio Screening:**
  * 3-column symptom pick-grid (`11` canonical symptoms) + free-text problem box (`otherSymptomText`) with **Web Speech API Mic Button** (`en-IN`, `hi-IN`, `mr-IN`, `or-IN` with `hi-IN` fallback notice if `or-IN` unsupported).
  * **Optional 5-Second Respiratory Audio Check:** Record 5s PCM WAV via browser mic (`AudioContext`) -> `POST /api/ai/analyze-audio` -> returns acoustic burst/spectral screening badge (`Local Acoustic DSP` or `External Audio LLM`).
* **Step 3 — Duration & Pregnancy / Severity Check:**
  * 4 duration option rows (`Today`, `2-3 days`, `> 3 days`, `> 1 week`) + explicit pregnancy toggle (auto-prefilled if selected from Herd Registry).
* **Step 4 — Photo Upload & Quality Pre-Screen (Optional):**
  * File/camera capture (`accept="image/*" capture="environment"`). Client `<canvas>` resizes to `<= 640px` JPEG (`0.78` quality) before base64 preview.
  * Calls `POST /api/ai/analyze-image` -> displays instant quality feedback (`"Photo clear"` vs `"Photo too dark/blurry — retake in daylight"`) + visual observation summary (`Visual Pre-Screen (Local)` or `External Vision LLM`).
* **Step 5 — Location: GPS + Nominatim Search + Leaflet Pin-Drop:**
  * Primary `📍 Use My Current Location` -> browser geolocation -> `GET /api/geo/reverse?lat=...&lng=...` auto-populates `village`, `district`, `state` (never hardcoded `'Odisha'`).
  * Manual search input -> `GET /api/geo/search?q=...` populates selectable address matches.
  * Interactive **Leaflet Pin-Drop Mini-Map** inside the step card so the farmer can drag/tap the exact shed/village pin.
  * If offline/Nominatim unreachable: saves `village`/`district` text with `lat: null, lng: null, geocodeStatus: 'unresolved'` and queues for sync cleanly.
* **Step 6 — Review, Live Triage Preview & Submit:**
  * Calls `POST /api/ai/triage-preview` to show preliminary risk & top differentials before final confirmation.
  * Clicking **Submit Report** calls `POST /api/reports` (validating `animalType`, `symptoms`, `saveUploadedPhoto()` -> `/uploads/<id>.jpg`, `screenReportIntegrity()` duplicate check, `triageEngine` Bayesian score + live Open-Meteo THI modifier). If offline (`TypeError` / network failure), saves to `localStorage.pm_offline_queue` and shows confirmation.
* **Completion Screen (`#farmer-page-result`):**
  * Risk level hero gauge (`LOW` / `MODERATE` / `HIGH` / `CRITICAL`), Top-3 differential conditions with confidence & matched symptoms, numbered Immediate Precautions, explicit `"Consult a Veterinarian Now"` escalation card when `vetRequired: true`, honest provenance tag (`Clinical Triage Engine`), `🔊 Read Result Aloud` trigger, and direct CTAs (`Find Veterinarian Now`, `Call 1962`, `Back to Home`).

#### Step 1E — Sub-Screens for Follow-Up & Care
* **Find Veterinarian (`#farmer-page-findvet`):** Calls `GET /api/facilities/nearby?lat=...&lng=...&radiusKm=25` + `GET /api/vets`. Renders combined cards sorted by distance (`km`), clearly badged **`Admin Verified`** (with `vet-verified-seal.svg`) or **`OSM Live`** (Overpass clinics). `Call` (`tel:`) and `Directions` (OSM/Google Maps) buttons are disabled/hidden if phone or `lat`/`lng` is null. Explicit warning banner if Overpass API is offline.
* **Weather & Herd Care Guide (`#farmer-page-climate`):** Live Open-Meteo weather/THI card at top, season/animal filter chips, multilingual chat calling `POST /api/ai/climate-chat`. If farmer types an illness keyword (`fever`, `bleeding`, `died`, `bukhar`, `jwar`), displays an immediate **Illness Red-Flag Card** with a 1-tap button to start **Report Sick Animal**. Every reply carries an honest provenance footer (`Local Weather Rules` vs `External LLM`).
* **My Herd / Pashu Aadhaar (`#farmer-page-herd`):** Lists farmer's registered animals (`GET /api/animals`). Add-animal form validates 12-digit ear tag via `pashuAadhaarGuard` (Verhoeff check-digit + trivial sequence rejection), species, age, pregnancy, and last vaccination date (`POST /api/animals`). Includes a 1-tap `"Report Sick"` shortcut pre-filling Step 1.
* **My Cases (`#farmer-page-myreports`):** Lists farmer's reports with risk badge, village, timestamp, status pill (`New -> Under Review -> Vet Assigned -> Visited -> Resolved`), and expandable case timeline + precautions.
* **Notifications (`#farmer-page-notifs`) & Disease Alerts (`#farmer-page-alerts`):** Opening Notifications fetches `GET /api/notifications`, marks unread items read (`PATCH /api/notifications/:id/read`), and updates the home bell badge. Alerts screen (`GET /api/alerts`) renders localized `title_i18n`, `disease_i18n`, `precautions_i18n`, `avoid_i18n` with expandable Do/Avoid lists.
* **Medicine Reference (`#farmer-page-medicine`) & Emergency 1962 (`#farmer-page-emergency`):** Medicine Reference includes a species filter pill bar (`All`, `Cattle/Buffalo`, `Goat/Sheep`, `Pig`, `Poultry`), preserves `<b>` labels during language switching, and maintains the non-prescription disclaimer. Emergency screen pairs the `tel:1962` button, 4-language IVR instructions, and top 3 nearest live/verified clinics.

---

### Mode 2: Veterinarian Mode (Field Surveillance & MVU Dispatch)

```
[Role Picker -> Vet Auth]
   │
   ├── verificationStatus === 'pending'  ──► [Vet Onboarding & Credential Gate] ──► (403 on clinical APIs)
   ├── verificationStatus === 'rejected' ──► [Rejection Notice + Resubmit Profile]
   └── verificationStatus === 'verified' ──► [Vet Command Dashboard]
                                                 ├──► [Outbreak Forecast Banner]
                                                 ├──► [Priority Queue + Map / Offline SVG]
                                                 ├──► [Case Detail + Clinical Copilot Drawer]
                                                 │       └──► [Assign Vet / Update Status -> Resolved]
                                                 ├──► [MVU 2-Opt Route Planner Modal]
                                                 ├──► [Draft & Publish Multilingual Alert]
                                                 └──► [1962 Phone-In IVR Case Logger]
```

#### Step 2A — Vet Auth & Onboarding Gate
* **Frontend:**
  * After registering/signing in with `role: 'vet'`, `routeToRoleHome()` checks `user.verificationStatus`:
    * **`pending`:** Shows **Veterinarian Verification Onboarding** screen (does not load clinical cases). Form collects `qualification` (e.g., B.V.Sc & A.H.), `licenseNumber` (State Veterinary Council ID), `specialization`, `clinic`, `govOrPrivate` (`government` / `private`), `address`, and **Nominatim Search + Leaflet Pin-Drop** to capture exact clinic `lat`/`lng`. Submitting calls `PATCH /api/vets/me/profile` and shows a calm `"Verification Pending Admin Review"` status card with refresh check.
    * **`rejected`:** Displays clear rejection notice, admin contact guidance, and option to update credentials and re-submit.
    * **`verified`:** Enters the **Vet Command Dashboard (`#view-vet`)**.
* **Backend:**
  * Server enforces `requireVerifiedVetOrAdmin` (`403 { error: 'vet_verification_required', verificationStatus }`) on `GET /api/reports`, `PATCH /api/reports/:id`, `PATCH /api/reports/:id/assign`, `POST /api/reports/phone-in`, `GET /api/hotspots`, `GET /api/stats`, `POST /api/alerts`, `GET /api/ai/forecast`, `GET /api/ai/vet-copilot/:reportId`, `POST /api/ai/draft-alert`, and `/api/dispatch/*`.

#### Step 2B — Vet Command Dashboard (`#view-vet`)
* **Topbar & Outbreak Forecast Banner:**
  * Shows `Pashu Mitra · Vet Dashboard`, Sandbox pill (if demo), Theme toggle, `+ Phone-In Case` button, `Route Planner` button, `Publish Alert` button, Logout.
  * **Outbreak Forecast Banner (`GET /api/ai/forecast`):** Summarizes active Haversine spatial clusters (`<= 5km`), EWMA `AnomalyZ` status (`OUTBREAK_WATCH` / `OUTBREAK_WARNING`), estimated $R_t$ trajectory (`accelerating` / `stable` / `declining`), 14-day projection, and live Open-Meteo meteorological hazard modifier (`weatherSource` shown honestly).
* **Left Sidebar — Priority Triage Queue:**
  * 5 clickable KPI chips (`Total`, `Critical`, `High`, `Moderate`, `Low`).
  * Filter controls (`Risk`, `Animal`, `Status`, `Village search`, plus toggle **`Sort: Priority Score` vs `Newest`**). Active filters are preserved across status updates (`applyFilters()` re-runs after `PATCH`).
  * **Priority Queue (`GET /api/dispatch/queue`):** Each card shows `priorityScore` (`0–100`), risk badge, species, farmer name/phone, village, time elapsed, status pill, and `notifiableFlag` if applicable.
* **Right Canvas — Satellite/Street Map & Offline Geo-Scatter Fallback:**
  * Leaflet map with Esri World Imagery + OSM Street switcher, MarkerCluster (`flyToCase(id)` matches by exact `report.id`, not coordinate proximity), and 5 km Haversine hotspot circles (`GET /api/hotspots`).
  * **Offline Fallback:** If `typeof L === 'undefined'`, renders an interactive **Offline SVG Coordinate Scatter Plot** inside `#map` plotting active cases by `(lng, lat)` relative bounding box with risk colors and click-to-open-detail, so vets never lose spatial visibility in zero-CDN zones.

#### Step 2C — Case Detail, Clinical Decision Support & Status Transitions
* Clicking a case card or map pin opens the **Case Detail & Clinical Decision Support Drawer/Modal**:
  * **Patient & Evidence:** Farmer contact (`tel:`), guarded Directions link (only if `lat`/`lng` present), photo preview (`safePhotoSrc`), audio/visual screening findings, Top-3 Bayesian differentials with symptom weights.
  * **Clinical Decision Support (`GET /api/ai/vet-copilot/:reportId`):**
    * Differential-specific sample & field checklist (e.g., FMD vesicular fluid transport, hoof/dental pad exam).
    * **Red Safety Banners:** Pregnancy contraindications (e.g., avoiding Albendazole in 1st trimester), Milk/Meat Withdrawal intervals & zero-sale advisories, and Zoonotic PPE warnings (Anthrax non-necropsy rule, HPAI N95/goggles, Brucellosis gloves).
    * Honest provenance badge (`Clinical Protocol Rules` or `External LLM Summary`).
  * **Dispatch & Assignment (`GET /api/dispatch/recommendations/:reportId` + `PATCH /api/reports/:id/assign`):** Shows top-ranked verified vets & govt MVU hubs by Haversine distance, ETA, and current caseload, with 1-click Assign button.
  * **Lifecycle Transitions (`PATCH /api/reports/:id`):** Segmented workflow controls matching the backend state machine: `Under Review` -> `Vet Assigned` -> `Visited` -> `Resolved`, updating `statusHistory` and creating a farmer notification.

#### Step 2D — MVU 2-Opt Route Planner, Multilingual Alert Publishing & 1962 IVR Logging
* **MVU Route Planner (`POST /api/dispatch/optimize-route`):** Vet selects start location (GPS or clinic) and up to 15 active cases; modal displays the 2-opt optimized visit order, stop-by-stop km, cumulative ETA, and 1-click `Directions` links.
* **Draft & Publish Multilingual Alert (`POST /api/ai/draft-alert` -> `POST /api/alerts`):** Pre-fills alert from the top outbreak cluster in `en`, `hi`, `or`, `mr` (`title_i18n`, `disease_i18n`, `precautions_i18n`, `avoid_i18n`) for vet review and one-click publish to farmers.
* **Phone-In 1962 IVR Modal (`POST /api/reports/phone-in`):** Validates farmer phone (`normalizeIndianPhone()`), multi-select symptoms, and resolves village/district coordinates via **Nominatim Search (`GET /api/geo/search`) + Leaflet Pin-Drop** (zero `Math.random()` coordinates; stores `unresolved` if offline).

---

### Mode 3: Admin Mode (Governance, Verification & Surveillance Export — `admin.html`)

```
[Admin Login (/admin) + RFC 6238 TOTP MFA] ──► (Strict role === 'admin' boot check)
   │
   ▼
[Admin Dashboard (7 Tabs + Dark Mode + Sandbox Indicator)]
   ├──► [1. Overview (11 KPIs + 6 CSS/SVG Charts)]
   ├──► [2. Vet Verification Queue (Inspect License/Coords -> Verify / Reject)]
   ├──► [3. Users Management (Search/Filter -> Disable / Reactivate + Session Purge)]
   ├──► [4. Disease Reports & Alerts (Inspect Timeline -> Assign Vet / Publish Alert)]
   ├──► [5. Veterinary Facilities (Add Facility w/ Nominatim + Leaflet Pin-Drop)]
   ├──► [6. Security Events (Rate Limits, Auth Failures, RBAC Blocks)]
   └──► [7. Audit Log & Exports (Formula-Safe CSV + Bharat Pashudhan / NADRES)]
```

#### Step 3A — Admin Login & RFC 6238 TOTP MFA (`#admin-view-login`)
* **Frontend:**
  * Separate session namespace (`pm_admin_token`, `pm_admin_user`) so admins can test farmer/vet views in parallel without clobbering sessions.
  * On boot, `GET /api/me` strictly checks `user.role === 'admin'`; non-admin tokens are rejected and cleared immediately.
  * Includes Dark Mode toggle in the sidebar footer and login corner (same semantic `--surface` / `--heading` / `--input-bg` tokens).
  * Email + Password form dynamically reveals the 6-digit TOTP MFA field when server returns `{ mfaRequired: true }`.
* **Backend:**
  * `POST /api/admin/login`: Per-IP + per-email rate limiting & lockout, async `scrypt` verification, RFC 6238 TOTP validation with attempt cap, 8-hour session expiry, logs success/failure to `securityEvents` and `auditLog`.

#### Step 3B — Governance Tabs (`#admin-view-dash`)
1. **Overview (`#tab-overview`):**
   * `GET /api/admin/stats` renders 11 KPI cards (`Total Farmers`, `Total Vets`, `Verified Vets`, `Pending Vets`, `Total Reports`, `Critical Cases`, `Active Cases`, `Resolved Cases`, `Disease Clusters`, `Govt Facilities`, `Private Facilities`) and 6 zero-CDN charts (14-day timeline, Risk, Disease, Species, District, Govt vs Private).
   * Displays live environment badge (`LIVE MODE` vs `SANDBOX / DEMO DATA`).
2. **Vet Verification Queue (`#tab-vets`):**
   * Filter by `Pending`, `Verified`, `Rejected`.
   * Each card displays `vet-verified-seal.svg` (when verified), name, phone, `qualification`, `licenseNumber`, `specialization`, `clinic`, `govOrPrivate`, `address`, and verified `lat`/`lng`.
   * Actions: `✓ Verify`, `✕ Reject`, `⏳ Keep Pending` (`PATCH /api/admin/vets/:id/status`), automatically recorded in `auditLog` and notifying the vet.
3. **Users Management (`#tab-users`):**
   * Search by name/phone and filter by `farmer` / `vet`.
   * `Disable` / `Reactivate` (`PATCH /api/admin/users/:id/disable|reactivate`); disabling immediately purges active bearer sessions for that user and excludes disabled vets from `/api/vets`.
4. **Disease Reports & Alerts (`#tab-reports`):**
   * Filter by `risk`, `status`, `village`. All strings HTML-escaped via shared `escapeHtml()`.
   * Clicking `View` (`GET /api/admin/reports/:id`) opens the case modal showing safe photo (`safePhotoSrc`), coordinates, AI triage breakdown, full `statusHistory` timeline, and **Assign Verified Vet** selector (`PATCH /api/reports/:id/assign`).
   * Includes **Publish Advisory** drawer (`POST /api/alerts` / `POST /api/ai/draft-alert`) for district-wide alerts.
5. **Veterinary Facilities (`#tab-facilities`):**
   * Lists all `Admin Verified` govt/private facilities with coordinates and contact info.
   * `+ Add Facility` modal includes `Name`, `Type` (`government` / `private`), `Address`, `Phone`, **Nominatim Geocode Lookup (`GET /api/geo/search`)**, and an **Interactive Pin-Drop** preview so `lat`/`lng` are saved accurately (`POST /api/admin/facilities`) and immediately visible to farmers in `Find Veterinarian` and vets in `MVU Dispatch`.
6. **Security Events (`#tab-security`):**
   * Dedicated tab wired to `GET /api/admin/security-events` displaying timestamp, event type (`otp_rate_limited`, `admin_login_failed`, `mfa_failed`, `vet_rbac_blocked`, `invalid_upload`), IP/identifier, and severity pill.
7. **Audit Log & Compliance Exports (`#tab-audit` + Export Panel):**
   * `GET /api/admin/audit-log?limit=100` table with escaped actor/action/target/detail columns.
   * **Single-Request Export Controls** (fixes the legacy double-fetch bug; validates `if (!res.ok)` before triggering blob download; all values neutralized against CSV formula injection `=`, `+`, `-`, `@`, `\t`, `\r` via `sanitizeCsvCell()`):
     * `Users CSV` (`GET /api/admin/export?type=users`)
     * `Reports CSV` (`GET /api/admin/export?type=reports`)
     * `Bharat Pashudhan / NDLM Export` (`GET /api/admin/export?type=bharat_pashudhan`) — includes `pashu_aadhaar_tag`, `species`, `symptom_codes`, `triage_risk`, `lat`, `lng`, `source_channel`.
     * `NADRES Syndromic Export` (`GET /api/admin/export?type=nadres`) — district-level species/syndromic counts, critical counts, and mean Open-Meteo THI.

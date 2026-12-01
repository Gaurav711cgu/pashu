# Pashu Mitra

Pashu Mitra is a livestock health reporting and veterinary support app. Farmers
submit cases and track follow-up. Verified veterinarians review cases, assign
visits, and publish advisories. Administrators manage verification, facilities,
audit events, and exports. [plan.md](./plan.md) maps all 36 screens to the API and
documents the zero-cost pilot. [DESIGN.md](./DESIGN.md) describes the design.

## Run a local demo

Use Node.js 20 or newer. The app has no npm dependencies or build step.

```bash
npm run seed:demo
npm run start:demo
```

Open [Farmer and Vet](http://localhost:8080/) or [Admin](http://localhost:8080/admin).
For Farmer or Vet, enter a number below and use the verification code shown on
screen. The local preview uses sample records and generates the code locally.

| Account | Credentials |
| --- | --- |
| Farmer | `9861100001` |
| Verified veterinarian | `9861200001` |
| Veterinarian awaiting review | `9861200004` |
| Demo administrator | `admin@pashumitra.local` / `Admin@12345` |

Demo data is stored in `data/db.demo.json`. Stop the demo server before running
`npm run seed:demo -- --force` to reset an existing demo database. This replaces
its sample and user-created demo records. The demo uses a separate upload
folder by default.

## Run with Docker

From the repository root, build the image, set up the first administrator, and
start the frontend and API together.

```bash
docker compose build
docker compose run --rm app node create-admin.js "Admin Name" admin@example.com --mfa
docker compose up -d
```

Open [Pashu Mitra](http://localhost:8080/) and the [admin sign-in](http://localhost:8080/admin).
If port 8080 is in use, start with `PASHU_HOST_PORT=8081 docker compose up -d`.
Save the generated admin password and authenticator setup key. Stop the app
before rerunning the admin command so only one process writes to the JSON store.
The `app-data` volume keeps accounts, sessions, reports, and uploads across
container recreations. Keep this volume when running `docker compose down`.

For a single-host pilot, keep the app on this volume and expose it only
through the private HTTPS setup below. With the app stopped, archive the
entire volume and copy the archive to a separate, access-controlled disk.

```bash
umask 077
backup="pashu-data-$(date +%Y%m%d-%H%M%S).tar.gz"
docker compose stop app
docker compose run --rm --no-deps -T app tar -C /app/data -czf - . > "$backup"
docker compose up -d
tar -tzf "$backup"
```

To rehearse recovery, use a new Compose project name so the restore creates a
separate volume. Restore only from an archive you created and trust.

```bash
docker compose -p pashu-restore-check run --rm --no-deps -T app tar -C /app/data -xzf - < "$backup"
PASHU_HOST_PORT=8081 docker compose -p pashu-restore-check up -d
```

At port 8081, log in with an existing account, open a saved report and its
photo, and verify the photo needs an authorized session. Shut down the restore
project when done. Store the backup and restore volume as privately as the
original database.

## Cloud hosting

The Docker image serves the website and API on the same URL. For a disposable
preview on [Render](https://render.com/docs/docker), create a Free Web Service
from the repository, select Docker, and set the health check path to
`/api/health`. The server uses Render's `PORT` and defaults to live mode.
Render Free spins down after 15 idle minutes and clears the local filesystem on
spin-down, restart, or redeploy. Its free Postgres database expires after
30 days. [Render Free limits](https://render.com/docs/free)

[Hugging Face Docker Spaces](https://huggingface.co/docs/hub/en/spaces-sdks-docker)
can also run the image with `sdk: docker` and `app_port: 8080` in the Space's
README metadata. CPU Basic Spaces can sleep and their local disk is ephemeral.
Hugging Face supports attaching a Storage Bucket, which would need integration
and testing with this app's storage layer.

Keep real records on the local Docker volume until the hosted app has durable
storage for both the database and protected uploads. A move to managed
Postgres and private object storage requires a storage migration.

### Deploy the app and vision model on one Mac

Build the app, create the first administrator with MFA, and start the
application with the existing durable Compose volume:

```bash
docker compose build
docker compose run --rm app node create-admin.js "Pilot Admin" admin@example.com --mfa
docker compose up -d
```

Open `http://localhost:8080/stitch` and `http://localhost:8080/admin`. For an
eligible private, non-commercial pilot, connect the host and test devices to
the same Tailscale network. Use `tailscale serve --bg 8080` on the host, then
open the resulting HTTPS URL on the phone so it can grant camera and location
permissions. Keep the host running and back up the Compose volume to a
separate disk. [Tailscale Serve](https://tailscale.com/docs/reference/tailscale-cli/serve)

For photo review, run Ollama on the same Mac with cloud features disabled,
pull `gemma3:4b`, and set `OLLAMA_VISION_URL=http://host.docker.internal:11434`
in the project's `.env`. Bring the application back up with
`docker compose up -d` to apply the environment change. Keep the Ollama port
private. The photo button remains off in live mode until
`ENABLE_LIVE_PHOTO_REVIEW=true` is set after veterinary validation.
For a validated replacement model, install it in Ollama and set
`OLLAMA_VISION_MODEL` to its local tag. [Ollama local configuration](https://docs.ollama.com/faq)

### Split hosting with Vercel and Hugging Face

For a synthetic-data preview, deploy the existing Dockerfile to a Hugging Face
Docker Space and set `sdk: docker` and `app_port: 8080` in its Space README
metadata. The Space serves the app and API together. The Dockerfile runs the
Node app, so photo inference needs a separately reachable Ollama service.
Keep photo suggestions off on the public preview. [Hugging Face Docker Spaces](https://huggingface.co/docs/hub/en/spaces-sdks-docker)

If using Vercel for the frontend, publish `public/` as a static deployment.
Rewrite `/` and `/stitch` to `/stitch/01.html` and `/admin` to
`/stitch/04.html`. Rewrite `/api/:path*` and `/uploads/:path*` to the same
paths on the Space's HTTPS origin. Keep both external rewrites uncached.
Deploying the frontend separately still leaves data persistence and model
compute with the backend host. [Vercel rewrites](https://vercel.com/docs/routing/rewrites)

## Run with an empty database

```bash
node create-admin.js "Admin Name" admin@example.com --mfa
npm start
```

`APP_MODE=live` is the default. It uses `data/db.json`. Use a fresh `DATA_DIR`
for a clean instance. Save the generated credentials securely and add the TOTP
secret to an authenticator. Farmers and veterinarians can register and sign in
with a password and optional TOTP. New veterinarian accounts await admin
verification before they can access cases.

Sign-in survives a page refresh and a clean server restart. The backend saves
hashed session tokens in its JSON database. Farmer and vet sessions default to
24 hours and admin sessions to 8 hours. A successful sign-out revokes the
server session and records an event in the admin security log.

## Zero-cost pilot

Keep the pilot data separate from the development database. Run one Node
process on an existing host with persistent storage. The pilot command binds
to loopback and starts in live mode with provider-based SMS and AI disabled.

```bash
APP_MODE=live DATA_DIR="$PWD/data/pilot" DB_FILE= UPLOAD_DIR= node create-admin.js "Pilot Admin" admin@example.com --mfa
DATA_DIR="$PWD/data/pilot" DB_FILE= UPLOAD_DIR= npm run start:pilot
```

For a private, eligible non-commercial pilot, install Tailscale on the host
and testers' devices and sign in to the same tailnet. Run the following on the
host while the app is running. If the app uses port `8790`, substitute `8790`.
Enable HTTPS in Tailscale when prompted.

```bash
tailscale serve --bg 8080
tailscale serve status
```

Open the indicated HTTPS URL from a second tailnet device. Add `/admin` for
administration. Test registration, a report submission, and a protected photo
on that device. Keep the app bound to loopback and the host awake. Tailscale
persists its forwarding configuration, and the Node process must be running
to serve the app. [Tailscale Serve CLI](https://tailscale.com/docs/reference/tailscale-cli/serve)

Before using real records, stop the app and back up the entire pilot data
directory, including uploads. Verify a restore into a separate data directory
by signing in and opening a saved report and photo. A free Render preview
uses an ephemeral disk, so it needs external persistence before it can store
real records. [Render Free](https://render.com/docs/free)

Serve map libraries locally. The street map uses OpenStreetMap tiles with
visible attribution and ordinary browser caching. Geocoding uses public place
searches through Nominatim. Set `NOMINATIM_URL=` to disable it,
`OVERPASS_ENABLED=false` to use verified clinics only, or
`OPEN_METEO_ENABLED=false` to disable external weather.
See the [Nominatim usage policy](https://operations.osmfoundation.org/policies/nominatim/).

Copy `.env.example` to `.env` to configure the server. `DATA_DIR` changes the
storage root. `DB_FILE` and `UPLOAD_DIR` override storage paths. Keep those paths
separate across modes. `PORT` defaults to `8080`. Set `HOST=127.0.0.1` to bind
only to the local machine. `ALLOWED_ORIGINS` accepts a comma-separated allowlist
if the frontend and API use different origins.

## What the app provides

| View | Features |
| --- | --- |
| Farmer | Report wizard with GPS or typed location, offline submission queue, report timeline, vet finder, weather and herd care, herd tags, disease advisories, medicine reference, and emergency contacts |
| Veterinarian | Credential review gate, triage queue, map and offline plot, case history, clinical support, case assignment, visit planning, advisory publishing, and staff-entered phone reports |
| Administrator | Verification, account activation, reports and assignment, facilities, audit and security events, and CSV exports |

Animal photos use authenticated uploads. Other farmers cannot access a case
photo. Voice dictation uses browser speech recognition where supported. An
optional WAV recording uses the local acoustic signal check. Photo screening
checks valid file format and size. Clinical findings require veterinary review.
Screening and triage provenance appear in the responses and workflow UI.

Browser permissions and language support vary by device. After the first
connected visit and farmer sign-in, the browser can reopen the app offline and
queue a report. The app checks the session and syncs on reconnect. Its service
worker caches only public app files. The app stores
unresolved locations when typed reports lack coordinates. Search and weather
use Nominatim and Open-Meteo. Nearby clinics combine admin records with Overpass
results when available. The veterinarian dashboard can plot known coordinates
when Leaflet is unavailable.

## Integrations and deployment

- **SMS OTP** is available in live mode when the configured provider is ready.
  Set `SMS_PROVIDER` and its matching credentials in `.env.example`. With no
  provider, live OTP requests return `503`, and password sign-in remains available.
- **Weather and herd care** uses local guidance by default. An Anthropic key
  and optional `AI_MODEL` enable external responses in live mode. Illness
  prompts are directed to veterinary support before external processing.
- **Phone-in intake** is used by verified vets and admins through
  `/api/reports/phone-in`. A telephony provider would need a server-side
  authenticated integration to receive calls automatically.
- **Exports** are administrative downloads. The Bharat Pashudhan and NADRES
  adapters produce local CSV files. A receiving system must approve the data
  format and submission separately.

```bash
docker build -t pashu-mitra .
docker run --rm -p 127.0.0.1:8080:8080 -v pashu-mitra-data:/app/data pashu-mitra
```

Deploy the file-backed runtime as a single process with a persistent volume
and HTTPS at the proxy. The JSON store writes atomically and keeps one local
`.bak` for recovery. Configure independent backups for data and uploads as
needed. `db/schema.sql` is a reference for a future Postgres migration.

## Verify locally

```bash
npm test          # Unit and local HTTP tests
npm run test:e2e # End-to-end API suites with temporary databases
npm run verify   # Both suites
```

The suites start localhost servers. The live-context checks accept valid
upstream data or an explicit unavailable response. An opt-in demo seed and
all end-to-end fixtures use separate storage from regular live data.

## Stitch app and local photo review

Open [the Stitch app](http://localhost:8080/stitch) or its
[administrator sign-in](http://localhost:8080/stitch/04.html). The root and admin URLs also open the Stitch interface. See
[STITCH-REVIEW.md](./STITCH-REVIEW.md) for the page comparison and
[CHECKLIST.md](./CHECKLIST.md) for verification status.

Photo review is optional and uses a locally hosted Ollama vision model. Install
Ollama, then pull the multimodal Gemma 3 model and point the app at the running
service.

```bash
ollama pull gemma3:4b
OLLAMA_VISION_URL=http://127.0.0.1:11434 npm run start:demo
```

With Docker Desktop use `OLLAMA_VISION_URL=http://host.docker.internal:11434`.
Ollama must be reachable from the app container. Keep the endpoint private.
Photo review uses a fixed set of visible observations and medicine-free
instructions. Reports can still include photos if model review is unavailable.
A veterinarian remains responsible for diagnosis and treatment. Start with
vet-labeled evaluation photos from separate farms before considering training.
Live mode keeps photo suggestions disabled by default. Set
`ENABLE_LIVE_PHOTO_REVIEW=true` only after veterinary review and field validation.

For clinic search, save the veterinarian's clinic pin and the farmer's farm
pin, or use current GPS. The directory sorts by straight-line distance.
Verified records with missing coordinates display “Distance unavailable.”
Distance calculation requires no geocoding key.

## Evaluate photo models before training or release

Keep consented, de-identified, veterinarian-labeled photos with their manifest
under the ignored `data/` directory. Group photos with a pseudonymous farm ID
and keep each farm entirely within the training or held-out test split.
The manifest is a JSON array of records in this format:

```json
[
  {
    "image": "images/001.jpg",
    "farmGroup": "farm-a",
    "split": "test",
    "consented": true,
    "expected": "no_clear_finding"
  }
]
```

Use one visible observation per image. Supported codes are `unclear`,
`no_animal`, `visible_swelling`, `visible_wound`, `possible_bleeding`, and
`no_clear_finding`. Start a local-only Ollama server on port 11434. Run the
same held-out manifest for the baseline model and each locally installed
candidate. The evaluator reports aggregate accuracy and errors by label,
including unavailable responses. No images, file names, or farm IDs are
included in the report.

```bash
node scripts/evaluate-photo-model.js data/photo-study/labels.json gemma3:4b
node scripts/evaluate-photo-model.js data/photo-study/labels.json your-local-candidate
```

Compare missed bleeding and wounds, false findings on healthy photos, and
unavailable responses before approving a candidate. Review ambiguous cases with
a veterinarian. Use only the training split when fitting or tuning a model.

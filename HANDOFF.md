# Pashu Mitra handoff

## Where to start

- Repository and delivery branch are [Gaurav711cgu/pashu · main](https://github.com/Gaurav711cgu/pashu).
- [README](./README.md) is the runbook. [Completion checklist](./CHECKLIST.md) tracks remaining release checks. [Stitch comparison](./STITCH-REVIEW.md) records layout differences for each screen.
- Open `/` or `/stitch` for farmer and veterinarian sign-in and `/admin` for administration. All three routes open Stitch pages. The Node server serves the UI, API, and protected uploads on the same origin.

## Working and verified

- All 36 page routes serve. There were 35 supplied Stitch HTML exports. Screen 30, the vet verification queue, was built from the neighboring admin design. Some screens use simplified live-data layouts inside the Stitch shell.
- The tested case went from farmer submission to vet assignment, treatment, closure, and farmer notification. A different farmer could not open it. A rejected vet could correct credentials and resubmit to the admin queue.
- The simulated network failure test dropped the reply after the server saved a report. The offline outbox retried it without creating a duplicate. Simulated GPS and saved-pin distance tests passed. The production UI requests location from the browser and needs a secure origin and permission.
- The last full run of `npm run verify` passed all 130 tests. The Docker archive restore preserved an account, session, report, and photo. The photo still required authorization.
- The app container reached local Ollama on the Mac and returned a result from pretrained Gemma 3 4B for a synthetic image. The model classifies visible photo findings. Symptom-based triage uses separate rules. The synthetic checks verified the integration.

## Run and deploy

For a local demo, use Node.js 20 or newer. Run `npm run seed:demo`, then
`npm run start:demo`. Open [the local app](http://localhost:8080/stitch).
Demo accounts are listed in the README. Stop any existing preview before
starting another on port 8080.

For a private pilot on the Mac, follow the
[Docker and Ollama setup](./README.md#deploy-the-app-and-vision-model-on-one-mac).
Create a pilot admin with MFA and keep the `app-data` Compose volume. Use the
[archive and restore procedure](./README.md#run-with-docker) before accepting
real records. Use private HTTPS for phone testing. The hosted pilot and
physical-phone checks are still pending.

Keep `APP_MODE=live` for the pilot. Docker Desktop reaches the Mac's Ollama at
`http://host.docker.internal:11434`. Keep that service private and leave
`ENABLE_LIVE_PHOTO_REVIEW=false` until veterinary validation. Use the
[split hosting instructions](./README.md#split-hosting-with-vercel-and-hugging-face)
for a sample-data cloud preview. Production cloud storage has yet to be selected
and verified. Keep `.env`, real records, photos, and backups outside version control.

## Pick up next

1. **Validate on a phone.** On the private HTTPS pilot, test camera attachment,
   GPS permission granted and denied, and offline report submission and sync.
   Confirm the same report appears once after reconnecting.
2. **Finish visual QA.** Compare all supplied Stitch references against the
   rendered pages at phone and desktop widths. Use the screen-by-screen
   comparison to prioritize pages that replace the original content layout.
3. **Get vet-labeled photos.** Collect consented, de-identified livestock
   photos with visible-finding labels and pseudonymous farm IDs. The repo
   currently has synthetic fixtures. Use the
   [manifest format and evaluator](./README.md#evaluate-photo-models-before-training-or-release)
   to score the existing model on held-out farms before fine-tuning. The
   evaluation entry point is `scripts/evaluate-photo-model.js`.
4. **Release after validation.** Repeat the restore drill on the selected host,
   confirm phone behavior over HTTPS, and get veterinary sign-off before
   enabling live photo suggestions. Configure live SMS only if the pilot
   requires it.

# Pashu Mitra completion checklist

## Local verification

- [x] Serve all 36 Stitch pages and their local scripts and styles. Build the veterinarian verification queue for screen 30, which was missing from the exports.
- [x] Exercise the Stitch veterinarian registration form, password sign-in, local OTP sign-in, and administrator sign-in against an isolated backend.
- [x] Walk through the farmer reporting form and verify the saved case. Add a herd animal and load the directory, case history, care, and emergency pages.
- [x] Exercise the veterinarian route estimator, treatment note, advisory publication, and case closure. Confirm the farmer can read the saved treatment note and updated status.
- [x] Open the admin queue, submit a verification decision, add a clinic, and download a reports CSV.
- [x] Verify nearby-vet sorting. Matching farm and clinic pins return 0 km. A missing pin returns an unavailable distance. A partial pair is rejected.
- [x] Verify that the photo-review adapter accepts validated images and fixed observation codes. Unexpected provider output and provider failures return a safe fallback.
- [x] Run the automated suite. 130 tests passed.
- [x] Build and run the Docker image. Verify that its health endpoint and Stitch verification page respond.
- [x] Run Gemma 3 through the app with an animal-only sample. The response stayed within the fixed, medicine-free text. The model flagged possible swelling on the sample, so this confirms integration only.

- [x] Simulate GPS and a network reply lost after the report was saved. The outbox synced the report once and cleared its pending entry.
- [x] Archive a stopped Compose volume and restore into a separate project. The test account, session, report, and protected photo survived.
- [x] Keep live photo suggestions off by default while normal photo attachments remain available.

- [x] Compare all 35 supplied HTML exports against the app templates and document runtime layout differences in [STITCH-REVIEW.md](./STITCH-REVIEW.md).
- [x] Run the updated Gemma prompt through the app. It returned no clear finding on one Stitch sample and a possible wound on the other. These sample checks do not establish clinical accuracy.

- [x] Run the held-out photo evaluator against local Gemma with synthetic fixtures and verify that it rejects duplicate images and farms shared between splits.

- [x] Verify that the Docker app can call Gemma on the Mac host using a synthetic test image and an isolated account.

## Release checks

- [ ] Compare all 35 supplied Stitch references against the corresponding rendered screens at phone and desktop sizes. Review the independently built screen 30 at both sizes. Local browser access was unavailable for this pass.
- [ ] On a physical phone over HTTPS, sign in with a test account, take and preview a photo, and try GPS with both permission outcomes. Load the wizard once online, go offline, save a report, reload the outbox, reconnect, and confirm the submitted report appears once.
- [ ] Have a veterinarian review the photo guidance and compare model outputs against consented, labeled cases, including healthy animals and unclear images. Document approval before enabling live suggestions.
- [ ] Launch the single-host Docker pilot on the selected host with a durable volume, a private HTTPS endpoint, and backups on separate storage. Repeat the verified restore procedure on that host before accepting real records.
- [ ] Configure and test real SMS if the production sign-in will use it. The local preview displays its OTP on-screen.

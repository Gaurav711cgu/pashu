# Pashu Mitra completion checklist

## Local verification

- [x] Serve all 36 Stitch pages and their local scripts and styles. Build the veterinarian verification queue for screen 30, which was missing from the exports.
- [x] Exercise the Stitch veterinarian registration form, password sign-in, local OTP sign-in, and administrator sign-in against an isolated backend.
- [x] Walk through the farmer reporting form and verify the saved case. Add a herd animal and load the directory, case history, care, and emergency pages.
- [x] Exercise the veterinarian route estimator, treatment note, advisory publication, and case closure. Confirm the farmer can read the saved treatment note and updated status.
- [x] Open the admin queue, submit a verification decision, add a clinic, and download a reports CSV.
- [x] Verify nearby-vet sorting. Matching farm and clinic pins return 0 km. A missing pin returns an unavailable distance. A partial pair is rejected.
- [x] Verify that the photo-review adapter accepts validated images and fixed observation codes. Unexpected provider output and provider failures return a safe fallback.
- [x] Run the automated suite. 127 tests passed.
- [x] Build and run the Docker image. Verify that its health endpoint and Stitch verification page respond.
- [x] Run Gemma 3 through the app with an animal-only sample. The response stayed within the fixed, medicine-free text. The model flagged possible swelling on the sample, so this confirms integration only.

## Release checks

- [ ] Compare each rendered page to its Stitch reference at phone and desktop sizes. Some screens use simpler live-data panels inside the Stitch layout.
- [ ] Run the offline sync, device camera, and GPS flows on a physical phone.
- [ ] Have veterinarians review photo guidance and evaluate it on consented, labeled cases before making it available to farmers.
- [ ] Select hosting with durable storage for accounts, sessions, and protected uploads. Verify backup and restore before using real records.
- [ ] Configure and test real SMS if the production sign-in will use it. The local preview displays its OTP on-screen.

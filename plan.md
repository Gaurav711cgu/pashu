# Pashu Mitra implementation and zero-cost pilot plan

Verified on 1 December 2026. The combined Stitch exports contain 35 of the 36 numbered designs. Export (3) supplies six Vet layout references. Several frame titles differ from the agreed workflows. Use the layouts for the queue, map, case detail, and review tools while retaining the workflow names and supported actions below. Screen 30, Vet Verification Queue, uses the existing Admin shell and the visual conventions from screens 29 and 31. The Node app is the source of truth for records, permissions, and state.

## Build sequence

1. Connect the 36 workflows with the current same-origin Node API. Reuse the JSON store, alerts, sessions, admin MFA, case transitions, translations, and offline report queue.
2. Close API gaps for a role-neutral sign-in, owner-scoped case details, vet review details and reasons, and route recalculation. Keep paid SMS and model providers disabled in the pilot.
3. Apply the Stitch layouts with real data and controls. Use plain language, actual source names, and measured statuses. Keep government affiliation, automatic dispatch, and system sync claims out of the interface.
4. Check contracts and permissions with tests. Walk the Farmer report to Vet action to Farmer status update and Admin review in Chrome with isolated data. Check both connected and disconnected reporting and location.
5. Start a fresh live-mode installation with persistent local storage. For remote testing, use a private HTTPS tunnel on an existing computer once the host account is connected. Verify HTTPS, restart recovery, and access boundaries before sharing real case data.

## Pages, backend, and transitions

| Screen | Backend or browser operation | Next step |
| --- | --- | --- |
| 01 Mobile Sign In | GET /api/health, POST /api/auth/login, GET /api/me. Sessions set only after server authentication. | Farmer → 05. Pending or rejected vet → 23. Verified vet → 24. Register → 02. SMS, if available → 03. |
| 02 Create Account | POST /api/auth/register with name, number, role and password. Optional TOTP. New vets enter pending status. | Farmer → 05. Vet → 23. |
| 03 Verify Mobile Number | POST /api/auth/request-otp and /api/auth/verify-otp. Enable only if configured for live use. Enforce server expiry and cooldown. | Route by authenticated role as in 01. Change number → 01. |
| 04 Admin Sign In | POST /api/admin/login with password, then TOTP when required. GET /api/me restores an admin session. | → 29. |
| 05 Farmer Home | GET /api/reports, /api/notifications, /api/weather/thi. Read queued report count locally. | Report → 06. Tabs → 14, 16, 18. Care → 19–22. |
| 06 Report — Animal | GET /api/animals for the current farmer. Keep a local draft with the selected species and optional animal ID. | → 07. |
| 07 Report — Symptoms | Browser input and optional speech recognition. POST /api/ai/voice-intake or /api/ai/analyze-audio when available. | → 08. Keep typed input available. |
| 08 Report — Duration | Keep duration and applicable pregnancy status in the local draft. Validate on submission. | → 09. |
| 09 Report — Photo | Optional browser capture/compression. POST /api/ai/analyze-image for file-format checks. | Continue or Skip → 10. |
| 10 Report — Location | Browser GPS, optional GET /api/geo/search and /api/geo/reverse, map pin, or typed location. | → 11. Allow null coordinates. |
| 11 Report — Review | POST /api/ai/triage-preview and POST /api/reports. Send the same farmer-scoped request ID on retry. | Accepted → 12. Successfully stored offline → 13. Validation error remains on 11. |
| 12 Assessment | Render the report returned by POST /api/reports. GET /api/reports/:id when reopened. | View case → 15. Find vet → 18. Urgent help → 22. |
| 13 Saved Offline | Browser queue scoped to the account. Replay POST /api/reports on reconnect. Keep pending until acknowledged. | → 14 or 05. A synced item opens → 15. |
| 14 My Cases | GET /api/reports, scoped to the farmer. Filter and show queued items without marking them submitted. | Select case → 15. |
| 15 Farmer Case Detail | GET /api/reports/:id, restricted to the owner, verified vet, or admin. Fetch photos with session authorization. | → 14. Find Vet → 18. |
| 16 My Herd | GET /api/animals. | Add → 17. Report an animal → 06 with selection retained. |
| 17 Add Animal | POST /api/animals. Validate and enforce uniqueness for a supplied ear tag. | Save or cancel → 16. |
| 18 Find Vet | GET /api/vets and /api/facilities/nearby. Prefer verified local listings. External lookups are optional. | Call or directions. Return → 05 or case flow. |
| 19 Weather and Herd Care | GET /api/weather/thi and POST /api/ai/climate-chat with local guidance. | Illness prompt → 06. Return → 05. |
| 20 Disease Alerts | GET /api/alerts. Render available translations and source. | Read guidance or return → 05. |
| 21 Medicine Info | Static, reviewed general-care information. Species filtering runs locally. | Find a vet → 18. Return → 05. |
| 22 Emergency Help | User-initiated tel:1962 action and verified clinic list. Staff can record a phone-in separately. | Call or clinic action. Return → 05. |
| 23 Vet Credential Review | GET/PATCH /api/vets/me/profile, optional search for clinic location, GET /api/me to refresh status. | Verified → 24. Rejected can update and resubmit → pending. |
| 24 Vet Queue and Map | GET /api/reports, /api/stats, /api/dispatch/queue, /api/hotspots and /api/ai/forecast. | Select case → 25. Tools → 26–28. |
| 25 Vet Case Detail | GET /api/reports/:id and dispatch recommendations. PATCH /api/reports/:id/assign and /api/reports/:id. Save history and notify farmer. | Return → 24. Farmer sees updates → 15. |
| 26 Phone-in Report | POST /api/reports/phone-in. Optional geocoding and unresolved-location path. | Created case → 25 or queue → 24. |
| 27 Plan Visits | POST /api/dispatch/optimize-route with chosen cases and starting coordinates. Support recalc in chosen order. | Review estimated distances and open directions. Return → 24. |
| 28 Draft Advisory | POST /api/ai/draft-alert then POST /api/alerts after review. Store language variants. | Published → 24. Farmers see it on 20. |
| 29 Admin Overview | GET /api/admin/stats. Use actual review and case counts. | Pending vet work → 30. Active reports → 32. |
| 30 Vet Verification Queue | GET /api/admin/vets. Filter by verification status and display existing review fields. | Select → 31. |
| 31 Credential Review Detail | GET /api/admin/vets/:id, PATCH /api/admin/vets/:id/status. Save decision, reason and history. | Return → 30. Vet sees outcome → 23 or 24. |
| 32 Reports and Alerts | GET /api/reports and /api/admin/reports/:id. Assign with the same case endpoint. Read and publish through /api/alerts. | Keep filters after case actions. Related records → 29 or 36. |
| 33 Facilities | GET/POST /api/admin/facilities. Optional geocoding, manual coordinate entry, stored contact. | Return to list. Verified catalog is available → 18. |
| 34 Users | GET /api/admin/users. PATCH /api/admin/users/:id/disable or /reactivate. Disabling revokes sessions. | Return to same filtered list. |
| 35 Security Events | GET /api/admin/security-events. Use recorded timestamps and event types. | Inspect event details on the same screen. |
| 36 Audit and Exports | GET /api/admin/audit-log and /api/admin/export. Download authorized, formula-safe CSV. | Stay on audit page. No external government upload. |

The Farmer menu leads back to Home. The Vet tool views return to the queue. Every Admin view retains the left navigation. Sign-out revokes the session and returns to the relevant login.

## Services and zero-cost limits

| Service | Free pilot choice | Limit or fallback |
| --- | --- | --- |
| Hosting and HTTPS | Existing computer with Node and persistent local disk. Private Tailscale Serve on an eligible Personal plan for a small, non-commercial pilot. | Host must stay on. Testers join the tailnet. Public Funnel can expose a separate test site with synthetic records if needed. [Serve](https://tailscale.com/docs/features/tailscale-serve) · [Funnel](https://tailscale.com/docs/features/tailscale-funnel) · [Free plans](https://tailscale.com/docs/account/manage-plans/free-plans-discounts) |
| Hosted alternative | Render Free via its included HTTPS URL for a separate preview. | Local disk resets on sleep, restart, or deploy. Durable hosting needs a datastore adapter, such as Supabase Free. Supabase can pause inactive projects and provides quotas. No billing method or paid upgrade on a zero-budget account. [Render free limits](https://render.com/docs/free) · [Supabase pricing](https://supabase.com/pricing) · [Free project pausing](https://supabase.com/docs/guides/platform/free-project-pausing) |
| Storage | Single-process JSON store and protected local uploads in a dedicated data directory. | Copy database and uploads together while stopped for a consistent backup. Restore to a fresh directory and verify before switching. Keep source exports and real records out of the repository. |
| Street map | Leaflet and OpenStreetMap Standard raster tiles for light interactive use. | Use the official HTTPS tile URL, visible attribution and browser cache. No tile prefetch. Use the case plot/list when unavailable. Satellite imagery is outside this free pilot. [Leaflet](https://leafletjs.com/download.html) · [OSM tile policy](https://operations.osmfoundation.org/policies/tiles/) |
| Location search | User-triggered Nominatim lookup through the server with cache and a configurable origin. | Public Nominatim limits the entire app to 1 request per second, requires attribution and an identifying header, forbids client autocomplete, and excludes sensitive input. Search public place names, keep farm pins local, and allow manual entry. [Nominatim policy](https://operations.osmfoundation.org/policies/nominatim/) |
| Nearby clinics | Admin-verified records, with optional Overpass enrichment for a selected area. | Use a bounded, cached lookup. On error return the verified directory. [Overpass API](https://wiki.openstreetmap.org/wiki/Overpass_API) |
| Weather | Open-Meteo public endpoint for eligible non-commercial use. | Free limit of 10,000 requests per day and no uptime guarantee. Cache results and allow the service to be disabled. Reporting stays available during outages. [Open-Meteo pricing](https://open-meteo.com/en/pricing) |
| Auth and messages | Password, optional authenticator TOTP, and in-app notifications. | Needs no SMS account. Authenticator codes are generated on the device. Live SMS delivery requires a provider and stays disabled for the zero-cost pilot. |
| Triage, voice and calling | Local advisory rules, optional browser voice, optional photo format/audio signal checks, and user-initiated 1962 call. | Typed input remains available. Use manual phone-in intake. No paid model, carrier webhook, or dispatch integration. |

## Acceptance checks

- A farmer can register, report with typed location, verify case details, submit while offline, and sync once under the same account.
- A pending or rejected vet cannot open cases. A verified vet can assign, update, and inspect a case. The farmer sees the update. A different farmer cannot read it or its photo.
- An administrator can review credentials, verify or reject, add a facility, manage account access, and export allowed data through a session protected by MFA.
- Missing tiles, unavailable weather, and failed clinic discovery preserve reporting, case access, and verified contacts.
- The live frontend opens with real sign-in and contains no visible demo shortcuts or unsupported integrations. Isolated synthetic preview data is not copied into live storage.
- Deploy confirmation requires an HTTPS endpoint and a verified restart retaining records. Local tests alone qualify as local verification.

## Execution result

- The local live-mode pilot is available on port 8790. No paid provider is configured.
- 123 automated tests passed. Chrome checks covered Farmer sign-in and MFA, refresh and sign-out, offline reopening and report sync, herd, verified clinics, alerts and care screens, Vet case workflows, and Admin review, MFA, and exports.
- Sessions persist in the JSON store across server restarts. Sign-out revokes the server session and records an event. The offline service worker caches only public app files.
- Open-Meteo, Nominatim search and reverse lookup, and OpenStreetMap tiles responded. Overpass failed the live probe. Verified facilities remained available in the fallback check.
- Remote HTTPS is pending a connected Tailscale host. SMS, carrier integration, and government uploads are outside this pilot.

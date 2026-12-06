# PWA-HOME-01 — Official Preview promotion receipt (2026-12-06)

Evidence: operator terminal output received in chat, using pinned OPS `9a6abf47b1eced986de308949ebfb59e651a4f5e`. This is a reported remote receipt, not an independently authenticated Cloudflare session in this workspace.

- Candidate: `12e758cedd3953cda29bb42d6c9be86ee3eb35e0` (PR #215).
- App Pages Stage: `5df017c8-1f2d-4596-a646-31788c351450`, `https://5df017c8.intap-web2.pages.dev`.
- Official App Preview: `https://app.preview.intaprd.com/admin/home?source=pwa`.
- Previous Worker (rollback): `6905464c-64f5-4dcd-8683-03e1f57a3421`, previous App origin `https://9cbed209.intap-web2.pages.dev`.
- Active Preview Worker: `5810b062-e770-4280-a675-e9cdd1f6f075`.
- API module SHA256: `ae6beece382c8da607561c596e4f5c6ce4dbbd8866ca8555e80fea75e2844030`; 39 bindings, only APP_PAGES_ORIGIN changed. Web Preview unchanged.
- Production verified unchanged: Worker `71f54726-8c83-4f0b-9ccd-b66520843a53`, App `1fb7c82f-65b5-488e-9401-3023bc30e7c7`, Web `d03097b3-5cc7-4aa7-8670-01d07dcfa17c`.
- Prior ambiguous upload reconciled (100 versions scanned, no match, zero recent); one IPv4 recovery upload; inactive readback and activation passed. No further deployment needed for QA.
- Final result: `PWA_HOME_OFFICIAL_PREVIEW_PASS`. Authenticated functional QA **PENDING**; no production authorization for this candidate.

## QA gate
Use the official Preview host, not the production PWA or the isolated pages.dev stage. With an eligible single Free account, open the installed Preview PWA and confirm the original welcome, correct profile management/public profile and agenda where available. Close and reopen. Verify ordinary browser entry and account selectors remain intact; check eligible Basic/Plus and sponsored flows when test accounts exist. No real production data mutations. Report results by account kind and device before any integration or production release.

## Owner acceptance — 2026-12-06
Juan Luis reported: “si esta aprobasdo en movil en preview”. Mobile functional QA accepted by the owner on official Preview. Individual account types/test cases not separately reported; do not infer full matrix coverage. CI exact candidate run 47670412346 success; current main 588800b037baf3f86111bedf224bbc71da561f21, candidate ahead 6/behind 0. Integration and production deployment remain separate authorization gates.

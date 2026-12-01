# THEIA Phase II Field Guide

A local, source-linked guide to the CPTS 484 Phase II project. It includes five deliverable playbooks, a 37-task team work plan, scenario and requirements traceability, a targeted Phase I audit, and a searchable library of 26 bundled source documents.

## Run locally

```bash
npm install
npm run dev -- --host 127.0.0.1 --port 7100
```

Open `http://localhost:7100/` in a browser. Kimi Work can also start the preview from the project link in the conversation.

## Build & GitHub Pages

```bash
npm run build
```

The static production site is written to `docs/` (with `.nojekyll` included) so GitHub Pages can deploy directly from the `main` branch `/docs` folder without an extra CI workflow. Serve `docs/` with any local static web server if testing locally; do not open `docs/index.html` through `file://`.

## Work-plan data

Coordinator assignments and task statuses sync in real time via **Firebase Authentication (Email/Password)** and **Firebase Realtime Database** (`src/firebase.ts`). Sign in with a teammate account created in Firebase Auth to view and update shared task state across browsers. Use **Export CSV** to snapshot the current work plan at any time.

## Sources

Referenced course and team documents are bundled in `public/sources/` and copied into `dist/sources/` during a build. PDF citation links include page fragments where available. If sharing the site, share the complete app or build directory so the document links continue to work.

Current deadlines, submission dropboxes, instructor feedback, and any requirements absent from the supplied files must still be confirmed on Canvas or with the instructor.

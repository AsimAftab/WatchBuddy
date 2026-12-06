# WatchBuddy

A private movie night with friends: synchronized playback, one controller, and an explicit handover when someone else takes the remote.

## Current status

**Local MVP: implemented and verified. Not deployed.**

Create a private six-person room, invite guests, watch a synchronized CC0 sample, chat, and pass/reclaim one controller. Removing a guest revokes the shared invite. Rooms are held in memory and disappear when the local server restarts. Netflix and Prime Video are not integrated; NetMirror/net11 are excluded.

## Plan and tracking

- [Product, phases, acceptance criteria, and design](docs/PLAN.md)
- [Architecture and synchronization protocol](docs/ARCHITECTURE.md)
- [Azure cost model and deployment safeguards](docs/AZURE-COSTS.md)
- [Asset and font attributions](docs/ASSETS.md)
- [GitHub issues](https://github.com/AsimAftab/WatchBuddy/issues)
- [GitHub milestones](https://github.com/AsimAftab/WatchBuddy/milestones)
- [Remaining provider feasibility gate](https://github.com/AsimAftab/WatchBuddy/issues/4)
- [Remaining Azure pilot gate](https://github.com/AsimAftab/WatchBuddy/issues/6)
- [Final security and bug review](https://github.com/AsimAftab/WatchBuddy/issues/8)

## Run locally

Requires Node.js 22+.

```powershell
npm ci
npm run dev
```

Open the Vite URL printed in the terminal (normally `http://127.0.0.1:5173`). `Ctrl+C` stops both local processes.

```powershell
npm test
npm run check
npm run build
npm start
```

`npm start` serves the production build on `127.0.0.1:8787`; set `HOST` and `PORT` explicitly if using a container locally. No Azure resource or provider account is required.

## Boundaries

- WatchBuddy synchronizes playback metadata; it does not host, proxy, capture, or redistribute subscription video.
- Each participant needs their own lawful access to the same provider title and edition.
- No DRM bypass, account credential collection, scraping, or geographic restriction bypass.
- NetMirror/net11 integration is excluded pending evidence of distribution rights and integration permission.
- No Azure resource has been provisioned and no cloud deployment has happened.
- This local server uses in-memory room state; it is not horizontally scalable or a production cloud deployment.

## Remaining release gates

Provider support requires permission and real-account compatibility verification. Azure deployment requires a priced resource plan with a named subscription, region, resource/SKU allowlist, and monthly limit. Budget alerts do not stop Azure spending; the local MVP remains the safe fallback.

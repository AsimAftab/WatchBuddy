# WatchBuddy

A private movie night with friends: synchronized playback, one controller, and an explicit handover when someone else takes the remote.

## Current status

**Temporary Azure educational preview:** https://wb-edu-preview-7c3921.azurewebsites.net

The preview supports one room of up to five people (six locally), chat, single-controller playback handover, and five screening modes:
- **Netflix & Prime Video companion mode:** shares an official `netflix.com` or `primevideo.com` link so each viewer signs into their own subscription in a separate browser tab and follows the room's synchronized cue clock & remote. (Automatic DRM player control is not implemented because neither provider exposes a public consumer playback API.)
- **Local video file (auto-sync):** each viewer selects their own local `.mp4`/`.webm` copy (`blob:` URL, never uploaded) with automatic play, pause, seek, and drift correction.
- **Direct HTTPS video (auto-sync):** each browser streams directly from a shared public `https://` media link after explicit viewer confirmation.
- **Built-in CC0 sample (auto-sync):** instant demo clip.

Removing a guest revokes the shared invite. Rooms are held in memory and disappear when the server restarts. NetMirror/net11 remain excluded.

The preview uses a single Azure App Service F1 instance in Central India. F1 compute is free but has quotas and no SLA; other Azure usage, including bandwidth beyond shared allowances, may incur charges. This is a temporary test, not a production release.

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
- The temporary Azure preview uses the same in-memory server; it is not horizontally scalable or a production cloud deployment.
- End the room via **Room details → End screening** after testing. To stop the preview app:

  ```powershell
  az webapp stop --resource-group rg-watchbuddy-edu-preview-7c3921 --name wb-edu-preview-7c3921
  ```

  Stopping the app does not delete the app or its plan; review the resource group and subscription costs separately.

## Remaining release gates

Provider support requires an authorized integration surface and real-account compatibility verification. A durable, scalable Azure pilot remains a separate release gate. Budget alerts do not stop Azure spending.

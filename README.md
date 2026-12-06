# WatchBuddy

A private movie night with friends: synchronized playback, one controller, and an explicit handover when someone else takes the remote.

## Current status

**Phase 0: planning baseline. No application has been implemented or deployed.**

The initial target is desktop web, 2-6 people per private room, text chat, and lawful media. Netflix and Prime Video are separate browser-extension feasibility milestones, not working integrations or launch promises.

## Plan and tracking

- [Product, phases, acceptance criteria, and design](docs/PLAN.md)
- [Architecture and synchronization protocol](docs/ARCHITECTURE.md)
- [Azure cost model and deployment safeguards](docs/AZURE-COSTS.md)
- [GitHub issues](https://github.com/AsimAftab/WatchBuddy/issues)
- [GitHub milestones](https://github.com/AsimAftab/WatchBuddy/milestones)
- [Next approval gate: Phase 1](https://github.com/AsimAftab/WatchBuddy/issues/2)

## Boundaries

- WatchBuddy synchronizes playback metadata; it does not host, proxy, capture, or redistribute subscription video.
- Each participant needs their own lawful access to the same provider title and edition.
- No DRM bypass, account credential collection, scraping, or geographic restriction bypass.
- NetMirror/net11 integration is excluded pending evidence of distribution rights and integration permission.
- No Azure provisioning, paid SKU, or automatic deployment is authorized by this planning baseline.

## Next gate

Approve the plan and Phase 1 local implementation scope. Azure deployment requires a separate approval specifying subscription, region, allowed resources, and a monthly budget that includes any metered storage and logs.

Development commands will be added when the application scaffold exists. There is currently nothing to install or run.

# WatchBuddy product and delivery plan

## 1. Goal and working assumptions

Make private watch parties feel like passing a single remote around a living room. Keep infrastructure cheap by moving only commands, presence, and chat through WatchBuddy; video travels directly from the lawful source to each viewer.

These are proposed defaults, not user-confirmed decisions:

| Decision | Planning default |
| --- | --- |
| Audience | Invite-only friends pilot, not a public service |
| Platform | Desktop web; Chrome/Edge extension in a later phase |
| Room size | 2-6 participants |
| Initial communication | Text chat and lightweight reactions |
| Media | A bundled rights-cleared fixture or approved HTTPS HTML5 source |
| Provider roadmap | Netflix and Prime Video feasibility spikes, independently gated |
| Cloud spending | No paid resources; local-first until explicit cloud approval |
| Delivery | Small issues, phase milestones, tests, and a demonstrated exit gate |

Mobile web may display a lobby later, but automatic mobile subscription-provider playback is not an MVP promise. Voice/video, public discovery, monetization, native apps, and media uploads are outside the initial scope.

## 2. MVP experience

1. Create a private room with a display name; the creator initially holds the remote.
2. Choose supported media. Clearly explain when content opens in a provider tab rather than inside WatchBuddy.
3. Share an unguessable, revocable invite; invite access does not confer creator privileges.
4. Friends join, pass a readiness check, and see who controls playback.
5. The controller can play, pause, or seek. Other clients follow and can request the remote.
6. The current controller offers a handover. The recipient accepts before authority changes.
7. The creator can reclaim the remote, lock admission, remove members (which revokes the shared invite), or end the room.
8. Chat remains available alongside the player. Disconnection, buffering, autoplay denial, unsupported media, and capacity failures are explicit states.

### Control policy

- Exactly one controller exists at a time; server authorization is authoritative.
- Creator and controller are different roles. Handover changes playback authority, not ownership.
- Controller disconnect: pause shared state and allow a 30-second reconnect grace period; the creator may reclaim immediately. After grace, return control to the connected creator, otherwise remain paused until an explicit authorized action.
- Creator disconnect does not terminate an active room if another controller is connected.
- No automatic election of an arbitrary participant. End an unattended room after the idle timeout.
- Initial buffering policy: do not automatically pause everyone when a follower buffers; display their status and offer an explicit controller action. Revisit after pilot feedback.
- Browser autoplay restrictions require a visible local "Ready / enable playback" action. Never report synchronization success when playback was blocked.

## 3. Provider strategy and honest support labels

| Source | Initial approach | Release gate |
| --- | --- | --- |
| Rights-cleared HTML5 media | Native video adapter; source fetched by each browser | Same timeline and fixture work across independent clients |
| Netflix | Optional desktop extension controlling the existing authorized provider player | Terms/permission review, supported browser tests, no DRM interaction, region/title checks |
| Amazon Prime Video | Separate optional extension adapter | Independent review and tests; do not assume Netflix behavior applies |
| NetMirror / netmirror.gg / net11.cc | Excluded | Evidence of lawful distribution and permitted integration before reconsideration |
| Other services / YouTube | Later adapters only | Rights, official API terms, embedding and control compatibility verified first |

Do not embed subscription providers in an iframe, mirror their streams, capture their screen, extract media URLs, or collect cookies/passwords. A browser extension is a technical hypothesis, not proof of provider approval or stable compatibility.

Each provider gets an explicit status: planned, experimental, supported, temporarily unavailable, or excluded. Never display a working "Watch now" button for an unimplemented adapter. No subscription catalogs, posters, or logos are copied without applicable rights.

Ads, regional cuts, intros, episode transitions, and differing editions can break shared timelines. Start subscription spikes with the same verified title/edition and compatible plans. Detect mismatches and stop synchronization with an explanation; do not silently seek through ads or claim ad-supported compatibility.

## 4. Visual direction: "The midnight screening room"

A restrained cinema-club identity, not a streaming-service clone or generic SaaS dashboard.

- Palette: near-black ink, warm ivory, and one vermilion remote-control accent. Status colors also have text/icons.
- Typography: an editorial serif display face paired with a readable humanist sans; choose licensed, self-hosted fonts during Phase 1 and record their licenses.
- Signature detail: a ticket-stub room header with a compact screening number and a visible "remote held by" marker.
- Composition: player-first room layout, quiet side chat, deliberate negative space; no wall of rounded gradient cards, fake ratings, fabricated testimonials, or neon-purple dashboard.
- Landing page: one confident headline, concise create/join flow, and an honest explanation of media support.
- Motion: a short entrance sequence and restrained handover transition, disabled under reduced-motion preference.
- Accessibility: keyboard navigation, visible focus, accessible chat controls, screen-reader announcements for control changes, sufficient contrast, and no hover-only functions.
- Responsive layouts: room and lobby remain usable from 360px to desktop, even though subscription synchronization initially targets desktop only.

Review real browser screenshots of landing, lobby, active party, handover, and failure states before approval. Placeholder media must be original, public domain, or properly licensed; no generated movie posters are needed.

## 5. Delivery phases

### Phase 0 - Planning and repository baseline

Deliver this plan, architecture, Azure safeguards, and GitHub phase issues.

Exit: documents pushed and linked; assumptions and approval gates visible.

Status: complete. See [Phase 0 issue](https://github.com/AsimAftab/WatchBuddy/issues/1).

### Phase 1 - Local UI and lawful media foundation

Dependency: approval of Phase 0 and Phase 1 scope.

Deliver:
- TypeScript workspace with React/Vite web app, shared protocol, and Node local server.
- Landing, create/join, lobby, player, chat, participant list, remote handover, and explicit error states.
- A rights-cleared deterministic media fixture and native video adapter.
- Formatting/type-check, focused unit tests, browser tests, and CI for checks only.
- Local run instructions and media attribution.

Exit:
- Clean install, type-check, tests, and production build pass.
- A real create/join flow works locally; any single-client UI preview is labeled and not mistaken for multiplayer.
- Keyboard and responsive review covers 360px, 768px, and 1440px; no overflow or inaccessible core controls.
- Screenshots reviewed against the stated design direction.

Status: implemented locally and browser-reviewed at desktop and mobile widths. See [Phase 1 issue](https://github.com/AsimAftab/WatchBuddy/issues/2).

### Phase 2 - Authoritative multiplayer MVP

Dependency: Phase 1.

Deliver:
- Local WebSocket transport and server-owned room state.
- Authorized playback, handover, invite revocation, admission limits, presence, ephemeral chat, and reconnect.
- Clock calibration, drift correction, revisioned snapshots, bounded retries, and room expiration.
- An in-process state store for local testing only; restarts explicitly end local rooms.

Exit:
- 2, 3, and 6 independent browser contexts can watch the same fixture.
- Under the controlled test profile (100ms RTT, 20ms jitter, no buffering), absolute playhead drift is <=500ms at the 95th percentile after a 3-second settling period over a 10-minute session.
- Play, pause, and seek settle within 2 seconds under that profile; these are pilot targets, not Internet-wide guarantees.
- After a temporary connection loss, an eligible client obtains current authoritative state within 5 seconds of transport reconnection.
- Simultaneous handovers cannot create two controllers; stale, duplicate, cross-room, or unauthorized commands cannot change state.
- Autoplay denial, buffering, expired invites, full rooms, and server restarts have tested visible outcomes.
- A real two-device LAN smoke test supplements automated browser-context tests.

Status: local HTTP/WebSocket authorization, handover, invite, capacity, and synchronization tests pass. No multi-device LAN/Internet pilot has been claimed. See [Phase 2 issue](https://github.com/AsimAftab/WatchBuddy/issues/3).

### Phase 3 - Netflix and Prime Video feasibility

Dependency: Phase 2. No provider is promoted solely because a local video demo works.

Deliver separate spikes for each provider:
- Permission/terms assessment and minimal Chrome/Edge Manifest V3 permissions.
- Tab pairing with WatchBuddy and a narrow adapter interface, without credentials or stream access.
- Playback observation/control, readiness, title identity, timeline mismatch handling, and provider-failure diagnostics.
- Manual tests by authorized participants using their own accounts; provider credentials never enter CI.

Exit per provider:
- Supported browser, territory, plan, and title scenarios documented.
- Two authorized viewers complete a 30-minute play/pause/seek/handover/reconnect session without DRM interaction.
- App and extension failures have recovery instructions; unsupported/advertising scenarios are clearly labeled.
- Approval/permission and store-distribution requirements resolved before describing it as supported.

If blocked: retain lawful HTML5 parties and document the provider as unavailable. Do not substitute a mirror or bypass.

Status: separate-tab companion clock mode is available for official Netflix and Prime Video links (each viewer signs in on the provider's own site in a separate tab and matches the shared room clock). Automatic provider-player control is not implemented or marketed as supported pending an authorized provider API/interface and real-account validation; see [Netflix #4](https://github.com/AsimAftab/WatchBuddy/issues/4) and [Prime Video #5](https://github.com/AsimAftab/WatchBuddy/issues/5).

### Phase 4 - Cost-controlled Azure private pilot

Dependency: Phase 2; Phase 3 only for any provider included in the pilot.

Additional gate: explicit subscription, region, resource allowlist, and approval of a priced estimate including non-free dependencies.

Deliver:
- Azure transport and durable state adapter without rewriting the domain protocol.
- Reviewed Bicep, a read-only deployment preview, narrowly scoped identity, and manual approval-gated deployment.
- Capacity admission, conservative daily message allowance, metrics, retention cleanup, kill switch, and rollback.
- Private pilot runbook and a real usage/cost report.

Exit:
- Deployed create/join/control/handover/reconnect work across real devices over the Internet.
- Quota exhaustion and disabled-admission tests fail visibly, without upgrading a SKU.
- Cold-start and cross-instance state races are tested.
- Measured Azure messages, executions, storage transactions, and logs reconcile with the estimate.
- No secrets in source or frontend; deployment approval and resource inventory recorded.

If the selected Azure combination cannot stay inside the approved envelope, stop at local MVP and present a revised estimate. "Free compute" is not permission to provision metered storage.

Status: a temporary, single-instance App Service F1 educational preview is available at https://wb-edu-preview-7c3921.azurewebsites.net. It is limited to one room and five people, not the six-seat durable pilot. The proposed Azure transport and durable state have not been implemented; see [Azure issue #6](https://github.com/AsimAftab/WatchBuddy/issues/6).

### Phase 5 - Hardening and optional expansion

Dependency: pilot evidence and a new scope/budget approval.

Evaluate public abuse protection, stronger account identity, moderation, additional browsers, mobile feasibility, voice chat (including TURN cost), and paid scaling separately. No always-on paid service is introduced by default.

Exit: agree on reliability targets, operating cost, privacy policy, and support commitments before public launch.

After implementation phases, run a separate security review and bug-elimination review, fix actionable findings, and rerun verification before any cloud deployment or public release.

## 6. Tracking and quality discipline

### Published phase tracking

| Phase | Milestone | Execution / approval issue |
| --- | --- | --- |
| 0 - Planning | [Milestone 1](https://github.com/AsimAftab/WatchBuddy/milestone/1) | [Planning baseline #1](https://github.com/AsimAftab/WatchBuddy/issues/1) |
| 1 - Local foundation | [Milestone 2](https://github.com/AsimAftab/WatchBuddy/milestone/2) | [Approve and build #2](https://github.com/AsimAftab/WatchBuddy/issues/2) |
| 2 - Multiplayer | [Milestone 3](https://github.com/AsimAftab/WatchBuddy/milestone/3) | [Authoritative multiplayer #3](https://github.com/AsimAftab/WatchBuddy/issues/3) |
| 3 - Providers | [Milestone 4](https://github.com/AsimAftab/WatchBuddy/milestone/4) | [Netflix #4](https://github.com/AsimAftab/WatchBuddy/issues/4), [Prime Video #5](https://github.com/AsimAftab/WatchBuddy/issues/5) |
| 4 - Azure pilot | [Milestone 5](https://github.com/AsimAftab/WatchBuddy/milestone/5) | [Cost-controlled deployment #6](https://github.com/AsimAftab/WatchBuddy/issues/6) |
| 5 - Expansion | [Milestone 6](https://github.com/AsimAftab/WatchBuddy/milestone/6) | [Evidence and scope review #7](https://github.com/AsimAftab/WatchBuddy/issues/7) |
| Final security gate | [Milestone 6](https://github.com/AsimAftab/WatchBuddy/milestone/6) | [Security and bug review #8](https://github.com/AsimAftab/WatchBuddy/issues/8) |

- One GitHub milestone per phase; focused issues with dependencies, deliverables, tests, cost impact, and approval gates.
- GitHub issues are the execution source of truth. This document defines the planned gates; update it when scope changes.
- Keep work on small feature branches, link issues in PRs, and close implementation issues only after acceptance evidence.
- Record test commands/results and visual evidence in the issue or PR. Phase closure needs a concise demonstration and remaining-risk summary.
- CI initially runs checks only. No cloud deploy on push; deployment uses a protected/manual approval process.
- Never put provider accounts, invites, tokens, billing identifiers, or user chat in public issues, logs, or test artifacts.
- Commits use the repository owner's normal attribution, without assistant coauthor trailers.
- Phase 0 scaffolds only phase-level tracking; break an approved phase into implementation issues before beginning it.

## 7. Decisions requiring approval

- Before expanding the temporary F1 preview: name the subscription and region, approve each resource and its SKU, and set an amount/currency for all metered dependencies.
- Before subscription-provider release: resolve terms/permission and verify real-account compatibility.
- Before public launch or voice/video: approve separate product, safety, scale, and cost plans.

## 8. Main risks

| Risk | Mitigation |
| --- | --- |
| Provider player changes or unsupported integration | Separate adapters and release gates; visible unavailable state |
| DRM, licensing, or title mismatch | No stream access; own lawful accounts; explicit compatibility checks |
| Cold starts and reordering | Local-first protocol tests; revisioned durable state; Azure-specific validation |
| Conflicting controllers | Server-side authorization, epoch and atomic state transition |
| Free-tier exhaustion | Admission limits, measured fan-out, quota margin, no automatic SKU upgrades |
| Surprise charges | No media relay; explicit resource approval; budgets plus preventive restrictions |
| Public abuse and invite leakage | Private pilot, short-lived sessions, invite revocation, rate limits |
| Browser autoplay and mobile restrictions | Readiness action and honest platform labels |

See [architecture](ARCHITECTURE.md) and [Azure cost safeguards](AZURE-COSTS.md) for the implementation constraints behind these phases.

# Proposed architecture

The MVP below is implemented. A temporary Azure App Service F1 preview runs the same single-process, in-memory server with one room and five seats. The durable Azure topology below remains a proposal and has not been built. Do not scale the preview horizontally or represent it as a production cloud system.

## Components

```text
Browser web app ---- local WebSocket server ---- local room store
       |
       +---- media fetched directly from a lawful source
       |
       +---- optional extension ---- authorized provider tab (later)

Proposed Azure pilot:
Browser ---- Static Web Apps (static frontend only)
Browser ---- HTTPS Functions API (session, admission, snapshots)
Browser ---- Web PubSub ---- Functions event handler
                                  |
                                  +---- Table Storage (atomic room state)
                                  +---- Web PubSub (authorized broadcasts)
```

Do not try to hold WebSocket connections open inside a Function. Web PubSub owns those connections; Functions process short requests/events.

## Stack and layout

- TypeScript throughout, React/Vite frontend, Node server for local development.
- Native HTMLVideoElement first; no player framework unless required.
- Azure Functions TypeScript API and Azure Web PubSub only in the approved cloud phase.
- Azure Table Storage is the initial durable-state candidate; it is metered and requires explicit approval.
- Built-in runtime validation through a small shared schema library selected at scaffold time; never trust client types alone.
- Focused unit tests and Playwright multi-context end-to-end tests. Avoid Redis, Kubernetes, SQL, Cosmos DB, or an always-on VM in the pilot.

Proposed directories: `apps/web`, `apps/server`, `packages/protocol`; add `apps/extension`, `apps/api`, and `infra` only when their phases begin. No empty package scaffolding for speculative features.

The room domain logic must run independently of local/Azure transports. Keep only the state-store and transport boundaries shared, rather than building a general plugin framework.

## Identity and authorization

- Private pilot uses server-issued guest sessions and display names; no provider login within WatchBuddy.
- Generate at least 128 bits of cryptographic invite entropy. Store invite digests, not raw invites.
- Redeeming an invite issues a distinct participant session. It never supplies the creator's session.
- Proposed invite TTL: 2 hours, bounded by room expiry. Creator may revoke/rotate and lock new admission.
- Removing a member revokes the current shared room invite. The creator must generate and share a replacement link; individual invites would be needed for per-person revocation.
- Server sessions expire after four hours on both request validation and periodic cleanup, matching the HttpOnly cookie's maximum age.
- Secure, HttpOnly session cookie where deployment topology permits; explicitly resolve same-site/cross-origin cookie, CORS, origin, and CSRF handling before deployment.
- Each accepted membership authorizes exactly one active playback connection; reconnect replaces/revokes the previous connection.
- The backend validates session, room membership, controller identity, room expiry, command schema, and rate limit on every action.
- PubSub client tokens expire quickly (proposed 10 minutes) and are refreshed only after session/admission validation. Revocation also disconnects the existing service connection; token expiry alone is insufficient.
- No client `sendToGroup` permission. Clients send upstream events for server validation; group membership is assigned by the server. Never trust a client-provided group or user identifier.
- Verify PubSub upstream authentication, service signatures/origin, and connection context; no publicly forgeable event handler.
- Keep provider cookies, credentials, and playback URLs out of tokens, analytics, and room logs.

## Room state and persistence

Room state includes: room ID, creator ID, controller ID, controller epoch, state revision, media identity, playback anchor, active participants, pending handover, invite version, timestamps, expiry, and deduplication metadata.

- Playback anchor: `positionSeconds`, `playing`, `playbackRate`, `serverTimeMs`. Start with rate 1; rate changes are outside MVP.
- A controller epoch increments on every authority change; a state revision increments on every accepted state mutation.
- Local store: atomic in-process transitions; restart ends local rooms and reconnect explains the loss.
- Azure store: conditional ETag writes on the authoritative room entity. Bound participant count and retained command IDs so the row remains small.
- No state kept solely inside a Function instance; multiple instances and retries must see the same authoritative state.
- Persist the state transition before broadcasting. A failed broadcast is an explicit delivery failure, not a rollback of committed state.
- Include a bounded pending-publication record with the atomic update; retry idempotently and let snapshots recover missed publications. Do not assume database and PubSub form one transaction.
- Clients accept only newer revisions; revision gaps trigger a fresh snapshot. Repeated publications are harmless.
- Enforce expiry on reads and writes. Table Storage has no automatic per-row TTL; a bounded scheduled cleanup job removes expired rows.
- Proposed room max lifetime: 4 hours; end after 10 minutes with no connected members. Chat is ephemeral with no durable archive; connection loss may lose history and the UI states this.

## Command and event contract

All envelopes carry a schema version. Commands include `commandId`, `roomId`, `expectedRevision`, `controllerEpoch` where applicable, a validated action/payload, and a client correlation ID. Identity is derived from the authenticated connection/session, never that payload.

Initial commands: join/leave, ready/status, play, pause, seek, set-source, request-control, offer-control, accept-control, cancel-handover, reclaim-control, snapshot, chat, reaction, lock-room, revoke-invite, remove-member, end-room.

- Controller play/pause/seek is accepted only against the current epoch and an appropriate revision.
- Reject stale transitions with a structured conflict and current snapshot; do not blindly retry a seek or handover.
- Deduplicate accepted command IDs per participant within a bounded retry window.
- Responses distinguish validation, authentication, forbidden, room-full, conflict, expired, throttled, and delivery failures. A transport ACK is not a domain success.
- Server events include the authoritative revision, epoch, timestamp, action, and safe state payload.
- Chat is plain text, <=500 characters; no HTML rendering. Commands have a proposed 2KB serialized limit.
- Pilot rate limits: chat 10/minute/person, reactions 6/minute/person, playback commands 30/minute/controller, handover requests 3/minute/person. Seek gestures are coalesced until commit.
- Use room and deployment-wide limits in addition to per-person limits. Anonymous-session creation and invite redemption need throttling and private admission before cloud exposure.

### Handover transition

The current controller offers to a connected, ready member. Offer expires after 15 seconds. Recipient acceptance atomically checks offer, current controller epoch, membership, and expiry before updating controller and epoch. Creator reclaim cancels any pending offer. A disconnected or removed recipient cannot accept.

Test competing accept/reclaim/offer/disconnect operations; exactly one valid transition wins and every rejected command is visible to its sender.

## Synchronization algorithm

1. Calibrate server clock offset using a small ping sample and lowest-RTT sample; recalibrate after reconnect. Keep client interpolation on a monotonic clock so wall-clock changes do not jump playback.
2. Derive target playhead from authoritative anchor and elapsed server time when playing.
3. Start playback only after local readiness. Apply remote actions with feedback-loop suppression so applying a seek does not create a new controller command.
4. Initial correction: ignore <=250ms drift, briefly adjust playback rate for 250-1000ms on the native adapter, hard seek above 1000ms. Restore normal rate after convergence. Treat these as tunable values tested against Phase 2 targets.
5. Provider adapters must declare supported operations; do not assume rate correction or even seeking works. Fall back to documented seek correction only when permitted.
6. Send control events immediately; do not publish playhead every animation frame.
7. Proposed presence cadence: one upstream heartbeat per participant per 60 seconds. Use service connection/disconnection events and a lease for dead connections.
8. Proposed active-room checkpoint: one server snapshot per 30 seconds while playing, not one per participant. Reduce or stop checkpoints while paused/idle; measure provider billing before cloud release.
9. On reconnect, refresh admission/token and load a snapshot; do not replay stale queued playback commands. Chat retries may be deduplicated separately.

Buffering, mismatched media, blocked autoplay, failed seeks, and unavailable adapters produce explicit local readiness/status, not fabricated in-sync indicators.

## Extension boundary

Manifest V3 extension pairs a specific provider tab to an authorized room. Use narrow provider host permissions, validate every app-to-extension message origin/schema and a short-lived pairing nonce, and restrict which tab may receive actions.

No arbitrary script injection endpoint, wildcard browsing access, provider credential capture, stream extraction, or token exposure to the provider page. Provider DOM changes require a new adapter compatibility test, not a silent heuristic fallback.

## Verification

- Unit: permission matrix, expiry, atomic handover, command deduplication, drift math, bounded inputs.
- Local integration: create/join/revoke, unauthorized and cross-room messages, concurrent transitions, transport failure, reconnect.
- Browser: independent contexts with a deterministic lawful fixture, measured drift, readiness/autoplay errors, accessible UI.
- Azure-specific: ETag conflicts, Function retries/cold starts, trusted upstream events, message fan-out/quota, token refresh and disconnect revocation, cleanup, kill switch.
- Provider-specific: manual real-account tests and permission review; do not automate around DRM or put real accounts in CI.

Observability records structured error codes, latency and counters, with correlation IDs but no credentials, invite tokens, raw provider URLs, or chat. User-facing errors remain explicit even when diagnostic logging is sampled.

# Azure cost plan and safeguards

Planning sources checked on 2026-12-06 UTC. Prices, region availability, subscription grants, tax, and currency conversions must be rechecked immediately before any deployment.

## Spending boundary

**Temporary educational preview:** the owner authorized provisioning. One Linux App Service F1 plan and one web app were deployed in a dedicated resource group in Central India; no paid SKU or other service was provisioned.

F1 compute is free, but the preview is not guaranteed to cost zero: bandwidth and shared subscription allowances can create charges. F1 permits five WebSocket connections total, so the preview is limited to one room of five; CPU and bandwidth quotas can stop the app until reset. It has no SLA and rooms disappear on restart. The preview is separate from the durable Azure pilot proposed below.

Before expanding beyond this free-tier preview, record the approved subscription, region, amount/currency, resource/SKU allowlist, tags, and an itemized estimate. Do not publish subscription IDs or billing details in this public repository.

## Proposed pilot resources

| Resource | Candidate | Caveat / approval |
| --- | --- | --- |
| Static frontend | Static Web Apps Free | Hobby/personal tier, no SLA; 100GB subscription bandwidth quota shared with other apps |
| Realtime transport | Web PubSub Free, one unit | 20 concurrent connections and 20,000 messages/day; deliberately tiny pilot |
| API/event handlers | Functions on-demand plan | Confirm supported plan/region and grant; no Premium or always-ready instances |
| Durable room state | Storage account / Table Storage | Capacity and transactions are metered; explicit approval required |
| Function backing storage | Same approved storage account where supported | Functions dependency, not assumed free or optional |
| Diagnostics | Minimal counters and sampled diagnostics | Retention/ingestion may cost money; approve before enabling billable logging |
| Domain | Default Azure hostname initially | Custom domain registration is outside free Azure hosting |

Standalone Functions is proposed for service identity and event integration. Do not assume Static Web Apps managed APIs support the necessary bindings, identity, and routing without verification.

Do not add media storage/relay, transcoding, TURN, Front Door, API Management, Key Vault, Container Registry, Redis, Cosmos DB, VMs, or paid App Service as "standard setup." Revisit only with a concrete need and priced approval.

## Grants are not a billing cap

Microsoft currently lists:

- Classic Functions Consumption: 1 million requests and 400,000 GB-s/month per subscription.
- Flex Consumption on-demand: 250,000 executions and 100,000 GB-s/month per subscription; always-ready capacity has separate billing.
- Free-grant eligibility depends on the subscription/offer and plan; allowances are shared, not reserved for WatchBuddy.
- Function storage/networking are not automatically covered by compute grants.
- Static Web Apps Free stops serving when its bandwidth quota is exceeded; do not rely on paid overage.
- Web PubSub Free has fixed small limits; verify actual quota failure/reset behavior before the pilot and surface failure without a SKU upgrade.

No regional paid price is fixed in this plan because official pricing pages require region/currency selection. Use the Azure calculator under the actual subscription and capture the estimate before approval.

## Capacity and message model

Start with **two rooms of six**, one playback connection/person: 12 clients. Keep at least eight connections of headroom for administrative/service traffic and reconnect behavior, and validate all connections counted by the chosen topology.

Count both message publication and delivery/fan-out; do not count one broadcast as one billable message. Size accounting and service meters can differ from application event counts.

Illustrative one-room active-hour envelope for six people, assuming small messages:

| Activity | Planning count |
| --- | --- |
| Presence heartbeat, 60-second cadence | 360 upstream events/hour |
| One room checkpoint every 30 seconds | 120 publications x 6 deliveries = 720 outbound deliveries/hour |
| 120 total control/chat/reaction events | 120 upstream events + 720 outbound deliveries/hour |
| Subtotal | 1,920 application upstream/outbound messages/hour |

This is **not** an Azure invoice formula. Add service acknowledgements, handler responses, retries, admission/snapshot traffic, message-size rounding, and other metered messages after measurement. Do not broadcast every heartbeat or every frame.

Two such rooms active for four hours/day yield about 15,360 messages before overhead, already close to 20,000/day. Thus two-room admission is a concurrency ceiling, not permission for continuous operation.

Proposed conservative app allowance: 12,000 estimated service-equivalent messages/day across the pilot, leaving 40% quota margin; tune only after matching counters to Azure's actual meter. Stop new admissions and warn existing rooms before the app allowance is exhausted. At exhaustion, explicitly end or pause realtime service rather than silently degrade.

Keep admission/message counters atomic across API instances, bounded, and persisted. Account for each intended delivery and reserve quota before a broadcast. Reconcile with service metrics; application counters alone cannot protect against direct connection floods or uncounted service traffic.

## Preventive safeguards

1. Use a dedicated resource group and reviewed resource inventory; never modify unrelated subscription resources.
2. Review Bicep `what-if` before deployment. Explicitly pin approved SKUs; no automatic paid-tier fallback.
3. Use a narrowly scoped deployment identity and Azure Policy SKU restrictions where feasible; application kill switches cannot prevent billing from unrelated resources.
4. No cloud deployment on push. Require manual workflow invocation and an approval control whose availability on the repository/account is verified.
5. Use managed identity for supported service-to-service access; keep any necessary secrets out of source, frontend bundles, public issues, and logs.
6. Bound room size, room lifetime, connections, ingress payloads, rates, retries, and retention. An anonymous endpoint is not free to expose without abuse controls.
7. Disable always-ready instances, premium tiers, autoscaling to paid units, verbose body logging, and unapproved ancillary resources.
8. After provisioning approved resources, configure actual-cost alerts at 50/80/100% and a forecast alert; test alert delivery before inviting users.
9. Add an application kill switch: deny room creation/token issuance and close active sessions with an explanation. Keep an owner runbook for disabling the API and handling metered resources.
10. Review real consumption after the first session, daily during pilot, and before increasing capacity. If estimates are wrong, stop and reapprove.

**Azure budgets notify; they do not stop consumption.** Cost data can lag 8-24 hours and budgets are evaluated daily, so alert-triggered shutdown cannot guarantee a strict currency ceiling. Under a strict zero-spend requirement, remain local unless the selected subscription and every dependency demonstrably prevent charges.

## Pilot deployment and rollback checklist

- [ ] User approves Phase 4, subscription, region, amount/currency, resources, and metered storage/logs.
- [ ] Recheck grants, remaining shared quotas, region availability, and calculator estimate.
- [ ] Review infrastructure diff/what-if; reject unexpected resources or paid SKUs.
- [ ] Test local protocol and Azure adapter, including atomic races and capacity errors.
- [ ] Configure least-privilege identities and origin restrictions.
- [ ] Configure counters, admission caps, expiry cleanup, budgets/alerts, and a kill switch.
- [ ] Deploy only the approved inventory; verify actual SKUs and resource health.
- [ ] Verify two-device create/join/control/handover/reconnect and visible quota failures.
- [ ] Record measured resource use and cost separately from forecasts.
- [ ] Practice disabling admissions and rolling back the app without touching unrelated resources.
- [ ] For teardown, review and explicitly confirm each owned resource; deleting an app alone may leave storage or billable diagnostics behind.

## Scaling decision

Free PubSub is suitable only for a small private pilot. A public watch-party platform will need a new capacity and cost model. Compare paid PubSub plus serverless compute against a small Azure-hosted WebSocket service using real connection-hours, uptime requirements, message fan-out, and operations effort. Neither is presumed cheapest without measurements.

Voice/video is a separate budget: peer-to-peer does not eliminate relay/TURN charges. Streaming commercial media through WatchBuddy is neither part of the architecture nor a cost-saving fallback.

## Sources

- [Static Web Apps pricing](https://azure.microsoft.com/en-us/pricing/details/app-service/static/)
- [Web PubSub pricing and quotas](https://azure.microsoft.com/en-us/pricing/details/web-pubsub/)
- [Functions plans and grants](https://azure.microsoft.com/en-us/pricing/details/functions/)
- [Azure budgets: notifications, not spending stops](https://learn.microsoft.com/en-us/azure/cost-management-billing/costs/tutorial-acm-create-budgets)
- [Azure pricing calculator](https://azure.microsoft.com/en-us/pricing/calculator/)
- [Web PubSub protocol and permission model](https://learn.microsoft.com/en-us/azure/azure-web-pubsub/reference-json-webpubsub-subprotocol)
- [Netflix terms](https://help.netflix.com/en/legal/termsofuse)
- [Prime Video terms](https://www.primevideo.com/-/en/help?nodeId=202095490)

Provider terms are legal constraints, not integration authorization. Recheck the applicable territory/version and obtain the necessary permission before provider release.

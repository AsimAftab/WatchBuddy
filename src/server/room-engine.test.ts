import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { clientCommandSchema, type ClientCommand } from "../shared/protocol.js";
import { DEFAULT_ROOM_SOURCE } from "../shared/source.js";
import { addMember, applyCommand, createSnapshot, type RoomState } from "./room-engine.js";

function room(now = 1_000): RoomState {
  const state: RoomState = {
    id: "room",
    title: "Tonight's screening",
    source: { ...DEFAULT_ROOM_SOURCE },
    sourceEpoch: 0,
    lastActivityAt: now,
    ownerId: "host",
    controllerId: "host",
    controllerEpoch: 0,
    revision: 0,
    locked: false,
    inviteRevoked: false,
    createdAt: now,
    expiresAt: now + 4 * 60 * 60 * 1000,
    inviteDigest: "digest",
    inviteExpiresAt: now + 2 * 60 * 60 * 1000,
    playback: { position: 0, playing: false, anchorServerTime: now },
    requestedBy: null,
    pendingOffer: null,
    members: new Map(),
    chat: [],
  };
  addMember(state, "host", "Host", "host-session", now);
  addMember(state, "guest", "Guest", "guest-session", now);
  state.members.get("host")!.ready = true;
  state.members.get("guest")!.ready = true;
  state.members.get("host")!.connected = true;
  state.members.get("guest")!.connected = true;
  return state;
}

type CommandInput = ClientCommand extends infer Item
  ? Item extends { commandId: string }
    ? Omit<Item, "commandId">
    : never
  : never;

function command(input: CommandInput): ClientCommand {
  return clientCommandSchema.parse({ ...input, commandId: randomUUID() });
}

test("controller epoch rejects stale playback commands", () => {
  const state = room();
  applyCommand(state, "host", command({ type: "play", controllerEpoch: 0, position: 4 }), 2_000);
  assert.throws(
    () => applyCommand(state, "guest", command({ type: "pause", controllerEpoch: 0, position: 4 }), 2_100),
    { code: "not_controller" },
  );
  assert.equal(state.playback.playing, true);
});

test("handover acceptance transfers exclusive control and pauses at the shared position", () => {
  const state = room();
  applyCommand(state, "host", command({ type: "play", controllerEpoch: 0, position: 3 }), 2_000);
  applyCommand(state, "host", command({ type: "offerControl", controllerEpoch: 0, targetId: "guest" }), 3_000);
  const offerId = state.pendingOffer!.id;
  applyCommand(state, "guest", command({ type: "acceptControl", offerId }), 4_000);
  assert.equal(state.controllerId, "guest");
  assert.equal(state.controllerEpoch, 1);
  assert.equal(state.playback.playing, false);
  assert.equal(state.playback.position, 5);
  assert.throws(
    () => applyCommand(state, "host", command({ type: "play", controllerEpoch: 0, position: 6 }), 4_100),
    { code: "not_controller" },
  );
});

test("expired offers and duplicate command ids do not transfer authority twice", () => {
  const state = room();
  const offerCommand = command({ type: "offerControl", controllerEpoch: 0, targetId: "guest" });
  applyCommand(state, "host", offerCommand, 1_000);
  const offerId = state.pendingOffer!.id;
  assert.throws(
    () => applyCommand(state, "guest", command({ type: "acceptControl", offerId }), 20_000),
    { code: "offer_expired" },
  );
  state.pendingOffer = { id: randomUUID(), fromId: "host", toId: "guest", expiresAt: 30_000 };
  const accept = command({ type: "acceptControl", offerId: state.pendingOffer.id });
  applyCommand(state, "guest", accept, 21_000);
  const revision = state.revision;
  assert.equal(applyCommand(state, "guest", accept, 21_100).duplicate, true);
  assert.equal(state.revision, revision);
});

test("creator can reclaim the remote and invitations are not exposed in snapshots", () => {
  const state = room();
  applyCommand(state, "host", command({ type: "offerControl", controllerEpoch: 0, targetId: "guest" }), 1_000);
  applyCommand(state, "guest", command({ type: "acceptControl", offerId: state.pendingOffer!.id }), 1_100);
  applyCommand(state, "host", command({ type: "reclaimControl" }), 1_200);
  assert.equal(state.controllerId, "host");
  assert.equal("inviteDigest" in createSnapshot(state, "guest", 1_300), false);
});

test("only owner may lock the room or remove a member", () => {
  const state = room();
  assert.throws(() => applyCommand(state, "guest", command({ type: "lockRoom", locked: true }), 2_000), { code: "forbidden" });
  applyCommand(state, "host", command({ type: "removeMember", memberId: "guest" }), 2_100);
  assert.equal(state.members.has("guest"), false);
  assert.equal(state.inviteRevoked, true);
  assert.throws(() => createSnapshot(state, "guest", 2_200), { code: "not_a_member" });
});

test("controller can switch screening source, resetting readiness and rejecting invalid provider links", () => {
  const state = room();
  applyCommand(state, "host", command({ type: "play", controllerEpoch: 0, position: 3 }), 2_000);

  assert.throws(
    () =>
      applyCommand(
        state,
        "guest",
        command({ type: "setSource", controllerEpoch: 0, kind: "netflix", title: "Dune" }),
        2_100,
      ),
    { code: "not_controller" },
  );

  assert.throws(
    () =>
      applyCommand(
        state,
        "host",
        command({ type: "setSource", controllerEpoch: 0, kind: "netflix", url: "https://netmirror.gg/watch/1" }),
        2_200,
      ),
    { code: "invalid_source" },
  );

  state.members.get("host")!.ready = false;
  applyCommand(
    state,
    "host",
    command({
      type: "setSource",
      controllerEpoch: 0,
      kind: "netflix",
      title: "Midnight Screening",
      url: "https://www.netflix.com/title/80057281",
      durationMinutes: 60,
    }),
    2_500,
  );
  assert.equal(state.title, "Midnight Screening");
  assert.equal(state.source.kind, "netflix");
  assert.equal(state.source.syncMode, "companion");
  assert.equal(state.sourceEpoch, 1);
  assert.equal(state.playback.playing, false);
  assert.equal(state.playback.position, 0);
  assert.equal(state.members.get("guest")!.ready, false);

  assert.throws(
    () => applyCommand(state, "guest", command({ type: "ready", ready: true, sourceEpoch: 0 }), 2_600),
    { code: "stale_source" },
  );
  applyCommand(state, "guest", command({ type: "ready", ready: true, sourceEpoch: 1 }), 2_700);
  assert.equal(state.members.get("guest")!.ready, true);
});

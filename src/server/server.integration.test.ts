import assert from "node:assert/strict";
import { once } from "node:events";
import { AddressInfo } from "node:net";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { WebSocket } from "ws";
import type { RoomSnapshot, ServerMessage } from "../shared/protocol.js";
import { createAppServer } from "./index.js";
import { SESSION_TTL_MS } from "./session-policy.js";

function sessionCookie(response: Response): string {
  const cookie = response.headers.get("set-cookie");
  if (!cookie?.startsWith("wb_session=")) throw new Error("Expected an issued room session cookie.");
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Lax/);
  return cookie.split(";", 1)[0]!;
}

async function json<T>(response: Response): Promise<T> {
  return (await response.json()) as T;
}

async function openSocket(url: string, cookie: string, stage: string): Promise<{ socket: WebSocket; initialSnapshot: Promise<ServerMessage> }> {
  const socket = new WebSocket(url, {
    headers: { Cookie: cookie, Origin: new URL(url).origin },
  });
  const initialSnapshot = nextMessage(socket, `${stage} initial snapshot`, (message) => message.type === "snapshot");
  await new Promise<void>((resolve, reject) => {
    socket.once("open", resolve);
    socket.once("error", reject);
  });
  return { socket, initialSnapshot };
}

function nextMessage(socket: WebSocket, stage: string, predicate: (message: ServerMessage) => boolean): Promise<ServerMessage> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      socket.off("message", listener);
      reject(new Error(`Timed out waiting for room event: ${stage}.`));
    }, 3_000);
    const listener = (payload: Buffer) => {
      let message: ServerMessage;
      try {
        message = JSON.parse(payload.toString("utf8")) as ServerMessage;
      } catch {
        clearTimeout(timeout);
        socket.off("message", listener);
        reject(new Error("The room sent invalid JSON."));
        return;
      }
      if (!predicate(message)) return;
      clearTimeout(timeout);
      socket.off("message", listener);
      resolve(message);
    };
    socket.on("message", listener);
  });
}

test("private rooms authorize invites, sessions, control, admission and websocket origins", async () => {
  const server = createAppServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const sockets: WebSocket[] = [];

  try {
    const config = await fetch(`${baseUrl}/api/config`);
    assert.deepEqual(await config.json(), { roomCapacity: 6 });

    const rejectedOrigin = await fetch(`${baseUrl}/api/rooms`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "https://attacker.example" },
      body: JSON.stringify({ displayName: "Intruder" }),
    });
    assert.equal(rejectedOrigin.status, 403);

    const createResponse = await fetch(`${baseUrl}/api/rooms`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ displayName: "Host" }),
    });
    assert.equal(createResponse.status, 201);
    const hostCookie = sessionCookie(createResponse);
    const created = await json<{ room: RoomSnapshot; invite: string }>(createResponse);
    assert.match(created.room.id, /^[A-F0-9]{10}$/);
    assert.equal(created.room.members.length, 1);
    assert.ok(created.invite.length >= 32);

    const anonymousRoom = await fetch(`${baseUrl}/api/rooms/${created.room.id}`);
    assert.equal(anonymousRoom.status, 401);

    const joinResponse = await fetch(`${baseUrl}/api/rooms/join`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ displayName: "Guest", invite: created.invite }),
    });
    assert.equal(joinResponse.status, 200);
    const guestCookie = sessionCookie(joinResponse);
    const guest = await json<{ room: RoomSnapshot }>(joinResponse);
    assert.equal(guest.room.members.length, 2);

    const socketUrl = `${baseUrl.replace("http:", "ws:")}/socket?room=${created.room.id}`;
    const hostConnection = await openSocket(socketUrl, hostCookie, "host");
    const hostSocket = hostConnection.socket;
    sockets.push(hostSocket);
    await hostConnection.initialSnapshot;
    const guestConnection = await openSocket(socketUrl, guestCookie, "guest");
    const guestSocket = guestConnection.socket;
    sockets.push(guestSocket);
    await guestConnection.initialSnapshot;

    const hostReadySnapshot = nextMessage(hostSocket, "host readiness", (message) =>
      message.type === "snapshot" && message.snapshot.members.find((member) => member.id === created.room.viewerId)?.ready === true);
    hostSocket.send(JSON.stringify({ type: "ready", commandId: randomUUID(), ready: true }));
    await hostReadySnapshot;

    const guestReadySnapshot = nextMessage(guestSocket, "guest readiness", (message) =>
      message.type === "snapshot" && message.snapshot.members.find((member) => member.id === guest.room.viewerId)?.ready === true);
    guestSocket.send(JSON.stringify({ type: "ready", commandId: randomUUID(), ready: true }));
    await guestReadySnapshot;

    const requestSeen = nextMessage(hostSocket, "remote request", (message) =>
      message.type === "snapshot" && message.snapshot.requestedBy === guest.room.viewerId);
    guestSocket.send(JSON.stringify({ type: "requestControl", commandId: randomUUID() }));
    await requestSeen;

    const offerSeen = nextMessage(guestSocket, "remote offer", (message) =>
      message.type === "snapshot" && message.snapshot.pendingOffer?.toId === guest.room.viewerId);
    hostSocket.send(JSON.stringify({
      type: "offerControl",
      commandId: randomUUID(),
      controllerEpoch: created.room.controllerEpoch,
      targetId: guest.room.viewerId,
    }));
    const offered = await offerSeen;
    assert.equal(offered.type, "snapshot");
    if (offered.type !== "snapshot" || !offered.snapshot.pendingOffer) throw new Error("Expected a current remote offer.");

    const transferSeen = nextMessage(hostSocket, "accepted handover", (message) =>
      message.type === "snapshot" && message.snapshot.controllerId === guest.room.viewerId);
    guestSocket.send(JSON.stringify({
      type: "acceptControl",
      commandId: randomUUID(),
      offerId: offered.snapshot.pendingOffer.id,
    }));
    const transferred = await transferSeen;
    assert.equal(transferred.type, "snapshot");
    if (transferred.type !== "snapshot") throw new Error("Expected a room snapshot after handover.");
    assert.equal(transferred.snapshot.playback.playing, false);

    const forbiddenId = randomUUID();
    const forbidden = nextMessage(guestSocket, "guest lock rejection", (message) => message.type === "error" && message.commandId === forbiddenId);
    guestSocket.send(JSON.stringify({ type: "lockRoom", commandId: forbiddenId, locked: true }));
    const forbiddenMessage = await forbidden;
    assert.equal(forbiddenMessage.type, "error");
    if (forbiddenMessage.type === "error") assert.equal(forbiddenMessage.code, "forbidden");

    const unauthorizedPlaybackId = randomUUID();
    const playbackError = nextMessage(hostSocket, "former controller playback rejection", (message) => message.type === "error" && message.commandId === unauthorizedPlaybackId);
    hostSocket.send(JSON.stringify({
      type: "play",
      commandId: unauthorizedPlaybackId,
      controllerEpoch: transferred.snapshot.controllerEpoch,
      position: 0,
    }));
    const playbackMessage = await playbackError;
    assert.equal(playbackMessage.type, "error");
    if (playbackMessage.type === "error") assert.equal(playbackMessage.code, "not_controller");

    const creatorReclaim = nextMessage(guestSocket, "creator remote reclaim", (message) =>
      message.type === "snapshot" && message.snapshot.controllerId === created.room.viewerId);
    hostSocket.send(JSON.stringify({ type: "reclaimControl", commandId: randomUUID() }));
    const reclaimed = await creatorReclaim;
    assert.equal(reclaimed.type, "snapshot");
    if (reclaimed.type !== "snapshot") throw new Error("Expected the creator's remote reclaim.");

    const lockId = randomUUID();
    const lockedSnapshot = nextMessage(guestSocket, "room lock broadcast", (message) => message.type === "snapshot" && message.snapshot.locked);
    hostSocket.send(JSON.stringify({ type: "lockRoom", commandId: lockId, locked: true }));
    await lockedSnapshot;

    const blockedJoin = await fetch(`${baseUrl}/api/rooms/join`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ displayName: "Late guest", invite: created.invite }),
    });
    assert.equal(blockedJoin.status, 403);

    const unlockedSnapshot = nextMessage(guestSocket, "room reopened", (message) => message.type === "snapshot" && !message.snapshot.locked);
    hostSocket.send(JSON.stringify({ type: "lockRoom", commandId: randomUUID(), locked: false }));
    await unlockedSnapshot;

    const rotateResponse = await fetch(`${baseUrl}/api/rooms/${created.room.id}/invite`, {
      method: "POST",
      headers: { Cookie: hostCookie },
    });
    assert.equal(rotateResponse.status, 200);
    const rotated = await json<{ invite: string }>(rotateResponse);
    assert.notEqual(rotated.invite, created.invite);

    const revokedInvite = await fetch(`${baseUrl}/api/rooms/join`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ displayName: "Old link", invite: created.invite }),
    });
    assert.equal(revokedInvite.status, 404);

    const guestInviteRotation = await fetch(`${baseUrl}/api/rooms/${created.room.id}/invite`, {
      method: "POST",
      headers: { Cookie: guestCookie },
    });
    assert.equal(guestInviteRotation.status, 403);

    const admitted = await fetch(`${baseUrl}/api/rooms/join`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ displayName: "Fresh guest", invite: rotated.invite }),
    });
    assert.equal(admitted.status, 200);
    const admittedRoom = await json<{ room: RoomSnapshot }>(admitted);
    assert.equal(admittedRoom.room.members.length, 3);
    const additionalGuests = [sessionCookie(admitted)];

    for (const displayName of ["Fourth", "Fifth", "Sixth"]) {
      const additionalGuest = await fetch(`${baseUrl}/api/rooms/join`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ displayName, invite: rotated.invite }),
      });
      assert.equal(additionalGuest.status, 200);
      additionalGuests.push(sessionCookie(additionalGuest));
    }

    const seventhGuest = await fetch(`${baseUrl}/api/rooms/join`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ displayName: "Too many", invite: rotated.invite }),
    });
    assert.equal(seventhGuest.status, 409);

    const additionalSockets: WebSocket[] = [];
    for (const [index, cookie] of additionalGuests.entries()) {
      const connection = await openSocket(socketUrl, cookie, `guest-${index + 3}`);
      sockets.push(connection.socket);
      additionalSockets.push(connection.socket);
      const initial = await connection.initialSnapshot;
      assert.equal(initial.type, "snapshot");
      if (initial.type === "snapshot") assert.equal(initial.snapshot.members.length, 6);
    }

    const clientSnapshots = sockets.map((socket, index) =>
      nextMessage(socket, `playback broadcast to participant ${index + 1}`, (message) =>
        message.type === "snapshot" && message.snapshot.playback.playing));
    hostSocket.send(JSON.stringify({
      type: "play",
      commandId: randomUUID(),
      controllerEpoch: reclaimed.type === "snapshot" ? reclaimed.snapshot.controllerEpoch : -1,
      position: 0,
    }));
    const playbackSnapshots = await Promise.all(clientSnapshots);
    assert.equal(playbackSnapshots.length, 6);
    assert.ok(additionalSockets.length === 4);

    const removedMemberSnapshot = nextMessage(guestSocket, "member removal and invite revocation", (message) =>
      message.type === "snapshot" &&
      message.snapshot.inviteRevoked &&
      !message.snapshot.members.some((member) => member.id === admittedRoom.room.viewerId));
    hostSocket.send(JSON.stringify({
      type: "removeMember",
      commandId: randomUUID(),
      memberId: admittedRoom.room.viewerId,
    }));
    await removedMemberSnapshot;

    const removedMemberRoom = await fetch(`${baseUrl}/api/rooms/${created.room.id}`, {
      headers: { Cookie: additionalGuests[0]! },
    });
    assert.equal(removedMemberRoom.status, 403);
    const revokedSharedInvite = await fetch(`${baseUrl}/api/rooms/join`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ displayName: "Removed", invite: rotated.invite }),
    });
    assert.equal(revokedSharedInvite.status, 404);

    const replacementInviteResponse = await fetch(`${baseUrl}/api/rooms/${created.room.id}/invite`, {
      method: "POST",
      headers: { Cookie: hostCookie },
    });
    assert.equal(replacementInviteResponse.status, 200);
    const replacementInvite = await json<{ invite: string }>(replacementInviteResponse);
    assert.notEqual(replacementInvite.invite, rotated.invite);
    const replacementJoin = await fetch(`${baseUrl}/api/rooms/join`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ displayName: "New guest", invite: replacementInvite.invite }),
    });
    assert.equal(replacementJoin.status, 200);

    const rejectedMirrorId = randomUUID();
    const rejectedMirror = nextMessage(
      hostSocket,
      "excluded mirror source rejection",
      (message) => message.type === "error" && message.commandId === rejectedMirrorId,
    );
    hostSocket.send(JSON.stringify({
      type: "setSource",
      commandId: rejectedMirrorId,
      controllerEpoch: reclaimed.snapshot.controllerEpoch,
      kind: "direct",
      url: "https://net11.cc/video.mp4",
    }));
    const rejectedMirrorMsg = await rejectedMirror;
    assert.equal(rejectedMirrorMsg.type, "error");
    if (rejectedMirrorMsg.type === "error") assert.equal(rejectedMirrorMsg.code, "invalid_source");

    const sourceSwitched = nextMessage(
      guestSocket,
      "prime companion source broadcast",
      (message) =>
        message.type === "snapshot" &&
        message.snapshot.source.kind === "prime" &&
        message.snapshot.title === "Prime Night",
    );
    hostSocket.send(JSON.stringify({
      type: "setSource",
      commandId: randomUUID(),
      controllerEpoch: reclaimed.snapshot.controllerEpoch,
      kind: "prime",
      title: "Prime Night",
      url: "https://www.primevideo.com/detail/0H3DDB4KBJFNDCKKLHNRLRLVKQ",
      durationMinutes: 115,
    }));
    const primeSnapshot = await sourceSwitched;
    assert.equal(primeSnapshot.type, "snapshot");
    if (primeSnapshot.type === "snapshot") {
      assert.equal(primeSnapshot.snapshot.source.syncMode, "companion");
      assert.equal(primeSnapshot.snapshot.playback.playing, false);
      assert.equal(primeSnapshot.snapshot.members.every((person) => !person.ready), true);
    }

    const expiredSessionMessage = nextMessage(hostSocket, "expired websocket session rejection", (message) =>
      message.type === "error" && message.code === "session_expired");
    const hostSocketClosed = once(hostSocket, "close");
    const realNow = Date.now;
    Date.now = () => realNow() + SESSION_TTL_MS + 1;
    try {
      hostSocket.send(JSON.stringify({ type: "ready", commandId: randomUUID(), ready: true }));
      await expiredSessionMessage;
      await hostSocketClosed;
    } finally {
      Date.now = realNow;
    }
  } finally {
    for (const socket of sockets) socket.close();
    server.close();
    await once(server, "close");
  }
});

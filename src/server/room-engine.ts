import { randomUUID } from "node:crypto";
import type { ChatMessage, ClientCommand, MemberView, RoomSnapshot } from "../shared/protocol.js";
import { resolveRoomSource, SourceValidationError, type RoomSource } from "../shared/source.js";

export interface RoomMember extends MemberView {
  sessionKey: string;
  commandIds: Set<string>;
}

export interface RoomState {
  id: string;
  title: string;
  source: RoomSource;
  sourceEpoch: number;
  lastActivityAt: number;
  ownerId: string;
  controllerId: string | null;
  controllerEpoch: number;
  revision: number;
  locked: boolean;
  inviteRevoked: boolean;
  createdAt: number;
  expiresAt: number;
  inviteDigest: string;
  inviteExpiresAt: number;
  playback: { position: number; playing: boolean; anchorServerTime: number };
  requestedBy: string | null;
  pendingOffer: { id: string; fromId: string; toId: string; expiresAt: number } | null;
  members: Map<string, RoomMember>;
  chat: ChatMessage[];
}

export class DomainError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "DomainError";
  }
}

export function currentPosition(room: RoomState, now: number): number {
  const raw = room.playback.playing
    ? room.playback.position + Math.max(0, now - room.playback.anchorServerTime) / 1000
    : room.playback.position;
  if (room.source.durationSeconds && room.source.durationSeconds > 0) {
    return Math.min(raw, room.source.durationSeconds);
  }
  return raw;
}

export function createSnapshot(room: RoomState, viewerId: string, now: number): RoomSnapshot {
  if (!room.members.has(viewerId)) throw new DomainError("not_a_member", "You are no longer in this room.");
  if (room.pendingOffer && room.pendingOffer.expiresAt <= now) room.pendingOffer = null;
  const position = currentPosition(room, now);
  return {
    id: room.id,
    title: room.title,
    source: room.source,
    sourceEpoch: room.sourceEpoch,
    ownerId: room.ownerId,
    viewerId,
    controllerId: room.controllerId,
    controllerEpoch: room.controllerEpoch,
    revision: room.revision,
    locked: room.locked,
    inviteRevoked: room.inviteRevoked,
    createdAt: room.createdAt,
    expiresAt: room.expiresAt,
    playback: {
      position,
      playing: room.playback.playing,
      anchorServerTime: now,
    },
    requestedBy: room.requestedBy,
    pendingOffer: room.pendingOffer,
    members: [...room.members.values()].map(({ id, name, connected, ready, joinedAt }) => ({
      id,
      name,
      connected,
      ready,
      joinedAt,
    })),
    chat: room.chat.slice(-60),
  };
}

export function assertOwner(room: RoomState, actorId: string): void {
  if (room.ownerId !== actorId) throw new DomainError("forbidden", "Only the room host can do that.");
}

export function applyCommand(
  room: RoomState,
  actorId: string,
  command: ClientCommand,
  now: number,
): { duplicate: boolean; revision: number; ended?: boolean; invite?: string } {
  const actor = room.members.get(actorId);
  if (!actor) throw new DomainError("not_a_member", "You are no longer in this room.");
  if (room.expiresAt <= now) throw new DomainError("room_expired", "This screening has ended.");

  if (actor.commandIds.has(command.commandId)) {
    return { duplicate: true, revision: room.revision };
  }
  actor.commandIds.add(command.commandId);
  if (actor.commandIds.size > 200) {
    const oldestCommand = actor.commandIds.values().next().value;
    if (oldestCommand) actor.commandIds.delete(oldestCommand);
  }

  const isController = room.controllerId === actorId;
  const requireControllerAuthority = (epoch: number) => {
    if (!isController) throw new DomainError("not_controller", "Ask the current host to pass you the remote.");
    if (room.controllerEpoch !== epoch) throw new DomainError("stale_control", "The remote changed hands. Try again.");
  };
  const requireController = (epoch: number) => {
    requireControllerAuthority(epoch);
    if (!actor.ready) throw new DomainError("not_ready", "Mark yourself ready before using the remote.");
  };
  const boundedPosition = (position: number) =>
    room.source.durationSeconds && room.source.durationSeconds > 0
      ? Math.min(position, room.source.durationSeconds)
      : position;

  switch (command.type) {
    case "ready":
      if (command.ready && command.sourceEpoch !== undefined && command.sourceEpoch !== room.sourceEpoch) {
        throw new DomainError("stale_source", "The screening source changed. Confirm readiness for the new source.");
      }
      actor.ready = command.ready;
      if (!actor.ready && room.pendingOffer?.toId === actorId) room.pendingOffer = null;
      break;
    case "play":
      requireController(command.controllerEpoch);
      room.playback = { position: boundedPosition(command.position), playing: true, anchorServerTime: now };
      break;
    case "pause":
      requireController(command.controllerEpoch);
      room.playback = { position: boundedPosition(command.position), playing: false, anchorServerTime: now };
      break;
    case "seek":
      requireController(command.controllerEpoch);
      room.playback = { ...room.playback, position: boundedPosition(command.position), anchorServerTime: now };
      break;
    case "setSource": {
      requireControllerAuthority(command.controllerEpoch);
      try {
        room.source = resolveRoomSource({
          kind: command.kind,
          ...(command.title ? { label: command.title } : {}),
          ...(command.url ? { url: command.url } : {}),
          ...(command.durationMinutes ? { durationMinutes: command.durationMinutes } : {}),
        });
      } catch (error) {
        if (error instanceof SourceValidationError) {
          throw new DomainError("invalid_source", error.message);
        }
        throw error;
      }
      if (command.title) {
        room.title = command.title;
      }
      room.sourceEpoch += 1;
      room.playback = { position: 0, playing: false, anchorServerTime: now };
      room.pendingOffer = null;
      for (const participant of room.members.values()) {
        participant.ready = false;
      }
      break;
    }
    case "requestControl":
      room.requestedBy = actorId;
      break;
    case "offerControl": {
      requireController(command.controllerEpoch);
      const target = room.members.get(command.targetId);
      if (!target || target.id === actorId) throw new DomainError("invalid_target", "Choose another member of this room.");
      if (!target.connected || !target.ready) throw new DomainError("not_ready", "That person needs to be connected and ready first.");
      room.pendingOffer = {
        id: randomUUID(),
        fromId: actorId,
        toId: target.id,
        expiresAt: now + 15_000,
      };
      room.requestedBy = null;
      break;
    }
    case "acceptControl": {
      const offer = room.pendingOffer;
      if (!offer || offer.id !== command.offerId || offer.toId !== actorId || offer.expiresAt <= now) {
        throw new DomainError("offer_expired", "That handover is no longer available.");
      }
      if (!actor.connected || !actor.ready || !room.members.get(offer.fromId)?.connected) {
        throw new DomainError("handover_unavailable", "The other person disconnected. Ask for the remote again.");
      }
      room.playback = { position: currentPosition(room, now), playing: false, anchorServerTime: now };
      room.controllerId = actorId;
      room.controllerEpoch += 1;
      room.pendingOffer = null;
      room.requestedBy = null;
      break;
    }
    case "cancelHandover":
      requireController(command.controllerEpoch);
      room.pendingOffer = null;
      break;
    case "reclaimControl":
      assertOwner(room, actorId);
      room.playback = { position: currentPosition(room, now), playing: false, anchorServerTime: now };
      room.controllerId = actorId;
      room.controllerEpoch += 1;
      room.pendingOffer = null;
      room.requestedBy = null;
      break;
    case "chat":
    case "reaction": {
      const message: ChatMessage = {
        id: command.commandId,
        memberId: actorId,
        name: actor.name,
        text: command.type === "chat" ? command.text : command.emoji,
        kind: command.type,
        sentAt: now,
      };
      room.chat.push(message);
      if (room.chat.length > 60) room.chat.splice(0, room.chat.length - 60);
      break;
    }
    case "removeMember": {
      assertOwner(room, actorId);
      if (command.memberId === room.ownerId) throw new DomainError("invalid_target", "The host cannot remove themselves.");
      if (!room.members.has(command.memberId)) throw new DomainError("not_found", "That person is no longer here.");
      room.members.delete(command.memberId);
      room.inviteRevoked = true;
      if (room.controllerId === command.memberId) {
        room.playback = { position: currentPosition(room, now), playing: false, anchorServerTime: now };
        room.controllerId = room.members.get(room.ownerId)?.connected ? room.ownerId : null;
        room.controllerEpoch += 1;
      }
      if (room.pendingOffer?.toId === command.memberId || room.pendingOffer?.fromId === command.memberId) room.pendingOffer = null;
      if (room.requestedBy === command.memberId) room.requestedBy = null;
      break;
    }
    case "lockRoom":
      assertOwner(room, actorId);
      room.locked = command.locked;
      break;
    case "endRoom":
      assertOwner(room, actorId);
      room.playback = { position: currentPosition(room, now), playing: false, anchorServerTime: now };
      room.revision += 1;
      return { duplicate: false, revision: room.revision, ended: true };
  }

  room.revision += 1;
  return { duplicate: false, revision: room.revision };
}

export function addMember(room: RoomState, id: string, name: string, sessionKey: string, now: number): RoomMember {
  const member: RoomMember = { id, name, sessionKey, connected: false, ready: false, joinedAt: now, commandIds: new Set() };
  room.members.set(id, member);
  room.revision += 1;
  return member;
}

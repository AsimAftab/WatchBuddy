import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { extname, join, normalize, resolve, sep } from "node:path";
import { TLSSocket } from "node:tls";
import { fileURLToPath } from "node:url";
import { WebSocket, WebSocketServer } from "ws";
import { z } from "zod";
import {
  clientCommandSchema,
  roomNameSchema,
  roomTitleSchema,
  type ServerMessage,
} from "../shared/protocol.js";
import { DEFAULT_ROOM_SOURCE } from "../shared/source.js";
import {
  addMember,
  applyCommand,
  assertOwner,
  createSnapshot,
  currentPosition,
  DomainError,
  type RoomState,
} from "./room-engine.js";
import { isSessionExpired, SESSION_TTL_MS } from "./session-policy.js";

const PORT = Number(process.env.PORT ?? 8787);
const HOST = process.env.HOST ?? (process.env.NODE_ENV === "production" ? "0.0.0.0" : "127.0.0.1");
const ROOM_LIFETIME_MS = 4 * 60 * 60 * 1000;
const INVITE_LIFETIME_MS = 2 * 60 * 60 * 1000;
const IDLE_ROOM_MS = 10 * 60 * 1000;
const CONTROLLER_GRACE_MS = 30_000;
const BODY_LIMIT = 8_192;
const DIST_DIR = resolve(process.cwd(), "dist");
const createRoomSchema = z.object({
  displayName: roomNameSchema,
  title: roomTitleSchema.optional().default("Tonight's screening"),
});
const joinRoomSchema = z.object({
  invite: z.string().min(1).max(200),
  displayName: roomNameSchema,
});

interface Session {
  key: string;
  createdAt: number;
}

interface Connection {
  roomId: string;
  memberId: string;
  sessionKey: string;
  rates: Map<string, number[]>;
}

const rooms = new Map<string, RoomState>();
const sessions = new Map<string, Session>();
const invites = new Map<string, { roomId: string; expiresAt: number }>();
const connections = new Map<WebSocket, Connection>();
const memberSockets = new Map<string, WebSocket>();
const httpRates = new Map<string, number[]>();
const controllerTimers = new Map<string, NodeJS.Timeout>();
const handoverTimers = new Map<string, NodeJS.Timeout>();
const socketServer = new WebSocketServer({ noServer: true, maxPayload: 4_096 });

class HttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

function digest(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function newInvite(): string {
  return randomBytes(24).toString("base64url");
}

function sessionCookie(req: IncomingMessage): string | undefined {
  const cookie = req.headers.cookie;
  if (!cookie) return undefined;
  return cookie.split(";").map((part) => part.trim()).find((part) => part.startsWith("wb_session="))?.slice("wb_session=".length);
}

function expireSession(key: string): void {
  sessions.delete(key);
  for (const [socket, connection] of connections) {
    if (connection.sessionKey !== key) continue;
    sendError(socket, new DomainError("session_expired", "Your session expired. Join this screening again to continue."));
    socket.close(1008, "Session expired");
  }
}

function findSessionByKey(key: string, now = Date.now()): Session | undefined {
  const session = sessions.get(key);
  if (!session) return undefined;
  if (isSessionExpired(session.createdAt, now)) {
    expireSession(key);
    return undefined;
  }
  return session;
}

function findSession(req: IncomingMessage): Session | undefined {
  const supplied = sessionCookie(req);
  if (!supplied) return undefined;
  return findSessionByKey(supplied);
}

function getSession(req: IncomingMessage, res: ServerResponse, create = false): Session | undefined {
  const existing = findSession(req);
  if (existing) return existing;
  if (!create) return undefined;
  const key = randomBytes(32).toString("base64url");
  const session: Session = { key, createdAt: Date.now() };
  sessions.set(key, session);
  const secure = req.socket instanceof TLSSocket || req.headers["x-forwarded-proto"] === "https";
  res.setHeader(
    "Set-Cookie",
    `wb_session=${key}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_TTL_MS / 1000}${secure ? "; Secure" : ""}`,
  );
  return session;
}

function clientIp(req: IncomingMessage): string {
  return req.socket.remoteAddress ?? "unknown";
}

function rateLimit(bucket: string, limit: number, windowMs: number, now = Date.now()): void {
  const existing = httpRates.get(bucket) ?? [];
  const current = existing.filter((time) => now - time < windowMs);
  if (current.length >= limit) throw new HttpError(429, "rate_limited", "Too many requests. Take a short break and try again.");
  current.push(now);
  httpRates.set(bucket, current);
}

function validateOrigin(req: IncomingMessage): void {
  const origin = req.headers.origin;
  if (!origin) return;
  const host = req.headers.host;
  try {
    const originUrl = new URL(origin);
    const hostUrl = new URL(`http://${host}`);
    const localDev =
      process.env.NODE_ENV !== "production" &&
      originUrl.hostname === hostUrl.hostname &&
      ["localhost", "127.0.0.1", "::1"].includes(originUrl.hostname);
    if (originUrl.host !== host && !localDev) {
      throw new HttpError(403, "origin_rejected", "This origin is not allowed.");
    }
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(403, "origin_rejected", "This origin is not allowed.");
  }
}

function sendJson(res: ServerResponse, status: number, value: unknown): void {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
  });
  res.end(JSON.stringify(value));
}

function reportInternalError(event: string, error: unknown): void {
  const errorType = error instanceof Error ? error.name : "UnknownError";
  process.stderr.write(`${JSON.stringify({ event, errorType })}\n`);
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    length += buffer.length;
    if (length > BODY_LIMIT) throw new HttpError(413, "body_too_large", "That request is too large.");
    chunks.push(buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "invalid_json", "Send a valid JSON request.");
  }
}

function requireSession(req: IncomingMessage): Session {
  const session = findSession(req);
  if (!session) throw new HttpError(401, "session_required", "Join this screening again to continue.");
  return session;
}

function roomFor(id: string): RoomState {
  const room = rooms.get(id);
  if (!room || room.expiresAt <= Date.now()) throw new HttpError(404, "room_not_found", "This screening has ended or the link is no longer valid.");
  return room;
}

function memberFor(room: RoomState, session: Session) {
  const member = [...room.members.values()].find((candidate) => candidate.sessionKey === session.key);
  if (!member) throw new HttpError(403, "not_a_member", "You are not in this screening. Ask the host for a fresh invite.");
  return member;
}

function snapshotMessage(room: RoomState, memberId: string, now = Date.now()): ServerMessage {
  return { type: "snapshot", snapshot: createSnapshot(room, memberId, now), serverTime: now };
}

function sendSocket(socket: WebSocket, message: ServerMessage): void {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
}

function sendError(socket: WebSocket, error: unknown, commandId?: string, room?: RoomState, memberId?: string): void {
  const domainError =
    error instanceof DomainError ? error : new DomainError("internal_error", "That action could not be completed.");
  if (!(error instanceof DomainError)) reportInternalError("websocket_command_failed", error);
  sendSocket(socket, {
    type: "error",
    ...(commandId ? { commandId } : {}),
    code: domainError.code,
    message: domainError.message,
    ...(room && memberId && room.members.has(memberId)
      ? { snapshot: createSnapshot(room, memberId, Date.now()) }
      : {}),
  });
}

function broadcast(room: RoomState): void {
  const now = Date.now();
  for (const member of room.members.values()) {
    const socket = memberSockets.get(`${room.id}:${member.id}`);
    if (socket) sendSocket(socket, snapshotMessage(room, member.id, now));
  }
}

function destroyRoom(room: RoomState): void {
  rooms.delete(room.id);
  invites.delete(room.inviteDigest);
  const timer = controllerTimers.get(room.id);
  if (timer) clearTimeout(timer);
  controllerTimers.delete(room.id);
  const handoverTimer = handoverTimers.get(room.id);
  if (handoverTimer) clearTimeout(handoverTimer);
  handoverTimers.delete(room.id);
  for (const member of room.members.values()) {
    const key = `${room.id}:${member.id}`;
    const socket = memberSockets.get(key);
    if (socket) {
      sendSocket(socket, { type: "error", code: "room_ended", message: "The host ended this screening." });
      socket.close(1000, "Room ended");
      memberSockets.delete(key);
    }
  }
}

function scheduleHandoverExpiry(room: RoomState): void {
  const previous = handoverTimers.get(room.id);
  if (previous) clearTimeout(previous);
  handoverTimers.delete(room.id);
  const offer = room.pendingOffer;
  if (!offer) return;
  const timer = setTimeout(() => {
    const active = rooms.get(room.id);
    if (!active || active.pendingOffer?.id !== offer.id) {
      handoverTimers.delete(room.id);
      return;
    }
    if (offer.expiresAt > Date.now()) {
      scheduleHandoverExpiry(active);
      return;
    }
    active.pendingOffer = null;
    active.revision += 1;
    active.lastActivityAt = Date.now();
    broadcast(active);
    handoverTimers.delete(room.id);
  }, Math.max(0, offer.expiresAt - Date.now()));
  timer.unref();
  handoverTimers.set(room.id, timer);
}

function makeRoom(id: string, title: string, ownerId: string, sessionKey: string, invite: string, now: number): RoomState {
  const room: RoomState = {
    id,
    title,
    source: { ...DEFAULT_ROOM_SOURCE },
    sourceEpoch: 0,
    ownerId,
    controllerId: ownerId,
    controllerEpoch: 0,
    revision: 0,
    locked: false,
    inviteRevoked: false,
    createdAt: now,
    expiresAt: now + ROOM_LIFETIME_MS,
    inviteDigest: digest(invite),
    inviteExpiresAt: now + INVITE_LIFETIME_MS,
    playback: { position: 0, playing: false, anchorServerTime: now },
    requestedBy: null,
    pendingOffer: null,
    members: new Map(),
    chat: [],
    lastActivityAt: now,
  };
  addMember(room, ownerId, title, sessionKey, now);
  invites.set(room.inviteDigest, { roomId: id, expiresAt: room.inviteExpiresAt });
  return room;
}

function issueInvite(room: RoomState): string {
  invites.delete(room.inviteDigest);
  const invite = newInvite();
  room.inviteDigest = digest(invite);
  room.inviteExpiresAt = Date.now() + INVITE_LIFETIME_MS;
  room.inviteRevoked = false;
  invites.set(room.inviteDigest, { roomId: room.id, expiresAt: room.inviteExpiresAt });
  room.revision += 1;
  return invite;
}

function memberRateLimit(connection: Connection, key: string, limit: number, windowMs: number): void {
  const now = Date.now();
  const active = (connection.rates.get(key) ?? []).filter((time) => now - time < windowMs);
  if (active.length >= limit) throw new DomainError("rate_limited", "Slow down a little and try again.");
  active.push(now);
  connection.rates.set(key, active);
}

function scheduleControllerRecovery(room: RoomState, memberId: string): void {
  const existing = controllerTimers.get(room.id);
  if (existing) clearTimeout(existing);
  const timer = setTimeout(() => {
    const current = rooms.get(room.id);
    if (!current || current.controllerId !== memberId || current.members.get(memberId)?.connected) return;
    current.playback = { position: currentPosition(current, Date.now()), playing: false, anchorServerTime: Date.now() };
    const owner = current.members.get(current.ownerId);
    current.controllerId = owner?.connected ? owner.id : null;
    current.controllerEpoch += 1;
    current.pendingOffer = null;
    current.revision += 1;
    current.lastActivityAt = Date.now();
    broadcast(current);
  }, CONTROLLER_GRACE_MS);
  timer.unref();
  controllerTimers.set(room.id, timer);
}

function handleSocketMessage(socket: WebSocket, connection: Connection, payload: Buffer): void {
  if (!findSessionByKey(connection.sessionKey)) {
    socket.close(1008, "Session expired");
    return;
  }

  let message: unknown;
  try {
    message = JSON.parse(payload.toString("utf8"));
  } catch {
    sendError(socket, new DomainError("invalid_json", "That message was not valid JSON."));
    return;
  }

  if (
    typeof message === "object" &&
    message !== null &&
    "type" in message &&
    message.type === "ping" &&
    "clientTime" in message &&
    typeof message.clientTime === "number" &&
    Number.isFinite(message.clientTime)
  ) {
    sendSocket(socket, { type: "pong", clientTime: message.clientTime, serverTime: Date.now() });
    return;
  }

  const parsed = clientCommandSchema.safeParse(message);
  if (!parsed.success) {
    sendError(socket, new DomainError("invalid_command", "That action was not understood."));
    return;
  }

  const command = parsed.data;
  const room = rooms.get(connection.roomId);
  if (!room) {
    sendError(socket, new DomainError("room_ended", "This screening has ended."), command.commandId);
    return;
  }
  try {
    memberRateLimit(connection, "all", 60, 10_000);
    if (command.type === "chat") memberRateLimit(connection, "chat", 10, 60_000);
    if (command.type === "reaction") memberRateLimit(connection, "reaction", 6, 60_000);
    if (command.type === "requestControl") memberRateLimit(connection, "request", 3, 60_000);
    if (command.type === "play" || command.type === "pause" || command.type === "seek") {
      memberRateLimit(connection, "playback", 30, 60_000);
    }
    if (command.type === "setSource") memberRateLimit(connection, "source", 10, 60_000);

    const result = applyCommand(room, connection.memberId, command, Date.now());
    if (command.type === "removeMember") invites.delete(room.inviteDigest);
    scheduleHandoverExpiry(room);
    if (command.type === "endRoom") {
      broadcast(room);
      destroyRoom(room);
      sendSocket(socket, { type: "ack", commandId: command.commandId, revision: result.revision });
      return;
    }
    room.lastActivityAt = Date.now();
    sendSocket(socket, { type: "ack", commandId: command.commandId, revision: result.revision });
    if (!result.duplicate) broadcast(room);
    if (command.type === "removeMember") {
      const removedSocket = memberSockets.get(`${room.id}:${command.memberId}`);
      if (removedSocket) {
        sendSocket(removedSocket, {
          type: "error",
          code: "removed",
          message: "The host removed you from this screening.",
        });
        removedSocket.close(1008, "Removed from room");
      }
    }
  } catch (error) {
    if (error instanceof DomainError && error.code === "room_expired") destroyRoom(room);
    sendError(socket, error, command.commandId, room, connection.memberId);
  }
}

async function route(
  req: IncomingMessage,
  res: ServerResponse,
  config: { roomCapacity: number; maxRooms: number },
): Promise<void> {
  validateOrigin(req);
  const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
  const now = Date.now();

  if (req.method === "GET" && url.pathname === "/api/health") {
    sendJson(res, 200, { ok: true, service: "watchbuddy-local" });
    return;
  }

  if (req.method === "GET" && url.pathname === "/api/config") {
    sendJson(res, 200, { roomCapacity: config.roomCapacity });
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/rooms") {
    rateLimit(`create:${clientIp(req)}`, 5, 60 * 60_000);
    if (rooms.size >= config.maxRooms) throw new HttpError(503, "capacity", "The screening server is full. Try again later.");
    const parsedBody = createRoomSchema.safeParse(await readJson(req));
    if (!parsedBody.success) throw new HttpError(400, "invalid_input", "Use a name with up to 24 letters, numbers, spaces, apostrophes, or hyphens.");
    const { displayName, title } = parsedBody.data;
    const session = getSession(req, res, true)!;
    rateLimit(`create-session:${session.key}`, 3, 60 * 60_000);
    const id = randomBytes(5).toString("hex").toUpperCase();
    const ownerId = randomUUID();
    const invite = newInvite();
    const room = makeRoom(id, title, ownerId, session.key, invite, now);
    room.members.get(ownerId)!.name = displayName;
    rooms.set(id, room);
    room.lastActivityAt = now;
    sendJson(res, 201, { room: createSnapshot(room, ownerId, now), invite });
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/rooms/join") {
    rateLimit(`join:${clientIp(req)}`, 30, 60_000);
    const parsedBody = joinRoomSchema.safeParse(await readJson(req));
    if (!parsedBody.success) {
      throw new HttpError(400, "invalid_input", "Enter your name and a valid invite link.");
    }
    const { invite: inviteValue, displayName } = parsedBody.data;
    const inviteDigest = digest(inviteValue);
    const inviteRecord = invites.get(inviteDigest);
    const room = inviteRecord && inviteRecord.expiresAt > now ? rooms.get(inviteRecord.roomId) : undefined;
    if (!room || room.expiresAt <= now) throw new HttpError(404, "invite_invalid", "This invite expired or was replaced. Ask the host for a new one.");
    const session = getSession(req, res, true)!;
    let member = [...room.members.values()].find((candidate) => candidate.sessionKey === session.key);
    if (!member) {
      if (room.locked) throw new HttpError(403, "room_locked", "The host has closed this screening to new guests.");
      if (room.members.size >= config.roomCapacity) throw new HttpError(409, "room_full", `This screening is full (${config.roomCapacity} people).`);
      member = addMember(room, randomUUID(), displayName, session.key, now);
    } else {
      member.name = displayName;
    }
    room.lastActivityAt = now;
    sendJson(res, 200, { room: createSnapshot(room, member.id, now) });
    return;
  }

  const roomMatch = /^\/api\/rooms\/([A-F0-9]{10})$/.exec(url.pathname);
  if (req.method === "GET" && roomMatch) {
    const room = roomFor(roomMatch[1]!);
    const session = requireSession(req);
    const member = memberFor(room, session);
    sendJson(res, 200, { room: createSnapshot(room, member.id, now) });
    return;
  }

  const inviteMatch = /^\/api\/rooms\/([A-F0-9]{10})\/invite$/.exec(url.pathname);
  if (req.method === "POST" && inviteMatch) {
    const room = roomFor(inviteMatch[1]!);
    const session = requireSession(req);
    const member = memberFor(room, session);
    try {
      assertOwner(room, member.id);
    } catch (error) {
      throw new HttpError(403, "forbidden", error instanceof DomainError ? error.message : "Only the room host can do that.");
    }
    const invite = issueInvite(room);
    room.lastActivityAt = now;
    broadcast(room);
    sendJson(res, 200, { invite, expiresAt: room.inviteExpiresAt });
    return;
  }

  throw new HttpError(404, "not_found", "That page was not found.");
}

function serveStatic(req: IncomingMessage, res: ServerResponse): void {
  if (!existsSync(DIST_DIR)) {
    sendJson(res, 404, { error: "not_found", message: "Build the web app with npm run build first." });
    return;
  }
  let pathname: string;
  try {
    pathname = decodeURIComponent(new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`).pathname);
  } catch {
    sendJson(res, 400, { error: "invalid_path", message: "That path is not valid." });
    return;
  }
  const candidatePath = pathname === "/" ? "index.html" : normalize(pathname.replace(/^[/\\]+/, ""));
  const filePath = resolve(DIST_DIR, candidatePath);
  if (!filePath.startsWith(`${DIST_DIR}${sep}`) && filePath !== join(DIST_DIR, "index.html")) {
    sendJson(res, 400, { error: "invalid_path", message: "That path is not available." });
    return;
  }
  const path = existsSync(filePath) && statSync(filePath).isFile() ? filePath : join(DIST_DIR, "index.html");
  const types: Record<string, string> = {
    ".css": "text/css; charset=utf-8",
    ".html": "text/html; charset=utf-8",
    ".ico": "image/x-icon",
    ".js": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".txt": "text/plain; charset=utf-8",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
  };
  res.writeHead(200, {
    "Content-Type": types[extname(path)] ?? "application/octet-stream",
    "Cache-Control": path.endsWith("index.html") ? "no-cache" : "public, max-age=31536000, immutable",
    "Content-Security-Policy":
      "default-src 'self'; connect-src 'self' ws: wss:; media-src 'self' https: blob:; img-src 'self' data:; style-src 'self'; script-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
  });
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  createReadStream(path).on("error", (error) => {
    reportInternalError("static_asset_read_failed", error);
    if (!res.headersSent) sendJson(res, 500, { error: "asset_unavailable", message: "This page could not be loaded." });
    else res.destroy();
  }).pipe(res);
}

export function createAppServer(): Server {
  const previewMode = process.env.WATCHBUDDY_PREVIEW === "1";
  const config = { roomCapacity: previewMode ? 5 : 6, maxRooms: previewMode ? 1 : 25 };
  const server = createServer((req, res) => {
    if (req.url?.startsWith("/api/")) {
      void route(req, res, config).catch((error: unknown) => {
        if (error instanceof HttpError) {
          sendJson(res, error.status, { error: error.code, message: error.message });
          return;
        }
        reportInternalError("http_request_failed", error);
        sendJson(res, 500, { error: "internal_error", message: "Something went wrong. Please try again." });
      });
      return;
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      sendJson(res, 405, { error: "method_not_allowed", message: "That method is not allowed." });
      return;
    }
    serveStatic(req, res);
  });

  server.on("upgrade", (req, socket, head) => {
    try {
      validateOrigin(req);
      const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
      const roomId = url.searchParams.get("room") ?? "";
      if (url.pathname !== "/socket" || !/^[A-F0-9]{10}$/.test(roomId)) throw new HttpError(400, "invalid_socket", "This room connection is not valid.");
      const room = roomFor(roomId);
      const session = findSession(req);
      if (!session) throw new HttpError(401, "session_required", "Join the screening before connecting.");
      const member = memberFor(room, session);
      socketServer.handleUpgrade(req, socket, head, (webSocket) => {
        const connection: Connection = {
          roomId,
          memberId: member.id,
          sessionKey: session.key,
          rates: new Map(),
        };
        const memberKey = `${room.id}:${member.id}`;
        const previous = memberSockets.get(memberKey);
        if (previous && previous !== webSocket) {
          previous.close(4001, "Reconnected in another tab");
          if (member.ready) {
            member.ready = false;
            if (room.pendingOffer?.toId === member.id || room.pendingOffer?.fromId === member.id) {
              room.pendingOffer = null;
            }
            if (room.controllerId === member.id && room.playback.playing) {
              const switchedAt = Date.now();
              room.playback = {
                position: currentPosition(room, switchedAt),
                playing: false,
                anchorServerTime: switchedAt,
              };
            }
            room.revision += 1;
          }
        }
        memberSockets.set(memberKey, webSocket);
        connections.set(webSocket, connection);
        member.connected = true;
        room.lastActivityAt = Date.now();
        const recovery = controllerTimers.get(room.id);
        if (recovery && room.controllerId === member.id) {
          clearTimeout(recovery);
          controllerTimers.delete(room.id);
        }
        webSocket.on("message", (payload) => {
          const data = Array.isArray(payload)
            ? Buffer.concat(payload)
            : Buffer.isBuffer(payload)
              ? payload
              : Buffer.from(new Uint8Array(payload));
          handleSocketMessage(webSocket, connection, data);
        });
        webSocket.on("error", (error) => reportInternalError("websocket_transport_failed", error));
        webSocket.on("close", () => {
          connections.delete(webSocket);
          if (memberSockets.get(memberKey) !== webSocket) return;
          memberSockets.delete(memberKey);
          const current = rooms.get(room.id);
          const activeMember = current?.members.get(member.id);
          if (!current || !activeMember) return;
          activeMember.connected = false;
          activeMember.ready = false;
          current.lastActivityAt = Date.now();
          if (current.pendingOffer?.toId === member.id || current.pendingOffer?.fromId === member.id) current.pendingOffer = null;
          if (current.requestedBy === member.id) current.requestedBy = null;
          if (current.controllerId === member.id) {
            current.playback = {
              position: currentPosition(current, Date.now()),
              playing: false,
              anchorServerTime: Date.now(),
            };
            scheduleControllerRecovery(current, member.id);
          }
          broadcast(current);
        });
        sendSocket(webSocket, snapshotMessage(room, member.id));
        broadcast(room);
      });
    } catch (error) {
      const code = error instanceof HttpError ? error.status : 403;
      socket.write(`HTTP/1.1 ${code} Rejected\r\nConnection: close\r\n\r\n`);
      socket.destroy();
    }
  });

  return server;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const server = createAppServer();
  const cleanup = setInterval(() => {
    const now = Date.now();
    for (const [id, room] of rooms) {
      if (room.expiresAt <= now || (room.members.size > 0 && ![...room.members.values()].some((member) => member.connected) && now - room.lastActivityAt >= IDLE_ROOM_MS)) {
        destroyRoom(room);
      }
    }
    for (const [key, timestamps] of httpRates) {
      const active = timestamps.filter((time) => now - time < 60 * 60_000);
      if (active.length) httpRates.set(key, active);
      else httpRates.delete(key);
    }
    for (const [key, session] of sessions) {
      if (isSessionExpired(session.createdAt, now)) expireSession(key);
    }
  }, 60_000);
  cleanup.unref();
  server.listen(PORT, HOST, () => {
    process.stdout.write(`WatchBuddy listening on ${HOST}:${PORT}\n`);
  });
  const shutdown = () => {
    clearInterval(cleanup);
    for (const room of rooms.values()) destroyRoom(room);
    socketServer.close();
    server.close(() => process.exit(0));
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

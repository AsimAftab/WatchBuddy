import { z } from "zod";
import { SCREENING_TITLE_REGEX, type RoomSource } from "./source.js";

const commandId = z.string().uuid();
const controllerEpoch = z.number().int().nonnegative();

export const roomNameSchema = z.string().trim().min(1).max(24).regex(/^[\p{L}\p{N} _'-]+$/u);
export const roomTitleSchema = z.string().trim().min(1).max(60).regex(SCREENING_TITLE_REGEX);

export const clientCommandSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("ready"),
    commandId,
    ready: z.boolean(),
    sourceEpoch: z.number().int().nonnegative().optional(),
  }),
  z.object({ type: z.literal("play"), commandId, controllerEpoch, position: z.number().finite().min(0).max(86_400) }),
  z.object({ type: z.literal("pause"), commandId, controllerEpoch, position: z.number().finite().min(0).max(86_400) }),
  z.object({ type: z.literal("seek"), commandId, controllerEpoch, position: z.number().finite().min(0).max(86_400) }),
  z.object({
    type: z.literal("setSource"),
    commandId,
    controllerEpoch,
    kind: z.enum(["sample", "direct", "file", "netflix", "prime"]),
    title: roomTitleSchema.optional(),
    url: z.string().trim().max(500).optional(),
    durationMinutes: z.number().int().min(1).max(600).optional(),
  }),
  z.object({ type: z.literal("requestControl"), commandId }),
  z.object({ type: z.literal("offerControl"), commandId, controllerEpoch, targetId: z.string().min(1).max(80) }),
  z.object({ type: z.literal("acceptControl"), commandId, offerId: z.string().uuid() }),
  z.object({ type: z.literal("cancelHandover"), commandId, controllerEpoch }),
  z.object({ type: z.literal("reclaimControl"), commandId }),
  z.object({ type: z.literal("chat"), commandId, text: z.string().trim().min(1).max(500) }),
  z.object({ type: z.literal("reaction"), commandId, emoji: z.enum(["👏", "🍿", "❤️", "😂"]) }),
  z.object({ type: z.literal("removeMember"), commandId, memberId: z.string().min(1).max(80) }),
  z.object({ type: z.literal("lockRoom"), commandId, locked: z.boolean() }),
  z.object({ type: z.literal("endRoom"), commandId }),
]);

export type ClientCommand = z.infer<typeof clientCommandSchema>;

export interface MemberView {
  id: string;
  name: string;
  connected: boolean;
  ready: boolean;
  joinedAt: number;
}

export interface ChatMessage {
  id: string;
  memberId: string;
  name: string;
  text: string;
  kind: "chat" | "reaction";
  sentAt: number;
}

export interface RoomSnapshot {
  id: string;
  title: string;
  source: RoomSource;
  sourceEpoch: number;
  ownerId: string;
  viewerId: string;
  controllerId: string | null;
  controllerEpoch: number;
  revision: number;
  locked: boolean;
  inviteRevoked: boolean;
  createdAt: number;
  expiresAt: number;
  playback: {
    position: number;
    playing: boolean;
    anchorServerTime: number;
  };
  requestedBy: string | null;
  pendingOffer: {
    id: string;
    fromId: string;
    toId: string;
    expiresAt: number;
  } | null;
  members: MemberView[];
  chat: ChatMessage[];
}

export type ServerMessage =
  | { type: "snapshot"; snapshot: RoomSnapshot; serverTime: number }
  | { type: "ack"; commandId: string; revision: number; invite?: string }
  | { type: "error"; commandId?: string; code: string; message: string; snapshot?: RoomSnapshot }
  | { type: "pong"; clientTime: number; serverTime: number };

export function sanitizeDisplayName(value: unknown): string {
  const parsed = roomNameSchema.safeParse(value);
  return parsed.success ? parsed.data : "";
}

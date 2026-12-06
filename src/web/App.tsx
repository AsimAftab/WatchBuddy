import {
  ArrowDownLeft,
  ArrowRight,
  Check,
  CircleHelp,
  Crown,
  DoorOpen,
  ExternalLink,
  Film,
  FolderOpen,
  Headphones,
  Link2,
  LockKeyhole,
  LockOpen,
  MessageCircle,
  MoreHorizontal,
  Pause,
  Play,
  Radio,
  RotateCcw,
  RotateCw,
  Send,
  Settings2,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Tv,
  UserPlus,
  Users,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import type { ChatMessage, ClientCommand, RoomSnapshot, ServerMessage } from "../shared/protocol.js";
import { parseScreeningTitle, resolveRoomSource, safeExternalHref, SAMPLE_VIDEO_URL, SourceValidationError, type SourceKind } from "../shared/source.js";
import { correctionFor, targetPosition } from "../shared/sync.js";

const NAME_KEY = "watchbuddy:display-name";

type CommandInput = ClientCommand extends infer Command
  ? Command extends { commandId: string }
    ? Omit<Command, "commandId">
    : never
  : never;

class RequestError extends Error {
  constructor(
    message: string,
    public readonly code: string,
  ) {
    super(message);
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
    credentials: "same-origin",
  });
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new RequestError("The server returned an unreadable response. Please try again.", "invalid_response");
  }
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    throw new RequestError("The server returned an unreadable response. Please try again.", "invalid_response");
  }
  const body = payload as Record<string, unknown>;
  if (!response.ok) {
    throw new RequestError(
      typeof body.message === "string" ? body.message : "Something went wrong. Please try again.",
      typeof body.error === "string" ? body.error : "request_failed",
    );
  }
  return body as T;
}

function displayName(): string {
  return localStorage.getItem(NAME_KEY) ?? "";
}

function saveName(name: string): void {
  localStorage.setItem(NAME_KEY, name);
}

function initials(name: string): string {
  return name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase() ?? "").join("");
}

function inviteUrl(invite: string): string {
  return `${window.location.origin}/#invite=${encodeURIComponent(invite)}`;
}

function inviteToken(input: string): string {
  const value = input.trim();
  if (!value.includes("#") && !value.includes("?")) return value;
  try {
    const parsed = new URL(value, window.location.origin);
    return new URLSearchParams(parsed.hash.slice(1)).get("invite")
      ?? parsed.searchParams.get("invite")
      ?? value;
  } catch {
    return value;
  }
}

function formatTime(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds || 0));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const remainder = safe % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`;
  }
  return `${minutes}:${String(remainder).padStart(2, "0")}`;
}

function sourceHostname(url?: string): string {
  if (!url) return "";
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

export default function App() {
  const [name, setName] = useState(displayName);
  const [page, setPage] = useState<"home" | "party">(
    /^\/watch\/[A-F0-9]{10}$/.test(window.location.pathname) ? "party" : "home",
  );
  const [room, setRoom] = useState<RoomSnapshot | null>(null);
  const [inviteInput, setInviteInput] = useState(() => {
    const value = new URLSearchParams(window.location.hash.slice(1)).get("invite");
    return value ?? "";
  });
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [connected, setConnected] = useState(false);
  const [roomCapacity, setRoomCapacity] = useState<number | null>(null);
  const socketRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    let active = true;
    request<{ roomCapacity: unknown }>("/api/config")
      .then(({ roomCapacity: capacity }) => {
        if (typeof capacity !== "number" || !Number.isInteger(capacity) || capacity < 2 || capacity > 6) {
          throw new Error("The screening settings are invalid. Please try again later.");
        }
        if (active) setRoomCapacity(capacity);
      })
      .catch((error: unknown) => {
        if (active) setNotice(error instanceof Error ? error.message : "The screening settings could not be loaded.");
      });
    return () => {
      active = false;
    };
  }, []);

  const goHome = useCallback((message = "") => {
    window.history.pushState({}, "", "/");
    setPage("home");
    setRoom(null);
    setNotice(message);
  }, []);

  const enterRoom = useCallback((snapshot: RoomSnapshot) => {
    window.history.pushState({}, "", `/watch/${snapshot.id}`);
    setRoom(snapshot);
    setPage("party");
    setNotice("");
  }, []);

  const createRoom = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setNotice("");
    try {
      saveName(name.trim());
      const result = await request<{ room: RoomSnapshot }>("/api/rooms", {
        method: "POST",
        body: JSON.stringify({ displayName: name, title: "Tonight's screening" }),
      });
      enterRoom(result.room);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "The room could not be opened.");
    } finally {
      setBusy(false);
    }
  };

  const joinRoom = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setNotice("");
    const invite = inviteToken(inviteInput || new URLSearchParams(window.location.hash.slice(1)).get("invite") || "");
    try {
      saveName(name.trim());
      const result = await request<{ room: RoomSnapshot }>("/api/rooms/join", {
        method: "POST",
        body: JSON.stringify({ displayName: name, invite }),
      });
      window.history.replaceState({}, "", `/watch/${result.room.id}`);
      setRoom(result.room);
      setPage("party");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "That invite could not be used.");
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (page !== "party" || room) return;
    const match = /^\/watch\/([A-F0-9]{10})$/.exec(window.location.pathname);
    if (!match) {
      goHome();
      return;
    }
    let active = true;
    request<{ room: RoomSnapshot }>(`/api/rooms/${match[1]}`)
      .then(({ room: snapshot }) => {
        if (active) setRoom(snapshot);
      })
      .catch((error: unknown) => {
        if (active) goHome(error instanceof Error ? error.message : "This screening is no longer available.");
      });
    return () => {
      active = false;
    };
  }, [goHome, page, room]);

  useEffect(() => {
    if (!room) {
      socketRef.current?.close();
      socketRef.current = null;
      setConnected(false);
      return;
    }
    let stopped = false;
    let retries = 0;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let pingTimer: ReturnType<typeof setInterval> | undefined;
    const connect = () => {
      if (stopped) return;
      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      const socket = new WebSocket(`${protocol}//${window.location.host}/socket?room=${room.id}`);
      socketRef.current = socket;
      socket.onopen = () => {
        retries = 0;
        setConnected(true);
        const ping = () => {
          if (socket.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify({ type: "ping", clientTime: Date.now() }));
          }
        };
        ping();
        pingTimer = setInterval(() => {
          ping();
        }, 15_000);
      };
      socket.onmessage = (event) => {
        let message: ServerMessage;
        try {
          message = JSON.parse(String(event.data)) as ServerMessage;
        } catch {
          setNotice("The room sent a message we could not read. Reconnecting may help.");
          return;
        }
        if (message.type === "snapshot") {
          setRoom((current) => (!current || message.snapshot.revision >= current.revision ? message.snapshot : current));
        } else if (message.type === "error") {
          if (message.snapshot) {
            setRoom((current) => (!current || message.snapshot!.revision >= current.revision ? message.snapshot! : current));
          }
          setNotice(message.message);
          if (message.code === "removed" || message.code === "room_ended") goHome(message.message);
        } else if (message.type === "pong") {
          clockOffsetRef.current = message.serverTime - (message.clientTime + Date.now()) / 2;
        }
      };
      socket.onclose = () => {
        if (pingTimer) clearInterval(pingTimer);
        if (stopped) return;
        setConnected(false);
        if (retries === 0) setNotice("The room connection dropped. Reconnecting now; a server restart ends local screenings.");
        retries += 1;
        retryTimer = setTimeout(connect, Math.min(1_000 * 2 ** (retries - 1), 8_000));
      };
      socket.onerror = () => {
        socket.close();
        void request<{ room: RoomSnapshot }>(`/api/rooms/${room.id}`).catch((error: unknown) => {
          if (error instanceof RequestError && ["room_not_found", "not_a_member"].includes(error.code)) {
            goHome(error.message);
          }
        });
      };
    };
    connect();
    return () => {
      stopped = true;
      if (retryTimer) clearTimeout(retryTimer);
      if (pingTimer) clearInterval(pingTimer);
      socketRef.current?.close();
      socketRef.current = null;
    };
  }, [goHome, room?.id]);

  const send = useCallback((input: CommandInput): boolean => {
    const socket = socketRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      setNotice("Reconnecting to the room. Your action was not sent.");
      return false;
    }
    socket.send(JSON.stringify({ ...input, commandId: crypto.randomUUID() }));
    return true;
  }, []);

  if (page === "party" && room && roomCapacity !== null) {
    return (
      <Party
        room={room}
        roomCapacity={roomCapacity}
        connected={connected}
        notice={notice}
        send={send}
        onNotice={setNotice}
        onExit={() => goHome()}
      />
    );
  }

  return (
    <Landing
      name={name}
      setName={setName}
      invite={inviteInput}
      setInvite={setInviteInput}
      onCreate={createRoom}
      onJoin={joinRoom}
      busy={busy}
      notice={notice}
      roomCapacity={roomCapacity}
    />
  );
}

const clockOffsetRef = { current: 0 };

function Landing({
  name,
  setName,
  invite,
  setInvite,
  onCreate,
  onJoin,
  busy,
  notice,
  roomCapacity,
}: {
  name: string;
  setName: (name: string) => void;
  invite: string;
  setInvite: (invite: string) => void;
  onCreate: (event: FormEvent<HTMLFormElement>) => void;
  onJoin: (event: FormEvent<HTMLFormElement>) => void;
  busy: boolean;
  notice: string;
  roomCapacity: number | null;
}) {
  return (
    <main className="landing">
      <header className="landing-nav">
        <a className="brand" href="/" aria-label="WatchBuddy home">
          <span className="brand-mark"><Film size={19} strokeWidth={1.8} /></span>
          <span>watchbuddy<span className="brand-period">.</span></span>
        </a>
        <div className="nav-note"><span className="live-dot" /> MADE FOR YOUR LITTLE CROWD</div>
        <a className="nav-link" href="#how-it-works">How it works <ArrowDownLeft size={15} /></a>
      </header>

      <section className="landing-hero">
        <div className="hero-copy">
          <div className="eyebrow"><span className="eyebrow-rule" /> YOUR SOFA, FROM ANYWHERE</div>
          <h1>A good film.<br /><em>Better</em> company.</h1>
          <p className="hero-description">
            Pick something you can all watch. We’ll keep the play button together — and pass the remote when you’re ready.
          </p>
          <div className="hero-proof">
            <span className="proof-icon"><ShieldCheck size={17} /></span>
            <span>Your video stays with you. We only sync the remote.</span>
          </div>
        </div>

        <div className="screening-card" aria-label="A preview of a private watch party">
          <div className="card-overline"><span>THE LITTLE SCREENING ROOM</span><span>NO. 001</span></div>
          <div className="card-art">
            <div className="art-halo" />
            <div className="art-frame">
              <span className="art-caption">A SMALL<br />ESCAPE</span>
              <span className="art-sun" />
              <span className="art-hill art-hill-back" />
              <span className="art-hill art-hill-front" />
              <span className="art-grain" />
            </div>
            <div className="art-side-note"><span>TONIGHT</span><span>IS BETTER<br />TOGETHER</span></div>
          </div>
          <div className="card-foot">
            <div><span className="card-label">YOUR OWN PRIVATE ROOM</span><strong>Popcorn is optional.</strong></div>
            <div className="ticket-stamp"><Users size={15} /><span>{roomCapacity === null ? "LOADING" : `UP TO ${roomCapacity}`}</span></div>
          </div>
        </div>
      </section>

      <section className="entry-section" aria-label="Start or join a screening">
        <div className="entry-intro">
          <span className="section-index">01 / GET TOGETHER</span>
          <h2>Every great night<br />starts somewhere.</h2>
        </div>
        <div className="entry-forms">
          <form className="create-form" onSubmit={onCreate}>
            <label htmlFor="display-name">FIRST, WHAT SHOULD WE CALL YOU?</label>
            <div className="form-line">
              <input
                id="display-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                maxLength={24}
                autoComplete="nickname"
                placeholder="Your name"
                required
              />
              <button type="submit" className="primary-button" disabled={busy || roomCapacity === null}>
                {busy ? "One moment" : "Open a room"} <ArrowRight size={17} />
              </button>
            </div>
            <span className="field-note"><LockKeyhole size={12} /> Private by default. No account needed.</span>
          </form>
          <div className="join-divider"><span>OR</span></div>
          <form className="join-form" onSubmit={onJoin}>
            <label htmlFor="invite-link">GOT A FRIEND’S INVITE?</label>
            <div className="form-line">
              <input
                id="invite-link"
                value={invite}
                onChange={(event) => setInvite(event.target.value.trim())}
                placeholder="Paste their invite link"
                required
              />
              <button className="text-button" type="submit" disabled={busy || roomCapacity === null}>
                Join in <ArrowRight size={15} />
              </button>
            </div>
            <span className="field-note"><Users size={12} /> {roomCapacity === null ? "Loading available seats." : `Up to ${roomCapacity} seats around this sofa.`}</span>
          </form>
        </div>
        {notice && <p className="notice landing-notice" role="alert">{notice}</p>}
      </section>

      <section className="how-section" id="how-it-works">
        <div className="how-title">
          <span className="section-index">02 / THE SIMPLE VERSION</span>
          <h2>We hold the remote.<br /><em>You bring the movie.</em></h2>
        </div>
        <div className="how-steps">
          <article><span>01</span><h3>Make a room</h3><p>Invite up to five friends on the preview (six locally) with one private link.</p></article>
          <article><span>02</span><h3>Sign in or load media</h3><p>Auto-sync local files and HTTPS clips, or open Netflix and Prime Video in your own tab.</p></article>
          <article><span>03</span><h3>Pass the remote</h3><p>One person holds play, pause, and seek — and hands it over anytime.</p></article>
        </div>
      </section>

      <footer className="landing-footer">
        <a className="brand brand-small" href="/"><span className="brand-mark"><Film size={16} /></span><span>watchbuddy<span className="brand-period">.</span></span></a>
        <p>YOUR VIDEO IS YOURS. WE JUST KEEP YOU IN STEP.</p>
        <span>MADE FOR MOVIE NIGHTS <span className="footer-heart">♥</span></span>
      </footer>
    </main>
  );
}

function Party({
  room,
  roomCapacity,
  connected,
  notice,
  send,
  onNotice,
  onExit,
}: {
  room: RoomSnapshot;
  roomCapacity: number;
  connected: boolean;
  notice: string;
  send: (input: CommandInput) => boolean;
  onNotice: (notice: string) => void;
  onExit: () => void;
}) {
  const member = room.members.find((person) => person.id === room.viewerId);
  const controller = room.members.find((person) => person.id === room.controllerId);
  const isOwner = room.ownerId === room.viewerId;
  const isController = room.controllerId === room.viewerId;
  const isCompanion = room.source.syncMode === "companion";
  const isSample = room.source.kind === "sample";
  const providerTitle = room.source.kind === "netflix" ? "Netflix" : room.source.kind === "prime" ? "Prime Video" : room.source.label;
  const externalHref = isCompanion ? safeExternalHref(room.source) : null;
  const readyCount = room.members.filter((person) => person.ready).length;
  const [chatText, setChatText] = useState("");
  const [localReady, setLocalReady] = useState(member?.ready ?? false);
  const [approvedDirect, setApprovedDirect] = useState<{ epoch: number; url: string } | null>(null);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [muted, setMuted] = useState(true);
  const [duration, setDuration] = useState(room.source.durationSeconds ?? 0);
  const [localPosition, setLocalPosition] = useState(0);
  const [seekDraft, setSeekDraft] = useState<number | null>(null);
  const [inviteBusy, setInviteBusy] = useState(false);
  const [manualInvite, setManualInvite] = useState("");
  const [mediaError, setMediaError] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [showInfo, setShowInfo] = useState(false);
  const [showSourcePicker, setShowSourcePicker] = useState(false);
  const [draftKind, setDraftKind] = useState<SourceKind>(room.source.kind);
  const [draftTitle, setDraftTitle] = useState(room.title);
  const [draftUrl, setDraftUrl] = useState(room.source.url ?? "");
  const [draftMinutes, setDraftMinutes] = useState(String(Math.round((room.source.durationSeconds ?? 7_200) / 60)));
  const [sourceFormError, setSourceFormError] = useState("");
  const [localFile, setLocalFile] = useState<{ name: string; url: string } | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const lastRevision = useRef(room.revision);
  const prevSourceEpochRef = useRef(room.sourceEpoch);
  const seekDraftRef = useRef<number | null>(null);
  const metadataLoadedRef = useRef(false);
  const endedPauseSentRef = useRef(false);

  const sendTyped = useCallback(
    (command: CommandInput) => send(command),
    [send],
  );

  useEffect(() => {
    return () => {
      if (localFile?.url) URL.revokeObjectURL(localFile.url);
    };
  }, [localFile]);

  useEffect(() => {
    if (!room.playback.playing) {
      endedPauseSentRef.current = false;
    }
  }, [room.playback.playing]);

  useEffect(() => {
    if (prevSourceEpochRef.current === room.sourceEpoch) return;
    prevSourceEpochRef.current = room.sourceEpoch;
    metadataLoadedRef.current = false;
    endedPauseSentRef.current = false;
    seekDraftRef.current = null;
    setSeekDraft(null);
    setMediaError(false);
    setBuffering(false);
    setAutoplayBlocked(false);
    setLocalReady(false);
    setApprovedDirect(null);
    setLocalFile(null);
    setLocalPosition(0);
    setDuration(room.source.durationSeconds ?? 0);
    setDraftKind(room.source.kind);
    setDraftUrl(room.source.kind === "direct" || room.source.kind === "netflix" || room.source.kind === "prime" ? (room.source.url ?? "") : "");
    setDraftMinutes(String(Math.round((room.source.durationSeconds ?? 7_200) / 60)));
  }, [room.source.durationSeconds, room.source.kind, room.source.url, room.sourceEpoch]);

  useEffect(() => {
    setDraftTitle(room.title);
  }, [room.title]);

  useEffect(() => {
    if (room.revision >= lastRevision.current) {
      lastRevision.current = room.revision;
      setLocalReady(room.members.find((person) => person.id === room.viewerId)?.ready ?? false);
    }
  }, [room.members, room.revision, room.viewerId]);

  const hasLocalMedia =
    room.source.kind === "file"
      ? Boolean(localFile)
      : room.source.kind === "direct"
        ? approvedDirect?.epoch === room.sourceEpoch && approvedDirect?.url === room.source.url
        : true;
  const effectiveReady = localReady && hasLocalMedia;

  useEffect(() => {
    if (!connected || !member?.ready || hasLocalMedia) return;
    setLocalReady(false);
    sendTyped({ type: "ready", ready: false, sourceEpoch: room.sourceEpoch });
  }, [connected, hasLocalMedia, member?.ready, room.sourceEpoch, sendTyped]);

  const videoSrc =
    room.source.kind === "sample"
      ? SAMPLE_VIDEO_URL
      : room.source.kind === "direct"
        ? (member?.ready && effectiveReady ? room.source.url : undefined)
        : room.source.kind === "file"
          ? localFile?.url
          : undefined;

  useEffect(() => {
    if (isCompanion || videoSrc) return;
    metadataLoadedRef.current = false;
    const video = videoRef.current;
    if (video) {
      video.pause();
      video.removeAttribute("src");
      video.load();
    }
  }, [isCompanion, videoSrc]);

  useEffect(() => {
    if (!isCompanion) return;
    const total = room.source.durationSeconds ?? 7_200;
    setDuration(total);
    const updateClock = () => {
      if (seekDraftRef.current !== null) return;
      const target = targetPosition(room.playback, Date.now() + clockOffsetRef.current, total, false);
      setLocalPosition(target);
      if (room.playback.playing && target >= total && isController && connected && !endedPauseSentRef.current) {
        if (sendTyped({ type: "pause", controllerEpoch: room.controllerEpoch, position: total })) {
          endedPauseSentRef.current = true;
        }
      }
    };
    updateClock();
    const timer = setInterval(updateClock, 250);
    return () => clearInterval(timer);
  }, [connected, isCompanion, isController, room.controllerEpoch, room.playback, room.source.durationSeconds, sendTyped]);

  useEffect(() => {
    if (isCompanion) return;
    const syncVideo = () => {
      if (seekDraftRef.current !== null) return;
      const video = videoRef.current;
      if (!video || !Number.isFinite(video.duration) || !video.duration) return;
      setDuration(video.duration);
      if (video.seeking) return;
      setLocalPosition(video.currentTime);
      const target = targetPosition(room.playback, Date.now() + clockOffsetRef.current, video.duration, isSample);
      const drift = target - video.currentTime;
      if (!isSample && room.playback.playing && target >= video.duration && isController && connected && !endedPauseSentRef.current) {
        if (sendTyped({ type: "pause", controllerEpoch: room.controllerEpoch, position: video.duration })) {
          endedPauseSentRef.current = true;
        }
      }
      if (room.playback.playing && effectiveReady && (isSample || target < video.duration)) {
        const correction = correctionFor(drift);
        if (correction.seek) {
          video.currentTime = target;
        }
        video.playbackRate = correction.playbackRate;
        if (video.paused) {
          void video.play().then(() => setAutoplayBlocked(false)).catch(() => setAutoplayBlocked(true));
        }
      } else {
        video.playbackRate = 1;
        if (video.paused === false) video.pause();
        if (Math.abs(drift) > 0.25) video.currentTime = target;
      }
    };
    syncVideo();
    const timer = setInterval(syncVideo, 500);
    return () => clearInterval(timer);
  }, [connected, duration, effectiveReady, isCompanion, isController, isSample, room.controllerEpoch, room.playback, sendTyped]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [room.chat.length]);

  const copyInvite = async () => {
    setInviteBusy(true);
    setManualInvite("");
    try {
      const result = await request<{ invite: string }>(`/api/rooms/${room.id}/invite`, { method: "POST" });
      const link = inviteUrl(result.invite);
      try {
        await navigator.clipboard.writeText(link);
        onNotice("A fresh invite link is on your clipboard. Your old link has been revoked.");
      } catch {
        setManualInvite(link);
        onNotice("Clipboard access is unavailable. Copy the fresh link below; your previous link has been revoked.");
      }
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "The invite link could not be copied.");
    } finally {
      setInviteBusy(false);
    }
  };

  const sendChat = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const text = chatText.trim();
    if (!text) return;
    sendTyped({ type: "chat", text });
    setChatText("");
  };

  const acceptHandover = () => {
    if (room.pendingOffer) sendTyped({ type: "acceptControl", offerId: room.pendingOffer.id });
  };

  const selectLocalVideo = (event: ChangeEvent<HTMLInputElement>) => {
    const selected = event.target.files?.[0];
    event.currentTarget.value = "";
    if (!selected) return;
    metadataLoadedRef.current = false;
    setMediaError(false);
    setDuration(0);
    setLocalPosition(0);
    setLocalFile({ name: selected.name, url: URL.createObjectURL(selected) });
  };

  const markReady = (approveDirectUrl?: string) => {
    if (!connected) return;
    if (!sendTyped({ type: "ready", ready: true, sourceEpoch: room.sourceEpoch })) return;
    if (approveDirectUrl) {
      setApprovedDirect({ epoch: room.sourceEpoch, url: approveDirectUrl });
    }
    setLocalReady(true);
    if (!isCompanion && room.playback.playing && metadataLoadedRef.current) {
      void videoRef.current?.play().then(() => setAutoplayBlocked(false)).catch(() => setAutoplayBlocked(true));
    }
  };

  const applySourceChange = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSourceFormError("");
    const parsedTitle = parseScreeningTitle(draftTitle);
    if (!parsedTitle) {
      setSourceFormError("Enter a screening title up to 60 letters, numbers, or common punctuation.");
      return;
    }
    const minutes = Number(draftMinutes);
    if ((draftKind === "netflix" || draftKind === "prime") && (!Number.isInteger(minutes) || minutes < 1 || minutes > 600)) {
      setSourceFormError("Enter a runtime between 1 and 600 minutes.");
      return;
    }
    const trimmedUrl = draftUrl.trim();
    try {
      resolveRoomSource({
        kind: draftKind,
        label: parsedTitle,
        ...(trimmedUrl ? { url: trimmedUrl } : {}),
        ...(draftKind === "netflix" || draftKind === "prime" ? { durationMinutes: minutes } : {}),
      });
    } catch (error) {
      setSourceFormError(error instanceof SourceValidationError ? error.message : "Check the screening source details.");
      return;
    }

    if (
      sendTyped({
        type: "setSource",
        controllerEpoch: room.controllerEpoch,
        kind: draftKind,
        title: parsedTitle,
        ...(trimmedUrl && (draftKind === "direct" || draftKind === "netflix" || draftKind === "prime") ? { url: trimmedUrl } : {}),
        ...(draftKind === "netflix" || draftKind === "prime" ? { durationMinutes: minutes } : {}),
      })
    ) {
      setShowSourcePicker(false);
    }
  };

  const currentAuthoritativePosition = () => {
    if (isCompanion) {
      return targetPosition(
        room.playback,
        Date.now() + clockOffsetRef.current,
        duration || (room.source.durationSeconds ?? 7_200),
        false,
      );
    }
    if (metadataLoadedRef.current && videoRef.current) {
      return videoRef.current.currentTime;
    }
    return targetPosition(room.playback, Date.now() + clockOffsetRef.current, duration, isSample);
  };

  const commitSeek = () => {
    const pending = seekDraftRef.current;
    if (pending === null) return;
    seekDraftRef.current = null;
    setSeekDraft(null);
    setLocalPosition(pending);
    sendTyped({ type: "seek", controllerEpoch: room.controllerEpoch, position: pending });
  };

  const cancelSeek = () => {
    seekDraftRef.current = null;
    setSeekDraft(null);
  };

  const nudgeBy = (deltaSeconds: number) => {
    if (!isController || !effectiveReady || !connected || !duration || (!isCompanion && mediaError)) return;
    const next = Math.max(0, Math.min(duration, currentAuthoritativePosition() + deltaSeconds));
    if (videoRef.current && !isCompanion && metadataLoadedRef.current) videoRef.current.currentTime = next;
    setLocalPosition(next);
    sendTyped({ type: "seek", controllerEpoch: room.controllerEpoch, position: next });
  };

  const currentTime = seekDraft ?? localPosition;
  const directHost = room.source.kind === "direct" ? sourceHostname(room.source.url) : "";
  const sourceBadge =
    room.source.kind === "netflix"
      ? "NETFLIX · SEPARATE-TAB CLOCK"
      : room.source.kind === "prime"
        ? "PRIME VIDEO · SEPARATE-TAB CLOCK"
        : room.source.kind === "file"
          ? "LOCAL FILE · AUTO-SYNC"
          : room.source.kind === "direct"
            ? `HTTPS VIDEO · AUTO-SYNC${directHost ? ` (${directHost})` : ""}`
            : "CC0 SAMPLE · AUTO-SYNC";

  return (
    <main className="party-shell">
      <header className="party-topbar">
        <a className="brand brand-light" href="/" onClick={(event) => { event.preventDefault(); onExit(); }}>
          <span className="brand-mark"><Film size={18} /></span><span>watchbuddy<span className="brand-period">.</span></span>
        </a>
        <div className="room-ticket">
          <span className="ticket-dot" />
          <span>PRIVATE SCREENING</span>
          <span className="ticket-divider">/</span>
          <span className="ticket-code">#{room.id.slice(0, 5)}</span>
        </div>
        <div className="topbar-actions">
          <span className={`connection-pill ${connected ? "is-connected" : ""}`}>
            <span className="connection-dot" />{connected ? "IN THE ROOM" : "RECONNECTING"}
          </span>
          <button className="icon-button party-exit" onClick={onExit} aria-label="Leave screening"><DoorOpen size={17} /></button>
        </div>
      </header>

      <div className="party-layout">
        <section className="watch-column">
          <div className="screening-heading">
            <div>
              <div className="screening-kicker"><span className="eyebrow-rule" /> A LITTLE WATCH PARTY</div>
              <h1>{room.title}</h1>
            </div>
            <button className="invite-button" onClick={() => void copyInvite()} disabled={inviteBusy || !isOwner}>
              <UserPlus size={16} /> {inviteBusy ? "Making link…" : room.inviteRevoked ? "New invite" : "Invite a friend"} <ArrowRight size={15} />
            </button>
          </div>

          <div className="remote-status" aria-live="polite">
            <div className="remote-icon"><Radio size={16} /></div>
            <div className="remote-copy">
              <span>THE REMOTE IS WITH</span>
              <strong>{controller?.name ?? "Nobody — ask the host"}</strong>
            </div>
            {isController ? <span className="you-hold-it"><Crown size={13} /> YOU HAVE THE REMOTE</span> : <button className="request-remote" onClick={() => sendTyped({ type: "requestControl" })}>Ask for it <ArrowRight size={13} /></button>}
          </div>

          <div className="source-strip">
            <div className="source-summary">
              <span className="source-kicker">{isCompanion ? <Tv size={13} /> : room.source.kind === "file" ? <FolderOpen size={13} /> : room.source.kind === "direct" ? <Link2 size={13} /> : <Film size={13} />} NOW SCREENING</span>
              <strong>{sourceBadge}</strong>
            </div>
            {isController ? (
              <button
                type="button"
                className="source-toggle"
                aria-expanded={showSourcePicker}
                onClick={() => {
                  setSourceFormError("");
                  setShowSourcePicker((open) => !open);
                }}
              >
                <SlidersHorizontal size={13} /> {showSourcePicker ? "Close setup" : "Choose source"}
              </button>
            ) : externalHref ? (
              <a className="source-toggle source-external-chip" href={externalHref} target="_blank" rel="noopener noreferrer">
                Open {providerTitle} <ExternalLink size={12} />
              </a>
            ) : (
              <span className="source-hint">Remote holder sets source</span>
            )}
          </div>

          {showSourcePicker && isController && (
            <form className="source-drawer" onSubmit={applySourceChange}>
              <div className="source-tabs" role="group" aria-label="Screening source mode">
                {([
                  { kind: "netflix", title: "Netflix", sub: "Separate tab" },
                  { kind: "prime", title: "Prime Video", sub: "Separate tab" },
                  { kind: "file", title: "Local file", sub: "Auto-sync" },
                  { kind: "direct", title: "HTTPS video", sub: "Auto-sync" },
                  { kind: "sample", title: "CC0 Sample", sub: "Instant demo" },
                ] as const).map((option) => (
                  <button
                    key={option.kind}
                    type="button"
                    className={`source-tab ${draftKind === option.kind ? "is-active" : ""}`}
                    onClick={() => {
                      setDraftKind(option.kind);
                      setSourceFormError("");
                      if (option.kind === "netflix" && !draftUrl.includes("netflix.com")) setDraftUrl("");
                      if (option.kind === "prime" && !draftUrl.includes("primevideo.com") && !draftUrl.includes("amazon.")) setDraftUrl("");
                      if (option.kind === "direct" && (draftUrl.includes("netflix.com") || draftUrl.includes("primevideo.com"))) setDraftUrl("");
                    }}
                  >
                    <strong>{option.title}</strong>
                    <span>{option.sub}</span>
                  </button>
                ))}
              </div>

              <div className="source-fields">
                <label className="source-field">
                  <span>SCREENING TITLE</span>
                  <input
                    value={draftTitle}
                    onChange={(event) => setDraftTitle(event.target.value)}
                    maxLength={60}
                    placeholder="Tonight's screening"
                    required
                  />
                </label>

                {(draftKind === "netflix" || draftKind === "prime") && (
                  <>
                    <label className="source-field">
                      <span>OFFICIAL {draftKind === "netflix" ? "NETFLIX" : "PRIME VIDEO"} LINK (OPTIONAL)</span>
                      <input
                        value={draftUrl}
                        onChange={(event) => setDraftUrl(event.target.value)}
                        maxLength={500}
                        placeholder={draftKind === "netflix" ? "https://www.netflix.com/title/..." : "https://www.primevideo.com/detail/..."}
                      />
                    </label>
                    <label className="source-field source-field-compact">
                      <span>RUNTIME (MIN)</span>
                      <input
                        type="number"
                        min="1"
                        max="600"
                        value={draftMinutes}
                        onChange={(event) => setDraftMinutes(event.target.value)}
                        required
                      />
                    </label>
                  </>
                )}

                {draftKind === "direct" && (
                  <label className="source-field source-field-wide">
                    <span>DIRECT HTTPS VIDEO LINK (.MP4 / .WEBM)</span>
                    <input
                      value={draftUrl}
                      onChange={(event) => setDraftUrl(event.target.value)}
                      maxLength={500}
                      placeholder="https://example.com/film.mp4"
                      required
                    />
                  </label>
                )}
              </div>

              <p className="source-drawer-note">
                {draftKind === "netflix" || draftKind === "prime"
                  ? `Everyone clicks Open ${draftKind === "netflix" ? "Netflix" : "Prime Video"} to sign into their own account in a separate browser tab, then cues to this room's shared clock. WatchBuddy never collects provider logins or injects scripts into DRM players.`
                  : draftKind === "file"
                    ? "Everyone picks their own local MP4 or WebM copy on their device. Nothing is uploaded — WatchBuddy automatically syncs play, pause, seek, and drift."
                    : draftKind === "direct"
                      ? "Each viewer streams directly from this public HTTPS URL after clicking ready. Unverified mirror sites (including NetMirror/net11) are blocked."
                      : "Switches back to the built-in 5-second CC0 flower clip for quick sync and remote-handover testing."}
              </p>

              {sourceFormError && <p className="source-error" role="alert">{sourceFormError}</p>}

              <div className="source-drawer-actions">
                <button type="button" className="quiet-button" onClick={() => setShowSourcePicker(false)}>Cancel</button>
                <button type="submit" className="source-apply-button">Set screening for everyone <ArrowRight size={14} /></button>
              </div>
            </form>
          )}

          <div className={`video-frame ${isCompanion ? "companion-frame" : !effectiveReady ? "is-gated" : ""}`}>
            {isCompanion ? (
              <div className="companion-stage">
                <div className="video-caption companion-caption">
                  <span><span className="cc0-badge companion-badge">{providerTitle.toUpperCase()}</span> SEPARATE-TAB SIGN-IN</span>
                  <span>COMPANION CLOCK · MANUAL PLAYER MATCH</span>
                </div>
                <div className="companion-grid">
                  <div className="companion-steps">
                    <span className="companion-kicker">YOUR OWN SUBSCRIPTION TAB</span>
                    <h2>Sign in on {providerTitle}, then cue with the room.</h2>
                    <ol className="companion-list">
                      <li><span>01</span>Open {providerTitle} in a new browser tab and sign into your own account.</li>
                      <li><span>02</span>Start the same title and pause at <strong>{formatTime(currentTime)}</strong>.</li>
                      <li><span>03</span>Check in below — one remote coordinates the shared room clock &amp; cues.</li>
                    </ol>
                    <div className="companion-actions">
                      {externalHref && (
                        <a className="companion-open" href={externalHref} target="_blank" rel="noopener noreferrer">
                          Open {providerTitle} &amp; sign in <ExternalLink size={14} />
                        </a>
                      )}
                      {!localReady ? (
                        <button
                          type="button"
                          className="companion-ready"
                          disabled={!connected}
                          onClick={() => markReady()}
                        >
                          I’m signed in &amp; cued <ArrowRight size={14} />
                        </button>
                      ) : (
                        <span className="companion-cued"><Check size={13} /> Signed in &amp; cued ({readyCount}/{room.members.length} ready)</span>
                      )}
                    </div>
                  </div>
                  <div className="companion-clock-card" aria-live="polite">
                    <span className={`companion-state ${room.playback.playing ? "is-playing" : ""}`}>
                      <span className="companion-dot" />
                      {room.playback.playing ? "CLOCK RUNNING" : "CLOCK PAUSED"}
                    </span>
                    <div className="companion-timecode">{formatTime(currentTime)}</div>
                    <div className="companion-total">of {formatTime(duration)}</div>
                    <p className="companion-cue">
                      {room.playback.playing
                        ? `Playing now — keep your ${providerTitle} tab at ${formatTime(currentTime)}.`
                        : `Paused — hold your ${providerTitle} tab at ${formatTime(currentTime)}.`}
                    </p>
                  </div>
                </div>
              </div>
            ) : (
              <>
                <video
                  ref={videoRef}
                  src={videoSrc}
                  crossOrigin={room.source.kind === "direct" ? "anonymous" : undefined}
                  muted={muted}
                  playsInline
                  loop={isSample}
                  preload="metadata"
                  onLoadedMetadata={(event) => {
                    metadataLoadedRef.current = true;
                    setMediaError(false);
                    const total = event.currentTarget.duration;
                    setDuration(total);
                    const initialTarget = targetPosition(
                      room.playback,
                      Date.now() + clockOffsetRef.current,
                      total,
                      isSample,
                    );
                    event.currentTarget.currentTime = initialTarget;
                    setLocalPosition(initialTarget);
                  }}
                  onError={() => {
                    if (!videoSrc) return;
                    metadataLoadedRef.current = false;
                    setMediaError(true);
                    setBuffering(false);
                    setLocalReady(false);
                    setApprovedDirect(null);
                    if (connected && (localReady || member?.ready)) {
                      sendTyped({ type: "ready", ready: false, sourceEpoch: room.sourceEpoch });
                    }
                  }}
                  onEnded={() => {
                    if (!isSample && isController && connected && room.playback.playing && !endedPauseSentRef.current) {
                      const endPosition = duration || videoRef.current?.duration || room.playback.position;
                      if (sendTyped({ type: "pause", controllerEpoch: room.controllerEpoch, position: endPosition })) {
                        endedPauseSentRef.current = true;
                      }
                    }
                  }}
                  onWaiting={() => setBuffering(true)}
                  onPlaying={() => setBuffering(false)}
                  onTimeUpdate={(event) => {
                    if (seekDraftRef.current === null) {
                      setLocalPosition(event.currentTarget.currentTime);
                    }
                  }}
                  aria-label={room.source.label}
                />
                <div className="video-caption">
                  <span>
                    <span className="cc0-badge">{isSample ? "CC0" : room.source.kind === "file" ? "LOCAL" : "HTTPS"}</span>{" "}
                    {isSample ? "SAMPLE SCREENING" : room.source.kind === "file" ? "LOCAL VIDEO FILE" : directHost.toUpperCase() || "DIRECT VIDEO"}
                  </span>
                  <span>AUTO-SYNCED HTML5 PLAYER</span>
                </div>
                {buffering && !mediaError && effectiveReady && <div className="buffering-status" role="status">Buffering your copy…</div>}
                {!effectiveReady && (
                  <div className="video-gate">
                    <span className="gate-symbol">{room.source.kind === "file" ? <FolderOpen size={18} /> : <Headphones size={18} />}</span>
                    {mediaError && (
                      <span className="gate-error" role="alert">
                        {room.source.kind === "direct"
                          ? "This HTTPS video couldn’t load (check CORS and .mp4/.webm support), so we paused your readiness."
                          : room.source.kind === "file"
                            ? "That file couldn’t play in your browser (.mp4 or .webm works best). Choose another file."
                            : "The sample clip couldn’t load. Check your connection and try again."}
                      </span>
                    )}
                    {room.source.kind === "file" ? (
                      <>
                        <p>Pick the same video file on your device.</p>
                        <span className="gate-subnote">Your file stays on your computer — nothing is uploaded.</span>
                        <div className="gate-actions">
                          <label className="file-pick-label">
                            <FolderOpen size={14} /> {localFile ? localFile.name : "Choose video file"}
                            <input type="file" accept="video/*" onChange={selectLocalVideo} className="visually-hidden" />
                          </label>
                          <button
                            type="button"
                            disabled={!localFile || mediaError || !connected}
                            onClick={() => markReady()}
                          >
                            I’m ready <ArrowRight size={15} />
                          </button>
                        </div>
                      </>
                    ) : room.source.kind === "direct" ? (
                      <>
                        <p>Stream directly from {directHost || "shared HTTPS link"}?</p>
                        <span className="gate-subnote">Your browser loads this video directly only after you confirm.</span>
                        <button
                          type="button"
                          disabled={!connected || !room.source.url}
                          onClick={() => {
                            setMediaError(false);
                            if (room.source.url) markReady(room.source.url);
                          }}
                        >
                          {mediaError ? "Retry video & I’m ready" : "Load video & I’m ready"} <ArrowRight size={15} />
                        </button>
                      </>
                    ) : (
                      <>
                        <p>Get comfy. We’ll wait until you’re ready.</p>
                        <button
                          type="button"
                          disabled={!connected}
                          onClick={() => {
                            setMediaError(false);
                            markReady();
                          }}
                        >
                          {mediaError ? "Retry & I’m ready" : "I’m ready"} <ArrowRight size={15} />
                        </button>
                      </>
                    )}
                  </div>
                )}
                {autoplayBlocked && effectiveReady && (
                  <div className="autoplay-gate" role="status">
                    <span>Tap once to let your browser start playback.</span>
                    <button
                      type="button"
                      onClick={() => {
                        void videoRef.current?.play().then(() => setAutoplayBlocked(false)).catch(() => setAutoplayBlocked(true));
                      }}
                    >
                      Enable playback <Play size={14} />
                    </button>
                  </div>
                )}
              </>
            )}
          </div>

          <div className="player-controls">
            <button
              className="play-control"
              aria-label={room.playback.playing ? "Pause for everyone" : "Play for everyone"}
              disabled={!isController || !effectiveReady || !connected || (!isCompanion && (mediaError || !duration))}
              onClick={() => {
                const currentPos = currentAuthoritativePosition();
                if (room.playback.playing) {
                  sendTyped({ type: "pause", controllerEpoch: room.controllerEpoch, position: currentPos });
                } else {
                  const restartAtZero = !isSample && duration > 0 && currentPos >= duration - 0.25;
                  const startPos = restartAtZero ? 0 : currentPos;
                  if (restartAtZero) {
                    if (videoRef.current && !isCompanion) videoRef.current.currentTime = 0;
                    setLocalPosition(0);
                  }
                  sendTyped({ type: "play", controllerEpoch: room.controllerEpoch, position: startPos });
                }
              }}
            >
              {room.playback.playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}
            </button>
            {duration >= 20 && (
              <>
                <button
                  type="button"
                  className="nudge-control"
                  aria-label="Rewind 15 seconds"
                  disabled={!isController || !effectiveReady || !connected || (!isCompanion && mediaError)}
                  onClick={() => nudgeBy(-15)}
                >
                  <RotateCcw size={14} />
                </button>
                <button
                  type="button"
                  className="nudge-control"
                  aria-label="Forward 15 seconds"
                  disabled={!isController || !effectiveReady || !connected || (!isCompanion && mediaError)}
                  onClick={() => nudgeBy(15)}
                >
                  <RotateCw size={14} />
                </button>
              </>
            )}
            <span className="time-readout">{formatTime(currentTime)}</span>
            <input
              className="seek-range"
              type="range"
              min="0"
              max={Math.max(duration, 1)}
              step={isCompanion ? "1" : "0.1"}
              value={Math.min(currentTime, Math.max(duration, 1))}
              aria-label={isCompanion ? "Seek shared companion clock" : "Seek everyone’s video"}
              disabled={!isController || !effectiveReady || !connected || !duration || (!isCompanion && mediaError)}
              onChange={(event) => {
                const position = Number(event.target.value);
                seekDraftRef.current = position;
                setSeekDraft(position);
                if (videoRef.current && !isCompanion && metadataLoadedRef.current) {
                  videoRef.current.currentTime = position;
                }
              }}
              onPointerUp={commitSeek}
              onPointerCancel={cancelSeek}
              onKeyUp={commitSeek}
              onBlur={commitSeek}
            />
            <span className="time-readout">{formatTime(duration)}</span>
            {!isCompanion && (
              <button className="sound-control" onClick={() => setMuted((value) => !value)} aria-label={muted ? "Unmute video" : "Mute video"}>
                {muted ? <VolumeX size={17} /> : <Volume2 size={17} />}
              </button>
            )}
            {!isController && <span className="controls-note"><LockKeyhole size={12} /> Ask for the remote to control</span>}
          </div>
          <p className="source-note">
            <CircleHelp size={13} />{" "}
            {isCompanion
              ? `Each viewer signs into ${providerTitle} in their own browser tab. WatchBuddy syncs this shared room clock, cues, and remote — automatic DRM player control requires an official partner API.`
              : room.source.kind === "file"
                ? "Each viewer plays their own local video file (never uploaded). WatchBuddy automatically syncs play, pause, seek, and drift."
                : room.source.kind === "direct"
                  ? "Each browser streams directly from the shared HTTPS link. WatchBuddy only syncs the remote."
                  : "Playing the built-in CC0 sample clip. Use “Choose source” above for Netflix/Prime separate-tab sign-in + companion sync, a local video file, or an HTTPS video link."}
          </p>

          {notice && <div className="party-notice" role="status"><span>{notice}</span><button aria-label="Dismiss message" onClick={() => onNotice("")}><X size={14} /></button></div>}
          {manualInvite && (
            <label className="manual-invite">
              <span>FRESH INVITE LINK</span>
              <input value={manualInvite} readOnly onFocus={(event) => event.currentTarget.select()} aria-label="Copy this invite link" />
            </label>
          )}

          <section className="people-section">
            <div className="section-heading">
              <div><span className="section-index">AROUND THE SOFA</span><h2>The people here <span className="count-pill">{room.members.length}/{roomCapacity}</span></h2></div>
              <button className="quiet-button" onClick={() => setShowInfo((value) => !value)}><Settings2 size={14} /> Room details</button>
            </div>
            {showInfo && (
              <div className="room-details">
                <p><ShieldCheck size={15} /> Invites expire after two hours. Removing a guest revokes the shared link; make a fresh one to invite again.</p>
                {isOwner && (
                  <div className="room-admin-actions">
                    <button className="quiet-button" onClick={() => {
                      sendTyped({ type: "lockRoom", locked: !room.locked });
                    }}>{room.locked ? <LockOpen size={14} /> : <LockKeyhole size={14} />}{room.locked ? " Reopen room" : " Pause new joins"}</button>
                    <button className="quiet-button danger-quiet" onClick={() => {
                      if (window.confirm("End the screening for everyone?")) sendTyped({ type: "endRoom" });
                    }}><X size={14} /> End screening</button>
                  </div>
                )}
              </div>
            )}
            <div className="people-list">
              {room.members.map((person, index) => {
                const ownsRemote = person.id === room.controllerId;
                const isMe = person.id === room.viewerId;
                const requested = room.requestedBy === person.id;
                const offered = room.pendingOffer?.toId === person.id;
                return (
                  <article className={`person-row ${!person.connected ? "person-offline" : ""}`} key={person.id}>
                    <div className={`avatar avatar-${index % 5}`}>{initials(person.name) || "?"}</div>
                    <div className="person-info">
                      <strong>{person.name}{isMe && <span className="you-tag">YOU</span>}</strong>
                      <span>{ownsRemote ? "Holding the remote" : person.connected ? person.ready ? "All settled in" : "Choosing a seat" : "Reconnecting…"}</span>
                    </div>
                    {person.id === room.ownerId && <span className="host-mark" aria-label="Room host"><Crown size={13} /> HOST</span>}
                    {ownsRemote && <span className="remote-mark">REMOTE</span>}
                    {requested && isController && <span className="request-tag">WANTS THE REMOTE</span>}
                    {offered && <button className="accept-button" onClick={acceptHandover}>Take it <ArrowRight size={13} /></button>}
                    {isController && !isMe && person.connected && person.ready && !offered && (
                      <button className="pass-button" onClick={() => sendTyped({ type: "offerControl", controllerEpoch: room.controllerEpoch, targetId: person.id })}>Pass remote</button>
                    )}
                    {isOwner && !isMe && <button className="remove-person" onClick={() => sendTyped({ type: "removeMember", memberId: person.id })} aria-label={`Remove ${person.name}`}><MoreHorizontal size={17} /></button>}
                  </article>
                );
              })}
            </div>
            {isOwner && room.locked && <p className="locked-note"><LockKeyhole size={13} /> New guests are paused while this room is locked.</p>}
            {isOwner && room.inviteRevoked && <p className="locked-note" role="status"><ShieldCheck size={13} /> The previous invite was revoked. Make a fresh link before inviting anyone else.</p>}
            {room.pendingOffer && room.pendingOffer.toId === room.viewerId && (
              <div className="handover-banner"><span><Sparkles size={16} /> The remote is yours if you want it.</span><button onClick={acceptHandover}>Accept handover <ArrowRight size={14} /></button></div>
            )}
            {isOwner && !isController && (
              <button className="reclaim-button" onClick={() => sendTyped({ type: "reclaimControl" })}><Crown size={14} /> Bring the remote back to you</button>
            )}
            {room.pendingOffer?.fromId === room.viewerId && (
              <button className="cancel-offer" onClick={() => sendTyped({ type: "cancelHandover", controllerEpoch: room.controllerEpoch })}>Cancel the handover</button>
            )}
          </section>
        </section>

        <aside className="chat-panel">
          <div className="chat-header">
            <div className="chat-heading"><MessageCircle size={16} /><div><strong>Side notes</strong><span>FOR THE WHISPERS</span></div></div>
            <span className="chat-online">{room.members.filter((person) => person.connected).length} HERE</span>
          </div>
          <div className="chat-context">
            <span className="context-icon"><Film size={17} /></span>
            <p><strong>A note on the movie:</strong> everyone presses play on their own copy. We only share playback controls and these messages.</p>
          </div>
          <div className="chat-messages" aria-live="polite" aria-label="Party chat">
            {room.chat.length === 0 ? (
              <div className="chat-empty"><span className="empty-illustration"><MessageCircle size={22} /></span><strong>It’s nice and quiet in here.</strong><p>Say hi. Or point out the obvious plot twist.</p></div>
            ) : room.chat.map((message) => <ChatBubble key={message.id} message={message} own={message.memberId === room.viewerId} />)}
            <div ref={chatEndRef} />
          </div>
          <div className="reaction-row" aria-label="Quick reactions">
            {(["👏", "🍿", "❤️", "😂"] as const).map((emoji) => <button key={emoji} onClick={() => sendTyped({ type: "reaction", emoji })} aria-label={`React ${emoji}`}>{emoji}</button>)}
          </div>
          <form className="chat-compose" onSubmit={sendChat}>
            <label className="visually-hidden" htmlFor="chat-message">Send a message</label>
            <input id="chat-message" value={chatText} onChange={(event) => setChatText(event.target.value)} maxLength={500} placeholder="A tiny whisper…" autoComplete="off" />
            <button type="submit" disabled={!chatText.trim() || !connected} aria-label="Send message"><Send size={16} /></button>
          </form>
          <div className="chat-footnote"><LockKeyhole size={11} /> PRIVATE TO THIS ROOM · NOT SAVED</div>
        </aside>
      </div>

      <footer className="party-footer">
        <span><span className="footer-heart">♥</span> A LITTLE CINEMA CLUB, JUST FOR YOU.</span>
        <span>YOUR VIDEO STAYS YOURS. <span className="footer-dot">•</span> ONLY THE REMOTE IS SHARED.</span>
      </footer>
    </main>
  );
}

function ChatBubble({ message, own }: { message: ChatMessage; own: boolean }) {
  if (message.kind === "reaction") {
    return <div className={`reaction-message ${own ? "own-message" : ""}`}><span className="reaction-person">{message.name}</span><span className="reaction-emoji">{message.text}</span></div>;
  }
  return (
    <article className={`chat-message ${own ? "own-message" : ""}`}>
      <div className="chat-avatar">{initials(message.name)}</div>
      <div className="message-content">
        <div className="message-meta"><strong>{own ? "You" : message.name}</strong><time>{new Date(message.sentAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</time></div>
        <p>{message.text}</p>
      </div>
    </article>
  );
}

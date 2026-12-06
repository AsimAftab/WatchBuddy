import {
  ArrowDownLeft,
  ArrowLeft,
  ArrowRight,
  CircleHelp,
  Crown,
  DoorOpen,
  Film,
  Headphones,
  LockKeyhole,
  LockOpen,
  MessageCircle,
  MoreHorizontal,
  Pause,
  Play,
  Radio,
  Send,
  Settings2,
  ShieldCheck,
  Sparkles,
  UserPlus,
  Users,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { ChatMessage, ClientCommand, RoomSnapshot, ServerMessage } from "../shared/protocol.js";
import { correctionFor, targetPosition } from "../shared/sync.js";

const SAMPLE_VIDEO = "https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4";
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
  const minutes = Math.floor(safe / 60);
  const remainder = safe % 60;
  return `${minutes}:${String(remainder).padStart(2, "0")}`;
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

  const send = useCallback((input: CommandInput) => {
    const socket = socketRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      setNotice("Reconnecting to the room. Your action was not sent.");
      return;
    }
    socket.send(JSON.stringify({ ...input, commandId: crypto.randomUUID() }));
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
          <article><span>01</span><h3>Make a room</h3><p>Invite a few friends with one private link.</p></article>
          <article><span>02</span><h3>Press play together</h3><p>Everyone watches their own authorized copy.</p></article>
          <article><span>03</span><h3>Pass the remote</h3><p>One person at a time gets the controls.</p></article>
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
  send: (input: CommandInput) => void;
  onNotice: (notice: string) => void;
  onExit: () => void;
}) {
  const member = room.members.find((person) => person.id === room.viewerId);
  const controller = room.members.find((person) => person.id === room.controllerId);
  const isOwner = room.ownerId === room.viewerId;
  const isController = room.controllerId === room.viewerId;
  const pendingForMe = room.pendingOffer?.toId === room.viewerId;
  const [chatText, setChatText] = useState("");
  const [localReady, setLocalReady] = useState(member?.ready ?? false);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [muted, setMuted] = useState(true);
  const [duration, setDuration] = useState(0);
  const [localPosition, setLocalPosition] = useState(0);
  const [seekDraft, setSeekDraft] = useState<number | null>(null);
  const [inviteBusy, setInviteBusy] = useState(false);
  const [manualInvite, setManualInvite] = useState("");
  const [mediaError, setMediaError] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [showInfo, setShowInfo] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const lastRevision = useRef(room.revision);

  useEffect(() => {
    if (room.revision >= lastRevision.current) {
      lastRevision.current = room.revision;
      setLocalReady(room.members.find((person) => person.id === room.viewerId)?.ready ?? false);
    }
  }, [room.members, room.revision, room.viewerId]);

  useEffect(() => {
    const timer = setInterval(() => {
      const video = videoRef.current;
      if (!video || !Number.isFinite(video.duration) || !video.duration) return;
      setDuration(video.duration);
      setLocalPosition(video.currentTime);
      const target = targetPosition(room.playback, Date.now() + clockOffsetRef.current, video.duration);
      const drift = target - video.currentTime;
      if (room.playback.playing && localReady) {
        if (video.paused) {
          void video.play().then(() => setAutoplayBlocked(false)).catch(() => setAutoplayBlocked(true));
        }
        const correction = correctionFor(drift);
        if (correction.seek) {
          video.currentTime = target;
        }
        video.playbackRate = correction.playbackRate;
      } else {
        video.playbackRate = 1;
        if (video.paused === false) video.pause();
        if (Math.abs(drift) > 0.25) video.currentTime = target;
      }
    }, 750);
    return () => clearInterval(timer);
  }, [localReady, room.playback.anchorServerTime, room.playback.playing, room.playback.position]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [room.chat.length]);

  const sendTyped = useCallback(
    (command: CommandInput) => send(command),
    [send],
  );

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

  const currentTime = seekDraft ?? localPosition;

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

          <div className="video-frame">
            <video
              ref={videoRef}
              src={SAMPLE_VIDEO}
              muted={muted}
              playsInline
              loop
              preload="metadata"
              onLoadedMetadata={(event) => {
                setDuration(event.currentTarget.duration);
                setLocalPosition(event.currentTarget.currentTime);
              }}
              onError={() => setMediaError(true)}
              onWaiting={() => setBuffering(true)}
              onPlaying={() => setBuffering(false)}
              onTimeUpdate={(event) => {
                setLocalPosition(event.currentTarget.currentTime);
                if (seekDraft === null) setSeekDraft(null);
              }}
              aria-label="Rights-cleared sample screening"
            />
            <div className="video-caption">
              <span><span className="cc0-badge">CC0</span> SAMPLE SCREENING</span>
              <span>NOT A PROVIDER STREAM</span>
            </div>
            {mediaError && (
              <div className="media-error" role="alert">
                <Film size={19} />
                <strong>The sample clip couldn’t load.</strong>
                <span>Check your connection and reload. We haven’t marked your playback as in sync.</span>
              </div>
            )}
            {buffering && !mediaError && <div className="buffering-status" role="status">Buffering your copy…</div>}
            {!localReady && (
              <div className="video-gate">
                <span className="gate-symbol"><Headphones size={18} /></span>
                <p>Get comfy. We’ll wait until you’re ready.</p>
                <button onClick={() => {
                  setLocalReady(true);
                  sendTyped({ type: "ready", ready: true });
                  if (room.playback.playing) {
                    void videoRef.current?.play().then(() => setAutoplayBlocked(false)).catch(() => setAutoplayBlocked(true));
                  }
                }}>I’m ready <ArrowRight size={15} /></button>
              </div>
            )}
            {autoplayBlocked && localReady && (
              <div className="autoplay-gate" role="status">
                <span>Tap once to let your browser start playback.</span>
                <button onClick={() => {
                  void videoRef.current?.play().then(() => setAutoplayBlocked(false)).catch(() => setAutoplayBlocked(true));
                }}>Enable playback <Play size={14} /></button>
              </div>
            )}
          </div>

          <div className="player-controls">
            <button
              className="play-control"
              aria-label={room.playback.playing ? "Pause for everyone" : "Play for everyone"}
              disabled={!isController || !localReady || !connected || mediaError}
              onClick={() => {
                const position = videoRef.current?.currentTime ?? room.playback.position;
                if (room.playback.playing) {
                  sendTyped({ type: "pause", controllerEpoch: room.controllerEpoch, position });
                } else {
                  sendTyped({ type: "play", controllerEpoch: room.controllerEpoch, position });
                }
              }}
            >
              {room.playback.playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}
            </button>
            <span className="time-readout">{formatTime(currentTime)}</span>
            <input
              className="seek-range"
              type="range"
              min="0"
              max={Math.max(duration, 1)}
              step="0.1"
              value={Math.min(currentTime, Math.max(duration, 1))}
              aria-label="Seek everyone’s video"
              disabled={!isController || !localReady || !connected || !duration || mediaError}
              onChange={(event) => {
                const position = Number(event.target.value);
                setSeekDraft(position);
                if (videoRef.current) videoRef.current.currentTime = position;
              }}
              onPointerUp={() => {
                if (seekDraft !== null) sendTyped({ type: "seek", controllerEpoch: room.controllerEpoch, position: seekDraft });
                setSeekDraft(null);
              }}
              onKeyUp={() => {
                if (seekDraft !== null) sendTyped({ type: "seek", controllerEpoch: room.controllerEpoch, position: seekDraft });
                setSeekDraft(null);
              }}
              onBlur={() => {
                if (seekDraft !== null) sendTyped({ type: "seek", controllerEpoch: room.controllerEpoch, position: seekDraft });
                setSeekDraft(null);
              }}
            />
            <span className="time-readout">{formatTime(duration)}</span>
            <button className="sound-control" onClick={() => setMuted((value) => !value)} aria-label={muted ? "Unmute sample video" : "Mute sample video"}>
              {muted ? <VolumeX size={17} /> : <Volume2 size={17} />}
            </button>
            {!isController && <span className="controls-note"><LockKeyhole size={12} /> Ask for the remote to control</span>}
          </div>
          <p className="source-note"><CircleHelp size={13} /> Demo uses a CC0 sample clip. Subscription services open separately and need your own access.</p>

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

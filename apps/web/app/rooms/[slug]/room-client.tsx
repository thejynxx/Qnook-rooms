'use client';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { canControl, parseVideoId, type Member } from '@qnook-rooms/protocol';
import { FakePlayer } from '@/lib/fake-player';
import { RoomSession, type RoomView } from '@/lib/room-session';
import { YouTubeAdapter, youtubeErrorText } from '@/lib/youtube';

const TOKEN_KEY = 'qnook-rooms:dev-token';

interface RoomClientProps {
  slug: string;
  devSignIn: boolean;
  fakePlayer: boolean;
  roomsUrl: string;
}

function readToken(): string | null {
  try {
    return window.sessionStorage.getItem(TOKEN_KEY);
  } catch {
    return null; // Storage blocked (private mode settings): the person signs in each visit.
  }
}

function writeToken(token: string | null): void {
  try {
    if (token) window.sessionStorage.setItem(TOKEN_KEY, token);
    else window.sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    // Storage blocked: the token lives in memory for this page only.
  }
}

export function RoomClient({ slug, devSignIn, fakePlayer, roomsUrl }: RoomClientProps) {
  const [token, setToken] = useState<string | null>(null);
  const [checked, setChecked] = useState(false);

  useEffect(() => {
    setToken(readToken());
    setChecked(true);
  }, []);

  if (!devSignIn) {
    return (
      <Panel className="mx-auto mt-16 max-w-md p-8">
        <h1 className="text-2xl font-bold">Sign-in is coming</h1>
        <p className="mt-2 text-ink-2">Google sign-in arrives in the next phases. Until then, rooms run locally only.</p>
      </Panel>
    );
  }
  if (!checked) return null;
  if (!token) {
    return (
      <DevSignIn
        onSignedIn={(t) => {
          writeToken(t);
          setToken(t);
        }}
      />
    );
  }
  return (
    <Room
      slug={slug}
      token={token}
      roomsUrl={roomsUrl}
      fakePlayer={fakePlayer}
      onSignOut={() => {
        writeToken(null);
        setToken(null);
      }}
    />
  );
}

function Panel({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return <section className={`rounded-panel bg-panel ${className}`}>{children}</section>;
}

function DevSignIn({ onSignedIn }: { onSignedIn: (token: string) => void }) {
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/dev/sign-in', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      });
      const body = (await res.json()) as { token?: string; error?: string };
      if (!res.ok || !body.token) throw new Error(body.error ?? `Sign-in failed (${res.status})`);
      onSignedIn(body.token);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Sign-in failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel className="mx-auto mt-16 max-w-md p-8">
      <p className="text-xs font-semibold tracking-wide text-accent uppercase">Local testing only</p>
      <h1 className="mt-2 text-2xl font-bold">Pick a name</h1>
      <p className="mt-2 text-ink-2">
        Each browser tab is its own person, so open this link in a second tab to be someone else.
      </p>
      <form onSubmit={submit} className="mt-6 flex gap-2">
        <label htmlFor="dev-name" className="sr-only">
          Your name
        </label>
        <input
          id="dev-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={40}
          required
          autoFocus
          placeholder="Your name"
          className="min-w-0 flex-1 rounded-full bg-raised px-4 py-2 outline-none placeholder:text-ink-2 focus-visible:ring-2 focus-visible:ring-ink"
        />
        <button
          type="submit"
          disabled={busy}
          className="rounded-full bg-accent px-5 py-2 font-bold text-on-accent disabled:opacity-60"
        >
          Join
        </button>
      </form>
      {error && (
        <p role="alert" className="mt-3 text-sm text-ink-2">
          {error}
        </p>
      )}
    </Panel>
  );
}

function formatTime(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) return '–:––';
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

function Room(props: { slug: string; token: string; roomsUrl: string; fakePlayer: boolean; onSignOut: () => void }) {
  const { slug, token, roomsUrl, fakePlayer, onSignOut } = props;
  const [session, setSession] = useState<RoomSession | null>(null);
  const [view, setView] = useState<RoomView | null>(null);
  const [, setFrame] = useState(0);
  const [playerReady, setPlayerReady] = useState(false);
  const [playerError, setPlayerError] = useState<string | null>(null);
  const [joined, setJoined] = useState(false);
  const playerBox = useRef<HTMLDivElement>(null);

  // Connect to the room.
  useEffect(() => {
    const s = new RoomSession(slug, token, roomsUrl, () => setView(s.view));
    setSession(s);
    setView(s.view);
    void s.connect();
    return () => s.close();
  }, [slug, token, roomsUrl]);

  // Create the player.
  useEffect(() => {
    if (!session) return;
    if (fakePlayer) {
      session.player.target = new FakePlayer((phase) => session.onPlayerPhase(phase));
      setPlayerReady(true);
      return;
    }
    if (!playerBox.current) return;
    const mountPoint = document.createElement('div');
    playerBox.current.replaceChildren(mountPoint);
    const adapter = new YouTubeAdapter(
      (phase) => session.onPlayerPhase(phase),
      (code) => setPlayerError(youtubeErrorText(code)),
    );
    let cancelled = false;
    adapter
      .mount(mountPoint)
      .then(() => {
        if (cancelled) return adapter.destroy();
        session.player.target = adapter;
        setPlayerReady(true);
      })
      .catch((e: unknown) => setPlayerError(e instanceof Error ? e.message : 'The YouTube player failed to load.'));
    return () => {
      cancelled = true;
      session.player.target = null;
      adapter.destroy();
    };
  }, [session, fakePlayer]);

  // Redraw the clock and controls a few times a second.
  useEffect(() => {
    const timer = setInterval(() => setFrame((f) => f + 1), 250);
    return () => clearInterval(timer);
  }, []);

  const join = useCallback(() => {
    // Called inside the tap, so the browser lets the player start with sound.
    session?.controller.activate();
    setJoined(true);
  }, [session]);

  if (!session || !view) return null;
  const state = view.state;
  const me = view.selfId;
  const mayControl = state !== null && me !== null && canControl(state, me);
  const isHost = state !== null && me !== null && state.hostId === me;
  const snapshot = session.player.snapshot();
  const position = session.controller.expectedNow() ?? snapshot.time;
  const duration = snapshot.duration;
  const playing = state?.status === 'playing';

  return (
    <main className="mx-auto grid max-w-7xl gap-2 p-2 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div className="flex min-w-0 flex-col gap-2">
        <Panel className="flex flex-wrap items-center gap-3 px-5 py-4">
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold tracking-wide text-ink-2 uppercase">Room {slug}</p>
            <h1 className="truncate text-xl font-bold" data-testid="now-playing">
              {state?.videoId ? (state.title ?? state.videoId) : 'Nothing playing yet'}
            </h1>
            {state?.channel && <p className="truncate text-sm text-ink-2">{state.channel}</p>}
          </div>
          <ConnectionBadge view={view} />
          <button
            type="button"
            onClick={() => void navigator.clipboard?.writeText(window.location.href.split('?')[0] ?? '')}
            className="rounded-full bg-raised px-4 py-2 text-sm font-semibold hover:bg-hover"
          >
            Copy link
          </button>
        </Panel>

        {/* The player: official embed, 16:9, nothing placed over it. */}
        <div className="overflow-hidden rounded-panel bg-panel">
          <div className="relative mx-auto aspect-video w-full min-w-[min(480px,100%)] bg-black">
            {fakePlayer ? (
              <FakePlayerView session={session} />
            ) : (
              <div ref={playerBox} className="absolute inset-0" />
            )}
          </div>
        </div>

        <Panel className="flex flex-col gap-3 px-5 py-4">
          {!joined && (
            <button
              type="button"
              onClick={join}
              disabled={!playerReady || view.status !== 'connected'}
              data-testid="join-playback"
              className="self-start rounded-full bg-accent px-6 py-3 font-bold text-on-accent disabled:opacity-60"
            >
              Join playback
            </button>
          )}
          {playerError && (
            <p role="alert" className="text-sm text-ink-2">
              {playerError}
            </p>
          )}
          <Controls
            disabled={!state?.videoId || !mayControl}
            playing={playing}
            position={position}
            duration={duration}
            onPlayPause={() => (playing ? session.controller.pause() : session.controller.play())}
            onSeek={(to) => session.controller.seek(to)}
            onNext={() => session.controller.next()}
          />
          {!mayControl && state?.videoId && (
            <p className="text-sm text-ink-2">The host controls playback in this room.</p>
          )}
        </Panel>
      </div>

      <aside className="flex flex-col gap-2">
        <AddVideo
          canPlayNow={mayControl}
          onAdd={(url) => session.send({ type: 'queueAdd', url })}
          onPlayNow={(videoId) => session.send({ type: 'playNow', videoId })}
        />
        <People
          members={view.members}
          selfId={me}
          isHost={isHost}
          everyone={state?.controlMode === 'everyone'}
          onToggleEveryone={(on) => session.send({ type: 'setControlMode', mode: on ? 'everyone' : 'host' })}
          onMakeHost={(userId) => session.send({ type: 'transferHost', userId })}
          onRemove={(userId) => session.send({ type: 'removeMember', userId })}
        />
        <div aria-live="polite" role="status" className="flex flex-col gap-2">
          {view.notices.map((n) => (
            <p key={n.id} className="rounded-panel bg-raised px-4 py-3 text-sm">
              {n.text}
            </p>
          ))}
        </div>
        <button type="button" onClick={onSignOut} className="self-start px-2 text-sm text-ink-2 underline">
          Change name
        </button>
      </aside>
    </main>
  );
}

function ConnectionBadge({ view }: { view: RoomView }) {
  const text =
    view.status === 'connected'
      ? view.rtt === null
        ? 'Syncing clock…'
        : `In sync · ${Math.round(view.rtt)} ms`
      : view.status === 'connecting'
        ? 'Connecting…'
        : (view.reason ?? 'Disconnected');
  return (
    <p data-testid="room-status" data-status={view.status} className="text-sm text-ink-2">
      <span
        aria-hidden
        className={`mr-2 inline-block size-2 rounded-full ${view.status === 'connected' ? 'bg-accent' : 'bg-ink-2'}`}
      />
      {text}
    </p>
  );
}

function Controls(props: {
  disabled: boolean;
  playing: boolean;
  position: number;
  duration: number | null;
  onPlayPause: () => void;
  onSeek: (to: number) => void;
  onNext: () => void;
}) {
  const { disabled, playing, position, duration, onPlayPause, onSeek, onNext } = props;
  const [drag, setDrag] = useState<number | null>(null);
  const shown = drag ?? position;
  const commit = () => {
    if (drag !== null) onSeek(drag);
    setDrag(null);
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => onSeek(position - 10)}
          disabled={disabled}
          aria-label="Back 10 seconds"
          className="rounded-full px-3 py-2 text-sm font-semibold text-ink-2 hover:text-ink disabled:opacity-40"
        >
          −10
        </button>
        <button
          type="button"
          onClick={onPlayPause}
          disabled={disabled}
          aria-label={playing ? 'Pause for everyone' : 'Play for everyone'}
          data-testid="play-toggle"
          data-playing={playing}
          className="grid size-12 place-items-center rounded-full bg-ink text-page disabled:opacity-40"
        >
          {playing ? <PauseIcon /> : <PlayIcon />}
        </button>
        <button
          type="button"
          onClick={() => onSeek(position + 10)}
          disabled={disabled}
          aria-label="Forward 10 seconds"
          data-testid="seek-forward"
          className="rounded-full px-3 py-2 text-sm font-semibold text-ink-2 hover:text-ink disabled:opacity-40"
        >
          +10
        </button>
        <button
          type="button"
          onClick={onNext}
          disabled={disabled}
          className="ml-auto rounded-full bg-raised px-4 py-2 text-sm font-semibold hover:bg-hover disabled:opacity-40"
        >
          Next
        </button>
      </div>
      <div className="flex items-center gap-3 text-xs text-ink-2 tabular-nums">
        <span data-testid="position">{formatTime(shown)}</span>
        <input
          type="range"
          min={0}
          max={duration ?? 0}
          step={1}
          value={Math.min(shown, duration ?? 0)}
          disabled={disabled || !duration}
          aria-label="Seek for everyone"
          onChange={(e) => setDrag(Number(e.target.value))}
          onPointerUp={commit}
          onKeyUp={commit}
          className="h-1 flex-1 accent-accent"
        />
        <span>{formatTime(duration)}</span>
      </div>
    </div>
  );
}

function PlayIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden fill="currentColor">
      <path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5Z" />
    </svg>
  );
}

function PauseIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden fill="currentColor">
      <rect x="6" y="5" width="4" height="14" rx="1" />
      <rect x="14" y="5" width="4" height="14" rx="1" />
    </svg>
  );
}

function AddVideo(props: { canPlayNow: boolean; onAdd: (url: string) => void; onPlayNow: (videoId: string) => void }) {
  const [url, setUrl] = useState('');
  const [error, setError] = useState<string | null>(null);
  const videoId = parseVideoId(url);

  function act(kind: 'add' | 'now') {
    if (!videoId) {
      setError('Paste a YouTube video link');
      return;
    }
    if (kind === 'now') props.onPlayNow(videoId);
    else props.onAdd(url);
    setUrl('');
    setError(null);
  }

  return (
    <Panel className="p-5">
      <h2 className="font-bold">Add a video</h2>
      <form
        className="mt-3 flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          act('add');
        }}
      >
        <label htmlFor="video-url" className="sr-only">
          YouTube link
        </label>
        <input
          id="video-url"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="Paste a YouTube link"
          data-testid="video-url"
          className="rounded-full bg-raised px-4 py-2 outline-none placeholder:text-ink-2 focus-visible:ring-2 focus-visible:ring-ink"
        />
        <div className="flex gap-2">
          <button type="submit" className="rounded-full bg-raised px-4 py-2 text-sm font-semibold hover:bg-hover">
            Add to queue
          </button>
          {props.canPlayNow && (
            <button
              type="button"
              onClick={() => act('now')}
              data-testid="play-now"
              className="rounded-full bg-accent px-4 py-2 text-sm font-bold text-on-accent"
            >
              Play now
            </button>
          )}
        </div>
        {error && <p className="text-sm text-ink-2">{error}</p>}
      </form>
    </Panel>
  );
}

function People(props: {
  members: Member[];
  selfId: string | null;
  isHost: boolean;
  everyone: boolean;
  onToggleEveryone: (on: boolean) => void;
  onMakeHost: (userId: string) => void;
  onRemove: (userId: string) => void;
}) {
  const statusText: Record<Member['status'], string> = {
    idle: 'Not joined playback',
    watching: 'Watching',
    buffering: 'Buffering',
    ad: 'Watching an ad',
  };
  return (
    <Panel className="p-5">
      <h2 className="font-bold">People here</h2>
      <ul className="mt-3 flex flex-col gap-2" data-testid="members">
        {props.members.map((m) => (
          <li key={m.userId} className="flex items-center gap-3" data-testid="member">
            <span
              aria-hidden
              className="grid size-8 shrink-0 place-items-center rounded-full bg-raised text-sm font-bold"
            >
              {m.name.slice(0, 1).toUpperCase()}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-semibold">
                {m.name}
                {m.userId === props.selfId && <span className="font-normal text-ink-2"> (you)</span>}
                {m.isHost && <span className="ml-2 text-xs font-bold text-accent">HOST</span>}
              </span>
              <span className="block text-xs text-ink-2">{statusText[m.status]}</span>
            </span>
            {props.isHost && m.userId !== props.selfId && (
              <span className="flex gap-1">
                <button
                  type="button"
                  onClick={() => props.onMakeHost(m.userId)}
                  className="rounded-full px-2 py-1 text-xs text-ink-2 hover:bg-hover hover:text-ink"
                  aria-label={`Make ${m.name} the host`}
                >
                  Make host
                </button>
                <button
                  type="button"
                  onClick={() => props.onRemove(m.userId)}
                  className="rounded-full px-2 py-1 text-xs text-ink-2 hover:bg-hover hover:text-ink"
                  aria-label={`Remove ${m.name} from the room`}
                >
                  Remove
                </button>
              </span>
            )}
          </li>
        ))}
      </ul>
      {props.isHost && (
        <label className="mt-4 flex items-center gap-3 text-sm">
          <input
            type="checkbox"
            checked={props.everyone}
            onChange={(e) => props.onToggleEveryone(e.target.checked)}
            data-testid="everyone-controls"
            className="size-4 accent-accent"
          />
          Let everyone control playback
        </label>
      )}
    </Panel>
  );
}

/** What the fake player is doing, as text, for tests. */
function FakePlayerView({ session }: { session: RoomSession }) {
  const snap = session.player.snapshot();
  return (
    <div
      data-testid="fake-player"
      data-phase={snap.phase}
      data-time={snap.time.toFixed(3)}
      data-video={snap.videoId ?? ''}
      className="absolute inset-0 grid place-items-center text-center text-ink-2"
    >
      <div>
        <p className="text-xs tracking-wide uppercase">Test player</p>
        <p className="mt-2 text-3xl font-bold text-ink tabular-nums">{snap.time.toFixed(1)} s</p>
        <p className="mt-1 text-sm">
          {snap.phase} · {snap.videoId ?? 'no video'}
        </p>
      </div>
    </div>
  );
}

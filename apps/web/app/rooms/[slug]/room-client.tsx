'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { canControl } from '@qnook-rooms/protocol';
import { FakePlayer } from '@/lib/fake-player';
import { ErrorPanel, Panel, SignInPanel } from '@/components/sign-in';
import { authHeaders, readDevToken, useMe } from '@/lib/identity';
import { RoomSession, type RoomView } from '@/lib/room-session';
import { YouTubeAdapter, youtubeErrorText } from '@/lib/youtube';
import { SidePanel } from './panels';

interface RoomClientProps {
  slug: string;
  fakePlayer: boolean;
  roomsUrl: string;
}

interface RoomInfo {
  name: string;
  ownerName: string;
  isOwner: boolean;
  visibility: 'link' | 'public';
}

export function RoomClient({ slug, fakePlayer, roomsUrl }: RoomClientProps) {
  const { me, refresh } = useMe();
  const [room, setRoom] = useState<RoomInfo | { missing: string } | null>(null);
  const userId = me.status === 'ready' ? (me.user?.id ?? null) : null;

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    void (async () => {
      const res = await fetch(`/api/rooms/${slug}`, { headers: authHeaders(), cache: 'no-store' });
      const body = (await res.json().catch(() => ({}))) as Partial<RoomInfo> & { error?: string };
      if (cancelled) return;
      if (!res.ok || !body.name) setRoom({ missing: body.error ?? `The site answered ${res.status}` });
      else setRoom(body as RoomInfo);
    })();
    return () => {
      cancelled = true;
    };
  }, [slug, userId]);

  if (me.status === 'loading') return null;
  if (me.status === 'error') return <ErrorPanel message={me.message} />;
  if (!me.user) {
    return (
      <SignInPanel google={me.google} dev={me.dev} redirectTo={`/rooms/${slug}`} title="Sign in to join the room" onSignedIn={refresh} />
    );
  }
  if (!room) return null;
  if ('missing' in room) {
    return (
      <Panel className="mx-auto mt-16 max-w-md p-8">
        <h1 className="text-2xl font-bold">Room not found</h1>
        <p className="mt-2 text-ink-2" data-testid="room-missing">
          {room.missing}
        </p>
        <a href="/rooms/new" className="mt-6 inline-block rounded-full bg-accent px-5 py-2 font-bold text-on-accent">
          Start a room
        </a>
      </Panel>
    );
  }
  return <Room slug={slug} info={room} token={readDevToken()} roomsUrl={roomsUrl} fakePlayer={fakePlayer} />;
}

function formatTime(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) return '–:––';
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

function Room(props: { slug: string; info: RoomInfo; token: string | null; roomsUrl: string; fakePlayer: boolean }) {
  const { slug, info, token, roomsUrl, fakePlayer } = props;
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
      const fake = new FakePlayer((phase) => session.onPlayerPhase(phase));
      session.player.target = fake;
      // Test-only handle (dev builds with ?player=fake): lets browser tests act like a person using the player.
      (window as unknown as { __qnookTest?: unknown }).__qnookTest = { player: fake, controller: session.controller };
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
    <main className="mx-auto grid max-w-7xl gap-2 p-2 lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start">
      <div className="flex min-w-0 flex-col gap-2">
        <Panel className="flex flex-wrap items-center gap-3 px-5 py-4">
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-semibold tracking-wide text-ink-2 uppercase" data-testid="room-name">
              {info.name}
              {!info.isOwner && <span className="font-normal normal-case"> · {info.ownerName}’s room</span>}
            </p>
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

      <aside className="flex min-w-0 flex-col gap-2">
        <SidePanel
          state={state}
          queue={view.queue}
          chat={view.chat}
          chatReadUpTo={view.chatReadUpTo}
          members={view.members}
          selfId={me}
          mayControl={mayControl}
          isHost={isHost}
          onAdd={(url) => session.send({ type: 'queueAdd', url })}
          onPlayNow={(videoId) => session.send({ type: 'playNow', videoId })}
          onMove={(itemId, toIndex) => session.send({ type: 'queueMove', itemId, toIndex: Math.max(0, toIndex) })}
          onRemove={(itemId) => session.send({ type: 'queueRemove', itemId })}
          onPlayItem={(itemId) => {
            session.send({ type: 'queueMove', itemId, toIndex: 0 });
            session.controller.next();
          }}
          onChat={(text) => session.send({ type: 'chat', text })}
          onToggleEveryone={(on) => session.send({ type: 'setControlMode', mode: on ? 'everyone' : 'host' })}
          onMakeHost={(userId) => session.send({ type: 'transferHost', userId })}
          onRemoveMember={(userId) => session.send({ type: 'removeMember', userId })}
        />
        <div aria-live="polite" role="status" className="flex flex-col gap-2">
          {view.notices.map((n) => (
            <p key={n.id} className="rounded-panel bg-raised px-4 py-3 text-sm" data-testid="notice">
              {n.text}
            </p>
          ))}
        </div>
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
          data-testid="next"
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

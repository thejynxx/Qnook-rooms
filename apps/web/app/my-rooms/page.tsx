'use client';
import { useCallback, useEffect, useState } from 'react';
import { ErrorPanel, Panel, SignInPanel } from '@/components/sign-in';
import { authHeaders, useMe } from '@/lib/identity';

interface RoomSummary {
  slug: string;
  name: string;
  visibility: 'link' | 'public';
  ownerName: string;
  isOwner: boolean;
  lastActiveAt: string;
}

const when = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
function ago(iso: string): string {
  const minutes = Math.round((Date.parse(iso) - Date.now()) / 60_000);
  if (Math.abs(minutes) < 60) return when.format(minutes, 'minute');
  const hours = Math.round(minutes / 60);
  if (Math.abs(hours) < 24) return when.format(hours, 'hour');
  return when.format(Math.round(hours / 24), 'day');
}

export default function MyRoomsPage() {
  const { me, refresh } = useMe();
  if (me.status === 'loading') return null;
  if (me.status === 'error') return <ErrorPanel message={me.message} />;
  if (!me.user) return <SignInPanel google={me.google} dev={me.dev} redirectTo="/my-rooms" onSignedIn={refresh} />;
  return <Rooms />;
}

function Rooms() {
  const [data, setData] = useState<{ mine: RoomSummary[]; public: RoomSummary[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch('/api/rooms/mine', { headers: authHeaders(), cache: 'no-store' });
    const body = (await res.json().catch(() => ({}))) as { mine?: RoomSummary[]; public?: RoomSummary[]; error?: string };
    if (!res.ok) return setError(body.error ?? `Couldn’t load your rooms (${res.status})`);
    setData({ mine: body.mine ?? [], public: body.public ?? [] });
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function remove(room: RoomSummary) {
    if (!window.confirm(`Delete “${room.name}”? Its chat and queue are erased for everyone. This can’t be undone.`)) return;
    const res = await fetch(`/api/rooms/${room.slug}`, { method: 'DELETE', headers: authHeaders() });
    if (res.status !== 204) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      setError(body.error ?? `Couldn’t delete the room (${res.status})`);
      return;
    }
    await load();
  }

  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-2 p-4">
      <div className="flex items-center gap-3 px-1 py-4">
        <h1 className="text-3xl font-bold">My rooms</h1>
        <a
          href="/rooms/new"
          className="ml-auto rounded-full bg-accent px-5 py-2 font-bold text-on-accent hover:brightness-110"
        >
          Start a room
        </a>
      </div>
      {error && (
        <p role="alert" className="rounded-panel bg-raised px-4 py-3 text-sm">
          {error}
        </p>
      )}
      <RoomList
        title="Rooms you made or joined"
        empty="No rooms yet. Start one, or open a link a friend sent you."
        rooms={data?.mine}
        onDelete={remove}
        testId="my-rooms"
      />
      <RoomList title="Public rooms in use today" empty="No public rooms right now." rooms={data?.public} testId="public-rooms" />
    </main>
  );
}

function RoomList(props: {
  title: string;
  empty: string;
  rooms: RoomSummary[] | undefined;
  onDelete?: (room: RoomSummary) => void;
  testId: string;
}) {
  return (
    <Panel className="p-5">
      <h2 className="font-bold">{props.title}</h2>
      {props.rooms === undefined ? (
        <p className="mt-3 text-sm text-ink-2">Loading…</p>
      ) : props.rooms.length === 0 ? (
        <p className="mt-3 text-sm text-ink-2">{props.empty}</p>
      ) : (
        <ul className="mt-3 flex flex-col" data-testid={props.testId}>
          {props.rooms.map((room) => (
            <li key={room.slug} className="flex items-center gap-3 border-t border-raised py-3 first:border-t-0" data-testid="room-row">
              <a href={`/rooms/${room.slug}`} className="min-w-0 flex-1 hover:underline">
                <span className="block truncate font-semibold">{room.name}</span>
                <span className="block text-xs text-ink-2">
                  {room.isOwner ? 'Yours' : `By ${room.ownerName}`} · {room.visibility === 'public' ? 'Public' : 'Link only'} ·
                  active {ago(room.lastActiveAt)}
                </span>
              </a>
              {room.isOwner && props.onDelete && (
                <button
                  type="button"
                  onClick={() => props.onDelete?.(room)}
                  aria-label={`Delete ${room.name}`}
                  className="rounded-full px-3 py-1 text-xs text-ink-2 hover:bg-hover hover:text-ink"
                >
                  Delete
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

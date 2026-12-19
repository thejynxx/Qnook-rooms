'use client';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { ErrorPanel, Panel, SignInPanel } from '@/components/sign-in';
import { authHeaders, useMe } from '@/lib/identity';

export default function NewRoomPage() {
  const { me, refresh } = useMe();
  if (me.status === 'loading') return null;
  if (me.status === 'error') return <ErrorPanel message={me.message} />;
  if (!me.user) {
    return (
      <SignInPanel google={me.google} dev={me.dev} redirectTo="/rooms/new" title="Sign in to start a room" onSignedIn={refresh} />
    );
  }
  return <NewRoomForm defaultName={`${me.user.name.split(' ')[0]}’s room`} />;
}

function NewRoomForm({ defaultName }: { defaultName: string }) {
  const router = useRouter();
  const [name, setName] = useState(defaultName.slice(0, 60));
  const [visibility, setVisibility] = useState<'link' | 'public'>('link');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ name, visibility }),
      });
      const body = (await res.json().catch(() => ({}))) as { slug?: string; error?: string };
      if (!res.ok || !body.slug) throw new Error(body.error ?? `Couldn’t create the room (${res.status})`);
      router.push(`/rooms/${body.slug}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Couldn’t create the room');
      setBusy(false);
    }
  }

  return (
    <Panel className="mx-auto mt-16 max-w-md p-8">
      <h1 className="text-2xl font-bold">Start a room</h1>
      <form onSubmit={submit} className="mt-6 flex flex-col gap-5">
        <div className="flex flex-col gap-2">
          <label htmlFor="room-name" className="text-sm font-semibold">
            Room name
          </label>
          <input
            id="room-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={60}
            required
            className="rounded-full bg-raised px-4 py-2 outline-none focus-visible:ring-2 focus-visible:ring-ink"
          />
        </div>
        <fieldset className="flex flex-col gap-2">
          <legend className="text-sm font-semibold">Who can find it</legend>
          <label className="mt-2 flex items-start gap-3 text-sm">
            <input
              type="radio"
              name="visibility"
              checked={visibility === 'link'}
              onChange={() => setVisibility('link')}
              className="mt-0.5 size-4 accent-accent"
            />
            <span>
              <span className="font-semibold">Only people with the link</span>
              <span className="block text-ink-2">Share the link with friends.</span>
            </span>
          </label>
          <label className="flex items-start gap-3 text-sm">
            <input
              type="radio"
              name="visibility"
              checked={visibility === 'public'}
              onChange={() => setVisibility('public')}
              className="mt-0.5 size-4 accent-accent"
            />
            <span>
              <span className="font-semibold">Public</span>
              <span className="block text-ink-2">Listed for anyone signed in, while it’s in use.</span>
            </span>
          </label>
        </fieldset>
        <button
          type="submit"
          disabled={busy}
          data-testid="create-room"
          className="rounded-full bg-accent px-6 py-3 font-bold text-on-accent disabled:opacity-60"
        >
          Create room
        </button>
        {error && (
          <p role="alert" className="text-sm text-ink-2">
            {error}
          </p>
        )}
      </form>
    </Panel>
  );
}

'use client';
import { signOutOfGoogle } from '@/app/actions';
import { useMe, writeDevToken, type Me } from '@/lib/identity';

export function SiteHeader() {
  const { me } = useMe();
  const user = me.status === 'ready' ? me.user : null;
  return (
    <header className="mx-auto flex max-w-7xl items-center gap-4 px-4 pt-3">
      <a href="/" className="flex items-center gap-2 font-bold">
        <span aria-hidden className="grid size-7 place-items-center rounded-full bg-accent text-sm text-on-accent">
          Q
        </span>
        Qnook Rooms
      </a>
      <nav className="ml-auto flex items-center gap-2 text-sm">
        {user && (
          <a href="/my-rooms" className="rounded-full px-3 py-2 font-semibold text-ink-2 hover:text-ink">
            My rooms
          </a>
        )}
        {user && <Account user={user} />}
      </nav>
    </header>
  );
}

function Account({ user }: { user: Me }) {
  const avatar = user.image ? (
    <img src={user.image} alt="" width={28} height={28} referrerPolicy="no-referrer" className="size-7 rounded-full" />
  ) : (
    <span aria-hidden className="grid size-7 place-items-center rounded-full bg-raised text-xs font-bold">
      {user.name.slice(0, 1).toUpperCase()}
    </span>
  );
  return (
    <span className="flex items-center gap-2" data-testid="account">
      {avatar}
      <span className="hidden max-w-40 truncate font-semibold sm:inline">{user.name}</span>
      {user.via === 'google' ? (
        <form action={signOutOfGoogle}>
          <button type="submit" className="rounded-full px-3 py-2 text-ink-2 hover:text-ink">
            Sign out
          </button>
        </form>
      ) : (
        <button
          type="button"
          onClick={() => {
            writeDevToken(null);
            window.location.reload();
          }}
          className="rounded-full px-3 py-2 text-ink-2 hover:text-ink"
        >
          Sign out
        </button>
      )}
    </span>
  );
}

import { PROTOCOL_VERSION } from '@qnook-rooms/protocol';

const steps = [
  { title: 'Open a room', body: 'Sign in with Google and get a link to share.' },
  { title: 'Queue videos', body: 'Paste YouTube links. Everyone sees the same queue.' },
  { title: 'Watch together', body: 'Play, pause and skip stay in sync for everyone in the room.' },
];

export default function Home() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-5xl flex-col gap-2 p-2">
      <section className="rounded-panel bg-panel bg-gradient-to-b from-accent/15 to-transparent px-8 py-16">
        <p className="text-sm font-semibold tracking-wide text-ink-2 uppercase">Qnook Rooms</p>
        <h1 className="mt-3 max-w-2xl text-5xl font-bold tracking-tight">Watch YouTube together, in sync.</h1>
        <p className="mt-4 max-w-xl text-lg text-ink-2">
          Friends join your room from a link and see the same video at the same moment, with a shared queue and chat.
        </p>
        <a
          href="/rooms/new"
          className="mt-8 inline-block rounded-full bg-accent px-6 py-3 font-bold text-on-accent hover:brightness-110"
        >
          Start a room
        </a>
      </section>
      <section aria-label="How it works" className="grid gap-2 sm:grid-cols-3">
        {steps.map((step, i) => (
          <article key={step.title} className="rounded-panel bg-panel p-6">
            <span className="grid size-10 place-items-center rounded-full bg-ink font-bold text-page">{i + 1}</span>
            <h2 className="mt-4 text-lg font-bold">{step.title}</h2>
            <p className="mt-1 text-ink-2">{step.body}</p>
          </article>
        ))}
      </section>
      <footer className="px-2 py-6 text-sm text-ink-2">
        Independent open-source project. Not affiliated with Google or YouTube. Protocol {PROTOCOL_VERSION}.
      </footer>
    </main>
  );
}

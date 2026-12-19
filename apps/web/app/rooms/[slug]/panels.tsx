'use client';
// The room's side column: Queue, Chat and People, as tabs. Everything people type is shown as plain
// text (React escapes it); nothing here renders HTML from the room.
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import {
  CHAT_MAX_LENGTH,
  cleanChatText,
  codePointLength,
  parseVideoId,
  type ChatMessage,
  type Member,
  type PlaybackState,
  type QueueItem,
} from '@qnook-rooms/protocol';

type TabId = 'queue' | 'chat' | 'people';

export interface SidePanelProps {
  state: PlaybackState | null;
  queue: QueueItem[];
  chat: ChatMessage[];
  /** Messages up to this ID were there on joining and count as read. */
  chatReadUpTo: number;
  members: Member[];
  selfId: string | null;
  mayControl: boolean;
  isHost: boolean;
  onAdd: (url: string) => void;
  onPlayNow: (videoId: string) => void;
  onMove: (itemId: string, toIndex: number) => void;
  onRemove: (itemId: string) => void;
  /** Moves a queued video to the front and skips to it. */
  onPlayItem: (itemId: string) => void;
  onChat: (text: string) => void;
  onToggleEveryone: (on: boolean) => void;
  onMakeHost: (userId: string) => void;
  onRemoveMember: (userId: string) => void;
}

export function SidePanel(props: SidePanelProps) {
  const [tab, setTab] = useState<TabId>('queue');
  const [seenChatId, setSeenChatId] = useState(0);
  const lastChatId = props.chat.at(-1)?.id ?? 0;
  const baseId = useId();

  // Messages arriving while Chat is open count as read, as do those already there on joining.
  useEffect(() => {
    if (tab === 'chat') setSeenChatId(lastChatId);
  }, [tab, lastChatId]);
  const readUpTo = Math.max(seenChatId, props.chatReadUpTo);
  const unread = props.chat.filter((m) => m.id > readUpTo && m.userId !== props.selfId).length;

  const tabs: Array<{ id: TabId; label: string; badge?: number }> = [
    { id: 'queue', label: 'Queue', badge: props.queue.length || undefined },
    { id: 'chat', label: 'Chat', badge: unread || undefined },
    { id: 'people', label: 'People', badge: props.members.length || undefined },
  ];

  function onTabKey(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
    const index = tabs.findIndex((t) => t.id === tab);
    const next = tabs[(index + (event.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
    if (!next) return;
    setTab(next.id);
    document.getElementById(`${baseId}-tab-${next.id}`)?.focus();
  }

  return (
    <section className="flex min-h-0 flex-col rounded-panel bg-panel lg:h-[calc(100dvh-1rem)] lg:sticky lg:top-2">
      <div role="tablist" aria-label="Room" onKeyDown={onTabKey} className="flex gap-1 border-b border-raised px-3 pt-3">
        {tabs.map((t) => (
          <button
            key={t.id}
            id={`${baseId}-tab-${t.id}`}
            role="tab"
            type="button"
            aria-selected={tab === t.id}
            aria-controls={`${baseId}-panel-${t.id}`}
            tabIndex={tab === t.id ? 0 : -1}
            onClick={() => setTab(t.id)}
            data-testid={`tab-${t.id}`}
            className={`relative rounded-t-md px-3 pt-1 pb-2 text-sm font-bold ${
              tab === t.id ? 'text-ink after:absolute after:inset-x-3 after:bottom-0 after:h-0.5 after:bg-accent' : 'text-ink-2 hover:text-ink'
            }`}
          >
            {t.label}
            {t.badge !== undefined && (
              <span
                className={`ml-1.5 rounded-full px-1.5 py-0.5 text-xs ${
                  t.id === 'chat' ? 'bg-accent text-on-accent' : 'bg-raised text-ink-2'
                }`}
                data-testid={`tab-${t.id}-badge`}
              >
                {t.badge}
                {t.id === 'chat' && <span className="sr-only"> unread</span>}
              </span>
            )}
          </button>
        ))}
      </div>
      {tabs.map((t) => (
        <div
          key={t.id}
          id={`${baseId}-panel-${t.id}`}
          role="tabpanel"
          aria-labelledby={`${baseId}-tab-${t.id}`}
          hidden={tab !== t.id}
          className="flex min-h-0 flex-1 flex-col"
        >
          {t.id === 'queue' && <QueuePanel {...props} />}
          {t.id === 'chat' && <ChatPanel {...props} active={tab === 'chat'} />}
          {t.id === 'people' && <PeoplePanel {...props} />}
        </div>
      ))}
    </section>
  );
}

// ---------- Queue ----------

function thumbnail(videoId: string): string {
  return `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`;
}

/** YouTube's thumbnail; a plain tile if it can't load (offline, or blocked by an extension). */
function Thumbnail({ videoId }: { videoId: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [videoId]);
  if (failed) return <span aria-hidden className="h-9 w-16 shrink-0 rounded-sm bg-raised" />;
  return (
    <img
      src={thumbnail(videoId)}
      alt=""
      width={64}
      height={36}
      loading="lazy"
      onError={() => setFailed(true)}
      className="h-9 w-16 shrink-0 rounded-sm bg-raised object-cover"
    />
  );
}

function VideoRow(props: { videoId: string; title: string | null; channel: string | null; meta?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex items-center gap-3">
      <Thumbnail videoId={props.videoId} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold">{props.title ?? props.videoId}</p>
        <p className="truncate text-xs text-ink-2">
          {props.channel ?? 'YouTube'}
          {props.meta}
        </p>
      </div>
      {props.children}
    </div>
  );
}

function IconButton(props: { label: string; onClick: () => void; disabled?: boolean; children: ReactNode; testId?: string }) {
  return (
    <button
      type="button"
      aria-label={props.label}
      title={props.label}
      onClick={props.onClick}
      disabled={props.disabled}
      data-testid={props.testId}
      className="grid size-7 place-items-center rounded-full text-ink-2 hover:bg-hover hover:text-ink disabled:opacity-30"
    >
      {props.children}
    </button>
  );
}

function QueuePanel(props: SidePanelProps) {
  const { state, queue, mayControl, selfId } = props;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <AddVideo canPlayNow={mayControl} onAdd={props.onAdd} onPlayNow={props.onPlayNow} />
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
        <h3 className="mt-2 text-xs font-bold tracking-wide text-ink-2 uppercase">Now playing</h3>
        <div className="mt-2" data-testid="queue-now">
          {state?.videoId ? (
            <VideoRow videoId={state.videoId} title={state.title} channel={state.channel} />
          ) : (
            <p className="text-sm text-ink-2">Nothing yet. Paste a link above.</p>
          )}
        </div>
        <h3 className="mt-5 text-xs font-bold tracking-wide text-ink-2 uppercase">
          Up next{queue.length > 0 && <span className="font-normal normal-case"> · {queue.length}</span>}
        </h3>
        {queue.length === 0 ? (
          <p className="mt-2 text-sm text-ink-2">The queue is empty.</p>
        ) : (
          <ol className="mt-2 flex flex-col gap-3" data-testid="queue-list">
            {queue.map((item, index) => {
              const name = item.title ?? item.videoId;
              const mayRemove = mayControl || item.addedBy.userId === selfId;
              return (
                <li key={item.id} data-testid="queue-item" data-video={item.videoId}>
                  <VideoRow
                    videoId={item.videoId}
                    title={item.title}
                    channel={item.channel}
                    meta={<> · added by {item.addedBy.userId === selfId ? 'you' : item.addedBy.name}</>}
                  >
                    {mayControl && (
                      <>
                        <IconButton label={`Play ${name} now`} onClick={() => props.onPlayItem(item.id)} testId="queue-play">
                          <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden fill="currentColor">
                            <path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5Z" />
                          </svg>
                        </IconButton>
                        <IconButton
                          label={`Move ${name} up`}
                          onClick={() => props.onMove(item.id, index - 1)}
                          disabled={index === 0}
                          testId="queue-up"
                        >
                          <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden fill="none" stroke="currentColor" strokeWidth="2.5">
                            <path d="m6 15 6-6 6 6" />
                          </svg>
                        </IconButton>
                        <IconButton
                          label={`Move ${name} down`}
                          onClick={() => props.onMove(item.id, index + 1)}
                          disabled={index === queue.length - 1}
                          testId="queue-down"
                        >
                          <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden fill="none" stroke="currentColor" strokeWidth="2.5">
                            <path d="m6 9 6 6 6-6" />
                          </svg>
                        </IconButton>
                      </>
                    )}
                    {mayRemove && (
                      <IconButton label={`Remove ${name} from the queue`} onClick={() => props.onRemove(item.id)} testId="queue-remove">
                        <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden fill="none" stroke="currentColor" strokeWidth="2.5">
                          <path d="M6 6l12 12M18 6 6 18" />
                        </svg>
                      </IconButton>
                    )}
                  </VideoRow>
                </li>
              );
            })}
          </ol>
        )}
      </div>
    </div>
  );
}

function AddVideo(props: { canPlayNow: boolean; onAdd: (url: string) => void; onPlayNow: (videoId: string) => void }) {
  const [url, setUrl] = useState('');
  const [error, setError] = useState<string | null>(null);
  const inputId = useId();

  function act(kind: 'add' | 'now') {
    const videoId = parseVideoId(url);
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
    <form
      className="flex flex-col gap-2 p-4"
      onSubmit={(e) => {
        e.preventDefault();
        act('add');
      }}
    >
      <label htmlFor={inputId} className="sr-only">
        YouTube link
      </label>
      <input
        id={inputId}
        value={url}
        onChange={(e) => setUrl(e.target.value)}
        placeholder="Paste a YouTube link"
        data-testid="video-url"
        className="rounded-full bg-raised px-4 py-2 outline-none placeholder:text-ink-2 focus-visible:ring-2 focus-visible:ring-ink"
      />
      <div className="flex gap-2">
        <button
          type="submit"
          data-testid="add-to-queue"
          className="rounded-full bg-raised px-4 py-2 text-sm font-semibold hover:bg-hover"
        >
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
      {error && (
        <p role="alert" className="text-sm text-ink-2">
          {error}
        </p>
      )}
    </form>
  );
}

// ---------- Chat ----------

const timeFormat = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

function ChatPanel(props: SidePanelProps & { active: boolean }) {
  const { chat, selfId, onChat, active } = props;
  const [text, setText] = useState('');
  const list = useRef<HTMLOListElement>(null);
  const inputId = useId();
  const length = codePointLength(cleanChatText(text));
  const tooLong = length > CHAT_MAX_LENGTH;

  // Keep the newest message in view when it arrives, unless the person has scrolled up to read.
  const lastId = chat.at(-1)?.id;
  useEffect(() => {
    const el = list.current;
    if (!el || !active) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
    if (nearBottom) el.scrollTop = el.scrollHeight;
  }, [lastId, active]);

  function send() {
    const clean = cleanChatText(text);
    if (clean.length === 0 || codePointLength(clean) > CHAT_MAX_LENGTH) return;
    onChat(clean);
    setText('');
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ol
        ref={list}
        aria-live="polite"
        aria-relevant="additions"
        aria-label="Chat messages"
        data-testid="chat-list"
        className="flex min-h-64 flex-1 flex-col gap-3 overflow-y-auto p-4 lg:min-h-0"
      >
        {chat.length === 0 && <li className="text-sm text-ink-2">No messages yet. Say hi.</li>}
        {chat.map((m, i) => {
          const sameSender = chat[i - 1]?.userId === m.userId && m.sentAt - (chat[i - 1]?.sentAt ?? 0) < 120_000;
          return (
            <li key={m.id} data-testid="chat-message" className={sameSender ? '-mt-2' : ''}>
              {!sameSender && (
                <p className="text-xs text-ink-2">
                  <span className={`font-bold ${m.userId === selfId ? 'text-accent' : 'text-ink'}`}>
                    {m.userId === selfId ? 'You' : m.name}
                  </span>{' '}
                  <time dateTime={new Date(m.sentAt).toISOString()}>{timeFormat.format(m.sentAt)}</time>
                </p>
              )}
              <p className="text-sm break-words whitespace-pre-wrap">{m.text}</p>
            </li>
          );
        })}
      </ol>
      <form
        className="border-t border-raised p-3"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <label htmlFor={inputId} className="sr-only">
          Message
        </label>
        <div className="flex items-end gap-2">
          <textarea
            id={inputId}
            rows={1}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                send();
              }
            }}
            placeholder="Message the room"
            data-testid="chat-input"
            aria-describedby={`${inputId}-count`}
            className="max-h-32 min-h-10 flex-1 resize-none rounded-2xl bg-raised px-4 py-2 text-sm outline-none placeholder:text-ink-2 focus-visible:ring-2 focus-visible:ring-ink"
          />
          <button
            type="submit"
            disabled={length === 0 || tooLong}
            data-testid="chat-send"
            className="rounded-full bg-accent px-4 py-2 text-sm font-bold text-on-accent disabled:opacity-50"
          >
            Send
          </button>
        </div>
        <p id={`${inputId}-count`} className={`mt-1 text-right text-xs ${tooLong ? 'text-ink' : 'text-ink-2'}`}>
          {length > CHAT_MAX_LENGTH - 100 ? `${length} / ${CHAT_MAX_LENGTH}` : 'Enter to send · Shift+Enter for a new line'}
        </p>
      </form>
    </div>
  );
}

// ---------- People ----------

const STATUS: Record<Member['status'], { text: string; tone: string }> = {
  watching: { text: 'Watching', tone: 'bg-accent' },
  buffering: { text: 'Buffering', tone: 'bg-warn' },
  ad: { text: 'Watching an ad', tone: 'bg-warn' },
  idle: { text: 'Hasn’t joined playback', tone: 'bg-ink-2' },
};

function PeoplePanel(props: SidePanelProps) {
  const { members, selfId, isHost, state } = props;
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-4">
      <ul className="flex flex-col gap-3" data-testid="members">
        {members.map((m) => (
          <li key={m.userId} className="flex items-center gap-3" data-testid="member" data-status={m.status}>
            <span aria-hidden className="relative grid size-9 shrink-0 place-items-center rounded-full bg-raised font-bold">
              {m.name.slice(0, 1).toUpperCase()}
              <span className={`absolute -right-0.5 -bottom-0.5 size-3 rounded-full ring-2 ring-panel ${STATUS[m.status].tone}`} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-semibold">
                {m.name}
                {m.userId === selfId && <span className="font-normal text-ink-2"> (you)</span>}
                {m.isHost && <span className="ml-2 text-xs font-bold text-accent">HOST</span>}
              </span>
              <span className="block text-xs text-ink-2" data-testid="member-status">
                {STATUS[m.status].text}
                {m.connections > 1 && ` · ${m.connections} tabs`}
              </span>
            </span>
            {isHost && m.userId !== selfId && (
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
                  onClick={() => props.onRemoveMember(m.userId)}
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
      {isHost && (
        <label className="mt-5 flex items-center gap-3 text-sm">
          <input
            type="checkbox"
            checked={state?.controlMode === 'everyone'}
            onChange={(e) => props.onToggleEveryone(e.target.checked)}
            data-testid="everyone-controls"
            className="size-4 accent-accent"
          />
          Let everyone control playback
        </label>
      )}
    </div>
  );
}

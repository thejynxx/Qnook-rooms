// Limits shared by the room server (which enforces them) and the website (which shows them).

/** Intents a connection may send per second, averaged. Clock pings have their own allowance. */
export const INTENTS_PER_SECOND = 10;
/** Short bursts allowed above the per-second rate, for intents. */
export const INTENT_BURST = 10;

/** Chat messages per person per second, averaged, with a small burst for quick replies. */
export const CHAT_PER_SECOND = 1;
export const CHAT_BURST = 3;

/** Clock-sync pings per second, averaged. Joining sends 5 at once. */
export const PINGS_PER_SECOND = 2;
export const PING_BURST = 10;

/** Longest chat message, in characters (Unicode code points) after clean-up. */
export const CHAT_MAX_LENGTH = 500;
/** Chat messages kept per room; older ones are deleted. */
export const CHAT_HISTORY = 200;
/** Chat messages included in the snapshot a browser gets when it connects. */
export const SNAPSHOT_CHAT = 50;

/** Most videos waiting in a room's queue. */
export const QUEUE_MAX = 100;

/** An "ended" report advances the queue only if the room's clock puts the video this close to its end, in seconds. */
export const END_TOLERANCE_SECONDS = 2;

/** Longest position or duration accepted, in seconds (24 hours). */
export const MAX_MEDIA_SECONDS = 24 * 60 * 60;

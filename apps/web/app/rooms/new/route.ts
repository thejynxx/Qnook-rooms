// "Start a room": picks a fresh random room link and goes there. Phase 5 records rooms in the database.
import { redirect } from 'next/navigation';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** 10 characters from 64 symbols: 60 bits of randomness, so links can't be guessed. */
function newSlug(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  return Array.from(bytes, (b) => ALPHABET[b % 64]).join('');
}

export function GET(): never {
  redirect(`/rooms/${newSlug()}`);
}

// Room tickets: short-lived JWTs the website signs (HS256, ROOM_TICKET_SECRET) and the room server checks.
import { z } from 'zod';

/** Room links: 10 URL-safe characters. */
export const SLUG_PATTERN = /^[A-Za-z0-9_-]{10}$/;

/** How long the website makes a ticket valid for, in seconds. */
export const TICKET_TTL_SECONDS = 60;
/** The room server refuses tickets that claim a longer life than this, even if correctly signed. */
export const TICKET_MAX_LIFETIME_SECONDS = 120;

export const roomRoleSchema = z.enum(['host', 'member']);
export type RoomRole = z.infer<typeof roomRoleSchema>;

/**
 * Claims inside a room ticket. `role` is "host" for the room's owner. `jti` is a random ID that makes
 * each ticket single-use. Tickets carry a display name and photo only: never an email address.
 */
export const ticketClaimsSchema = z.object({
  jti: z.string().min(16).max(64),
  sub: z.string().min(1).max(128),
  name: z.string().trim().min(1).max(80),
  picture: z.url({ protocol: /^https$/ }).max(2048).nullable().optional(),
  room: z.string().regex(SLUG_PATTERN),
  role: roomRoleSchema,
  iat: z.number().int(),
  exp: z.number().int(),
});
export type TicketClaims = z.infer<typeof ticketClaimsSchema>;

/** Who a connection belongs to, once its ticket has been checked, plus the ticket's ID and expiry for reuse checks. */
export const identitySchema = z.object({
  userId: z.string().min(1).max(128),
  name: z.string().min(1).max(80),
  photo: z.string().max(2048).nullable(),
  role: roomRoleSchema,
  ticketId: z.string().min(16).max(64),
  /** Seconds since epoch. */
  ticketExpiresAt: z.number().int(),
});
export type Identity = z.infer<typeof identitySchema>;

/**
 * A purge token: the website asks the room server to erase a deleted room's chat, queue and state.
 * Signed with the same secret, 60 s, single-use; it can never pass as a ticket, nor a ticket as one.
 */
export const purgeClaimsSchema = z.object({
  purpose: z.literal('purge'),
  room: z.string().regex(SLUG_PATTERN),
  jti: z.string().min(16).max(64),
  iat: z.number().int(),
  exp: z.number().int(),
});
export type PurgeClaims = z.infer<typeof purgeClaimsSchema>;

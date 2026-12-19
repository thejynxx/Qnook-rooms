-- Auth.js tables (the standard schema of @auth/drizzle-adapter for PostgreSQL).
CREATE TABLE "user" (
  "id" text PRIMARY KEY,
  "name" text,
  "email" text UNIQUE,
  "emailVerified" timestamp,
  "image" text
);

CREATE TABLE "account" (
  "userId" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "type" text NOT NULL,
  "provider" text NOT NULL,
  "providerAccountId" text NOT NULL,
  "refresh_token" text,
  "access_token" text,
  "expires_at" integer,
  "token_type" text,
  "scope" text,
  "id_token" text,
  "session_state" text,
  PRIMARY KEY ("provider", "providerAccountId")
);

CREATE TABLE "session" (
  "sessionToken" text PRIMARY KEY,
  "userId" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "expires" timestamp NOT NULL
);
CREATE INDEX "session_user_idx" ON "session" ("userId");

CREATE TABLE "verificationToken" (
  "identifier" text NOT NULL,
  "token" text NOT NULL,
  "expires" timestamp NOT NULL,
  PRIMARY KEY ("identifier", "token")
);

-- Rooms. The live state (playback, queue, chat) lives in each room's Durable Object, not here.
CREATE TABLE "rooms" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "slug" text NOT NULL UNIQUE CHECK ("slug" ~ '^[A-Za-z0-9_-]{10}$'),
  "name" text NOT NULL CHECK (char_length("name") BETWEEN 1 AND 60),
  "owner_id" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "visibility" text NOT NULL DEFAULT 'link' CHECK ("visibility" IN ('link', 'public')),
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "last_active_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX "rooms_owner_idx" ON "rooms" ("owner_id");
CREATE INDEX "rooms_public_active_idx" ON "rooms" ("visibility", "last_active_at");

CREATE TABLE "room_members" (
  "room_id" uuid NOT NULL REFERENCES "rooms"("id") ON DELETE CASCADE,
  "user_id" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "role" text NOT NULL DEFAULT 'member' CHECK ("role" IN ('host', 'member')),
  "joined_at" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("room_id", "user_id")
);
CREATE INDEX "room_members_user_idx" ON "room_members" ("user_id");

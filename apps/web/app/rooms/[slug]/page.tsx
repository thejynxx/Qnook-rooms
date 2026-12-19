import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { SLUG_PATTERN } from '@qnook-rooms/protocol';
import { DEV_SIGN_IN } from '@/lib/server-env';
import { RoomClient } from './room-client';

export const metadata: Metadata = { title: 'Room · Qnook Rooms', robots: { index: false } };

export default async function RoomPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { slug } = await params;
  if (!SLUG_PATTERN.test(slug)) notFound();
  const query = await searchParams;
  return (
    <RoomClient
      slug={slug}
      devSignIn={DEV_SIGN_IN}
      // The test player exists only under next dev, for automated tests that can't reach YouTube.
      fakePlayer={DEV_SIGN_IN && query['player'] === 'fake'}
      roomsUrl={process.env.NEXT_PUBLIC_ROOMS_URL ?? 'ws://localhost:8787'}
    />
  );
}

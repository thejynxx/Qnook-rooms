import type { Metadata } from 'next';
import { connection } from 'next/server';
import type { ReactNode } from 'react';
import './globals.css';

export const metadata: Metadata = {
  title: 'Qnook Rooms',
  description: 'Watch YouTube in sync with friends: shared rooms, a queue and chat.',
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Render per request, so every page gets the fresh CSP nonce from proxy.ts.
  await connection();
  return (
    <html lang="en">
      <body className="min-h-dvh bg-page font-sans text-ink antialiased">{children}</body>
    </html>
  );
}

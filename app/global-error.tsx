"use client";

import "./globals.css";
import { useEffect } from "react";
import * as Sentry from "@sentry/nextjs";

/**
 * Shown when a page crashes outright (it replaces the root layout, so it brings its own
 * html and body). Reports the error to Sentry when it is set up (lib/sentry.ts); the
 * digest is what to look for in the server log and in Sentry.
 */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);

  return (
    <html lang="en">
      <body className="text-body">
        <main className="flex min-h-svh flex-col items-center justify-center gap-4 bg-background p-6 text-center">
          <h1 className="text-h2 font-semibold">Something went wrong</h1>
          <p className="max-w-[420px] text-muted-foreground">
            Omnix hit an error it didn&apos;t expect. It has been recorded; trying again usually works.
          </p>
          {error.digest && <p className="font-mono text-caption text-muted-foreground">Reference: {error.digest}</p>}
          <button
            type="button"
            onClick={reset}
            className="h-10 rounded-md bg-primary px-4 font-medium text-primary-foreground"
          >
            Try again
          </button>
        </main>
      </body>
    </html>
  );
}

import { getCurrentUser } from "@/lib/auth";
import { exportAccountData } from "@/lib/export";
import { rateLimit } from "@/lib/rate-limit";

/** A large account's history can take a while to read; the response streams meanwhile. */
export const maxDuration = 300;

/**
 * GET /api/account/export: everything the signed-in account holds, as one JSON file
 * (lib/export.ts, D61). Linked from Settings → Your data.
 */
export async function GET(request: Request) {
  // A plain link starts the download, so a refusal can't be shown in place: send the browser
  // back to Settings, which explains it, rather than saving an error as the "export".
  const back = (reason: "signed-out" | "limited") =>
    Response.redirect(new URL(`/workspace/settings?export=${reason}#your-data`, request.url), 303);

  const user = await getCurrentUser();
  if (!user) return back("signed-out");
  if (!(await rateLimit(user.id, "exportPerHour")).ok) return back("limited");

  const pieces = await exportAccountData(user.id);
  if (!pieces) return back("signed-out");

  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { value, done } = await pieces.next();
        if (done) controller.close();
        else controller.enqueue(encoder.encode(value));
      } catch (error) {
        // Headers are already sent, so the download ends early and won't parse as JSON:
        // better than a file that looks complete and isn't.
        console.error("Data export failed part way:", error);
        controller.error(error);
      }
    },
    async cancel() {
      await pieces.return(undefined);
    },
  });

  const day = new Date().toISOString().slice(0, 10);
  return new Response(body, {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="omnix-export-${day}.json"`,
      // Personal data: never kept by a browser or proxy cache.
      "Cache-Control": "no-store",
    },
  });
}

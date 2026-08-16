import { NextResponse } from "next/server";
import { X_HANDLE } from "@/lib/identity";
import { followersPage } from "@/lib/twitterapi";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * One page of followers. The client drives the loop because the cache it is
 * syncing against lives in localStorage, and incremental sync needs to stop the
 * moment it recognises a name.
 */
export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const cursor = typeof body?.cursor === "string" ? body.cursor : undefined;
    const page = await followersPage(X_HANDLE, cursor);
    return NextResponse.json(page);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}

import { NextResponse } from "next/server";
import { X_HANDLE } from "@/lib/identity";
import { userListPage } from "@/lib/twitterapi";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * One page of my followings or followers. The client drives the loop, like
 * /api/followers, because the cache it syncs against lives in localStorage and
 * incremental sync stops the moment it recognises an id.
 */
export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const list = body?.list === "followers" ? "followers" : "followings";
    const cursor = typeof body?.cursor === "string" ? body.cursor : undefined;
    return NextResponse.json(await userListPage(list, X_HANDLE, cursor));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}

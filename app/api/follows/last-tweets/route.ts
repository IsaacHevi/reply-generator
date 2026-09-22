import { NextResponse } from "next/server";
import { lastTweetAt } from "@/lib/twitterapi";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * The inactive tab's optional bootstrap: one call per account. The client sends
 * one username at a time so it can show progress and stop mid-run.
 */
export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const userName = typeof body?.userName === "string" ? body.userName.trim() : "";
    if (!userName) return NextResponse.json({ error: "userName is required" }, { status: 400 });
    return NextResponse.json({ lastAt: await lastTweetAt(userName) });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}

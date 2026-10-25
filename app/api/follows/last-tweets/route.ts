import { NextResponse } from "next/server";
import { getUserLastTweets } from "@/lib/twitterapi";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Check an account's recent activity: newest createdAt or unavailable reason.
 */
export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const userName = typeof body?.userName === "string" ? body.userName.trim() : "";
    if (!userName) return NextResponse.json({ error: "userName is required" }, { status: 400 });
    const result = await getUserLastTweets(userName);
    return NextResponse.json(result);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}

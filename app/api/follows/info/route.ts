import { NextResponse } from "next/server";
import { X_HANDLE } from "@/lib/identity";
import { userCounts } from "@/lib/twitterapi";

export const dynamic = "force-dynamic";

/** My reported follower / following totals. One call, for the drift check. */
export async function POST() {
  try {
    return NextResponse.json(await userCounts(X_HANDLE));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}

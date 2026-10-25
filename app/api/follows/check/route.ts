import { NextResponse } from "next/server";
import { X_HANDLE } from "@/lib/identity";
import { checkFollowRelationship } from "@/lib/twitterapi";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Verify whether a target user follows or is followed by X_HANDLE.
 */
export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const targetUserName = typeof body?.targetUserName === "string" ? body.targetUserName.trim() : "";
    if (!targetUserName) {
      return NextResponse.json({ error: "targetUserName is required" }, { status: 400 });
    }
    const rel = await checkFollowRelationship(X_HANDLE, targetUserName);
    return NextResponse.json(rel);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}

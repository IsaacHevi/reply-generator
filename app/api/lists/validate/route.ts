import { NextResponse } from "next/server";
import { extractListId } from "@/lib/lists";
import { listMembers } from "@/lib/twitterapi";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const id = extractListId(body?.url ?? "");
    if (!id) return NextResponse.json({ error: "no list id in that url" }, { status: 400 });

    const { count, hasMore, names, listName } = await listMembers(id);
    if (!count) return NextResponse.json({ error: "that list has no members i can see" }, { status: 404 });

    return NextResponse.json({
      id,
      count,
      hasMore,
      names: names.slice(0, 12),
      // The endpoint doesn't return a list name, so the id is the fallback label.
      label: listName || id,
    });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}

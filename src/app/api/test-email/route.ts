import { NextResponse } from "next/server";
import { sendTestEmail } from "@/lib/notify/email";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST() {
  try {
    const to = await sendTestEmail();
    return NextResponse.json({ ok: true, to });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 400 },
    );
  }
}

import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

const API_BASE = process.env.NEXT_PUBLIC_API_BASE_URL || "https://api.sansekai.my.id/api";

// Open /api/health on your deployed site to see whether the upstream API answers it.
export async function GET() {
  const started = Date.now();
  try {
    const res = await fetch(`${API_BASE}/dramabox/latest?lang=id`, {
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    return NextResponse.json({ upstreamOk: res.ok, upstreamStatus: res.status, ms: Date.now() - started });
  } catch (error) {
    return NextResponse.json({ upstreamOk: false, error: String(error), ms: Date.now() - started });
  }
}

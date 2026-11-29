import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import {
  clearSessionCookie,
  getSessionCookieToken,
} from "@/modules/auth/cookies";
import { revokeSession } from "@/modules/auth/session";

export async function POST() {
  try {
    const token = await getSessionCookieToken();
    if (token) {
      await revokeSession(db, token);
    }
    await clearSessionCookie();
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Logout error:", error);
    await clearSessionCookie();
    return NextResponse.json({ ok: true });
  }
}

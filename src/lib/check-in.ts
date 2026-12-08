/**
 * Health check-in storage shared by onboarding and sign-in.
 *
 * Deliberately not a `"use server"` module: these functions trust the user id
 * they are given, so they must never be callable from the browser.
 */

import { cookies } from "next/headers";

import { prisma } from "./db";
import { computeTrack, type Track } from "./domain";
import { healthCheckInSchema, signUpSchema } from "./validation";

export const PENDING_CHECKIN_COOKIE = "evergrace_pending_checkin";

export const PENDING_CHECKIN_COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: "lax",
  path: "/",
  maxAge: 60 * 60 * 2,
} as const;

/** Answers waiting for the owner of `email` to prove it by signing in. */
const claimedCheckInSchema = healthCheckInSchema.merge(signUpSchema);

export async function persistCheckIn(
  userId: string,
  answers: { mobility: string; surgery: string; dizzy: string; joints: string },
  track: Track,
): Promise<void> {
  await prisma.$transaction([
    prisma.healthCheckIn.upsert({
      where: { userId },
      update: { ...answers, computedTrack: track, answeredAt: new Date() },
      create: { userId, ...answers, computedTrack: track },
    }),
    prisma.user.update({ where: { id: userId }, data: { track } }),
  ]);
}

/**
 * Saves the pending check-in to a member who has just signed in, if this
 * browser submitted it for that same address. Returns what changed, or null.
 */
export async function applyPendingCheckIn(userId: string, email: string) {
  const store = await cookies();
  const pending = claimedCheckInSchema.safeParse(parseJson(store.get(PENDING_CHECKIN_COOKIE)?.value));
  if (!pending.success || pending.data.email !== email) return null;

  const { email: _email, name, age, ...answers } = pending.data;
  const track = computeTrack(answers);

  await persistCheckIn(userId, answers, track);
  if (name !== undefined || age !== undefined) {
    await prisma.user.update({ where: { id: userId }, data: { name, age } });
  }
  store.delete(PENDING_CHECKIN_COOKIE);

  return { track, ...(name !== undefined && { name }), ...(age !== undefined && { age }) };
}

function parseJson(raw: string | undefined): unknown {
  if (!raw) return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

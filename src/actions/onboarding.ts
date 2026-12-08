"use server";

import { cookies } from "next/headers";

import { getViewer, issueMagicLink, normalizeEmail } from "@/lib/auth";
import {
  PENDING_CHECKIN_COOKIE,
  PENDING_CHECKIN_COOKIE_OPTIONS,
  persistCheckIn,
} from "@/lib/check-in";
import { prisma } from "@/lib/db";
import { computeTrack, type Track } from "@/lib/domain";
import { MagicLinkRateLimitError } from "@/lib/rate-limit";
import { getVideoReturnPath } from "@/lib/search-params";
import { healthCheckInSchema, signUpSchema } from "@/lib/validation";

export type CheckInResult = {
  ok: boolean;
  track?: Track;
  message?: string;
  fieldErrors?: Record<string, string>;
};

/**
 * Step 1 of onboarding (spec §6.2): the answers are scored **server-side** —
 * the client never decides a member's track — and stashed in a short-lived
 * cookie so they survive the account-creation round trip.
 */
export async function submitHealthCheckIn(input: unknown): Promise<CheckInResult> {
  const parsed = healthCheckInSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, message: "Please answer every question." };
  }

  const track = computeTrack(parsed.data);
  const viewer = await getViewer();

  if (viewer) {
    await persistCheckIn(viewer.id, parsed.data, track);
    return { ok: true, track };
  }

  const store = await cookies();
  store.set(
    PENDING_CHECKIN_COOKIE,
    JSON.stringify({ ...parsed.data, track }),
    PENDING_CHECKIN_COOKIE_OPTIONS,
  );
  return { ok: true, track };
}

/**
 * Step 2: create the account from the result screen and send the magic link.
 *
 * Anyone can call this with any address, so it never changes an account that
 * already exists. A new account gets the answers at once, so its track is set
 * on whichever device opens the link. In every case the answers also stay in
 * the cookie, tied to the address, and are saved when this browser signs in
 * with it (see `applyPendingCheckIn`). The response is the same either way, so
 * it does not reveal who is registered.
 */
export async function createAccountFromCheckIn(
  _prev: unknown,
  formData: FormData,
): Promise<CheckInResult & { devUrl?: string }> {
  const parsed = signUpSchema.safeParse({
    email: formData.get("email"),
    name: formData.get("name") || undefined,
    age: formData.get("age") || undefined,
  });
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      fieldErrors[String(issue.path[0])] = issue.message;
    }
    return { ok: false, fieldErrors };
  }

  const store = await cookies();
  const pendingRaw = store.get(PENDING_CHECKIN_COOKIE)?.value;
  if (!pendingRaw) {
    return { ok: false, message: "Your answers expired. Please run the check-in again." };
  }

  const pending = healthCheckInSchema.safeParse(JSON.parse(pendingRaw));
  if (!pending.success) {
    return { ok: false, message: "Your answers expired. Please run the check-in again." };
  }

  const track = computeTrack(pending.data);
  const email = normalizeEmail(parsed.data.email);

  const { name, age } = parsed.data;
  const { count: created } = await prisma.user.createMany({
    data: [{ email, name, age, role: "MEMBER", plan: "BASIC", track }],
    skipDuplicates: true,
  });
  if (created) {
    const user = await prisma.user.findUniqueOrThrow({ where: { email }, select: { id: true } });
    await persistCheckIn(user.id, pending.data, track);
  }

  store.set(
    PENDING_CHECKIN_COOKIE,
    JSON.stringify({ ...pending.data, email, name, age }),
    PENDING_CHECKIN_COOKIE_OPTIONS,
  );

  const next = getVideoReturnPath(formData.get("next"));
  let link: Awaited<ReturnType<typeof issueMagicLink>>;
  try {
    link = await issueMagicLink(email, next);
  } catch (error) {
    // Too many requests for this address. The pending answers stay in the
    // cookie, so the member can simply try again later.
    if (error instanceof MagicLinkRateLimitError) return { ok: false, message: error.message };
    throw error;
  }

  return {
    ok: true,
    track,
    devUrl: link.devUrl,
    message: link.delivered
      ? `Your account is ready. Check ${email} for your sign-in link.`
      : "Your account is ready. Local mode: use the link below to sign in.",
  };
}

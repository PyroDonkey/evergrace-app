import { beforeEach, describe, expect, it, vi } from "vitest";

import { applyPendingCheckIn, PENDING_CHECKIN_COOKIE } from "@/lib/check-in";

import { createAccountFromCheckIn } from "./onboarding";

const { jar, createUsers, findUser, updateUser, upsertCheckIn, issueMagicLink } = vi.hoisted(
  () => ({
    jar: new Map<string, string>(),
    createUsers: vi.fn(),
    findUser: vi.fn(),
    updateUser: vi.fn(),
    upsertCheckIn: vi.fn(),
    issueMagicLink: vi.fn(),
  }),
);

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { value: jar.get(name) } : undefined),
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
}));
vi.mock("@/lib/auth", () => ({
  getViewer: vi.fn(),
  issueMagicLink,
  normalizeEmail: (email: string) => email.trim().toLowerCase(),
}));
vi.mock("@/lib/db", () => ({
  prisma: {
    user: { createMany: createUsers, findUniqueOrThrow: findUser, update: updateUser },
    healthCheckIn: { upsert: upsertCheckIn },
    $transaction: (writes: unknown[]) => Promise.all(writes),
  },
}));

const answers = { mobility: "free", surgery: "no", dizzy: "rarely", joints: "none" };

function signUp() {
  const form = new FormData();
  form.set("email", "Member@Example.com");
  form.set("name", "Margaret");
  form.set("age", "72");
  return createAccountFromCheckIn(null, form);
}

beforeEach(() => {
  vi.clearAllMocks();
  jar.clear();
  jar.set(PENDING_CHECKIN_COOKIE, JSON.stringify(answers));
  createUsers.mockResolvedValue({ count: 1 });
  findUser.mockResolvedValue({ id: "new-member" });
  issueMagicLink.mockResolvedValue({ delivered: true });
});

describe("createAccountFromCheckIn", () => {
  it("saves the answers to a newly created account", async () => {
    expect((await signUp()).ok).toBe(true);
    expect(upsertCheckIn).toHaveBeenCalledOnce();
  });

  it("changes nothing on an account that already exists, and answers the same way", async () => {
    const forNewAddress = await signUp();
    vi.clearAllMocks();
    createUsers.mockResolvedValue({ count: 0 });

    expect(await signUp()).toEqual(forNewAddress);
    expect(updateUser).not.toHaveBeenCalled();
    expect(upsertCheckIn).not.toHaveBeenCalled();
  });
});

describe("applyPendingCheckIn", () => {
  beforeEach(async () => {
    createUsers.mockResolvedValue({ count: 0 });
    await signUp();
  });

  it("saves the answers once the same address signs in", async () => {
    expect(await applyPendingCheckIn("member-id", "member@example.com")).toEqual({
      track: "ACTIVE",
      name: "Margaret",
      age: 72,
    });
    expect(upsertCheckIn).toHaveBeenCalledOnce();
    expect(updateUser).toHaveBeenCalledWith({
      where: { id: "member-id" },
      data: { name: "Margaret", age: 72 },
    });
    expect(jar.has(PENDING_CHECKIN_COOKIE)).toBe(false);
  });

  it("ignores answers submitted for a different address", async () => {
    expect(await applyPendingCheckIn("other-id", "other@example.com")).toBeNull();
    expect(upsertCheckIn).not.toHaveBeenCalled();
    expect(updateUser).not.toHaveBeenCalled();
  });

  it.each([JSON.stringify(answers), "not json"])(
    "ignores a cookie that names no address: %s",
    async (cookie) => {
      jar.set(PENDING_CHECKIN_COOKIE, cookie);
      expect(await applyPendingCheckIn("member-id", "member@example.com")).toBeNull();
      expect(upsertCheckIn).not.toHaveBeenCalled();
    },
  );
});

import { beforeEach, describe, expect, it, vi } from "vitest";

import { issueMagicLink } from "./auth";

const { createToken, deleteTokens, sendEmail } = vi.hoisted(() => ({
  createToken: vi.fn(),
  deleteTokens: vi.fn(),
  sendEmail: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies: vi.fn() }));
vi.mock("./mail", () => ({ sendEmail, magicLinkEmail: vi.fn() }));
vi.mock("./db", () => {
  const magicLinkToken = {
    findMany: async () => [],
    create: createToken,
    deleteMany: deleteTokens,
  };
  const tx = { $executeRaw: async () => 0, magicLinkToken };
  return {
    prisma: { magicLinkToken, $transaction: (run: (client: typeof tx) => unknown) => run(tx) },
  };
});

describe("issueMagicLink", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    deleteTokens.mockResolvedValue({ count: 1 });
    sendEmail.mockResolvedValue({ delivered: true });
  });

  it("keeps the token when the email goes out", async () => {
    await issueMagicLink("member@example.com");
    expect(deleteTokens).not.toHaveBeenCalled();
  });

  it("removes the token when sending fails, so it does not count against the limit", async () => {
    sendEmail.mockRejectedValueOnce(new Error("SMTP down"));

    await expect(issueMagicLink("member@example.com")).rejects.toThrow("SMTP down");

    const { tokenHash } = createToken.mock.calls[0][0].data;
    expect(deleteTokens).toHaveBeenCalledWith({ where: { tokenHash } });
  });

  it("reports the send error even when the cleanup fails too", async () => {
    sendEmail.mockRejectedValueOnce(new Error("SMTP down"));
    deleteTokens.mockRejectedValueOnce(new Error("database down"));

    await expect(issueMagicLink("member@example.com")).rejects.toThrow("SMTP down");
  });
});

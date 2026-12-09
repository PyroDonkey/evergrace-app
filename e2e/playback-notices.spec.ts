import { PrismaClient } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";

/**
 * Pre-playback safety notice (Nursing checklist item 28), driven through the
 * browser the way a demo reviewer would try it:
 *
 *   - a signed-out visitor on a Free + Moderate video sees the notice and a
 *     sign-in form that returns them to the same video, and no player;
 *   - a signed-in viewer on a Moderate + Premium video sees both notices,
 *     confirms them once, and the video plays, also after a reload;
 *   - closing the dialog, a dropped connection and an ended session all leave
 *     the viewer able to carry on.
 *
 * Requires the seeded database (`npm run setup`). The signed-in journey uses
 * the seeded admin, because admin sign-in has a real credentials form that
 * works in a production build. The acknowledgements it records are deleted
 * before and after the spec, so it can be run again without re-seeding.
 */

const ADMIN_EMAIL = (process.env.SEED_ADMIN_EMAIL ?? "admin@evergrace.example").toLowerCase();
const ADMIN_PASSWORD = process.env.SEED_ADMIN_PASSWORD ?? "EverGrace!Admin1";

const FREE_MODERATE = "/library/standing-balance-practice";
const PREMIUM_MODERATE = "/library/tai-chi-weight-shifts";

const prisma = new PrismaClient();

async function clearAdminAcknowledgements() {
  await prisma.playbackAcknowledgement.deleteMany({ where: { member: { email: ADMIN_EMAIL } } });
}

test.beforeAll(clearAdminAcknowledgements);
test.afterAll(async () => {
  await clearAdminAcknowledgements();
  await prisma.$disconnect();
});

async function signInAsAdmin(page: Page) {
  await page.goto("/admin/login");
  await page.getByLabel("Work email").fill(ADMIN_EMAIL);
  await page.getByLabel("Password").fill(ADMIN_PASSWORD);
  await page.getByRole("button", { name: "Sign in to admin" }).click();
  await expect(page).toHaveURL(/\/admin\/reports/);
}

/** `exact` matters: the syllabus chapter triggers are also buttons. */
function playButton(page: Page) {
  return page.getByRole("button", { name: "Play", exact: true });
}

test("a signed-out visitor sees the safety notice instead of the player", async ({ page }) => {
  await page.goto(FREE_MODERATE);

  const dialog = page.getByRole("dialog", { name: "Before you play" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("Moderate intensity");
  await expect(dialog).toContainText("Sign in to confirm this notice");
  await expect(dialog.getByLabel("Your email address")).toBeVisible();

  // Both sign-in routes carry the video, so the visitor comes back to it.
  await expect(dialog.locator('input[name="next"]')).toHaveValue(FREE_MODERATE);
  await expect(dialog.getByRole("link", { name: "Create a free account" })).toHaveAttribute(
    "href",
    `/onboarding?next=${encodeURIComponent(FREE_MODERATE)}`,
  );

  await expect(playButton(page)).toHaveCount(0);
});

test("closing the notice does not start the video", async ({ page }) => {
  await page.goto(FREE_MODERATE);
  const dialog = page.getByRole("dialog", { name: "Before you play" });
  await expect(dialog).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(playButton(page)).toHaveCount(0);

  // Keyboard users land on the way back in, not at the top of the page.
  const reopen = page.getByRole("button", { name: "Read the safety notice" });
  await expect(reopen).toBeFocused();
  await reopen.click();
  await expect(dialog).toBeVisible();
});

test("the transcript can be read before confirming", async ({ page }) => {
  // The seed has no transcript on a video that needs a notice, so add a line.
  const video = await prisma.video.findUniqueOrThrow({
    where: { slug: FREE_MODERATE.split("/").pop() },
  });
  const line = await prisma.transcriptLine.create({
    data: { videoId: video.id, startSeconds: 0, text: "Hold the chair with both hands." },
  });

  try {
    await page.goto(FREE_MODERATE);
    await page.keyboard.press("Escape");
    await expect(page.getByText(line.text)).toBeVisible();
    await expect(playButton(page)).toHaveCount(0);
  } finally {
    await prisma.transcriptLine.delete({ where: { id: line.id } });
  }
});

test("closing the notice keeps the sign-in link message", async ({ page }) => {
  const email = "frank-alvarez@example.com";
  await prisma.magicLinkToken.deleteMany({ where: { email } });
  await page.goto(FREE_MODERATE);
  const dialog = page.getByRole("dialog", { name: "Before you play" });
  await dialog.getByLabel("Your email address").fill(email);
  await dialog.getByRole("button", { name: /Send my magic link/ }).click();
  // Local mode and real delivery word this differently; both name the address.
  const sent = dialog.getByText(email);
  await expect(sent).toBeVisible();

  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Read the safety notice" }).click();

  await expect(sent).toBeVisible();
});

test("a dropped connection while confirming can be retried", async ({ page }) => {
  await signInAsAdmin(page);
  await page.goto(FREE_MODERATE);
  const dialog = page.getByRole("dialog", { name: "Before you play" });
  const confirm = dialog.getByRole("button", { name: "I understand, start the video" });
  await expect(confirm).toBeVisible();

  await page.route("**/*", (route) =>
    route.request().method() === "POST" ? route.abort() : route.continue(),
  );
  await confirm.click();

  await expect(dialog.getByRole("alert")).toContainText("check your connection");
  await expect(confirm).toBeEnabled();
});

test("a session that ended is offered a way to sign in", async ({ page, context }) => {
  await signInAsAdmin(page);
  await page.goto(FREE_MODERATE);
  const dialog = page.getByRole("dialog", { name: "Before you play" });
  const confirm = dialog.getByRole("button", { name: "I understand, start the video" });
  await expect(confirm).toBeVisible();

  await context.clearCookies();
  await confirm.click();

  await expect(dialog.getByLabel("Your email address")).toBeVisible();
});

test("a signed-in viewer confirms both notices once, then the video plays", async ({ page }) => {
  await signInAsAdmin(page);
  await page.goto(PREMIUM_MODERATE);

  const dialog = page.getByRole("dialog", { name: "Before you play" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("Moderate intensity");
  await expect(dialog).toContainText("Premium session");
  await expect(playButton(page)).toHaveCount(0);

  await dialog.getByRole("button", { name: "I understand, start the video" }).click();

  await expect(dialog).toBeHidden();
  await expect(playButton(page)).toBeVisible();

  // The acknowledgement is stored, not remembered by the browser tab.
  await page.reload();
  await expect(playButton(page)).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Before you play" })).toHaveCount(0);
});

test("a gentle free video still plays with no notice", async ({ page }) => {
  await page.goto("/library/seated-balance-and-breathing");
  await expect(playButton(page)).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Before you play" })).toHaveCount(0);
});

import { expect, test, type BrowserContext, type Page } from "playwright/test";

const APP_ROUTES = [
  "/dashboard",
  "/tracking",
  "/locate",
  "/geofences",
  "/tasks",
  "/tasks/task-002",
  "/shipments",
  "/history?trip=trip-002",
  "/vehicles",
  "/drivers",
  "/accidents",
  "/reports",
  "/snapshots",
  "/dashcam",
  "/control",
  "/settings",
];

async function authorize(context: BrowserContext) {
  await context.addCookies([
    {
      name: "vanguard-local-session",
      value: "1",
      domain: "localhost",
      path: "/",
      sameSite: "Lax",
    },
  ]);
}

async function expectNoHorizontalOverflow(page: Page) {
  const widths = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
  }));
  expect(widths.scroll).toBeLessThanOrEqual(widths.client);
}

test("protected routes redirect to the local workspace gate", async ({ page }) => {
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole("button", { name: "Buka workspace" })).toBeVisible();
});

test("primary routes render without page errors or desktop overflow", async ({ context }) => {
  await authorize(context);

  for (const route of APP_ROUTES) {
    const page = await context.newPage();
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));

    const response = await page.goto(route, { waitUntil: "domcontentloaded" });
    expect(response?.status(), route).toBe(200);
    await expect(page.locator("body"), route).toBeVisible();
    await expectNoHorizontalOverflow(page);
    expect(pageErrors, route).toEqual([]);
    await page.close();
  }
});

test("selection URL contracts select the requested entities", async ({ context, page }) => {
  await authorize(context);

  await page.goto("/tasks?task=task-002");
  await expect(page.getByText("OPS-2026-002").first()).toBeVisible();

  await page.goto("/history?trip=trip-002");
  await expect(page.locator("select")).toHaveValue("trip-002");

  await page.goto("/history?trip=invalid");
  await expect(
    page.getByRole("heading", { name: "Perjalanan tidak ditemukan" })
  ).toBeVisible();

  await page.goto("/dashboard");
  const attentionLinks = page.locator('a[href^="/tracking?focus="]');
  expect(await attentionLinks.count()).toBeGreaterThan(0);
  for (const href of await attentionLinks.evaluateAll((links) =>
    links.map((link) => link.getAttribute("href"))
  )) {
    expect(href).toMatch(/^\/tracking\?focus=\d+$/);
  }

  await attentionLinks.first().click();
  await expect(page).toHaveURL(/\/tracking\?focus=\d+$/);
});

test("Add Task creates and persists a shipment task", async ({ context, page }) => {
  await authorize(context);
  await page.goto("/tasks");
  await page.evaluate(() => {
    localStorage.removeItem("vanguard-geozones-v1");
    localStorage.removeItem("vanguard-route-templates-v1");
  });
  await page.evaluate(() => localStorage.removeItem("vanguard-work-orders-v1"));
  await page.reload();

  await expect(page.getByRole("columnheader", { name: "Origin" })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Posisi saat ini" })).toBeVisible();
  await page.getByRole("button", { name: "Add Task" }).click();
  await expect(page.getByRole("heading", { name: "Add Task" })).toBeVisible();
  await page.getByLabel("Rute From - To").selectOption({ label: "Cikarang - Tanjung Priok" });
  await page.getByLabel("Grup operasi").fill("Distribusi Nasional");
  await page.getByRole("button", { name: "Buat tugas" }).click();

  await expect(page.getByText("Cikarang - Tanjung Priok", { exact: true }).first()).toBeVisible();
  await expect(page.getByText(/WO-\d{8}-001/).first()).toBeVisible();
  await expect(page.getByText("-6.20880, 106.84560", { exact: true }).first()).toBeVisible();
  await page.reload();
  await expect(page.getByText("Cikarang - Tanjung Priok", { exact: true }).first()).toBeVisible();

  await page.goto("/shipments");
  const shipmentRow = page.getByRole("row").filter({ hasText: "Cikarang" }).last();
  await expect(shipmentRow).toContainText("Tanjung Priok");
  await shipmentRow.click();
  await expect(page.getByText("Rute rencana", { exact: true })).toBeVisible();
});

test("geofence route UI keeps automatic completion unavailable before backend sync", async ({ context, page }) => {
  await authorize(context);
  await page.goto("/tasks");
  await page.getByRole("button", { name: "Add Task" }).click();
  const completion = page.getByLabel("Penyelesaian tugas");
  await expect(completion.locator('option[value="geofence"]')).toHaveAttribute("disabled", "");
});

test("task columns can be configured and persist", async ({ context, page }) => {
  await authorize(context);
  await page.goto("/tasks");
  await page.evaluate(() => localStorage.removeItem("vanguard-task-monitor-columns-v1"));
  await page.reload();

  await page.getByRole("button", { name: "Kolom" }).click();
  await expect(page.getByRole("heading", { name: "Atur kolom Task Monitor" })).toBeVisible();
  await page.getByRole("button", { name: "Tambah Pengemudi" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Selesai", exact: true }).click();

  await expect(page.getByRole("columnheader", { name: "Pengemudi" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("columnheader", { name: "Pengemudi" })).toBeVisible();
});

test("shipment columns can be configured, persist, and reset", async ({ context, page }) => {
  await authorize(context);
  await page.goto("/shipments");
  await page.evaluate(() => localStorage.removeItem("vanguard-shipment-columns-v1"));
  await page.reload();

  await page.getByRole("button", { name: "Kolom" }).click();
  const dialog = page.getByRole("dialog", { name: "Atur kolom perjalanan" });
  await dialog.getByRole("checkbox", { name: "Grup" }).uncheck();
  await dialog.getByRole("button", { name: "Selesai" }).click();
  await expect(page.getByRole("columnheader", { name: "Grup", exact: true })).toHaveCount(0);

  await page.reload();
  await expect(page.getByRole("columnheader", { name: "Grup", exact: true })).toHaveCount(0);

  await page.getByRole("button", { name: "Kolom" }).click();
  await page.getByRole("button", { name: "Reset" }).click();
  await page.getByRole("button", { name: "Selesai" }).click();
  await expect(page.getByRole("columnheader", { name: "Grup", exact: true })).toBeVisible();
});

test("core operational pages do not overflow at 768px", async ({ context }) => {
  await authorize(context);
  const page = await context.newPage();
  await page.setViewportSize({ width: 768, height: 900 });

  for (const route of ["/dashboard", "/tracking", "/tasks", "/history?trip=trip-002"] ) {
    await page.goto(route, { waitUntil: "domcontentloaded" });
    await expectNoHorizontalOverflow(page);
  }
});

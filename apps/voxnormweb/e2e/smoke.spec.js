// Real browser smoke test against the built app (vite preview): boot, shared
// shell, cross-origin isolation, and the controls' initial state.
import { test, expect } from "@playwright/test";

test("app boots with the workspace and a disabled run button", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#viewer")).toBeVisible();
  await expect(page.locator("#runButton")).toBeDisabled();
  await expect(page.locator("#statusText")).toHaveText("Drag and drop files");
});

test("shared app bar owns information actions and theme", async ({ page }) => {
  await page.goto("/");
  const bar = page.locator(".nd-app-bar:visible");
  await expect(bar).toHaveCount(1);
  await expect(page.locator("#controls > #aboutBtn")).toBeHidden();
  await bar.getByRole("button", { name: "About", exact: true }).click();
  await expect(page.locator("#infoDialog")).toBeVisible();
  await expect(page.locator("#infoDialog")).toContainText("Site effects are not removed");
  await page.locator("#infoDialog").getByRole("button", { name: "Close" }).click();
});

test("page is cross-origin isolated (COOP/COEP active)", async ({ page }) => {
  await page.goto("/");
  expect(await page.evaluate(() => self.crossOriginIsolated === true)).toBe(true);
});

test("raw data is the only input, with its settings under Advanced settings and the store under Normative models", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#rawDropZone")).toBeVisible();
  await expect(page.locator("input[name=inputMode]")).toHaveCount(0);
  await expect(page.locator("#mapsMode")).toHaveCount(0);
  await expect(page.locator("#readoutTime")).toHaveCount(0);
  await expect(page.locator("#modelSection #storeUrl")).toBeVisible();
  await expect(page.locator("#advancedSettings #storeUrl")).toHaveCount(0);
  await page.locator("#advancedSettings > summary").click();
  await expect(page.locator("#advancedSettings #correction")).toBeVisible();
  const threads = await page.evaluate(() => Math.min(8, navigator.hardwareConcurrency || 1));
  await expect(page.locator("#threads")).toHaveValue(String(threads));
  const hint = await page.locator("#rawMode > p.nd-hint").evaluate((p) => p.firstChild.textContent.trim());
  expect(hint.length).toBeLessThanOrEqual(90);
});

test("raw picks add up, and removing them clears the acquisition fields", async ({ page }) => {
  await page.goto("/");
  const file = (name, text = "") => ({ name, mimeType: "application/octet-stream", buffer: Buffer.from(text) });
  const sidecar = JSON.stringify({ PhaseEncodingDirection: "j-", TotalReadoutTime: 0.05 });
  await page.locator("#rawInput").setInputFiles([file("sub-1_T1w.nii.gz")]);
  await page.locator("#rawInput").setInputFiles([
    file("sub-1_dwi.nii.gz"), file("sub-1_dwi.bval", "0 1000 1000"), file("sub-1_dwi.bvec", "1 0 0\n0 1 0\n0 0 1"), file("sub-1_dwi.json", sidecar),
  ]);
  await expect(page.locator("#rawFileList")).toContainText("T1: sub-1_T1w.nii.gz");
  await expect(page.locator("#rawFileList")).toContainText("DWI: sub-1_dwi.nii.gz (3 volumes)");
  await expect(page.locator("#peDirection")).toHaveValue("j-");
  await page.locator("#clearRawButton").click();
  await expect(page.locator("#rawFileList")).toBeHidden();
  await expect(page.locator("#peDirection")).toHaveValue("");
});

import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Locator, test } from "@playwright/test";
import { openDatabase } from "../../src/core/storage/db";
import { SettingsStore } from "../../src/core/storage/settingsStore";
import { setCurrentLanguage } from "../../src/shared/i18n/current";
import "../helpers/everyLanguage";
import { scratchDir } from "../helpers/scratchDirs";
import { launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { arrangeMacUpdates } from "./macUpdateFixture";
import { heroShot, regionShot } from "./pictures";
import { runFromSearch } from "./windowKeys";

/** Throwaway: photographs the Version row and its shown release notes in each language. */
const TAGS = ["de", "fr", "ru", "ja", "ar", "es", "pt-BR", "pl", "cs", "vi", "ko", "zh-Hans", "zh-Hant", "en"];
const VERSION = (JSON.parse(readFileSync("package.json", "utf8")) as { version: string }).version;
const HERO = process.env.ZZ_HERO === "1" || existsSync("tests/e2e/zz-hero");

for (const tag of TAGS)
  test(`the version names in ${tag}`, async () => {
    test.setTimeout(180_000);
    const out = test.info().outputPath("evidence");
    mkdirSync(out, { recursive: true });
    const userDataDir = scratchDir("infinitary-version-name-");
    const db = openDatabase(userDataDir);
    const settings = new SettingsStore(db);
    settings.setAppearance({ theme: "dark", language: tag });
    const now = Date.now();
    const delivery = (at: number, ids: string[], cardId: string) => ({
      boundary: { version: null, source: null },
      entryIds: ids,
      coverage: "complete" as const,
      cardId,
      deliveredAt: at,
    });
    settings.setReleaseTracking({
      ...settings.getReleaseTracking(),
      profile: "legacy",
      baseline: { version: VERSION, source: null, recordedAt: now - 3_600_000 },
      deliveries: {
        "0.1.30": delivery(now - 2 * 86_400_000, ["a"], "card-note-0130"),
        "0.1.30-alpha.4": delivery(now - 9 * 86_400_000, [], "card-note-alpha4"),
        "0.1.29": delivery(now - 30 * 86_400_000, ["b"], "card-note-0129"),
      },
    });
    db.close();
    setCurrentLanguage(tag);
    const launched = await launchApp({ userDataDir, withMockProvider: true, deviceScaleFactor: 2 });
    const { app, page } = launched;
    const words: string[] = [];
    try {
      await resizeWindow(app, page, { width: 1280, height: 800 });
      await arrangeMacUpdates(launched, "0.1.30", { stable: "0.1.30" });
      await expect(page.locator("html")).toHaveAttribute("lang", tag);
      await runFromSearch(app, page, "updates.check");
      const version: Locator = page.locator('[data-setting="version"]');
      await expect(version.locator('[data-update-step="current"]')).toBeVisible();
      await expect(version.locator("[data-release-note]")).toHaveCount(3);
      words.push((await version.innerText()).replace(/\s+/g, " "));
      await regionShot(version, join(out, `version-notes-${tag}.png`));
      if (HERO && tag === "de") {
        await heroShot(app, page, { region: version, anchors: [page.locator('[data-setting="update-channel"]')], name: "version-name-in-your-language" });
        for (const theme of ["dark", "light"])
          copyFileSync(
            `release-notes/pictures/version-name-in-your-language-${theme}.webp`,
            join(out, `version-name-in-your-language-${theme}.webp`),
          );
      }
    } finally {
      setCurrentLanguage("en");
      writeFileSync(join(out, `words-${tag}.txt`), `${words.join("\n")}\n`);
      await launched.close();
    }
  });

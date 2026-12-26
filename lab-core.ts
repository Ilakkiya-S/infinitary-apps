// Lab for outside issue #828: the task browser's first screenshot on a Linux
// computer with no screen. The version's own core (TaskBrowsers, its guard and
// its 30 s command limit) over its own Electron host, on the display the work
// mode starts for itself, with the work mode's own switches (src/main/work.ts).
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { app, BrowserWindow, nativeImage } from "electron";
import { TaskBrowsers } from "./src/core/browser/taskBrowsers";
import { createTaskBrowserHost } from "./src/main/host/taskBrowser";
import { startOwnDisplay } from "./src/main/ownDisplay";

const OUT = process.env.LAB_OUT as string;
const LABEL = process.env.LAB_LABEL ?? "run";
const ROUNDS = Number(process.env.LAB_ROUNDS ?? 1);
const VARIANT = process.env.LAB_VARIANT ?? "none"; // none | showInactive
const SHOTS = (process.env.LAB_SHOTS ?? "1,2,full,scroll,bottom").split(",");
mkdirSync(OUT, { recursive: true });
const t0 = Date.now();
const log = (line: string) => {
  const text = `${((Date.now() - t0) / 1000).toFixed(3)} ${line}`;
  appendFileSync(join(OUT, `${LABEL}.log`), `${text}\n`);
  process.stdout.write(`${text}\n`);
};
app.disableHardwareAcceleration();
app.commandLine.appendSwitch("in-process-gpu");
app.commandLine.appendSwitch("enable-features", "NetworkServiceInProcess2");
app.setPath("userData", join(OUT, `${LABEL}-data`, "chromium"));
app.on("window-all-closed", () => {});
const before = process.env.DISPLAY ?? "";
const own = await startOwnDisplay({
  platform: process.platform,
  env: process.env,
  chromiumPlatform: app.commandLine.getSwitchValue("ozone-platform"),
  dataDir: join(OUT, `${LABEL}-data`),
});

const TOP = [208, 0, 0], MIDDLE = [0, 0, 208], BOTTOM = [0, 160, 0];
const band = (rgb: number[]) => `<div style="height:800px;background:rgb(${rgb.join(",")})"></div>`;
const SITE = `<!doctype html><title>Pictures</title><style>body{margin:0;background:#fff}</style>${band(TOP)}${band(MIDDLE)}${band(BOTTOM)}`;

// The picture's own pixels: each 800-row band's share of rows in its colour.
function read(path: string, want: number[][]) {
  const image = nativeImage.createFromPath(path);
  const { width, height } = image.getSize();
  const bitmap = image.toBitmap();
  let right = 0;
  for (let y = 0; y < height; y++) {
    const i = (y * width + Math.floor(width / 2)) * 4;
    const rgb = [bitmap[i + 2], bitmap[i + 1], bitmap[i]];
    const expected = want[Math.min(want.length - 1, Math.floor((y * want.length) / height))];
    if (rgb.every((v, n) => Math.abs((v ?? -999) - expected[n]) <= 24)) right += 1;
  }
  return { width, height, whole: right === height, rightRows: right };
}

async function main() {
  const site = createServer((_q, s) => { s.writeHead(200, { "content-type": "text/html" }); s.end(SITE); });
  await new Promise<void>((r) => site.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(site.address() as { port: number }).port}/`;
  log(`electron ${process.versions.electron} chrome ${process.versions.chrome} arch=${process.arch} DISPLAY before="${before}" own=${own.kind === "started" ? own.display : JSON.stringify(own)} variant=${VARIANT}`);
  const browsers = new TaskBrowsers({
    host: createTaskBrowserHost(),
    evidenceDir: (id: string) => join(OUT, `${LABEL}-pictures`, id),
  } as never);
  const results: Record<string, unknown>[] = [];
  for (let round = 1; round <= ROUNDS; round++) {
    const id = `fresh-${round}`;
    const driver = browsers.forTask(id);
    const opening = Date.now();
    const opened = (await driver.navigate({ url } as never)) as { text: string; refused?: boolean };
    const engine = (browsers as unknown as { browsers: Map<string, { current: { page: { engine?: unknown } } }> }).browsers.get(id)?.current.page.engine;
    log(`round ${round} opened in ${Date.now() - opening} ms refused=${opened.refused === true} engine=${JSON.stringify(engine)}`);
    if (opened.refused) log(`  ${opened.text.slice(0, 300)}`);
    const win = BrowserWindow.getAllWindows().at(-1);
    log(`  Electron windows=${BrowserWindow.getAllWindows().length} visible=${win?.isVisible()}`);
    if (VARIANT === "showInactive") win?.showInactive();
    for (const shot of SHOTS) {
      if (shot === "scroll") {
        const s = Date.now();
        await driver.act({ action: "scroll", direction: "bottom" } as never);
        log(`  scrolled to the bottom in ${Date.now() - s} ms`);
        continue;
      }
      const started = Date.now();
      const answer = (await driver.capture({ name: `shot-${shot}`, ...(shot === "full" ? { fullPage: true } : {}) } as never)) as { text: string; refused?: boolean; picture?: { path: string } };
      const ms = Date.now() - started;
      const saved = /Saved .*? as (.+?\.png) \(/.exec(answer.text)?.[1];
      const want = shot === "full" ? [TOP, MIDDLE, BOTTOM] : shot === "bottom" ? [BOTTOM] : [TOP];
      const picture = saved ? read(saved, want) : undefined;
      results.push({ round, shot, ms, answered: !!saved, engine, ...(picture ?? { said: answer.text.slice(0, 200) }) });
      log(`shot ${shot}: ${saved ? `ANSWERED in ${ms} ms ${JSON.stringify(picture)}` : `FAILED after ${ms} ms: ${answer.text.slice(0, 160)}`}`);
    }
    await driver.close();
  }
  writeFileSync(join(OUT, `${LABEL}.json`), JSON.stringify({ electron: process.versions.electron, chrome: process.versions.chrome, arch: process.arch, display: own.kind, variant: VARIANT, results }, null, 1));
  log("done");
  if (own.kind === "started") own.stop();
  app.exit(0);
}
void app.whenReady().then(main).catch((error) => { log(`lab failed ${error?.stack ?? error}`); app.exit(2); });

import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { openDatabase } from "../../src/core/storage/db";
import { scratchDir } from "../helpers/scratchDirs";
import { type GitHubStub, seedGitHubSignIn, startGitHubStub } from "./githubStub";
import { type LaunchedApp, launchApp, SHORT_TICK } from "./launch";
import { resizeWindow } from "./layout";
import { SPAWN_PROMPT_MARKER } from "./mockProvider";
import { heroShot, regionShot, windowShot } from "./pictures";
import { seedProject } from "./projectSeed";
import { promptInput } from "./prompt";
import { activityFrame, dockFrameElement } from "./rails";
import {
  MOCK_SELF_MERGE_QUESTION_TITLE,
  SELF_MERGE_NOTE_PROMPT_MARKER,
  SELF_MERGE_QUESTION_MARKER,
  heldQuestionPictures,
} from "./scenarios/heldQuestionPictures";
import { shownCard } from "./stack";

// Diagnostic pictures only: a merge that merges on its own while its crewmate's question is open.

const git = (...args: string[]) => execFileSync("git", args, { stdio: "pipe" }).toString().trim();
let launched: LaunchedApp;
let github: GitHubStub;
test.afterEach(async () => {
  await launched?.close();
  await github?.close();
});

function seedMeterlab(userDataDir: string): string {
  const bare = join(userDataDir, "github-meterlab.git");
  git("init", "--bare", "--initial-branch=main", bare);
  const dir = join(userDataDir, "meterlab");
  const origin = "https://github.com/octo/meterlab.git";
  git("init", "--initial-branch=main", dir);
  git("-C", dir, "config", "user.name", "Test");
  git("-C", dir, "config", "user.email", "test@localhost");
  mkdirSync(join(dir, ".github/workflows"), { recursive: true });
  writeFileSync(
    join(dir, ".github/workflows/verify.yml"),
    "name: verify\non:\n  workflow_dispatch:\njobs:\n  check:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo verified\n",
  );
  git("-C", dir, "add", ".github/workflows/verify.yml");
  git("-C", dir, "commit", "-m", "chore: seed verification");
  git("-C", dir, "remote", "add", "origin", origin);
  git("-C", dir, "config", `url.${bare}.insteadOf`, origin);
  git("-C", dir, "push", "origin", "HEAD:refs/heads/main");
  const db = openDatabase(userDataDir);
  seedProject(db, {
    id: "repo-meterlab",
    path: dir,
    name: "meterlab",
    setupKind: "clone",
    origin,
    runsOn: null,
    delivery: "direct-pr",
    autonomy: true,
    rigor: "quick",
    addedAt: 1,
  });
  db.close();
  return bare;
}

test("pictures Activity when an open question holds a merge that merges on its own", async () => {
  test.setTimeout(4 * 60_000);
  const userDataDir = scratchDir("infinitary-held-question-");
  const bare = seedMeterlab(userDataDir);
  seedGitHubSignIn(userDataDir);
  github = await startGitHubStub();
  github.headOf((branch) => git("-C", bare, "rev-parse", `refs/heads/${branch}`));
  launched = await launchApp({
    withMockProvider: true,
    scenarios: [heldQuestionPictures],
    userDataDir,
    env: { ...github.env, ...SHORT_TICK },
  });
  const { page } = launched;
  await resizeWindow(launched.app, page, { width: 1280, height: 900 });
  const input = promptInput(page);
  await input.click();
  await input.fill(
    `${SPAWN_PROMPT_MARKER} meterlab ${SELF_MERGE_NOTE_PROMPT_MARKER} ${SELF_MERGE_QUESTION_MARKER}`,
  );
  await input.press("Enter");
  await expect(shownCard(page, MOCK_SELF_MERGE_QUESTION_TITLE)).toBeVisible({ timeout: 60_000 });
  const line = activityFrame(page)
    .locator("[data-feed-row]")
    .filter({ hasText: /Cannot merge yet/ })
    .last();
  await expect(line).toBeVisible({ timeout: 90_000 });
  expect(github.merges()).toEqual([]);
  const evidence = test.info().outputPath("evidence");
  mkdirSync(evidence, { recursive: true });
  writeFileSync(join(evidence, "activity-line.txt"), `${await line.innerText()}\n`);
  const dock = dockFrameElement(page, "activity");
  await regionShot(dock, join(evidence, "activity-held-question.png"));
  await regionShot(line, join(evidence, "activity-line-held-question.png"));
  await windowShot(page, join(evidence, "window-held-question.png"));
  await heroShot(launched.app, page, {
    region: line,
    name: "kept-merge-names-open-question",
    dir: join(evidence, "hero"),
  });
});

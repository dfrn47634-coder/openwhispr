const { _electron } = require("playwright-core");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");

assert.equal(process.platform, "win32");
assert.equal(process.arch, "x64");
assert.equal(process.env.QA_ENVIRONMENT, "github-hosted");
const root = process.env.RUNNER_TEMP;
const executablePath = path.join(root, "candidate", "OpenWhispr", "OpenWhispr.exe");
const mode = process.argv[2];
const upgrade = mode === "upgrade" || mode === "seed-baseline";
const marker = path.join(root, upgrade ? "baseline-id.txt" : "note-id.txt");
const sample = upgrade
  ? "Before the upgrade, the order was 193."
  : "The orchard delivery is on Thursday at noon.";
const settings = {
  authenticationSkipped: true,
  skipAuth: true,
  onboardingCompleted: true,
  useLocalWhisper: true,
  localTranscriptionProvider: "nvidia",
  parakeetModel: "orukeet-v0.1.0",
  dictationAgentMode: "local",
  dictationAgentModel: "qwen3.5-0.8b-q4_k_m",
  dictationAgentProvider: "qwen",
  _dictationAgentSeeded: true,
  voiceAgentScreenContext: false,
  voiceCallLanguage: "en",
  preferredLanguage: "en",
  autoPaste: false,
  analyticsEnabled: false,
  meetingDetectionEnabled: false,
  autoStart: false,
  uiLanguage: "en",
  useDictationAgent: true,
  dictationAgentDisableThinking: true,
};

async function renderer(app, isAgent = false) {
  for (let attempt = 0; attempt < 120; attempt++) {
    for (const page of app.windows()) {
      if (
        !page.url().startsWith("file:") ||
        (isAgent ? !page.url().includes("agent=true") : new URL(page.url()).search)
      )
        continue;
      const ready = await page
        .evaluate(
          () =>
            !!window.electronAPI?.openAgentWindow &&
            !!document.querySelector("#root :is(button,textarea,svg,[role])")
        )
        .catch(() => false);
      if (ready) return page;
    }
    await delay(500);
  }
  console.log(
    "Window queries",
    app.windows().map((p) => p.url().split("?")[1] || "main")
  );
  throw Error("No populated renderer with the app preload for " + mode);
}

async function voice(agent) {
  const button = (name) => agent.getByRole("button", { name, exact: true }).first();
  await agent.evaluate(() => {
    const qa = (window.qa = { tracks: [], transcripts: [], samples: 0, errors: [] });
    const media = navigator.mediaDevices;
    const capture = media.getUserMedia.bind(media);
    media.getUserMedia = async (constraints) => {
      const stream = await capture(constraints);
      qa.tracks.push(...stream.getAudioTracks());
      return stream;
    };
    window.electronAPI.voiceConversation.onEvent((event) => {
      if (event.type === "error") qa.errors.push(event.stage);
      if (event.type === "transcript") {
        qa.transcripts.push(event.text);
        qa.heard ??= performance.now();
        qa.sttMs ??= event.sttMs;
      }
      if (
        event.type === "tts-audio" &&
        qa.heard &&
        event.samples.some((x) => Math.abs(x) > 0.0001)
      ) {
        qa.samples += event.samples.length;
        qa.firstAudio ??= performance.now();
      }
    });
  });
  const start = Date.now();
  console.log(
    "Voice readiness",
    await agent.evaluate(() =>
      window.electronAPI.voiceConversation.getReadiness({
        language: "en",
        preferredParakeet: "orukeet-v0.1.0",
        brain: { mode: "local", model: "qwen3.5-0.8b-q4_k_m", provider: "qwen", signedIn: false },
      })
    )
  );
  console.log(
    "Voice controls",
    await agent.evaluate(() =>
      Array.from(
        document.querySelectorAll("button"),
        (b) => b.getAttribute("aria-label") || b.title
      )
        .filter(Boolean)
        .slice(-16)
    )
  );
  await button("Start Voice Agent").click({ timeout: 30000 });
  const end = button("End call");
  await end.waitFor({ timeout: 90000 });
  await agent.waitForFunction(() => window.qa.tracks.some((t) => t.readyState === "live"), null, {
    timeout: 90000,
  });
  if (await button("Expand").isVisible()) await button("Expand").click({ timeout: 15000 });
  console.log("Call opened in", Date.now() - start, "ms");
  const checks = [];
  async function check(label, test) {
    try {
      await test();
      console.log("PASS", label);
    } catch (error) {
      checks.push(label);
      console.error("FAIL", label, error.message.slice(0, 180));
    }
  }
  await check("spoken seven times eight", async () => {
    await agent.waitForFunction(
      () => window.qa.transcripts.length > 0 || window.qa.errors.length > 0,
      null,
      { timeout: 55000 }
    );
    assert.match(
      await agent.evaluate(() => window.qa.transcripts.join(" ")),
      /(?:seven|7).*(?:eight|8)/i
    );
  });
  await check("visible answer and synthesized speech", async () => {
    await agent.waitForFunction(
      () =>
        /(?<![\d:])(?:56|fifty[- ]six)(?![\d:])/i.test(document.body.innerText) &&
        window.qa.samples > 0,
      null,
      { timeout: 30000 }
    );
  });
  if (await button("Stop speaking").isVisible())
    await button("Stop speaking")
      .click({ timeout: 5000 })
      .catch(() => {});
  await check("mute", async () => {
    await button("Turn microphone off").click({ timeout: 10000 });
    await button("Turn microphone on").waitFor({ timeout: 10000 });
    await agent.waitForFunction(
      () => window.qa.tracks.length > 0 && window.qa.tracks.every((t) => t.readyState === "ended"),
      null,
      { timeout: 10000 }
    );
  });
  await check("resume", async () => {
    const oldCount = await agent.evaluate(() => window.qa.tracks.length);
    const prior = await agent.evaluate(() => ({
      count: window.qa.transcripts.length,
      samples: window.qa.samples,
    }));
    await button("Turn microphone on").click({ timeout: 10000 });
    await button("Turn microphone off").waitFor({ timeout: 10000 });
    await agent.waitForFunction(
      (count) => window.qa.tracks.slice(count).some((t) => t.readyState === "live" && t.enabled),
      oldCount,
      { timeout: 10000 }
    );
    await agent.waitForFunction(
      (prior) =>
        window.qa.transcripts.length > prior.count &&
        /(?:seven|7).*(?:eight|8)/i.test(window.qa.transcripts.at(-1)) &&
        window.qa.samples > prior.samples,
      prior,
      { timeout: 45000 }
    );
  });
  await check("end call and release all microphone tracks", async () => {
    await end.click({ timeout: 10000 });
    await end.waitFor({ state: "hidden", timeout: 20000 });
    await agent.waitForFunction(
      () => window.qa.tracks.length > 0 && window.qa.tracks.every((t) => t.readyState === "ended"),
      null,
      { timeout: 15000 }
    );
  });
  console.log(
    await agent.evaluate(() => {
      const q = window.qa;
      return {
        sttMs: q.sttMs,
        transcriptToAudioMs: q.firstAudio ? Math.round(q.firstAudio - q.heard) : null,
        errors: q.errors,
        tracks: q.tracks.map((t) => t.readyState),
        samples: q.samples,
      };
    })
  );
  assert.deepEqual(checks, []);
  assert.deepEqual(await agent.evaluate(() => window.qa.errors), []);
}

async function run() {
  const args = ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"];
  if (mode === "voice")
    args.push("--use-file-for-fake-audio-capture=" + path.join(root, "question.wav") + "%noloop");
  const start = Date.now();
  const app = await _electron.launch({ executablePath, args, timeout: 60000 });
  try {
    assert.equal(await app.evaluate(({ app }) => app.isPackaged), true);
    const page = await renderer(app);
    console.log("PASS", mode, "packaged renderer loaded in", Date.now() - start, "ms");
    if (mode === "seed" || mode === "seed-baseline") {
      await page.evaluate((values) => {
        for (const [key, value] of Object.entries(values)) localStorage.setItem(key, String(value));
      }, settings);
      const result = await page.evaluate(
        (text) => window.electronAPI.saveNote("Snippet", text, "personal", null, null, null, null),
        sample
      );
      assert.ok(result.success && result.note?.id);
      fs.writeFileSync(marker, String(result.note.id));
      console.log("PASS saved test note");
    } else {
      const note = await page.evaluate(
        (id) => window.electronAPI.getNote(id),
        Number(fs.readFileSync(marker, "utf8"))
      );
      assert.equal(note?.title, "Snippet");
      assert.equal(note?.content, sample);
      console.log("PASS note survived", mode);
      assert.equal(await page.evaluate(() => window.electronAPI.openAgentWindow()), true);
      const agent = await renderer(app, true);
      const win = await app.browserWindow(agent);
      for (let i = 0; i < 20 && !(await win.evaluate((w) => w.isVisible())); i++) {
        await delay(500);
        if (i % 4 === 3) await page.evaluate(() => window.electronAPI.openAgentWindow());
      }
      assert.equal(await win.evaluate((w) => w.isVisible()), true, "assistant hidden");
      if (!upgrade)
        await agent
          .locator('.agent-window-content[data-shown="true"]')
          .waitFor({ state: "attached", timeout: 15000 });
      console.log("PASS assistant opened");
      if (mode === "voice") await voice(agent);
    }
  } finally {
    await app.close({ timeout: 15000 });
  }
}
run().catch((error) => {
  console.error(error.message.slice(0, 400));
  process.exitCode = 1;
});

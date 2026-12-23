const { spawn, execFileSync } = require("node:child_process");
const { join } = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const assert = require("node:assert/strict");
assert.equal(process.env.QA_ENVIRONMENT, "github-hosted");
const bin = join(process.env.RUNNER_TEMP, "candidate", "OpenWhispr", "resources", "bin");
async function run() {
  const listener = spawn(join(bin, "windows-key-listener.exe"), ["Ctrl+F11"], {
    windowsHide: true,
  });
  let events = "";
  listener.stdout.on("data", (chunk) => {
    events += chunk;
  });
  try {
    for (let i = 0; i < 100 && !events.includes("READY"); i++) await delay(100);
    assert.match(events, /READY/);
    execFileSync("./qa-input.exe", [join(bin, "windows-fast-paste.exe")], {
      stdio: "inherit",
      timeout: 35000,
    });
    await delay(1500);
    assert.deepEqual(events.trim().split(/\s+/), [
      "READY",
      "KEY_DOWN",
      "KEY_UP",
      "KEY_DOWN",
      "KEY_UP",
    ]);
    console.log("PASS two hotkey repeats with modifier released first");
  } finally {
    listener.kill();
  }
}
run().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});

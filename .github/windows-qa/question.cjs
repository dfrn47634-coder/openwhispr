const { createSupertonicTts } = require("../../src/workers/supertonicTts");
const { getVoiceModelPaths } = require("../../src/helpers/voiceModels");
const { pcm16ToWav } = require("../../src/utils/audioUtils");
const { float32ToPcm16Buffer } = require("../../src/helpers/voiceConversationConfig");
async function generate() {
  const tts = await createSupertonicTts({
    ort: require("onnxruntime-node"),
    drainMic: async () => {},
    sessionOptions: () => ({ intraOpNumThreads: 2 }),
    paths: getVoiceModelPaths().supertonic,
  });
  try {
    const { samples, sampleRate } = await tts.generate("What is seven times eight?", {
      sid: 0,
      speed: 1,
      lang: "en",
      numSteps: 5,
    });
    const padded = new Float32Array(samples.length + 13 * sampleRate);
    padded.set(samples, 5 * sampleRate);
    require("fs").writeFileSync(
      require("path").join(process.env.RUNNER_TEMP, "question.wav"),
      pcm16ToWav(float32ToPcm16Buffer(padded), sampleRate)
    );
  } finally {
    await tts.release();
  }
}
generate().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});

import { env, pipeline } from "/speech/transformers.mjs";

env.allowLocalModels = true;
env.allowRemoteModels = false;
env.useBrowserCache = false;
env.useWasmCache = false;
env.localModelPath = new URL("/speech/models/", self.location).href;
env.backends.onnx.wasm.wasmPaths = new URL("/speech/", self.location).href;
env.backends.onnx.wasm.numThreads = 1;
env.backends.onnx.wasm.proxy = false;

let recognizer;
let queue = Promise.resolve();
self.onmessage = ({ data: { id, samples } }) => {
  queue = queue.then(async () => {
    try {
      recognizer ??= pipeline("automatic-speech-recognition", "english", {
        device: "wasm", dtype: "q8", local_files_only: true,
      }).catch(error => { recognizer = undefined; throw error; });
      const recognize = await recognizer;
      const result = await recognize(samples, { max_new_tokens: 48, return_timestamps: false });
      self.postMessage({ id, text: result.text.trim() });
    } catch (error) {
      console.error(error);
      self.postMessage({ id, error: "离线语音识别失败，请重新录音。" });
    }
  });
};

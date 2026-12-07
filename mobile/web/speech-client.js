"use strict";
(() => {
  let worker;
  let serial = 0;
  const requests = new Map();
  function getWorker() {
    if (worker) return worker;
    worker = new Worker("/speech-worker.mjs", { type: "module" });
    worker.addEventListener("message", ({ data }) => {
      const request = requests.get(data.id);
      if (request) request.finish(data.error ? new Error(data.error) : null, data.text);
    });
    worker.addEventListener("error", () => {
      for (const request of requests.values()) request.finish(new Error("本机语音引擎启动失败。"));
      worker.terminate();
      worker = undefined;
    });
    return worker;
  }

  window.transcribeOnDevice = async (blob, signal) => {
    signal.throwIfAborted();
    const context = new AudioContext();
    let decoded;
    try { decoded = await context.decodeAudioData(await blob.arrayBuffer()); }
    finally { await context.close(); }
    signal.throwIfAborted();
    if (decoded.duration < 0.25) return "";
    if (decoded.duration > 18) throw new Error("请录制 15 秒以内的内容。");
    const offline = new OfflineAudioContext(1, Math.ceil(decoded.duration * 16000), 16000);
    const source = offline.createBufferSource();
    source.buffer = decoded;
    source.connect(offline.destination);
    source.start();
    const samples = (await offline.startRendering()).getChannelData(0);
    signal.throwIfAborted();
    let peak = 0;
    for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
    if (peak < 0.008) return "";
    const id = ++serial;
    return new Promise((resolve, reject) => {
      const abort = () => finish(signal.reason);
      const finish = (error, text) => {
        requests.delete(id);
        clearTimeout(timer);
        signal.removeEventListener("abort", abort);
        if (error) reject(error);
        else resolve(text);
      };
      const timer = setTimeout(() => finish(new Error("本机识别超时，请试试较短的录音。")), 90000);
      requests.set(id, { finish });
      signal.addEventListener("abort", abort, { once: true });
      try { getWorker().postMessage({ id, samples }, [samples.buffer]); }
      catch (error) { finish(error); }
    });
  };
})();

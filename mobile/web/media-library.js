"use strict";
(() => {
  const groups = [
    ["video", "英文故事动画", 12, "mp4"], ["audio", "英文故事音频", 12, "mp3"],
    ["vocabulary-video", "英文词汇动画", 28, "mp4"], ["vocabulary", "英文词汇音频", 28, "mp3"],
    ["cn-video", "中文故事动画", 12, "mp4"], ["cn-audio", "中文故事音频", 12, "mp3"],
    ["cn-vocabulary-video", "中文词汇动画", 28, "mp4"], ["cn-vocabulary", "中文词汇音频", 28, "mp3"],
  ];
  const dialog = document.querySelector("#offline-library");
  const collection = document.querySelector("#library-collection");
  const number = document.querySelector("#library-number");
  const player = dialog.querySelector("video");
  const audio = dialog.querySelector("audio");
  let topics = [];
  let episodes = [];
  const rows = Promise.all(["/vocabulary.json", "/content.json"].map(path => fetch(path).then(r => r.json())))
    .then(([vocabulary, chapters]) => { topics = vocabulary; episodes = chapters; }).catch(() => {});
  for (const [key, name] of groups) collection.add(new Option(name, key));
  function stop(media) {
    media.pause();
    media.removeAttribute("src");
    media.load();
  }
  function load(play) {
    const [key, , , format] = groups.find(entry => entry[0] === collection.value);
    const selected = format === "mp4" ? player : audio;
    const other = selected === player ? audio : player;
    if (other.hasAttribute("src")) stop(other);
    other.hidden = true;
    selected.hidden = false;
    selected.src = `/${key}/${number.value}.${format}`;
    if (play) selected.play().catch(() => {});
  }
  function list() {
    const [key, , count] = groups.find(entry => entry[0] === collection.value);
    number.replaceChildren();
    for (let i = 0; i < count; i++) {
      const id = String(i + 1).padStart(2, "0");
      const title = (key.includes("vocabulary") ? topics : episodes)[i]?.title || "";
      number.add(new Option(`第 ${i + 1} 集 ${title}`, id));
    }
    load(false);
  }
  collection.addEventListener("change", list);
  number.addEventListener("change", () => load(false));
  dialog.querySelector("[data-play]").addEventListener("click", () => {
    (player.hidden ? audio : player).play().catch(() => {});
  });
  document.querySelector("#open-offline-library").addEventListener("click", async () => {
    const active = document.activeElement;
    await rows;
    document.querySelectorAll("audio,video").forEach(media => media.pause());
    list();
    dialog.showModal();
    dialog.addEventListener("close", () => active?.focus(), { once: true });
  });
  dialog.addEventListener("close", () => { stop(player); stop(audio); });
})();

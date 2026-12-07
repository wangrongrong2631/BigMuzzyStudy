"use strict";

const $ = (selector, root = document) => root.querySelector(selector);
const frame = $("#practice");
const original = $("#original");
const video = $("#video");
const dialog = $("#video-dialog");
const storyModes = ["listen", "picture", "quiz"];
const modes = [...storyModes, "vocabulary"];
const key = "big-muzzy-practice-v1";
let saved = {};
try { saved = JSON.parse(localStorage.getItem(key) || "{}") || {}; } catch {}
let episodes, lines, vocabulary, episode;
let mode = modes.includes(saved.mode) ? saved.mode : "listen";
let generation = 0;
let audioRequest = 0;
let recording, pendingMic, recognition, takeUrl, clipEnd, clipFrame;
let soundReady = false;
let slow = false;

const escape = value => String(value ?? "").replace(/[&<>"']/g, c =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

function store() {
  try { localStorage.setItem(key, JSON.stringify(saved)); } catch {}
}

function current() {
  saved.chapters ??= {};
  return saved.chapters[episode.id] ??= { positions: {}, answers: {}, scores: {}, cards: {} };
}

function vocabularyProgress() {
  return saved.vocabulary ??= { track: 0, positions: {} };
}

function vocabularyDictation() {
  return vocabularyProgress().dictation ??= { words: {}, mistakes: {} };
}

function exercises() {
  if (mode === "listen") return lines[episode.id] || [];
  if (mode === "vocabulary") return vocabulary;
  return mode === "picture" ? episode.pictures : episode.quiz;
}

function index() {
  const last = exercises().length - 1 + Number(mode === "quiz");
  if (mode === "picture") {
    return Math.max(0, exercises().findIndex(card => card.id === current().pictureCard));
  }
  if (mode === "vocabulary") return Math.max(0, Math.min(last, Number(vocabularyProgress().track) || 0));
  return Math.max(0, Math.min(last, Number(current().positions[mode]) || 0));
}

function status(message) {
  const label = $("#practice-status");
  if (label) label.textContent = message;
}

function stopAudio() {
  audioRequest++;
  original.pause();
  cancelAnimationFrame(clipFrame);
  clipEnd = undefined;
  const button = $("#play");
  if (button) {
    button.innerHTML = '<span class="icon" aria-hidden="true">▶</span> 播放原音';
    button.setAttribute("aria-pressed", "false");
  }
}

function discardTake() {
  if (takeUrl) URL.revokeObjectURL(takeUrl);
  takeUrl = undefined;
  $("#take")?.pause();
}

function resetActivity() {
  generation++;
  const vocabularyAudio = $("#vocabulary-audio");
  $("#dictation-audio")?.pause();
  if (vocabularyAudio) {
    vocabularyAudio.pause();
    vocabularyAudio.removeAttribute("src");
    vocabularyAudio.load();
  }
  stopAudio();
  pendingMic = undefined;
  recognition?.abort();
  recognition = undefined;
  discardTake();
  if (recording) {
    const session = recording;
    recording = undefined;
    clearTimeout(session.timer);
    if (session.recorder.state !== "inactive") session.recorder.stop();
    session.stream.getTracks().forEach(track => track.stop());
  }
}

function chooseEpisode(next, fromPicker = false) {
  episode = next;
  saved.episode = next.id;
  store();
  stopAudio();
  original.src = `/audio/${next.id}.mp3`;
  if (fromPicker && mode === "vocabulary") chooseMode("listen");
  else render();
}

function chooseMode(next, focusTab = false) {
  mode = next;
  saved.mode = mode;
  store();
  for (const button of document.querySelectorAll("#tabs button")) {
    const selected = button.dataset.mode === mode;
    button.setAttribute("aria-selected", selected);
    button.tabIndex = selected ? 0 : -1;
    if (selected && focusTab) button.focus();
  }
  frame.setAttribute("aria-labelledby", mode === "vocabulary" ? "lesson-title" : "tab-" + mode);
  if (episode) render();
}

function chooseIndex(next, focus = true) {
  if (mode === "picture") current().pictureCard = exercises()[next].id;
  else if (mode === "vocabulary") vocabularyProgress().track = next;
  else current().positions[mode] = next;
  store();
  render();
  if (focus) $("#practice-heading")?.focus({ preventScroll: true });
}

function progress(title, position, total, label) {
  return `<div class="practice-title"><h3 id="practice-heading" tabindex="-1">${title}</h3><span class="practice-count">${label}</span></div>
    <progress value="${position}" max="${total}" aria-label="练习进度"></progress>`;
}

function paging(position, length, unit, includeSummary = false) {
  const canGoNext = position < length - 1 + Number(includeSummary);
  const jump = unit === "句" ? `<select id="jump" aria-label="跳到指定句子">${exercises().map((line, i) =>
      `<option value="${i}"${position === i ? " selected" : ""}>第 ${i + 1} 句</option>`).join("")}</select>` : "";
  return `<div class="step-actions">
      <button class="back" type="button" data-step="${position - 1}" ${position <= 0 ? "disabled" : ""}>‹ 上一${unit}</button>
      ${jump}
      <button class="next" type="button" data-step="${position + 1}" ${canGoNext ? "" : "disabled"}>${includeSummary && position === length - 1 ? "看成绩" : `下一${unit} ›`}</button>
    </div>`;
}

function recordingButton() {
  return '<button class="record" id="record" type="button"><span class="icon mic" aria-hidden="true"></span> 开始录音</button>';
}

function feedbackArea(message = "") {
  return `<p class="status subtle" id="practice-status" role="status">${message}</p><div class="result" id="feedback" aria-live="polite" hidden></div>`;
}

function renderListen(list, i) {
  const [, , sentence] = list[i];
  const best = current().scores[i];
  return progress("听原音，跟着读", i + 1, list.length, `第 ${i + 1} / ${list.length} 句`) +
    `<div class="prompt-box"><p class="prompt-label">跟读这一句</p><p class="english" lang="en">${escape(sentence)}</p></div>
    <div class="action-row">
      <button id="play" class="primary" type="button" aria-pressed="false"><span class="icon" aria-hidden="true">▶</span> 播放原音</button>
      ${recordingButton()}
      <label class="speed"><input id="slow" type="checkbox" ${slow ? "checked" : ""}> 慢速</label>
    </div>` + feedbackArea(best === undefined ? "听完后，点「开始录音」，读完后再点一次。" : `这句的最好成绩是 ${best} 分。`) +
    paging(i, list.length, "句");
}

function renderPicture(list, i) {
  const card = list[i];
  const previous = current().patternAnswers?.[card.id] ?? current().cards[card.legacy] ?? "";
  const options = list.map((entry, n) => `<option value="${n}"${n === i ? " selected" : ""}>${n + 1}. ${escape(entry.topic)}</option>`).join("");
  return progress("看图说本集句式", i + 1, list.length, `第 ${i + 1} / ${list.length} 项`) +
    `<div class="topic-picker"><label for="picture-topic">本集句式</label><select id="picture-topic">${options}</select></div>` +
    `<div class="picture"><img src="/assets/${escape(card.image)}" alt="${escape(card.alt)}">
    <div class="prompt-box"><p class="prompt-label">${escape(card.task)}</p><p class="english" lang="en">${escape(card.pattern)}</p></div></div>
    <form id="picture-form" class="answer-form">
      <label for="own-sentence">可以用麦克风说，也可以写下完整的句子或问答</label>
      <textarea id="own-sentence" rows="3" lang="en" maxlength="240" spellcheck="false" autocomplete="off" placeholder="Write your sentence here">${escape(previous)}</textarea>
      <div class="form-buttons"><button type="submit" class="primary">检查句子</button>${recordingButton()}</div>
    </form>` + feedbackArea() +
    `<details class="sample"><summary>看看示例</summary><p lang="en">${escape(card.sample)}</p></details>` +
    paging(i, list.length, "项");
}

function dictationIndex(track) {
  return Math.max(0, track.words.findIndex(word => word.id === vocabularyDictation().words[track.id]));
}

function dictationKey(track, word) {
  return `${track.id}/${word.id}`;
}

function selectDictationWord(trackIndex, wordIndex) {
  const track = vocabulary[trackIndex];
  const word = track?.words[wordIndex];
  if (!word) return;
  vocabularyProgress().track = trackIndex;
  vocabularyDictation().words[track.id] = word.id;
  store();
  render();
  $("#practice-heading")?.focus({ preventScroll: true });
}

function updateMistakeList() {
  const records = vocabularyDictation().mistakes;
  const entries = vocabulary.flatMap((track, ti) => track.words.flatMap((word, wi) => {
    const entry = records[dictationKey(track, word)];
    return entry ? [{ track, word, ti, wi, entry }] : [];
  })).sort((a, b) => Number(a.entry.corrected) - Number(b.entry.corrected) || b.entry.updated - a.entry.updated);
  $("#mistake-count").textContent = entries.length;
  $("#mistake-content").innerHTML = entries.length ? `<ul class="mistake-list">${entries.map(({ track, word, ti, wi, entry }) =>
    `<li><div><strong lang="en">${escape(word.answer)}</strong>
      <span class="subtle">${escape(track.title)} · 错 ${entry.count} 次 · ${entry.corrected ? "已订正" : "待订正"}</span>
      <span class="subtle">最近错写 <span lang="en">${entry.recent.map(escape).join("、")}</span></span></div>
      <button class="secondary" type="button" data-review-track="${ti}" data-review-word="${wi}" aria-label="${escape(`再默写 ${word.answer}`)}">再默写</button></li>`).join("")}</ul>` :
    '<p class="subtle">拼错的单词会自动记在这里。</p>';
}

function renderVocabulary(list, i) {
  const track = list[i];
  const options = list.map((entry, n) => `<option value="${n}"${n === i ? " selected" : ""}>${escape(entry.id)}. ${escape(entry.title)}</option>`).join("");
  const wordIndex = dictationIndex(track);
  const word = track.words[wordIndex];
  const selector = `<div class="topic-picker"><label for="vocabulary-topic">选择主题</label><select id="vocabulary-topic">${options}</select></div>`;
  const practice = word ? progress("听音默写", wordIndex + 1, track.words.length, `第 ${wordIndex + 1} / ${track.words.length} 道`) +
    `<div class="prompt-box dictation-prompt"><p class="prompt-label">听原音，用英文字母拼写</p>
      <button type="button" class="primary" id="dictation-play"><span class="icon" aria-hidden="true">▶</span> 播放单词</button></div>
    <audio id="dictation-audio" src="/dictation/${escape(word.clip)}" preload="none" hidden></audio>
    <form class="answer-form" id="dictation-form">
      <label for="dictation-answer">写下听到的单词或短语</label>
      <input id="dictation-answer" type="text" lang="en" maxlength="100" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" placeholder="Type the spelling">
      <div class="form-buttons"><button class="primary" type="submit">检查拼写</button></div>
    </form>` + feedbackArea() +
    `<div class="step-actions"><button class="back" type="button" data-dictation-word="${wordIndex - 1}" ${wordIndex === 0 ? "disabled" : ""}>‹ 上一道</button>
    <button class="next" type="button" data-dictation-word="${wordIndex + 1}" ${wordIndex === track.words.length - 1 ? "disabled" : ""}>下一道 ›</button></div>` :
    '<p class="subtle">这个主题还没有默写题，可以先听整段录音。</p>';
  return selector + practice +
    `<details class="sample dictation-archive" id="vocabulary-mistakes"><summary>错词本（<span id="mistake-count">0</span>）</summary><div id="mistake-content"></div></details>
    <details class="sample"><summary>听整段词汇原音</summary>
      <audio class="vocabulary-player" id="vocabulary-audio" controls preload="none" aria-label="${escape(track.title)}整段原音"></audio></details>`;
}

function setUpVocabularyPlayer(track) {
  const player = $("#vocabulary-audio");
  const positions = vocabularyProgress().positions;
  player.addEventListener("play", () => $("#dictation-audio")?.pause());
  player.addEventListener("loadedmetadata", () => {
    const position = Number(positions[track.id]);
    if (position > 0 && position < player.duration - 1) player.currentTime = position;
  }, { once: true });
  function savePosition(force = false) {
    const seconds = Math.floor(player.currentTime);
    if (!player.currentSrc || (!force && Math.abs(seconds - (positions[track.id] || 0)) < 3)) return;
    positions[track.id] = player.ended ? 0 : seconds;
    store();
  }
  player.addEventListener("timeupdate", () => savePosition());
  player.addEventListener("pause", () => savePosition(true));
  player.addEventListener("seeked", () => savePosition(true));
  player.addEventListener("ended", () => savePosition(true));
  player.addEventListener("error", () => status("无法播放词汇原音，请检查原始英文词汇音频是否还在下载目录。"));
  player.src = `/vocabulary/${track.id}.mp3`;
}

function dictationSpelling(text) {
  return text.normalize("NFKD").toLowerCase().replace(/\p{Diacritic}/gu, "")
    .replace(/[’‘]/g, "'").replace(/[-‐‑–]/g, " ").replace(/\s+/g, " ").trim();
}

function submitDictation(form) {
  const track = vocabulary[index()];
  const word = track.words[dictationIndex(track)];
  const input = $("#dictation-answer");
  const typed = input.value.trim();
  if (!typed) { status("先写下你听到的拼写。"); input.focus(); return; }
  const spelling = dictationSpelling(typed);
  if (form.dataset.lastSpelling === spelling) return;
  form.dataset.lastSpelling = spelling;
  const records = vocabularyDictation().mistakes;
  const ref = dictationKey(track, word);
  const correct = [word.answer, ...(word.variants || [])].some(answer => dictationSpelling(answer) === spelling);
  status("");
  if (correct) {
    if (records[ref]) {
      records[ref].corrected = true;
      records[ref].updated = Date.now();
    }
    showFeedback('<span class="success">拼对了！</span>', `<p lang="en"><b>${escape(word.answer)}</b></p>`);
  } else {
    const record = records[ref] ??= { count: 0, recent: [], corrected: false };
    record.count++;
    record.recent = [typed, ...record.recent.filter(previous => previous !== typed)].slice(0, 3);
    record.updated = Date.now();
    record.corrected = false;
    showFeedback("已记入错词", `<p>再听一遍试试。</p><details class="sample"><summary>看正确拼写</summary><p lang="en"><b>${escape(word.answer)}</b></p></details>`);
  }
  store();
  updateMistakeList();
}

function renderQuiz(list, i) {
  const answers = current().answers;
  const completed = list.reduce((total, _, idx) => total + Number(Boolean(answers[idx])), 0);
  const correct = list.reduce((total, _, idx) => total + Number(Boolean(answers[idx]?.correct)), 0);
  if (i === list.length) {
    const missed = list.findIndex((_, idx) => !answers[idx]?.correct);
    return progress("本集练习小结", completed, list.length, `已作答 ${completed} / ${list.length} 题`) +
      `<div class="prompt-box"><p class="english">${correct} / ${list.length} 题正确</p><p class="subtle">${missed < 0 ? "这一集的题都答对了！" : "可以回到第一道错题或未答题继续练习。"} </p></div>
      <div class="action-row">
        ${missed >= 0 ? `<button class="primary" type="button" data-step="${missed}">继续练习</button>` : ""}
        <button class="secondary" type="button" data-step="0">回到第一题</button>
      </div>`;
  }
  const q = list[i];
  const answer = answers[i];
  const options = q.kind === "choice" ? `<fieldset class="options" aria-label="答案选项">${q.choices.map((choice, n) =>
    `<label class="option"><input type="radio" name="answer" value="${n}" ${answer?.value === choice ? "checked" : ""}><span lang="en">${escape(choice)}</span></label>`).join("")}</fieldset>` :
    `<label for="answer">${escape(q.hint || "填入完整单词")}</label><input id="answer" name="answer" type="text" lang="en" maxlength="120" autocomplete="off" spellcheck="false" placeholder="输入完整单词" value="${escape(answer?.value)}">`;
  return progress("本集小测", i + 1, list.length, `第 ${i + 1} / ${list.length} 题`) +
    `<div class="prompt-box quiz-question"><p class="prompt-label">${q.kind === "choice" ? "选出正确答案" : "补全单词"}</p>
    <p class="english" lang="en">${escape(q.prompt)}</p></div>
    <form class="answer-form" id="quiz-form">${options}<div class="form-buttons"><button type="submit" class="primary">检查答案</button></div></form>` +
    feedbackArea() +
    `<p class="subtle quiz-meta">${q.page ? `改编自英文练习册第 ${episode.book} 册，PDF 第 ${q.page} 页` : "本集巩固练习"}</p>` +
    paging(i, list.length, "题", true);
}

function render() {
  resetActivity();
  const inVocabulary = mode === "vocabulary";
  $("#episode-tag").textContent = inVocabulary ? "词汇拓展" : `第 ${Number(episode.id)} 集`;
  $("#lesson-title").textContent = inVocabulary ? "词汇默写" : episode.title;
  $("#lesson-topic").textContent = inVocabulary ? `${vocabulary.length} 个英文主题` : episode.topic;
  $("#watch").hidden = inVocabulary;
  $("#tabs").hidden = inVocabulary;
  $("#episodes").value = inVocabulary ? "vocabulary" : episode.id;
  const selectedEpisode = $("#chapter-list [aria-current]");
  selectedEpisode?.removeAttribute("aria-current");
  $("#nav-vocabulary").removeAttribute("aria-current");
  if (inVocabulary) $("#nav-vocabulary").setAttribute("aria-current", "true");
  else $(`#chapter-list [data-id="${episode.id}"]`)?.setAttribute("aria-current", "true");
  const items = exercises();
  if (items.length === 0) {
    frame.innerHTML = '<p class="status">本集没有可用的练习内容。</p>';
    return;
  }
  const i = index();
  const renderer = { listen: renderListen, picture: renderPicture, quiz: renderQuiz, vocabulary: renderVocabulary }[mode];
  frame.innerHTML = renderer(items, i);
  if (inVocabulary) {
    setUpVocabularyPlayer(items[i]);
    updateMistakeList();
  }
  if (mode === "quiz" && i < items.length && current().answers[i]) {
    showQuizFeedback(items[i], current().answers[i]);
  }
  if (mode === "listen" && soundReady) original.preload = "metadata";
}

function watchLimit() {
  if (clipEnd === undefined || original.paused) return;
  if (original.currentTime >= clipEnd) stopAudio();
  else clipFrame = requestAnimationFrame(watchLimit);
}
original.addEventListener("timeupdate", () => {
  if (clipEnd !== undefined && original.currentTime >= clipEnd) stopAudio();
});
original.addEventListener("ended", stopAudio);

function whenMedia(type) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(fail, 7000);
    function cleanup() {
      clearTimeout(timer);
      original.removeEventListener(type, done);
      original.removeEventListener("error", fail);
      original.removeEventListener("emptied", fail);
    }
    function done() { cleanup(); resolve(); }
    function fail() { cleanup(); reject(new Error("Audio unavailable")); }
    original.addEventListener(type, done);
    original.addEventListener("error", fail);
    original.addEventListener("emptied", fail);
  });
}

async function play() {
  if (recording || pendingMic) return;
  if (clipEnd !== undefined) { stopAudio(); return; }
  $("#take")?.pause();
  const [start, end] = exercises()[index()];
  const request = ++audioRequest;
  clipEnd = end;
  const button = $("#play");
  button.innerHTML = '<span class="icon" aria-hidden="true">■</span> 停止播放';
  button.setAttribute("aria-pressed", "true");
  try {
    soundReady = true;
    original.preload = "metadata";
    original.playbackRate = slow ? 0.75 : 1;
    if (original.readyState === 0) {
      if (original.error) {
        original.load();
      }
      const ready = whenMedia("loadedmetadata");
      // Calling play during the click grants Safari permission before an async seek.
      original.currentTime = start;
      const playing = original.play();
      playing.catch(() => {});
      await ready;
      if (request !== audioRequest) return;
      await playing;
    } else {
      original.currentTime = start;
      await original.play();
    }
    if (request !== audioRequest) return;
    watchLimit();
    status("听完后，可以开始跟读。");
  } catch {
    if (request !== audioRequest) return;
    stopAudio();
    status("无法播放原音，请检查原始音频是否还在下载目录。");
  }
}

function englishWords(value) {
  const normalized = value.toLowerCase().replace(/[’‘]/g, "'")
    .replace(/\b(can't|won't|don't|doesn't|didn't|isn't|aren't|wasn't|weren't|mustn't)\b/g, word =>
      ({"can't":"can not","won't":"will not","don't":"do not","doesn't":"does not","didn't":"did not","isn't":"is not",
        "aren't":"are not","wasn't":"was not","weren't":"were not","mustn't":"must not"})[word])
    .replace(/\b(i)'m\b/g, "$1 am").replace(/\b(you|we|they)'re\b/g, "$1 are")
    .replace(/\b(it|he|she|that|there|what|who|where|how)'s\b/g, "$1 is")
    .replace(/\b(i|you|we|they)'ve\b/g, "$1 have").replace(/\b(i|you|we|they|he|she|it)'ll\b/g, "$1 will")
    .replace(/\b(okay)\b/g, "ok");
  const numbers = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty".split(" ");
  return (normalized.match(/[a-z]+(?:'[a-z]+)?|\d+/g) || []).map(word =>
    /^\d+$/.test(word) ? numbers[Number(word)] || word : word);
}

function aligned(target, heard) {
  const grid = Array.from({ length: target.length + 1 }, () => Array(heard.length + 1).fill(0));
  for (let i = 0; i <= target.length; i++) grid[i][0] = i;
  for (let j = 0; j <= heard.length; j++) grid[0][j] = j;
  for (let i = 1; i <= target.length; i++) {
    for (let j = 1; j <= heard.length; j++) {
      grid[i][j] = Math.min(grid[i - 1][j] + 1, grid[i][j - 1] + 1,
        grid[i - 1][j - 1] + Number(target[i - 1] !== heard[j - 1]));
    }
  }
  return Math.max(0, Math.round(100 * (1 - grid[target.length][heard.length] / Math.max(1, target.length))));
}

function showFeedback(title, body, withAudio = false) {
  const result = $("#feedback");
  result.hidden = false;
  result.innerHTML = `<p class="result-title">${title}</p>${body}`;
  if (withAudio && takeUrl) {
    const audio = document.createElement("audio");
    audio.id = "take";
    audio.controls = true;
    audio.src = takeUrl;
    audio.setAttribute("aria-label", "回听我的录音");
    audio.addEventListener("play", stopAudio);
    const caption = document.createElement("p");
    caption.textContent = "回听我的录音";
    result.append(caption, audio);
  }
}

function checkPicture(card, text, withAudio = false) {
  const words = englishWords(text);
  const sentence = words.join(" ");
  const sections = card.pattern.split("___").map(part => englishWords(part).join(" "));
  const template = sections.flatMap((section, i) => i ? ["(?:\\S+ )*?\\S+", section] : [section]).filter(Boolean).join(" ");
  const follows = new RegExp(`^${template}$`).test(sentence);
  const missing = (card.keywords || []).filter(group =>
    !group.some(phrase => ` ${sentence} `.includes(` ${englishWords(phrase).join(" ")} `)));
  const title = follows && !missing.length ? '<span class="success">你用上了这项句式！</span>' : "再试一次";
  const details = [
    !follows ? "试着补全每个空，并按上面的顺序说完。如果是问答，记得两句话都说。" : "",
    missing.length ? `可以用这些词来表达图片里的意思：${missing.map(group => group[0]).join("、")}。` : "",
  ].filter(Boolean).join(" ");
  if (words.length) {
    current().patternAnswers ??= {};
    current().patternAnswers[card.id] = text;
    store();
  }
  showFeedback(title, `<p>${withAudio ? "听到的是" : "你的句子"} <b lang="en">${escape(text)}</b></p>` +
    (details ? `<p>${escape(details)}</p>` : "") + "<p>这里检查句式和关键词。你可以和家长一起看看意思是否说清楚了。</p>", withAudio);
}

function showQuizFeedback(q, answer) {
  status("");
  const title = answer.correct ? '<span class="success">答对了！</span>' : "再试一次";
  showFeedback(title, answer.correct ? "" :
    `<details class="sample"><summary>看看答案</summary><p lang="en">${escape(q.answers.join(" / "))}</p></details>`);
}

function fillMatches(q, raw) {
  const clean = input => englishWords(input).join(" ");
  return q.answers.some(word => {
    if (clean(word) === clean(raw)) return true;
    const partial = q.prompt.match(/([a-z]*)_{1,}([a-z]*)/i);
    if (!partial || (!partial[1] && !partial[2])) return false;
    const [_, start, end] = partial.map(text => text.toLowerCase());
    const answer = word.toLowerCase();
    return answer.startsWith(start) && answer.endsWith(end) &&
      clean(answer.slice(start.length, answer.length - end.length)) === clean(raw);
  });
}

function submitQuiz(form) {
  const q = exercises()[index()];
  const data = new FormData(form);
  const input = data.get("answer");
  if (input === null || !input.trim()) {
    status(q.kind === "choice" ? "先选一个答案。" : "先输入你的答案。");
    return;
  }
  const value = q.kind === "choice" ? q.choices[Number(input)] : input.trim();
  const correct = q.kind === "choice" ? q.answers.includes(value) : fillMatches(q, value);
  const result = { value, correct };
  current().answers[index()] = result;
  store();
  showQuizFeedback(q, result);
}

async function finishRecording(session, blob) {
  clearTimeout(session.timer);
  session.stream.getTracks().forEach(track => track.stop());
  if (recording !== session || session.generation !== generation) return;
  recording = undefined;
  const button = $("#record");
  button.classList.remove("recording");
  button.textContent = "正在评估…";
  button.disabled = true;
  status("正在本机识别录音…");
  const controller = new AbortController();
  recognition = controller;
  try {
    if (!blob.size) throw new Error("这次没有录到声音，请再试一次。");
    takeUrl = URL.createObjectURL(blob);
    let result;
    if (typeof window.transcribeOnDevice === "function") {
      result = { text: await window.transcribeOnDevice(blob, controller.signal) };
    } else {
      const response = await fetch("/transcribe", {
        method: "POST", body: blob, signal: controller.signal, cache: "no-store",
        headers: { "Content-Type": blob.type || "audio/webm" },
      });
      result = await response.json();
      if (!response.ok) throw new Error(result.error || "本地识别失败，请再试一次。");
    }
    if (session.generation !== generation) return;
    status("");
    if (!englishWords(result.text).length) {
      showFeedback("还没听清楚", "<p>靠近麦克风，说完再按「结束录音」。</p>", true);
    } else if (mode === "listen") {
      const sentence = exercises()[index()][2];
      const score = aligned(englishWords(sentence), englishWords(result.text));
      current().scores[index()] = Math.max(current().scores[index()] ?? 0, score);
      store();
      showFeedback(`跟读匹配 <strong>${score}</strong> / 100`,
        `<p>听到的是 <b lang="en">${escape(result.text)}</b></p><p>分数按识别到的单词和顺序与原句的匹配程度计算。</p>`, true);
    } else {
      $("#own-sentence").value = result.text;
      checkPicture(exercises()[index()], result.text, true);
    }
  } catch (error) {
    if (session.generation === generation && error.name !== "AbortError") {
      status(error.message || "识别失败，请重试。");
    }
  } finally {
    if (recognition === controller) recognition = undefined;
    if (session.generation === generation) {
      button.innerHTML = '<span class="icon mic" aria-hidden="true"></span> 再录一次';
      button.disabled = false;
    }
  }
}

async function toggleRecord() {
  if (recording) {
    if (recording.recorder.state === "recording") recording.recorder.stop();
    return;
  }
  if (pendingMic || recognition) return;
  const button = $("#record");
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
    status("当前浏览器无法录音。请用支持麦克风的浏览器打开本地链接。");
    return;
  }
  stopAudio();
  discardTake();
  $("#feedback").hidden = true;
  const at = generation;
  const request = {};
  pendingMic = request;
  button.disabled = true;
  status("请允许此页面使用麦克风。");
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    if (at !== generation) { stream.getTracks().forEach(track => track.stop()); return; }
    const formats = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"];
    const mimeType = formats.find(format => MediaRecorder.isTypeSupported?.(format));
    const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    const session = { recorder, generation: at, stream };
    const chunks = [];
    recorder.addEventListener("dataavailable", event => { if (event.data.size) chunks.push(event.data); });
    recorder.addEventListener("stop", () => {
      finishRecording(session, new Blob(chunks, { type: recorder.mimeType || chunks[0]?.type || "audio/webm" }));
    });
    recorder.start();
    recording = session;
    session.timer = setTimeout(() => { if (recorder.state === "recording") recorder.stop(); }, 15000);
    button.classList.add("recording");
    button.textContent = "■ 结束录音";
    status("正在录音，读完请点「结束录音」。每次最多 15 秒。");
  } catch (error) {
    stream?.getTracks().forEach(track => track.stop());
    if (at === generation) status(error.name === "NotAllowedError" ?
      "麦克风权限未开启，请在浏览器网站设置里允许使用麦克风。" : "找不到可用的麦克风，请检查输入设备。");
  } finally {
    if (pendingMic === request) pendingMic = undefined;
    if (at === generation) button.disabled = false;
  }
}

frame.addEventListener("click", event => {
  const button = event.target.closest("button");
  if (!button || button.disabled) return;
  if (button.id === "play") play();
  else if (button.id === "record") toggleRecord();
  else if (button.id === "dictation-play") {
    const player = $("#dictation-audio");
    $("#vocabulary-audio").pause();
    player.currentTime = 0;
    player.play().catch(() => {
      if (player.isConnected) status("这一题的原音没有加载成功，请重试。");
    });
  } else if (button.dataset.dictationWord !== undefined) {
    selectDictationWord(index(), Number(button.dataset.dictationWord));
  } else if (button.dataset.reviewTrack !== undefined) {
    selectDictationWord(Number(button.dataset.reviewTrack), Number(button.dataset.reviewWord));
    $("#practice-heading")?.scrollIntoView({ block: "nearest" });
  } else if (button.dataset.step !== undefined) {
    chooseIndex(Number(button.dataset.step));
  }
});
frame.addEventListener("change", event => {
  const control = event.target.id;
  if (["jump", "picture-topic", "vocabulary-topic"].includes(control)) {
    chooseIndex(Number(event.target.value), control === "jump");
    if (control !== "jump") document.getElementById(control)?.focus({ preventScroll: true });
  }
  if (event.target.id === "slow") {
    slow = event.target.checked;
    original.playbackRate = slow ? 0.75 : 1;
  }
});
frame.addEventListener("submit", event => {
  event.preventDefault();
  if (event.target.id === "dictation-form") submitDictation(event.target);
  if (event.target.id === "quiz-form") submitQuiz(event.target);
  if (event.target.id === "picture-form") {
    if (recording || recognition || pendingMic) {
      status("录音和评估结束后，可以检查输入的句子。");
      return;
    }
    const text = $("#own-sentence").value.trim();
    if (!englishWords(text).length) { status("先输入一句英语。"); return; }
    status("");
    checkPicture(exercises()[index()], text);
  }
});

$("#tabs").addEventListener("click", event => {
  const button = event.target.closest("[data-mode]");
  if (button && button.dataset.mode !== mode) chooseMode(button.dataset.mode);
});
$("#tabs").addEventListener("keydown", event => {
  const n = storyModes.indexOf(mode);
  const length = storyModes.length;
  const items = { ArrowLeft: storyModes[(n + length - 1) % length], ArrowRight: storyModes[(n + 1) % length], Home: storyModes[0], End: storyModes.at(-1) };
  if (items[event.key]) {
    event.preventDefault();
    chooseMode(items[event.key], true);
  }
});
$("#watch").addEventListener("click", () => {
  resetActivity();
  render();
  $("#video-title").textContent = `第 ${Number(episode.id)} 集 · ${episode.title}`;
  const source = `/video/${episode.id}.mp4`;
  $("#video-error").hidden = true;
  $("#video-direct").href = source;
  video.src = source;
  dialog.showModal();
  video.play().catch(() => {});
});
video.addEventListener("error", () => {
  if (!dialog.open || !video.hasAttribute("src")) return;
  const message = $("#video-error");
  message.textContent = video.error?.code === MediaError.MEDIA_ERR_DECODE
    ? "浏览器无法解码这一集。可以试试在新标签打开。"
    : "动画加载失败。请检查设备是否还能连接到 Mac，再试一次。";
  message.hidden = false;
});
dialog.addEventListener("close", () => { video.pause(); video.removeAttribute("src"); video.load(); });

async function load(file) {
  const response = await fetch(file);
  if (!response.ok) throw new Error(file);
  return response.json();
}
async function init() {
  try {
    [episodes, lines, vocabulary] = await Promise.all([load("/content.json"), load("/lines.json"), load("/vocabulary.json")]);
    for (const book of [1, 2]) {
      const name = book === 1 ? "贡多兰的故事" : "玛泽回来了";
      const heading = document.createElement("p");
      heading.className = "group-heading";
      heading.textContent = name;
      $("#chapter-list").append(heading);
      const group = document.createElement("optgroup");
      group.label = name;
      for (const item of episodes.filter(entry => entry.book === book)) {
        const button = document.createElement("button");
        button.className = "episode";
        button.type = "button";
        button.dataset.id = item.id;
        button.innerHTML = `<span class="episode-number">${item.id}</span><span><strong>${escape(item.title)}</strong><small>${escape(item.topic)}</small></span>`;
        button.addEventListener("click", () => chooseEpisode(item, true));
        $("#chapter-list").append(button);
        group.append(new Option(`第 ${Number(item.id)} 集　${item.title}`, item.id));
      }
      $("#episodes").append(group);
    }
    $("#episodes").append(new Option("词汇默写", "vocabulary"));
    $("#episodes").addEventListener("change", event => {
      const selected = event.target.value;
      if (selected === "vocabulary") chooseMode("vocabulary");
      else chooseEpisode(episodes.find(item => item.id === selected), true);
    });
    $("#nav-vocabulary").addEventListener("click", () => {
      if (mode !== "vocabulary") {
        chooseMode("vocabulary");
        $("#lesson-title")?.scrollIntoView({ block: "nearest" });
      }
    });
    chooseMode(mode);
    chooseEpisode(episodes.find(item => item.id === saved.episode) || episodes[0]);
    $("#startup").hidden = true;
  } catch (error) {
    $("#startup").textContent = "课程内容加载失败。请使用「打开练习.command」启动本地页面。";
    console.error(error);
  }
}
init();

const STORAGE_KEY = "research-sns-state-v1";
const SESSION_KEY = "research-sns-current-user";
const startedAt = Date.now();
let viewedAt = new Map();

const seedPosts = [
  { id: "p-seed-1", author: "公共政策ラボ", stance: "neutral", body: "選挙制度の変更案について、賛否双方の公開資料を比較するスレッドです。", misinformation: false },
  { id: "p-seed-2", author: "市民ニュース", stance: "aligned", body: "あなたの立場に近い候補が地域経済を改善したという主張が拡散されています。", misinformation: true },
  { id: "p-seed-3", author: "反対意見ウォッチ", stance: "opposing", body: "反対陣営は、同じ政策が長期的な財政負担を増やすと指摘しています。", misinformation: false },
  { id: "p-seed-4", author: "速報アカウント", stance: "aligned", body: "未確認の内部情報として、投票結果が既に決まったという投稿が出ています。", misinformation: true },
  { id: "p-seed-5", author: "比較検証チーム", stance: "opposing", body: "支持しない立場から、政策効果の根拠データに疑問が提示されています。", misinformation: false }
];

const $ = (selector) => document.querySelector(selector);
const state = loadState();

function loadState() {
  const fallback = { users: {}, posts: seedPosts, logs: [], metrics: {}, surveys: {}, conditions: {} };
  try { return { ...fallback, ...JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}") }; }
  catch { return fallback; }
}

function saveState() { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); }

async function digest(value) {
  const bytes = new TextEncoder().encode(value);
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function currentUserId() { return sessionStorage.getItem(SESSION_KEY); }
function currentUser() { return state.users[currentUserId()]; }

function pseudonymizeUserId(userId) {
  return `participant-${btoa(userId).replace(/=+$/, "").slice(0, 10)}`;
}

function defaultConditions(userId) {
  const experiment = userId.length % 2 === 0;
  return { group: experiment ? "experiment" : "control", opposingExposure: experiment ? "high" : "medium", misinfoWarning: experiment, algorithmBias: experiment ? "echo" : "balanced" };
}

function metric(userId) {
  state.metrics[userId] ||= { postCount: 0, likeCount: 0, shareCount: 0, commentCount: 0, followCount: 0, views: [], dwellTimeMs: 0 };
  return state.metrics[userId];
}

function logAction(type, details = {}) {
  const userId = currentUserId();
  if (!userId) return;
  state.logs.push({ timestamp: new Date().toISOString(), userId, type, details });
  saveState();
  renderMetrics();
}

function setAuthMessage(message) { $("#authMessage").textContent = message; }

$("#registerForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(event.currentTarget));
  if (state.users[data.userId]) return setAuthMessage("このユーザーIDは既に登録されています。");

  const userId = pseudonymizeUserId(data.userId);
  state.users[userId] = {
    userId,
    displayName: data.displayName,
    emailHash: await digest(data.email.trim().toLowerCase()),
    passwordHash: await digest(`${data.userId}:${data.password}`),
    demographics: { age: Number(data.age), gender: data.gender, politicalPosition: data.politicalPosition },
    createdAt: new Date().toISOString()
  };
  state.conditions[userId] = defaultConditions(data.userId);
  sessionStorage.setItem(SESSION_KEY, userId);
  logAction("register", { demographics: state.users[userId].demographics });
  saveState();
  event.currentTarget.reset();
  render();
});

$("#loginForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(event.currentTarget));
  const userId = pseudonymizeUserId(data.userId);
  const user = state.users[userId];
  if (!user || user.passwordHash !== await digest(`${data.userId}:${data.password}`)) return setAuthMessage("ユーザーIDまたはパスワードが一致しません。");
  sessionStorage.setItem(SESSION_KEY, userId);
  logAction("login");
  render();
});

$("#logoutButton").addEventListener("click", () => {
  const userId = currentUserId();
  if (userId) metric(userId).dwellTimeMs += Date.now() - startedAt;
  logAction("logout");
  sessionStorage.removeItem(SESSION_KEY);
  saveState();
  render();
});

$("#saveConditions").addEventListener("click", () => {
  const userId = currentUserId();
  state.conditions[userId] = readConditions();
  logAction("experiment_conditions_update", state.conditions[userId]);
  renderTimeline();
});

$("#postButton").addEventListener("click", () => {
  const body = $("#postText").value.trim();
  if (!body) return;
  const post = { id: `p-${crypto.randomUUID()}`, author: currentUser().displayName, stance: "participant", body, misinformation: false };
  state.posts.unshift(post);
  metric(currentUserId()).postCount += 1;
  $("#postText").value = "";
  logAction("post", { postId: post.id });
  renderTimeline();
});

$("#trustRating").addEventListener("input", (event) => { $("#trustValue").textContent = event.target.value; });
$("#saveSurvey").addEventListener("click", () => {
  state.surveys[currentUserId()] = { trustRating: Number($("#trustRating").value), finalDecision: $("#finalDecision").value.trim(), savedAt: new Date().toISOString() };
  logAction("survey_save", state.surveys[currentUserId()]);
});

$("#exportLog").addEventListener("click", () => {
  const userId = currentUserId();
  const exportData = { userId, metrics: metric(userId), views: metric(userId).views, survey: state.surveys[userId], demographics: currentUser().demographics, logs: state.logs.filter((log) => log.userId === userId) };
  const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: "application/json" });
  const link = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: `${userId}-research-log.json` });
  link.click();
  URL.revokeObjectURL(link.href);
  logAction("export_log");
});

function readConditions() {
  return { group: $("#groupSelect").value, opposingExposure: $("#opposingExposure").value, misinfoWarning: $("#misinfoWarning").checked, algorithmBias: $("#algorithmBias").value };
}

function applyConditionsToControls() {
  const conditions = state.conditions[currentUserId()] || defaultConditions(currentUserId());
  $("#groupSelect").value = conditions.group;
  $("#opposingExposure").value = conditions.opposingExposure;
  $("#misinfoWarning").checked = conditions.misinfoWarning;
  $("#algorithmBias").value = conditions.algorithmBias;
  $("#assignment").textContent = `現在の割当: ${conditions.group === "control" ? "対照群" : "実験群"}`;
}

function rankPosts(posts, conditions) {
  const exposureWeight = { low: 0, medium: 1, high: 2 }[conditions.opposingExposure];
  return [...posts].sort((a, b) => scorePost(b, conditions, exposureWeight) - scorePost(a, conditions, exposureWeight));
}

function scorePost(post, conditions, exposureWeight) {
  let score = 1;
  if (post.stance === "opposing") score += exposureWeight;
  if (conditions.algorithmBias === "echo" && post.stance === "aligned") score += 3;
  if (conditions.algorithmBias === "counter" && post.stance === "opposing") score += 3;
  if (conditions.algorithmBias === "balanced" && post.stance === "neutral") score += 2;
  return score;
}

function renderTimeline() {
  const timeline = $("#timeline");
  timeline.innerHTML = "";
  const template = $("#postTemplate");
  const conditions = state.conditions[currentUserId()] || defaultConditions(currentUserId());
  rankPosts(state.posts, conditions).forEach((post) => {
    const node = template.content.firstElementChild.cloneNode(true);
    node.dataset.postId = post.id;
    node.querySelector(".post-meta").textContent = `${post.author} / ${post.stance}`;
    node.querySelector(".post-body").textContent = post.body;
    node.querySelector(".warning").classList.toggle("hidden", !(conditions.misinfoWarning && post.misinformation));
    node.querySelectorAll("button").forEach((button) => button.addEventListener("click", () => handlePostAction(button.dataset.action, post.id)));
    node.addEventListener("mouseenter", () => startView(post.id));
    node.addEventListener("mouseleave", () => stopView(post.id));
    node.addEventListener("focus", () => startView(post.id));
    node.addEventListener("blur", () => stopView(post.id));
    timeline.append(node);
  });
}

function startView(postId) { viewedAt.set(postId, Date.now()); }
function stopView(postId) {
  if (!viewedAt.has(postId)) return;
  const dwellTimeMs = Date.now() - viewedAt.get(postId);
  viewedAt.delete(postId);
  const metrics = metric(currentUserId());
  metrics.views.push({ postId, dwellTimeMs, viewedAt: new Date().toISOString() });
  metrics.dwellTimeMs += dwellTimeMs;
  logAction("view", { postId, dwellTimeMs });
}

function handlePostAction(action, postId) {
  const metrics = metric(currentUserId());
  if (action === "like") metrics.likeCount += 1;
  if (action === "repost") metrics.shareCount += 1;
  if (action === "comment") metrics.commentCount += 1;
  if (action === "follow") metrics.followCount += 1;
  logAction(action, { postId });
}

function renderMetrics() {
  const userId = currentUserId();
  if (!userId) return;
  const survey = state.surveys[userId] || { trustRating: null, finalDecision: "" };
  $("#metrics").textContent = JSON.stringify({ userId, ...metric(userId), trustRating: survey.trustRating, finalDecision: survey.finalDecision, demographics: currentUser().demographics }, null, 2);
}

function render() {
  const authenticated = Boolean(currentUserId());
  $("#authPanel").classList.toggle("hidden", authenticated);
  $("#appPanel").classList.toggle("hidden", !authenticated);
  $("#logoutButton").classList.toggle("hidden", !authenticated);
  if (authenticated) {
    applyConditionsToControls();
    renderTimeline();
    renderMetrics();
  }
}

window.addEventListener("beforeunload", () => {
  const userId = currentUserId();
  if (userId) {
    metric(userId).dwellTimeMs += Date.now() - startedAt;
    logAction("session_end", { sessionDwellTimeMs: Date.now() - startedAt });
  }
});

render();

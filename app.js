import { set, values } from "./vendor/index.js";
const $ = (s) => document.querySelector(s),
  icons = () => lucide.createIcons(),
  uid = () => crypto.randomUUID(),
  status = (t) => ($("#state").textContent = t);
function button(parent, icon, label, fn, on = false, text = "") {
  let b = document.createElement("button");
  b.title = label;
  b.setAttribute("aria-label", label);
  b.innerHTML = icon ? '<i data-lucide="' + icon + '"></i>' : "";
  b.append(text);
  b.onclick = fn;
  if (on) b.className = "on";
  parent.append(b);
  return b;
}
function modal(title, html, label = "確定") {
  let d = $("dialog");
  d.returnValue = "";
  $("h2").textContent = title;
  $("#fields").innerHTML = html;
  $("dialog .primary").textContent = label;
  d.showModal();
  return new Promise((r) => (d.onclose = () => r(d.returnValue === "ok")));
}
// Google returns a short-lived token in the fragment. Remove it before any async work.
const oauthResult = new URLSearchParams(location.hash.slice(1));
const returned = oauthResult.has("access_token") || oauthResult.has("error");
if (returned)
  history.replaceState(null, "", location.pathname + location.search);
const callbackURL = new URL("./", location.href).href;
const prefKey = "cheyuAuto:" + callbackURL,
  attemptKey = prefKey + ":attempt";
const driveScope = "https://www.googleapis.com/auth/drive";
let lastVerified = 0,
  expires = 0,
  restoring = false,
  retryNeeded = false,
  reconnectTimer;
function settings() {
  try {
    const p = JSON.parse(localStorage.getItem(prefKey));
    if (
      p &&
      p.client === client &&
      p.user &&
      p.user === localStorage.cheyuUser &&
      p.folder === target &&
      valid(target) &&
      p.full === (localStorage.cheyuFull === "1")
    )
      return p;
  } catch {}
}
function rememberConnection() {
  if (!$("#autoSync").checked) {
    localStorage.removeItem(prefKey);
    return;
  }
  localStorage.setItem(
    prefKey,
    JSON.stringify({
      client,
      user: localStorage.cheyuUser,
      folder: target,
      full,
      shared: !!tree.get(target)?.shared,
    }),
  );
}
function requireLogin(message = "請重新授權") {
  token = "";
  ready = false;
  expires = 0;
  retryNeeded = true;
  status(message);
  $("#resume").hidden = false;
}
function armExpiry(seconds) {
  expires = Date.now() + Math.max(1, Number(seconds) || 3600) * 1000;
  $("#resume").hidden = true;
  retryNeeded = false;
}
function launchAuth(interactive = false) {
  const p = settings();
  if (
    !p ||
    restoring ||
    busy ||
    dirty ||
    stroke ||
    managing ||
    opening.size ||
    $("dialog").open
  )
    return;
  if (current) {
    status("回到筆記庫後自動連線");
    return;
  }
  if (!navigator.onLine) {
    status("離線 · 等待網路");
    return;
  }
  try {
    // If Google could not return to the registered URI, allow the user to correct it.
    if (!interactive && sessionStorage.getItem(attemptKey)) {
      sessionStorage.removeItem(attemptKey);
      requireLogin("尚未連線，請確認重新導向網址");
      return;
    }
    const state = crypto.randomUUID();
    sessionStorage.setItem(
      attemptKey,
      JSON.stringify({
        state,
        created: Date.now(),
        config: localStorage.getItem(prefKey),
      }),
    );
    const query = new URLSearchParams({
      client_id: p.client,
      redirect_uri: callbackURL,
      response_type: "token",
      scope: p.full ? driveScope : scope,
      state,
      prompt: interactive ? "select_account" : "none",
      include_granted_scopes: "false",
    });
    restoring = true;
    status("正在連線…");
    location.replace("https://accounts.google.com/o/oauth2/v2/auth?" + query);
  } catch {
    restoring = false;
    requireLogin("自動連線不可用");
  }
}
async function finishAuth() {
  restoring = true;
  status("正在驗證帳號…");
  try {
    const saved = JSON.parse(sessionStorage.getItem(attemptKey));
    sessionStorage.removeItem(attemptKey);
    const p = settings();
    if (
      !p ||
      !saved ||
      saved.config !== localStorage.getItem(prefKey) ||
      saved.state !== oauthResult.get("state") ||
      Date.now() - saved.created > 600000
    )
      throw Error("連線驗證失敗");
    const value = oauthResult.get("access_token"),
      scopes = new Set((oauthResult.get("scope") || "").split(" "));
    oauthResult.delete("access_token");
    if (
      !value ||
      !(p.full ? driveScope : scope).split(" ").every((s) => scopes.has(s))
    )
      throw Error("Google 需要重新授權");
    const userInfo = await fetch(root + "about?fields=user(permissionId)", {
      headers: { Authorization: "Bearer " + value },
    });
    if (!userInfo.ok || (await userInfo.json()).user?.permissionId !== p.user)
      throw Error("請使用原本的 Google 帳號");
    const r = await fetch(
      root +
        "files/" +
        p.folder +
        "?supportsAllDrives=true&fields=id,name,mimeType,trashed,shared,capabilities(canAddChildren)",
      { headers: { Authorization: "Bearer " + value } },
    );
    if (!r.ok) throw Error("無法讀取同步資料夾");
    const f = await r.json();
    if (
      f.id !== p.folder ||
      f.trashed ||
      f.mimeType !== FOLDER ||
      !f.capabilities?.canAddChildren ||
      (!p.shared && f.shared) ||
      saved.config !== localStorage.getItem(prefKey)
    )
      throw Error("資料夾權限已變更，請確認設定");
    lastVerified = Date.now();
    full = p.full;
    tree.set(target, f);
    token = value;
    ready = true;
    armExpiry(oauthResult.get("expires_in"));
    await sync();
  } catch (err) {
    requireLogin(err.message);
  } finally {
    restoring = false;
    $("#cloud").disabled = false;
    $("#pick").disabled = false;
  }
}
function wake() {
  if (!navigator.onLine) {
    if (settings() || ready) status("離線 · 等待網路");
    return;
  }
  if (
    document.hidden ||
    restoring ||
    busy ||
    document.querySelector("dialog[open]")
  )
    return;
  if (token && expires && Date.now() >= expires) {
    token = "";
    ready = false;
  }
  if (ready && token) {
    sync();
    return;
  }
  if (settings() && !retryNeeded) launchAuth();
  else if (!token && expires) requireLogin();
}
function scheduleWake() {
  clearTimeout(reconnectTimer);
  reconnectTimer = setTimeout(wake, 350);
}

let notes = await values(),
  current,
  page = 0,
  zoom = 1,
  favorites = false,
  token = "",
  timer,
  busy = false,
  stroke,
  undo = [],
  redo = [],
  pdf,
  epoch = 0,
  dirty = false;
const palettes = [
  ["#cbe4dc", "#7fbbae", "#337b70"],
  ["#ffe1c6", "#f7aa81", "#c46951"],
  ["#dce6fc", "#92b6dc", "#4b77a4"],
  ["#efe2fa", "#b7a2d9", "#746599"],
];
const opening = new Set();
function hasWriting(n) {
  return (
    n.pageOrder?.some((k, i) => k !== i) ||
    n.pages.length !== n.original ||
    n.pages.some((p) => p.length)
  );
}
function chooseNotes(items, remoteIds) {
  let winners = new Map();
  for (let n of items) {
    if (!n.source) continue;
    let owner = tree.get(n.source)?.appProperties?.cnNote;
    let rank = (x) =>
      Number(x.id === owner) * 32 +
      Number(remoteIds ? remoteIds.has(x.id) : !x.paused) * 16 +
      Number(hasWriting(x)) * 8 +
      Number(!!x.synced) * 4 +
      Number(!!x.star);
    let prev = winners.get(n.source);
    if (
      !prev ||
      rank(n) > rank(prev) ||
      (rank(n) === rank(prev) &&
        (n.time > prev.time || (n.time === prev.time && n.id < prev.id)))
    )
      winners.set(n.source, n);
  }
  return items.filter((n) => !n.source || winners.get(n.source) === n);
}
let recent = false,
  thumbTimer;
const historyKey = "cheyuRecent5";
function visited() {
  try {
    return JSON.parse(localStorage.getItem(historyKey) || "{}");
  } catch {
    return {};
  }
}
const menu = document.createElement("dialog");
menu.id = "actionsDialog";
document.body.append(menu);
menu.addEventListener("click", (e) => {
  if (e.target === menu) menu.close();
});
function actions(tile, n, f) {
  let name = n?.name || f.name;
  if (n?.paused) return;
  let more = button(tile, "ellipsis", "更多操作 " + name, () => {
    menu.replaceChildren();
    let title = document.createElement("h2");
    title.textContent = name;
    menu.append(title);
    let container = document.createElement("div");
    editButtons(container, n, f);
    if (n) {
      button(
        menu,
        "star",
        n.star ? "取消收藏" : "加入收藏",
        () => {
          menu.close();
          n.star = !n.star;
          save(n);
          library();
        },
        false,
        n.star ? "取消收藏" : "加入收藏",
      );
      if (!n.src)
        button(
          menu,
          "book",
          "更換封面",
          async () => {
            menu.close();
            let wait = modal("更換封面", coverSelector);
            fillCovers(n.color);
            if (await wait) {
              n.color = chosenCover();
              save(n);
              library();
            }
          },
          false,
          "更換封面",
        );
    }
    for (let b of container.querySelectorAll("button")) {
      if (!b.textContent) b.append("改名或移動");
      let fn = b.onclick;
      b.onclick = () => {
        menu.close();
        fn();
      };
      menu.append(b);
    }
    button(menu, "x", "關閉選單", () => menu.close(), false, "關閉");
    icons();
    menu.showModal();
  });
  more.className = "more";
}
const illustrated = [
  [
    "蜜桃",
    "相機",
    "#ffc5ad",
    `<g transform="rotate(-9)"><rect x="-47" y="-22" width="98" height="65" rx="10" fill="#192f4c"/><path d="M-42 -27h12l6 -12h30l6 12h26q9 0 9 9v47q0 9 -9 9h-80q-9 0 -9 -9v-47q0 -9 9 -9Z" fill="white"/><path d="M-51 -9h98v34h-98Z" fill="#fe825e"/><circle r="25" cy="6" fill="white"/><circle r="18" cy="6" fill="#79bffd"/><path stroke="white" stroke-width="5" d="M-11 5q1 -8 10 -10"/><rect x="24" y="-21" width="13" height="7" rx="2" fill="#ffda61"/></g><path d="M36 -54v18m-9 -9h18M-58 31v12m-6 -6h12"/>`,
  ],
  [
    "薄荷",
    "新芽",
    "#b5edda",
    `<path d="M-1 -8Q-6 -53 47 -51Q49 -6 -1 -8" fill="#28b893"/><path d="M-2 0Q-44 7 -52 -34Q-11 -39 -2 0" fill="#9ad879"/><path d="M0 9v-18l28 -27M0 1l-32 -21"/><path fill="#192f4c" d="M-33 13h77l-8 40h-61Z"/><path fill="#ff956d" d="M-37 10h74l-8 38h-58Z"/><rect x="-43" y="4" width="86" height="13" rx="4" fill="white"/><path d="M-10 30q10 11 20 0M-49 -54v12m-6 -6h12M48 -7v12m-6 -6h12"/>`,
  ],
  [
    "晴黃",
    "靈感",
    "#ffe799",
    `<g transform="rotate(13)"><path d="M-17 22C-18 5 -37 3 -37 -16a37 37 0 1 1 74 0C37 3 18 5 17 22Z" fill="#ffb83f"/><path d="M-6 23l-7 -35 13 11 13 -11 -7 35"/><path d="M-25 -18q0 -15 15 -22" stroke="white" stroke-width="6"/><rect x="-11" y="39" width="22" height="14" rx="6" fill="#192f4c"/><rect x="-20" y="21" width="40" height="23" rx="5" fill="white"/><path d="M-20 32h40M-47 -14h-12M-41 -40l-8 -8M47 -14h12M41 -40l8 -8"/></g>`,
  ],
  [
    "天藍",
    "遠航",
    "#b7dcff",
    `<path stroke-dasharray="5 7" d="M-60 49Q-11 60 -26 33Q-41 14 -47 36T3 24"/><g transform="rotate(-9)"><path fill="#192f4c" d="M-49 -5L56 -40 21 46 -6 25 -24 34 -23 7Z"/><path fill="white" d="M-56 -12L51 -46 15 39 -12 18 -29 29 -28 1Z"/><path fill="#6aaafa" d="M51 -46L-28 1 -29 29 -16 12Z"/><path d="M-16 12L15 39"/></g><path fill="#ffcf48" d="M-38 -55l5 11 12 1 -9 8 3 12 -11 -6 -10 6 2 -12 -9 -8 12 -1Z"/>`,
  ],
  [
    "丁香",
    "星球",
    "#d8caff",
    `<g transform="rotate(-24)"><circle r="39" cx="3" cy="5" fill="#192f4c"/><circle r="39" fill="#9d8cf4"/><path d="M-28 -7q4 -17 22 -21" stroke="white" stroke-width="6"/><path d="M-39 -10C-85 -7 -71 17 0 17S85 -7 39 -10L39 -2Q72 5 0 5T-39 -2Z" fill="#ffbe77"/></g><path d="M37 -58l5 14 12 4 -12 4 -5 13 -4 -13 -13 -4 13 -4Z" fill="white"/><circle cx="-48" cy="-32" r="6" fill="#8cded6"/><path d="M44 33v16m-8 -8h16"/>`,
  ],
  [
    "玫粉",
    "櫻桃",
    "#ffcada",
    `<path d="M-30 9Q-18 1 -4 -46Q28 -30 29 15M-4 -46l4 -9"/><path fill="#53cca7" d="M-5 -45q-34 -7 -48 27 33 6 48 -27Z"/><circle cx="-23" cy="22" r="25" fill="#192f4c"/><circle cx="-27" cy="18" r="25" fill="#ff626d"/><circle cx="28" cy="29" r="24" fill="#192f4c"/><circle cx="24" cy="25" r="24" fill="#ff8566"/><path d="M-41 16q1 -7 8 -10M11 23q1 -6 7 -9" stroke="white" stroke-width="5"/><path d="M44 -44v18m-9 -9h18"/>`,
  ],
];
const names = [
  "松綠・葉脈",
  "冰藍・山嶺",
  "深藍・星軌",
  "霧紫・潮汐",
  ...illustrated.map(([color, title]) => color + "・" + title),
];
const coverSelector = '<fieldset id="covers"><legend>封面</legend></fieldset>';
function fillCovers(value) {
  const parent = $("#covers");
  for (const k of [4, 5, 6, 7, 8, 9, 0, 1, 2, 3]) {
    const label = document.createElement("label"),
      radio = document.createElement("input"),
      sample = document.createElement("div");
    radio.type = "radio";
    radio.name = "cover";
    radio.value = k;
    radio.checked = k === value;
    radio.setAttribute("aria-label", names[k]);
    art(sample, { name: "", color: k });
    label.append(radio, sample, names[k].split("・")[1]);
    parent.append(label);
  }
}
const chosenCover = () => Number($("#covers input:checked").value);

function art(c, n) {
  let k = Number(n.color) % names.length;
  if (k >= 4) {
    let [, , color, svg] = illustrated[k - 4];
    c.className = "cover fabric illustrated";
    c.style.setProperty("--cloth", color);
    c.innerHTML =
      '<svg aria-hidden="true" viewBox="0 0 200 256" fill="none"><g transform="translate(98 153)" stroke="#192f4c" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round">' +
      svg +
      "</g></svg>";
    const title = document.createElement("span");
    title.textContent = n.name;
    c.append(title);
    return;
  }
  let motif = [
    '<g transform="rotate(24 100 154)" stroke="#daf7f1"><path d="M100 234 Q90 139 121 79"/>' +
      Array.from(
        { length: 6 },
        (_, i) =>
          '<g transform="translate(' +
          (100 + i * i * 0.6) +
          " " +
          (211 - i * 19) +
          ')"><path d="M0 0 Q-30 0 -45 -25 Q-9 -23 0 0 M0 -5 Q26 -2 37 -34 Q7 -28 0 -5"/></g>',
      ).join("") +
      "</g>",
    '<circle fill="#f9ffff" stroke="none" cx="135" cy="112" r="26"/><path fill="#769ebe" stroke="none" d="M0 185 63 130 94 156 135 122 200 178V256H0Z"/><path stroke="none" fill="#395f85" d="M0 219L90 115 200 224V256H0Z"/><path fill="white" stroke="none" d="M49 162 90 115 137 162 95 139 87 149 76 141Z"/>',
    '<g transform="translate(100 150)" stroke="#bee3ff">' +
      [0, 60, 120]
        .map((d) => '<ellipse rx="69" ry="24" transform="rotate(' + d + ')"/>')
        .join("") +
      '<circle r="7" fill="#daf6ff"/><circle cx="69" r="3" fill="white"/><path d="M40 -68v20m-10 -10h20 M-50 45v12m-6 -6h12"/></g>',
    Array.from(
      { length: 25 },
      (_, i) =>
        '<path stroke="#f8faff" d="M0 ' +
        (144 + i * 5) +
        " Q45 " +
        (70 + i * 9) +
        " 105 " +
        (157 + i * 4) +
        " T210 " +
        (150 + i * 4) +
        '"/>',
    ).join(""),
  ][k];
  c.className = "cover fabric d" + k;
  c.innerHTML =
    '<svg aria-hidden="true" viewBox="0 0 200 256" fill="none" stroke-width="1.15">' +
    motif +
    "</svg>";
  let text = document.createElement("span");
  text.textContent = n.name;
  c.append(text);
}
let queue = Promise.resolve();
const lazy = new IntersectionObserver(
  (events) => {
    for (let entry of events)
      if (entry.isIntersecting) {
        let canvas = entry.target;
        lazy.unobserve(canvas);
        queue = queue
          .then(async () => {
            if (!canvas.isConnected) return;
            let { n, p, doc } = canvas.task,
              temp;
            try {
              if (!doc && n.src.startsWith("data:application/pdf"))
                doc = temp = await readPDF(n.src);
              await background(canvas, n, p, doc, 420);
              let ctx = canvas.getContext("2d");
              ctx.resetTransform();
              ctx.globalCompositeOperation = "multiply";
              n.pages[p].forEach((s) => draw(ctx, s));
            } finally {
              await temp?.destroy();
            }
          })
          .catch(() => {
            canvas.replaceWith("預覽不可用");
          });
      }
  },
  { rootMargin: "160px" },
);
function preview(container, n, p, doc) {
  let canvas = document.createElement("canvas");
  canvas.task = { n, p, doc };
  container.append(canvas);
  lazy.observe(canvas);
}
// Stable logical page numbers match the original file and all pre-5.4 links.
// pages[] stays in display order. pageOrder maps display index to logical index.
function logical(n, i) {
  return n.pageOrder?.[i] ?? i;
}
function position(n, id) {
  return n.pageOrder ? n.pageOrder.indexOf(id) : id;
}
function orderOf(n) {
  return (n.pageOrder ??= n.pages.map((_, i) => i));
}
function addBlank(n, at) {
  const keys = orderOf(n);
  // Never recycle a deleted logical ID. External links may still refer to it.
  const id = n.nextPageId ?? keys.length;
  n.nextPageId = id + 1;
  keys.splice(at, 0, id);
  n.pages.splice(at, 0, []);
  return at;
}
const railUI = $("#rail");
let drag = null,
  suppressClick = 0;
function movePage(from, to, focus = false) {
  if (
    !current ||
    current.paused ||
    stroke ||
    loading ||
    from === to ||
    !current.pages[from] ||
    !current.pages[to]
  )
    return;
  const order = orderOf(current),
    view = logical(current, page);
  flushInk();
  for (const list of [order, current.pages])
    list.splice(to, 0, ...list.splice(from, 1));
  page = position(current, view);
  save();
  backLabel();
  renderLinks();
  toolbar();
  drawRail();
  const b = railUI.children[to];
  if (focus) b.querySelector(".pageThumb").focus({ preventScroll: true });
  b.scrollIntoView({ block: "nearest" });
}
function cancelDrag() {
  if (!drag) return;
  clearTimeout(drag.timer);
  cancelAnimationFrame(drag.frame);
  drag.b.classList.remove("moving");
  drag.ghost?.remove();
  railUI
    .querySelectorAll(".above,.below")
    .forEach((b) => b.classList.remove("above", "below"));
  drag = null;
}
function trackPage() {
  if (!drag?.ghost) return;
  const d = drag,
    r = railUI.getBoundingClientRect();
  if (d.y < r.top + 34) railUI.scrollTop -= 7;
  else if (d.y > r.bottom - 34) railUI.scrollTop += 7;
  d.ghost.style.top = d.y - 28 + "px";
  let to = 0;
  for (const el of railUI.children) {
    const box = el.getBoundingClientRect();
    if (d.y > box.top + box.height * (to < d.from ? 0.95 : 0.05)) to++;
  }
  if (to > d.from) to--;
  if (d.to !== to) {
    railUI.children[d.to]?.classList.remove("above", "below");
    d.to = to;
    if (to !== d.from)
      railUI.children[to].classList.add(to > d.from ? "below" : "above");
  }
  d.frame = requestAnimationFrame(trackPage);
}
function startDrag() {
  if (!drag || drag.scroll) return;
  const d = drag;
  d.ghost = document.createElement("div");
  d.ghost.className = "pageGhost";
  d.ghost.textContent = "第 " + (d.from + 1) + " 頁";
  d.ghost.style.left = railUI.getBoundingClientRect().left + 10 + "px";
  document.body.append(d.ghost);
  d.b.classList.add("moving");
  trackPage();
}
railUI.addEventListener("pointerdown", (e) => {
  const b = e.target.closest(".pageThumb");
  if (
    !b ||
    current?.paused ||
    !current ||
    stroke ||
    loading ||
    drag ||
    e.button !== 0 ||
    current.pages.length < 2
  )
    return;
  suppressClick = 0;
  const from = Array.from(railUI.children).indexOf(b.parentElement);
  b.setPointerCapture(e.pointerId);
  drag = {
    b,
    from,
    to: from,
    start: e.clientY,
    y: e.clientY,
    id: e.pointerId,
    instant: e.pointerType !== "touch" || !!e.target.closest(".pageGrip"),
  };
  if (!drag.instant) drag.timer = setTimeout(startDrag, 340);
});
railUI.addEventListener("pointermove", (e) => {
  if (!drag || drag.id !== e.pointerId) return;
  const d = drag,
    last = d.y;
  d.y = e.clientY;
  if (!d.ghost && Math.abs(d.y - d.start) > 5) {
    if (d.instant) startDrag();
    else {
      clearTimeout(d.timer);
      d.scroll = true;
    }
  }
  if (d.scroll) railUI.scrollTop += last - d.y;
});
function releaseDrag(e) {
  if (!drag || drag.id !== e.pointerId) return;
  const d = drag;
  if (d.ghost || d.scroll) suppressClick = performance.now() + 350;
  if (d.ghost) {
    cancelAnimationFrame(d.frame);
    d.y = e.clientY;
    trackPage();
  }
  cancelDrag();
  if (d.ghost && e.type === "pointerup") movePage(d.from, d.to);
}
for (const t of ["pointerup", "pointercancel", "lostpointercapture"])
  railUI.addEventListener(t, releaseDrag);
railUI.addEventListener(
  "click",
  (e) => {
    if (e.detail && performance.now() < suppressClick) {
      e.preventDefault();
      e.stopImmediatePropagation();
      suppressClick = 0;
    }
  },
  true,
);
window.addEventListener("blur", cancelDrag);
railUI.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    cancelDrag();
    return;
  }
  if (!e.altKey || !["ArrowUp", "ArrowDown"].includes(e.key)) return;
  const i = Array.from(railUI.children).indexOf(e.target.closest(".pageTile"));
  e.preventDefault();
  movePage(i, i + (e.key === "ArrowDown" ? 1 : -1), true);
});

function drawRail() {
  cancelDrag();
  let rail = $("#rail");
  rail.querySelectorAll("canvas").forEach((c) => lazy.unobserve(c));
  rail.replaceChildren();
  if (!current || rail.hidden) return;
  current.pages.forEach((_, i) => {
    const tile = document.createElement("div");
    tile.className = "pageTile";
    rail.append(tile);
    const name = current.pageNames?.[logical(current, i)];
    let b = button(
      tile,
      "",
      "第 " + (i + 1) + " 頁" + (name ? " · " + name : ""),
      () => {
        if (!loading && page !== i) {
          page = i;
          show();
        }
      },
      i === page,
    );
    b.classList.add("pageThumb");
    b.setAttribute("aria-current", i === page ? "page" : "false");
    preview(b, current, i, pdf);
    let number = document.createElement("span");
    number.textContent = String(i + 1);
    if (!current.paused && current.pages.length > 1) {
      number.className = "pageGrip";
      number.insertAdjacentHTML(
        "afterbegin",
        '<svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><path d="M3 6H17M3 10H17M3 14H17" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
      );
      b.title += " · 拖曳頁碼以排序，或按 Alt + ↑ / ↓";
      b.setAttribute("aria-keyshortcuts", "Alt+ArrowUp Alt+ArrowDown");
    }
    number.classList.add("pageNumber");
    b.append(number);
    if (name) {
      const caption = document.createElement("span");
      caption.className = "pageName";
      caption.textContent = name;
      b.append(caption);
    }
    if (!current.paused) {
      const more = button(tile, "", "編輯第 " + (i + 1) + " 頁", () => pageOptions(i), false, "⋯");
      more.className = "pageOptions";
    }
  });
  rail.querySelector(".on")?.scrollIntoView({ block: "nearest" });
}
// Percent of the original 72-unit ruling. Older notes keep their original grid.
const newLineSpacing = 150;
function lineSpacing(n, id) {
  const value = n.pageSpacing?.[id] ?? n.lineSpacing;
  return Number.isFinite(value) ? Math.max(75, Math.min(250, value)) : 100;
}
function spacingControl(paper, value, editing = false) {
  const box = document.createElement("div");
  box.id = "ruling";
  box.innerHTML =
    '<label for="lineSpacing">橫線間距 <output id="spacingValue" for="lineSpacing"></output></label>' +
    '<div class="spacingSlider"><input type="range" min="75" max="250" step="5" id="lineSpacing">' +
    '<div class="spacingPreview" aria-hidden="true"></div></div>' +
    '<div class="spacingPresets"></div>' +
    (editing ? '<label class="spacingScope"><input id="allRuled" type="checkbox">套用到整本橫線頁，含之後新增的頁面</label>' +
      '<p class="hint">只調整底線，已寫的字會留在原位。</p>' : "");
  (paper.closest(".journalRow") || paper.closest("label")).after(box);
  const slider = $("#lineSpacing"), presets = $(".spacingPresets");
  function update() {
    const percent = Number(slider.value);
    $("#spacingValue").value = percent + "%";
    box.style.setProperty("--gap", 10 * percent / 100 + "px");
    for (const b of presets.children)
      b.setAttribute("aria-pressed", b.value === slider.value);
  }
  for (const percent of [100, 125, 150, 200]) {
    const b = button(presets, "", percent + "%", () => {
      slider.value = percent;
      update();
    }, false, percent + "%");
    b.type = "button";
    b.value = percent;
  }
  slider.value = value;
  slider.oninput = update;
  paper.onchange = () => { box.hidden = paper.selectedIndex !== 0; };
  paper.onchange();
  update();
}
async function pageOptions(i) {
  const n = current;
  if (!n || n.paused || loading || stroke || drag || !n.pages[i]) return;
  flushInk();
  const id = logical(n, i), day = entryAt(n, i);
  const monthPage = isMonthPage(n, i);
  const original = monthPage || (n.src && id < n.original);
  const wait = modal("編輯第 " + (i + 1) + " 頁",
    '<label>頁面名稱<input id="pageName" maxlength="48" placeholder="顯示在左側縮圖上方"></label>' +
    '<label>移到第幾頁<input type="number" inputmode="numeric" id="pagePosition" required min="1"></label>' +
    (monthPage ? '<p class="hint">這是 2027 年 ' + (id + 1) + ' 月的月曆底稿。</p>' :
      original ? '<p class="hint">此頁使用匯入的文件底稿。</p>' :
      '<label>本頁紙張<select id="pagePaper"><option>橫線</option><option>方格</option><option>空白</option></select></label>') +
    '<div id="pageActions"><button type="button" id="insertPage"></button>' +
    '<button type="button" id="deletePage">刪除此頁</button></div><p class="hint" id="pageNotice"></p>', "儲存");
  $("#pageName").value = n.pageNames?.[id] || "";
  $("#pagePosition").value = i + 1;
  $("#pagePosition").max = n.pages.length;
  if (!original) {
    $("#pagePaper").selectedIndex = n.pagePapers?.[id] ?? n.paper;
    spacingControl($("#pagePaper"), lineSpacing(n, id), true);
  }
  const onlyPage = n.pages.length === 1;
  const lastDay = day && n.diary.days[day].pages.length === 1 && Object.keys(n.diary.days).length === 1;
  $("#deletePage").disabled = !!(onlyPage || lastDay);
  $("#pageNotice").textContent = onlyPage || lastDay
    ? (day ? "日記本至少保留一篇日記。" : "筆記本至少保留一頁。")
    : (day ? dateLabel(n, day) : "調整頁序後，其他頁面的連結會跟著更新。");
  $("#insertPage").textContent = day ? "新增當日續頁" : "在此頁後插入空白頁";
  let action;
  for (const b of $("#pageActions").children) b.onclick = () => {
    action = b.id;
    $("dialog").close("cancel");
  };
  const accept = await wait;
  if (n !== current || n.paused || logical(n, i) !== id || stroke || loading) return;
  if (action === "insertPage") {
    if (day) return newDiaryPage(day);
    page = addBlank(n, i + 1);
    save();
    return show();
  }
  if (action === "deletePage") {
    if (onlyPage || lastDay) return;
    const warning = original && n.source
      ? (n.src.startsWith("data:application/pdf")
          ? "若已開啟雙向管理，下一次同步也會從 Drive 原始 PDF 移除此頁。"
          : "原始圖片會保留在 Drive，不會用其他頁覆蓋。") : "";
    const confirmed = modal("刪除第 " + (i + 1) + " 頁？",
      '<p id="deleteSummary"></p><p>本頁筆跡將一併刪除，無法復原。指向此頁的手寫連結將失效。' +
      warning + '</p>', "確定刪除");
    $("#deleteSummary").textContent = [n.name, n.pageNames?.[id], day, n.pages[i].length + " 筆筆跡"].filter(Boolean).join(" · ");
    if (!(await confirmed) || current !== n || n.paused || logical(n, i) !== id) return;
    const active = logical(n, page);
    n.nextPageId ??= n.pages.length;
    orderOf(n).splice(i, 1);
    n.pages.splice(i, 1);
    if (original && n.src) (n.removedOriginals ??= []).push(id);
    if (n.pageNames) delete n.pageNames[id];
    if (n.pagePapers) delete n.pagePapers[id];
    if (n.pageSpacing) delete n.pageSpacing[id];
    if (day) {
      const entry = n.diary.days[day];
      entry.pages = entry.pages.filter(key => key !== id);
      if (!entry.pages.length) delete n.diary.days[day];
    }
    for (let j = trail.length - 1; j >= 0; j--)
      if (trail[j].id === n.id && trail[j].page === id) trail.splice(j, 1);
    page = active === id ? Math.min(i, n.pages.length - 1) : position(n, active);
    backLabel();
    save();
    return show();
  }
  if (!accept) return;
  const name = $("#pageName").value.trim();
  if (name) (n.pageNames ??= {})[id] = name;
  else if (n.pageNames) delete n.pageNames[id];
  const ruled = !original && $("#pagePaper").selectedIndex === 0;
  const applyAll = ruled && $("#allRuled").checked;
  if (!original) (n.pagePapers ??= {})[id] = $("#pagePaper").selectedIndex;
  if (ruled) {
    const spacing = Number($("#lineSpacing").value);
    if (applyAll) {
      n.lineSpacing = spacing;
      delete n.pageSpacing;
    } else if (spacing !== lineSpacing(n, id)) {
      (n.pageSpacing ??= {})[id] = spacing;
    }
  }
  const to = Number($("#pagePosition").value) - 1;
  if (to !== i) movePage(i, to, true);
  else { save(); drawRail(); }
  const active = logical(n, page);
  if (!original && (active === id ||
      (applyAll && (!n.src || active >= n.original) && !(n.pagePapers?.[active] ?? n.paper)))) {
    await background(base, n, page, null);
    refreshMap(true);
  }
}
function notebookLayout(calendar) {
  document.body.classList.toggle("monthBook", calendar);
  $("#monthBar").hidden = !calendar;
  $("#monthBar").replaceChildren();
  railUI.hidden = calendar || innerWidth < 740 || localStorage.cheyuRail === "off";
  $("#pages").setAttribute("aria-expanded", !railUI.hidden);
}
notebookLayout(false);
$("#pages").onclick = () => {
  let r = $("#rail");
  r.hidden = !r.hidden;
  if (!current?.calendarYear) localStorage.cheyuRail = r.hidden ? "off" : "on";
  $("#pages").setAttribute("aria-expanded", !r.hidden);
  drawRail();
  resizeView();
};
$("#export").onclick = () => {
  if (current && !loading) exportPDF();
};
function showMode(mode) {
  recent = mode === "recent";
  paused = mode === "paused";
  favorites = mode === "fav";
  if (mode === "all") here = target;
  $("#search").value = "";
  setDrawer(false);
  library();
}
$("#recent").onclick = () => showMode("recent");
$("#find").onclick = () => {
  let s = $("#search");
  s.hidden = !s.hidden;
  if (!s.hidden) s.focus();
  else {
    s.value = "";
    library();
  }
};
function view(list) {
  $("#books").classList.toggle("rows", list);
  for (let id of ["grid", "list"]) {
    let b = $("#" + id);
    b.classList.toggle("on", list === (id === "list"));
    b.setAttribute("aria-pressed", b.classList.contains("on"));
  }
  localStorage.cheyuView = list ? "list" : "grid";
}
$("#grid").onclick = () => view(false);
$("#list").onclick = () => view(true);
view(localStorage.cheyuView === "list");
function renderTheme() {
  const dark = document.documentElement.dataset.theme === "dark";
  const toggle = $("#theme");
  toggle.title = dark ? "切換淺色模式" : "切換深色模式";
  toggle.setAttribute("aria-label", toggle.title);
  toggle.innerHTML = dark ? '<i data-lucide="sun"></i>' : '<i data-lucide="moon"></i>';
}
renderTheme();
$("#theme").onclick = () => {
  const root = document.documentElement;
  root.dataset.theme = root.dataset.theme === "dark" ? "light" : "dark";
  localStorage.cheyuTheme = root.dataset.theme;
  renderTheme();
  icons();
};
function setDrawer(open) {
  document.body.classList.toggle("drawer", open);
  $("#drawer").setAttribute("aria-expanded", String(open));
  if (open) $("#all").focus();
}
$("#drawer").onclick = () => setDrawer(!document.body.classList.contains("drawer"));
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && document.body.classList.contains("drawer")) {
    setDrawer(false);
    $("#drawer").focus();
  }
});
$("#library").addEventListener(
  "click",
  (e) => {
    if (document.body.classList.contains("drawer")) {
      e.stopPropagation();
      setDrawer(false);
    }
  },
  true,
);
function sidebar() {
  let label = paused
    ? "暫存"
    : favorites
      ? "收藏"
      : recent
        ? "最近開啟"
        : here !== target
          ? tree.get(here)?.name
          : "我的筆記";
  $("h1").textContent = label || "我的筆記";
  $("#sort").disabled = recent;
  for (let b of $(".tools").children)
    b.classList.toggle(
      "on",
      b ===
        (paused
          ? pauseBtn
          : favorites
            ? $("#fav")
            : recent
              ? $("#recent")
              : here === target
                ? $("#all")
                : null),
    );
  let folders = $("#folders");
  folders.replaceChildren();
  for (let f of tree.values())
    if (f.mimeType === FOLDER && f.id !== target)
      button(
        folders,
        "folder",
        pathOf(f),
        () => {
          here = f.id;
          showMode("folder");
        },
        here === f.id && !paused && !favorites && !recent,
        f.name,
      );
}

// Keep the cover IDs used in saved documents and the cover picker.
function shelfArt(c, n) {
  const k = Number(n.color) % names.length;
  const design = illustrated[k - 4];
  c.className = "cover";
  if (n.src) {
    c.classList.add("paper");
    preview(c, n, 0, null);
  } else if (design) {
    c.innerHTML = '<svg aria-hidden="true" viewBox="-76 -70 152 140" fill="none" stroke="#192e47" stroke-width="3" stroke-linejoin="round" stroke-linecap="round">' + design[3] + '</svg>';
  } else {
    art(c, n);
  }
  return design?.[2] || ["#b8edda", "#baddff", "#becdff", "#ded2ff"][k] || "#baddff";
}
function library() {
  sidebar();
  let times = visited();
  let list = chooseNotes(scopeNotes())
    .filter((n) => !!n.paused === paused)
    .filter(
      (n) =>
        (recent ? times[n.id] : paused || favorites || where(n) === here) &&
        (!favorites || n.star) &&
        n.name.toLowerCase().includes($("#search").value.toLowerCase()),
    )
    .sort((a, b) =>
      recent
        ? times[b.id] - times[a.id]
        : $("#sort").selectedIndex
          ? a.name.localeCompare(b.name)
          : b.time - a.time,
    );
  let el = $("#books");
  el.querySelectorAll("canvas").forEach((c) => lazy.unobserve(c));
  el.replaceChildren();
  let chosen = new Set(chooseNotes(scopeNotes()));
  let extra = scopeNotes().filter(
    (n) => n.source && hasWriting(n) && !chosen.has(n),
  );
  if (paused)
    list.push(
      ...extra.map((n) => ({
        ...n,
        paused: true,
        name: n.name + "（其他版本）",
      })),
    );
  pauseBtn.lastChild.textContent =
    "暫存 " +
    (chooseNotes(scopeNotes()).filter((x) => x.paused).length + extra.length);
  if (!browse() && !list.length)
    el.textContent = notes.length
      ? "沒有符合的筆記"
      : "按「新增筆記」開始書寫，或匯入 PDF 和圖片。";
  $("#total").textContent = list.length + " 本";
  for (let [index, n] of list.entries()) {
    let a = document.createElement("article");
    el.append(a);
    let b = button(a, "", n.name, () => openNote(n));
    b.className = "book";
    let c = document.createElement("div");
    b.style.setProperty("--tint", shelfArt(c, n));
    const kind = document.createElement("span");
    kind.className = "kind";
    kind.textContent = String(index + 1).padStart(2, "0") + "　" +
      (n.calendarYear ? "CALENDAR" : n.diary ? "DIARY" : n.src ? "FILE" : "NOTEBOOK");
    let label = document.createElement("span");
    label.className = "bookName";
    label.textContent = n.name;
    if (n.star)
      label.insertAdjacentHTML("afterbegin", '<i data-lucide="star"></i>');
    const info = document.createElement("span");
    info.className = "bookInfo";
    info.textContent = n.calendarYear ? n.calendarYear + " 年月曆" :
      n.diary ? "日記本 · " + Object.keys(n.diary.days).length + " 天" :
      (n.src ? "匯入文件" : ["橫線", "方格", "空白"][n.paper] || "筆記") + " · " + n.pages.length + " 頁";
    b.append(c, kind, label, info);
    let s = document.createElement("small");
    s.textContent = "更新於 " + new Date(n.time).toLocaleDateString("zh-TW");
    const open = document.createElement("span");
    open.className = "openBook";
    open.innerHTML = '開啟筆記<i data-lucide="arrow-up-right"></i>';
    s.append(open);
    b.append(s);
    actions(a, n, tree.get(n.source));
  }
  if (!el.children.length) {
    let empty = document.createElement("div");
    empty.className = "empty";
    empty.innerHTML = '<div class="welcomeArt"></div>';
    shelfArt(empty.firstChild, { color: 7 });
    empty.append(el.textContent);
    if (!notes.length) button(empty, "plus", "新增筆記", () => $("#add").click(), false, "新增筆記").className = "primary";
    el.replaceChildren(empty);
  }
  icons();
}
$("#all").onclick = () => showMode("all");
$("#fav").onclick = () => showMode("fav");
$("#sort").onchange = $("#search").oninput = library;
// IndexedDB clones the entire document, including any embedded PDF.
// Mark each revision immediately, but share one write across a burst of ink.
const unsaved = new Map();
let pendingInk = null,
  quietTimer,
  checkpointTimer;
function save(n = current, batch = false) {
  n.time = Date.now();
  n.rev = uid();
  if (n === current) {
    clearTimeout(thumbTimer);
    thumbTimer = setTimeout(() => {
      if (n === current) refreshMap(true);
      let c = $("#rail .on canvas");
      if (!c || n !== current || loading) return;
      c.width = 200;
      c.height = (200 * base.height) / base.width;
      let ctx = c.getContext("2d");
      ctx.drawImage(base, 0, 0, c.width, c.height);
      ctx.globalCompositeOperation = "multiply";
      ctx.drawImage(ink, 0, 0, c.width, c.height);
    }, 380);
  }
  unsaved.set(n.id, n.rev);
  dirty = true;
  if ($("#state").textContent !== "儲存中") status("儲存中");
  if (batch) {
    if (pendingInk && pendingInk !== n) flushInk();
    if (!pendingInk) checkpointTimer = setTimeout(flushInk, 1500);
    pendingInk = n;
    clearTimeout(quietTimer);
    quietTimer = setTimeout(() => {
      if (!stroke) flushInk();
    }, 320);
    return;
  }
  if (pendingInk === n) return flushInk();
  return persist(n);
}
function flushInk() {
  if (!pendingInk) return;
  clearTimeout(quietTimer);
  clearTimeout(checkpointTimer);
  const n = pendingInk;
  pendingInk = null;
  return persist(n);
}
async function persist(n) {
  const rev = n.rev;
  try {
    await set(n.id, n);
    if (unsaved.get(n.id) !== rev) return;
    unsaved.delete(n.id);
    dirty = unsaved.size > 0;
    if (dirty) return;
    status(token ? "等待同步" : "已存本機");
    clearTimeout(timer);
    if (token || settings()) timer = setTimeout(wake, 2000);
  } catch {
    status("儲存失敗，請匯出");
  }
}
function create(name, paper = 0, { src = "", count = 1, source = "", diary, spacing = newLineSpacing, calendarYear } = {}) {
  let n = {
    space: target,
    dir: here,
    id: uid(),
    name,
    paper,
    lineSpacing: spacing,
    src,
    source,
    external: !!source && !tree.has(source),
    color: src ? notes.length % 4 : chosenCover(),
    pages: Array.from({ length: count }, () => []),
    original: count,
  };
  if (diary) n.diary = diary;
  if (calendarYear) {
    n.calendarYear = calendarYear;
    n.pageNames = Object.fromEntries(n.pages.map((_, m) => [m, (m + 1) + " 月"]));
  }
  notes.push(n);
  save(n);
  openNote(n, { page: 0 });
}
$("#add").onclick = async () => {
  const pending = modal(
    "新增筆記",
    '<label>筆記名稱<input autofocus required maxlength="80" id="name" placeholder="例如：日語練習"></label>' +
    '<div class="journalRow"><label>範本<select id="template"><option value="note">一般筆記</option><option value="diary">日記本</option><option value="calendar">2027 月曆本</option></select></label><label>紙張<select id="paper"><option>橫線</option><option>方格</option><option>空白</option></select></label></div>' +
    '<div id="calendarPreview" hidden><canvas aria-label="2027 年 1 月月曆預覽"></canvas><p class="hint">民國 116 年 · 全年 12 頁，含農曆、國定假日、補假與備忘欄。</p></div>' +
    '<div id="diaryOptions" class="journalRow" hidden><label>第一篇日期<input id="firstDate" type="date" min="0001-01-01" max="9999-12-31" disabled required></label><label>日期格式<select id="dateStyle"><option value="zh">年、月、日</option><option value="short">年 / 月 / 日</option></select></label></div>' +
      coverSelector,
    "開始書寫",
  );
  fillCovers(4 + (notes.length % illustrated.length));
  spacingControl($("#paper"), newLineSpacing);
  $("#firstDate").value = localDay();
  let suggestedTitle = false;
  $("#name").oninput = () => { suggestedTitle = false; };
  $("#template").onchange = () => {
    $("#diaryOptions").hidden = $("#firstDate").disabled = $("#template").value !== "diary";
    const calendar = $("#template").value === "calendar";
    $("#calendarPreview").hidden = !calendar;
    $("#paper").closest("label").hidden = calendar;
    $("#ruling").hidden = calendar || $("#paper").selectedIndex !== 0;
    if (calendar) {
      drawMonth($("#calendarPreview canvas"), 0, 720);
      if (!$("#name").value.trim()) {
        $("#name").value = "2027 月曆本";
        suggestedTitle = true;
      }
    } else if (suggestedTitle) {
      $("#name").value = "";
      suggestedTitle = false;
    }
  };
  if (!(await pending)) return;
  const name = $("#name").value.trim() || "未命名";
  if ($("#template").value === "calendar")
    return create(name, 2, { calendarYear: 2027, count: 12 });
  const diary = $("#template").value === "diary"
    ? { format: $("#dateStyle").value, days: { [$("#firstDate").value]: { pages: [0] } } }
    : null;
  create(name, $("#paper").selectedIndex, { diary, spacing: Number($("#lineSpacing").value) });
};
// Dates are local calendar days, never UTC instants. The index links to
// logical page IDs, so moving a thumbnail does not change the destination.
const weekdays = "日一二三四五六";
const indexDialog = $("#journalIndex");
let monthCursor, listMode = false;
function localDay(d = new Date()) {
  return [String(d.getFullYear()).padStart(4, "0"),
    String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-");
}
function dateLabel(n, day) {
  const [y, m, d] = day.split("-");
  const weekday = weekdays[new Date(day + "T12:00:00").getDay()];
  return (n.diary.format === "short" ? [y, m, d].join("/") : y + "年" + +m + "月" + +d + "日") +
    " 星期" + weekday;
}
function entryAt(n, p) {
  if (!n.diary) return;
  const id = logical(n, p);
  return Object.keys(n.diary.days).find(day => n.diary.days[day].pages.includes(id));
}
function drawEntryHeader(ctx, n, day, id) {
  const entry = n.diary.days[day], count = entry.pages.indexOf(id) + 1;
  ctx.save();
  ctx.fillStyle = "#edf6f3";
  ctx.fillRect(0, 0, 1600, 236);
  ctx.fillStyle = "#17685b";
  ctx.font = "600 42px system-ui";
  ctx.fillText(dateLabel(n, day), 70, 88);
  ctx.textAlign = "right";
  ctx.font = "36px system-ui";
  ctx.fillText([entry.weather, entry.mood, count > 1 ? "續頁 " + count : ""].filter(Boolean).join("   ·   "), 1530, 88);
  ctx.textAlign = "left";
  ctx.font = "bold 56px system-ui";
  ctx.fillStyle = "#182f3c";
  if (entry.title) ctx.fillText(entry.title, 70, 181, 1460);
  ctx.restore();
}
function openIndex() {
  if (!current?.diary || stroke || loading) return;
  flushInk();
  closePalette();
  quarters.hidden = true;
  monthCursor = (entryAt(current, page) || localDay()).slice(0, 7);
  $("#journalName").textContent = current.name + " · 目錄";
  $("#indexNew").hidden = !!current.paused;
  renderIndex();
  indexDialog.showModal();
}
function goToEntry(id) {
  const dest = position(current, id);
  if (dest < 0 || !current.pages[dest]) return;
  indexDialog.close();
  if (dest === page) return;
  page = dest;
  show();
}
function renderIndex() {
  const n = current, days = n.diary.days, grid = $("#journalDays");
  $("#monthControls").hidden = listMode;
  $("#calendarTab").setAttribute("aria-pressed", !listMode);
  $("#listTab").setAttribute("aria-pressed", listMode);
  grid.className = listMode ? "entryList" : "entryGrid";
  grid.replaceChildren();
  indexDialog.scrollTop = 0;
  if (listMode) {
    for (const day of Object.keys(days).sort().reverse()) {
      const entry = days[day];
      for (const [i, id] of entry.pages.entries()) {
        const text = entry.title || "日記";
        const label = text + (i ? " · 續頁 " + (i + 1) : "");
        const row = button(grid, "", dateLabel(n, day) + " " + label, () => goToEntry(id));
        for (const value of [dateLabel(n, day), label, "第 " + (position(n, id) + 1) + " 頁"]) {
          const span = document.createElement("span");
          span.textContent = value;
          row.append(span);
        }
      }
    }
    $("#indexHint").textContent = "共 " + Object.keys(days).length + " 天，點選任一列開啟日記。";
    return;
  }
  const first = new Date(monthCursor + "-01T12:00:00"), today = localDay();
  $("#monthName").textContent = first.getFullYear() + " 年 " + (first.getMonth() + 1) + " 月";
  $("#monthBack").disabled = monthCursor === "0001-01";
  $("#monthNext").disabled = monthCursor === "9999-12";
  for (const w of weekdays) {
    const el = document.createElement("span");
    el.textContent = w;
    grid.append(el);
  }
  for (let i = 0; i < first.getDay(); i++) grid.append(document.createElement("div"));
  const month = first.getMonth();
  for (const d = new Date(first); d.getMonth() === month; d.setDate(d.getDate() + 1)) {
    const day = localDay(d), entry = days[day];
    const b = button(grid, "", day + " " + (entry ? entry.title || "開啟日記" : "新增日記"),
      () => entry ? goToEntry(entry.pages[0]) : editDay(day), !!entry, String(d.getDate()));
    b.dataset.day = day;
    if (day === today) b.setAttribute("aria-current", "date");
    b.disabled = !entry && !!n.paused;
    if (entry) {
      const label = document.createElement("small");
      label.textContent = entry.title || (entry.pages.length > 1 ? entry.pages.length + " 頁" : "日記");
      b.append(label);
    }
  }
  $("#indexHint").textContent = n.paused ? "暫存副本 · 唯讀" :
    "綠底日期可開啟日記，點空白日期新增。外框標示今天。";
}
$("#closeIndex").onclick = () => indexDialog.close();
$("#indexNew").onclick = () => editDay();
$("#calendarTab").onclick = () => { listMode = false; renderIndex(); };
$("#listTab").onclick = () => { listMode = true; renderIndex(); };
$("#thisMonth").onclick = () => { monthCursor = localDay().slice(0, 7); renderIndex(); };
function changeMonth(delta) {
  const d = new Date(monthCursor + "-01T12:00:00");
  d.setMonth(d.getMonth() + delta);
  monthCursor = localDay(d).slice(0, 7);
  renderIndex();
}
$("#monthBack").onclick = () => changeMonth(-1);
$("#monthNext").onclick = () => changeMonth(1);
function newDiaryPage(day, metadata) {
  if (!current?.diary || current.paused || loading || stroke) return;
  const days = current.diary.days;
  const entry = days[day] ??= { ...metadata, pages: [] };
  const at = entry.pages.length ? Math.max(...entry.pages.map(id => position(current, id))) + 1
    : current.pages.length;
  flushInk();
  page = addBlank(current, at);
  entry.pages.push(logical(current, page));
  indexDialog.close();
  save();
  show();
}
async function editDay(day = localDay(), editing = false) {
  const owner = current;
  if (!owner?.diary || owner.paused || loading || stroke) return;
  flushInk();
  const wait = modal(editing ? "編輯日記資訊" : "新增日記",
    '<label>日期<input id="entryDate" type="date" min="0001-01-01" max="9999-12-31" required></label>' +
    '<div id="entryDetails"><label>標題（選填）<input id="entryTitle" maxlength="36" placeholder="今天想記住的事"></label>' +
    '<div class="journalRow"><label>天氣<select id="weather"></select></label><label>心情<select id="mood"></select></label></div></div>' +
    '<label id="duplicate" hidden>這天已有日記<select id="sameDate"><option value="open">開啟原頁</option><option value="more">新增續頁</option></select></label>',
    editing ? "儲存" : "開始書寫");
  const date = $("#entryDate"), entry = owner.diary.days[day] || {};
  date.value = day;
  date.disabled = editing;
  $("#entryTitle").value = entry.title || "";
  for (const [key, values] of [["weather", ["晴天", "多雲", "陰天", "雨天", "下雪"]],
    ["mood", ["開心", "平靜", "期待", "疲憊", "難過", "焦慮", "生氣"]]]) {
    const select = $("#" + key);
    select.add(new Option("不填", ""));
    for (const value of values) select.add(new Option(value, value));
    select.value = entry[key] || "";
  }
  function checkDate() {
    const exists = !editing && !!owner.diary.days[date.value];
    $("#duplicate").hidden = !exists;
    $("#entryDetails").hidden = exists;
    $("dialog .primary").textContent = editing ? "儲存" : exists ? "確定" : "開始書寫";
  }
  date.oninput = date.onchange = checkDate;
  checkDate();
  if (!(await wait) || current !== owner || owner.paused) return;
  const details = { title: $("#entryTitle").value.trim(), weather: $("#weather").value, mood: $("#mood").value };
  if (editing) {
    Object.assign(entry, details);
    save();
    // Only the paper changes. Keep ink, selection, zoom and undo history intact.
    await background(base, owner, page, null);
    diaryControls();
    drawRail();
    return;
  }
  const existing = owner.diary.days[date.value];
  if (existing && $("#sameDate").value === "open") goToEntry(existing.pages[0]);
  else newDiaryPage(date.value, details);
}
// Republic of China year 116. Source: DGPA government office calendar,
// https://www.dgpa.gov.tw/information?pid=13114&uid=30 (2026-09-30).
// Dates are local civil dates. Short names fit the cells; the list uses full names.
const holidays2027 = new Map([
  [101, ["元旦", "中華民國開國紀念日"]],
  [204, ["小年夜", "除夕前一日"]],
  [205, ["除夕"]],
  [206, ["春節初一"]],
  [207, ["春節初二"]],
  [208, ["春節初三"]],
  [209, ["春節補假", "春節初一補假"]],
  [210, ["春節補假", "春節初二補假"]],
  [228, ["和平紀念日"]],
  [301, ["和平紀念日補假"]],
  [404, ["兒童節"]],
  [405, ["清明節"]],
  [406, ["兒童節補假"]],
  [430, ["勞動節補假"]],
  [501, ["勞動節"]],
  [609, ["端午節"]],
  [915, ["中秋節"]],
  [928, ["教師節", "孔子誕辰紀念日（教師節）"]],
  [1010, ["國慶日"]],
  [1011, ["國慶日補假"]],
  [1025, ["臺灣光復紀念日", "臺灣光復暨金門古寧頭大捷紀念日"]],
  [1224, ["行憲紀念日補假"]],
  [1225, ["行憲紀念日"]],
  [1231, ["元旦補假", "民國 117 年開國紀念日補假"]],
]);
const monthNames = ["January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December"];
// Gregorian dates of lunar day one, including the previous December.
const lunarStarts = [[2026,12,9,11],[2027,1,8,12],[2027,2,6,1],[2027,3,8,2],
  [2027,4,7,3],[2027,5,6,4],[2027,6,5,5],[2027,7,4,6],[2027,8,2,7],
  [2027,9,1,8],[2027,9,30,9],[2027,10,29,10],[2027,11,28,11],[2027,12,28,12]]
  .map(([y, m, d, month]) => ({ start: Date.UTC(y, m - 1, d), month }));
function lunarDate(m, d) {
  const date = Date.UTC(2027, m, d);
  const { start, month } = lunarStarts.findLast(a => a.start <= date);
  return month + "/" + ((date - start) / 86400000 + 1);
}
function isMonthPage(n, i) {
  return n.calendarYear === 2027 && logical(n, i) < 12;
}
function drawMonth(canvas, m, width) {
  canvas.width = width;
  canvas.height = Math.round(width * .7);
  const ctx = canvas.getContext("2d");
  ctx.scale(width / 2400, canvas.height / 1680);
  const first = new Date(2027, m, 1).getDay(), days = new Date(2027, m + 1, 0).getDate();
  const rows = Math.ceil((first + days) / 7), top = 220, bottom = 1620;
  const cellW = 282, cellH = (bottom - top) / rows;
  const left = col => 52 + col * cellW + (col >= 4 ? 40 : 0);
  const blue = "#23648d", dark = "#243d51", red = "#ab4334";
  function label(value, x, y, font, color, align = "left", max = 2400) {
    ctx.fillStyle = color;
    ctx.font = font;
    ctx.textAlign = align;
    ctx.fillText(value, x, y, max);
  }
  function line(x, y, x2, y2, color = "#a3b6c3", thickness = 3.5) {
    ctx.beginPath();
    ctx.strokeStyle = color;
    ctx.lineWidth = thickness;
    ctx.moveTo(x, y);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, 2400, 1680);
  label(monthNames[m], 54, 102, "italic 82px Georgia, serif", dark);
  const monthEnd = 54 + ctx.measureText(monthNames[m]).width;
  label("·  " + (m + 1) + " 月", monthEnd + 24, 100, "500 50px system-ui", blue);
  label("民國 116 年", 2110, 99, "38px system-ui", dark, "right");
  label("2027", 2346, 102, "78px Georgia, serif", blue, "right");
  const headers = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Memo"];
  for (let col = 0; col < 8; col++) {
    const x = left(col), weekend = col === 0 || col === 6;
    ctx.fillStyle = weekend ? "#dcecf5" : "#edf3f6";
    ctx.fillRect(x, 138, cellW, top - 138);
    const heading = headers[col] + "  " + (col === 7 ? "備忘" : weekdays[col]);
    label(heading, x + cellW / 2, 192, "600 33px system-ui", weekend ? blue : dark, "center", cellW - 22);
    if (weekend) {
      ctx.fillStyle = "#f6fafd";
      ctx.fillRect(x, top, cellW, bottom - top);
    }
  }
  for (let d = 1; d <= days; d++) {
    const slot = first + d - 1, col = slot % 7;
    const x = left(col), y = top + Math.floor(slot / 7) * cellH;
    const holiday = holidays2027.get((m + 1) * 100 + d);
    if (holiday) {
      ctx.fillStyle = "#fff5ef";
      ctx.fillRect(x, y, cellW, cellH);
    }
    label(d, x + 16, y + 58, "bold 53px Georgia, serif",
      holiday ? red : col === 0 || col === 6 ? blue : dark);
    label(lunarDate(m, d), x + cellW - 15, y + 50, "30px system-ui", "#627889", "right");
    if (holiday) label(holiday[0], x + 16, y + 100, "600 32px system-ui", red, "left", cellW - 30);
  }
  for (let y = top + 62; y < bottom - 18; y += 62)
    line(left(7) + 16, y, left(7) + cellW - 16, y, "#c8d6df");
  for (const start of [0, 4]) {
    const x = left(start), end = x + 4 * cellW;
    for (let i = 0; i <= 4; i++) line(x + i * cellW, 138, x + i * cellW, bottom);
    line(x, 138, end, 138);
    line(x, top, end, top, "#698ba2", 4);
    for (let i = 1; i < rows; i++) {
      const y = top + i * cellH;
      line(x, y, start ? left(7) : end, y);
    }
    line(x, bottom, end, bottom);
  }
}
function monthControls(bar) {
  bar.replaceChildren();
  const pick = document.createElement("select");
  pick.id = "monthPicker";
  pick.setAttribute("aria-label", "跳到月份");
  const id = logical(current, page);
  if (id >= 12) pick.add(new Option("跳到月份", ""));
  for (let m = 0; m < 12; m++)
    if (position(current, m) >= 0)
      pick.add(new Option("2027 年 " + (m + 1) + " 月", m, false, m === id));
  pick.onchange = () => {
    if (pick.value !== "" && !stroke && !loading) goToEntry(Number(pick.value));
  };
  bar.append(pick);
  button(bar, "calendar-days", "國定假日與補假", () => {
    const list = $("#holidayList");
    list.replaceChildren();
    for (const [key, [short, full]] of holidays2027) {
      const m = Math.floor(key / 100) - 1, d = key % 100;
      const date = (m + 1) + "/" + d + "（" + weekdays[new Date(2027, m, d).getDay()] + "）";
      const b = button(list, "", date + (full || short), () => {
        $("#holidayIndex").close();
        goToEntry(m);
      });
      b.disabled = position(current, m) < 0;
      const stamp = document.createElement("span");
      stamp.textContent = date;
      b.append(stamp, full || short);
    }
    $("#holidayIndex").showModal();
    $("#holidayIndex").scrollTop = 0;
  }, false, "國定假日與補假");
  icons();
}
function diaryControls() {
  const bar = $("#journalBar");
  bar.replaceChildren();
  bar.hidden = !current.diary;
  if (current.calendarYear) return monthControls($("#monthBar"));
  if (bar.hidden) return;
  const day = entryAt(current, page);
  button(bar, "calendar-days", "日記目錄", openIndex, false, "目錄");
  if (day) {
    const date = button(bar, "pencil", "編輯日記資訊", () => editDay(day, true),
      false, dateLabel(current, day));
    date.disabled = !!current.paused;
    if (!current.paused) button(bar, "", "新增續頁", () => newDiaryPage(day), false, "續頁");
  }
  if (!current.paused) button(bar, "plus", "新增日記", () => editDay(), false, "新增日記");
  icons();
}
async function readPDF(src) {
  let lib = await import("./vendor/pdf.min.mjs");
  lib.GlobalWorkerOptions.workerSrc = new URL(
    "./vendor/pdf.worker.min.mjs",
    import.meta.url,
  ).href;
  return lib.getDocument({
    data: Uint8Array.from(atob(src.split(",")[1]), (c) => c.charCodeAt(0)),
    isEvalSupported: false,
  }).promise;
}
async function ingest(blob, name, source) {
  if (blob.size > 20 * 1024 * 1024) throw Error("請選擇 20 MB 內的檔案");
  let reader = new FileReader(),
    src = await new Promise((r, j) => {
      reader.onload = () => r(reader.result);
      reader.onerror = j;
      reader.readAsDataURL(blob);
    });
  let count = 1;
  if (blob.type === "application/pdf") {
    let doc = await readPDF(src);
    count = doc.numPages;
    await doc.destroy();
  } else {
    let im = new Image();
    im.src = src;
    await im.decode();
  }
  create(name, 2, { src, count, source });
}
$("#upload").onclick = () => $("#file").click();
$("#file").onchange = async (e) => {
  let f = e.target.files[0];
  if (f)
    try {
      await ingest(f, f.name);
    } catch (err) {
      alert("匯入失敗 " + err.message);
    }
  e.target.value = "";
};
async function openNote(n, place = {}) {
  leaveView();
  resetTouch();
  clearLasso();
  loading = true;
  linkLayer.replaceChildren();
  let log = visited();
  log[n.id] = Date.now();
  localStorage.setItem("cheyuRecent5", JSON.stringify(log));
  setDrawer(false);

  const reusePDF = current === n ? pdf : null;
  if (current !== n) notebookLayout(!!n.calendarYear);
  current = n;
  loadPens(n.id);
  if (place.tool != null) tool = place.tool;
  backLabel();
  const indexOnOpen = n.diary && place.page == null;
  const latest = indexOnOpen && n.diary.days[Object.keys(n.diary.days).sort().at(-1)];
  page = Math.min(place.page ?? (latest ? position(n, latest.pages[0]) : 0), n.pages.length - 1);
  zoom = place.zoom || 1;
  $("#home").hidden = true;
  $("#editor").hidden = $("#back").hidden = false;
  $("#title").textContent = n.name;
  pdf = null;
  try {
    const doc = n.src.startsWith("data:application/pdf")
      ? reusePDF || (await readPDF(n.src))
      : null;
    if (current !== n) return;
    pdf = doc;
    await show();
    if (indexOnOpen && current === n) openIndex();
    if (current === n && place.zoom && !viewMode) {
      desk.scrollTop = place.y || 0;
      desk.scrollLeft = place.x || 0;
    }
  } catch {
    alert("無法讀取文件");
    $("#back").click();
  }
}
$("#back").onclick = () => {
  leaveView();
  flushInk();
  resetTouch();
  clearLasso();
  undo = [];
  redo = [];
  epoch++;
  while (trail.length) {
    let place = trail.pop(),
      parent = activeTarget(place.id);
    if (parent) {
      openNote(parent, { ...place, page: position(parent, place.page) });
      return;
    }
  }
  backLabel();
  linkLayer.replaceChildren();
  current = null;
  notebookLayout(false);
  drawRail();
  setTimeout(wake, 200);
  $("#home").hidden = false;
  $("#editor").hidden = $("#back").hidden = true;
  $("#title").textContent = "";
  library();
};
async function background(canvas, n, p, doc, limit = 2200) {
  if (isMonthPage(n, p))
    return drawMonth(canvas, logical(n, p), limit === 2200 ? 2400 : limit);
  let ctx = canvas.getContext("2d"),
    img,
    pg,
    v;
  canvas.width = 1600;
  canvas.height = 2262;
  if (n.src && logical(n, p) < n.original) {
    if (doc) {
      pg = await doc.getPage(logical(n, p) + 1);
      v = pg.getViewport({
        scale:
          limit /
          Math.max(
            ...["width", "height"].map((k) => pg.getViewport({ scale: 1 })[k]),
          ),
      });
      canvas.width = v.width;
      canvas.height = v.height;
    } else {
      img = new Image();
      img.src = n.src;
      await img.decode();
      let scale = limit / Math.max(img.width, img.height);
      canvas.width = img.width * scale;
      canvas.height = img.height * scale;
    }
  }
  if (limit !== 2200 && !pg && !img) {
    canvas.width = 240;
    canvas.height = 340;
    ctx.scale(0.15, 0.15);
  }
  ctx.fillStyle = "white";
  ctx.fillRect(
    0,
    0,
    Math.max(canvas.width, 1600),
    Math.max(canvas.height, 2262),
  );
  if (pg) await pg.render({ canvasContext: ctx, viewport: v }).promise;
  else if (img) ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  else {
    const day = entryAt(n, p);
    if (day) drawEntryHeader(ctx, n, day, logical(n, p));
    const paper = n.pagePapers?.[logical(n, p)] ?? n.paper;
    if (paper === 2) return;
    ctx.fillStyle = "#dce5ec";
    const start = day ? 296 : 80;
    const gap = paper ? 48 : 72 * lineSpacing(n, logical(n, p)) / 100;
    for (let i = start; i < 2262; i += gap) {
      ctx.fillRect(0, Math.round(i), 1600, 2);
    }
    if (paper) for (let x = 80; x < 1600; x += 48)
      ctx.fillRect(x, day ? start : 0, 2, 2262);
  }
}
const cache = document.createElement("canvas");
let ink = $("#ink"),
  base = $("#base"),
  tool = 0,
  colors, sizes;
const maxWidths = [14, 60, 56];
let lastPen = 0;
// These are device preferences. Changing a pen must not mark the note edited.
function loadPens(id) {
  let saved;
  try { saved = JSON.parse(localStorage.getItem("cheyuPens:" + id)); }
  catch { /* A missing or invalid preference uses the defaults. */ }
  tool = lastPen = saved?.tool === 1 ? 1 : 0;
  colors = ["#192c43", "#ffda29"].map((fallback, i) => {
    const color = saved?.colors?.[i];
    return /^#[0-9a-f]{6}$/i.test(color) ? color : fallback;
  });
  sizes = [3, 24, 8].map((fallback, i) => {
    const size = saved?.sizes?.[i];
    return Number.isInteger(size) && size >= 1 && size <= maxWidths[i] ? size : fallback;
  });
}
function savePens() {
  if (!current || current.paused || tool > 2) return;
  if (tool < 2) lastPen = tool;
  try {
    localStorage.setItem("cheyuPens:" + current.id, JSON.stringify({ tool: lastPen, colors, sizes }));
  } catch {
    // Drawing still works when browser storage is full.
    status("筆設定未能儲存");
  }
}
document.addEventListener("keydown", (e) => {
  if (
    !current ||
    stroke ||
    loading ||
    document.querySelector("dialog[open]") ||
    e.target.matches("input,select,textarea") ||
    e.metaKey ||
    e.altKey ||
    e.ctrlKey
  )
    return;
  let step = ["ArrowLeft", "PageUp"].includes(e.key)
    ? -1
    : ["ArrowRight", "PageDown"].includes(e.key)
      ? 1
      : 0;
  if (step && page + step >= 0 && page + step < current.pages.length) {
    e.preventDefault();
    page += step;
    show();
  }
});
let axis = null;
const desk = $("#desk"),
  sheet = $("#sheet"),
  points = new Map();
// Internal links belong to the selected strokes, so copying a history snapshot
// also captures the link. Coordinates are always relative to the unzoomed page.
const trail = [],
  linkLayer = document.createElement("div");
linkLayer.id = "noteLinks";
sheet.append(linkLayer);
let tapLink = null;
const activeTarget = (id) => scopeNotes().find((n) => n.id === id && !n.paused);
function renderLinks() {
  linkLayer.replaceChildren();
  if (!current) return;
  const groups = new Map();
  for (const s of lines()) {
    if (!s.link?.group) continue;
    let g = groups.get(s.link.group);
    if (!g) {
      g = {
        link: s.link,
        l: Infinity,
        r: -Infinity,
        t: Infinity,
        b: -Infinity,
      };
      groups.set(s.link.group, g);
    }
    for (const [x, y] of s.pts) {
      g.l = Math.min(g.l, x);
      g.r = Math.max(g.r, x);
      g.t = Math.min(g.t, y);
      g.b = Math.max(g.b, y);
    }
  }
  const h = (800 * ink.height) / ink.width;
  for (const { link, l, r, t, b } of groups.values()) {
    if (!Number.isFinite(l)) continue;
    const dest = activeTarget(link.target),
      number = dest ? position(dest, link.page) + 1 : 0;
    let area = document.createElement("div");
    area.className = "linkedText";
    area.style.left = l / 8 + "%";
    area.style.top = (t * 100) / h + "%";
    area.style.width = Math.max(10, r - l) / 8 + "%";
    area.style.height = (Math.max(8, b - t) * 100) / h + "%";
    area.link = link;
    linkLayer.append(area);
    let label = number > 0
      ? "開啟 " + dest.name + " 第 " + number + " 頁"
      : "連結筆記目前無法開啟";
    let btn = button(linkLayer, "link-2", label, () => follow(link));
    if (link.target === current.id) {
      btn.classList.add("pageLink");
      btn.append(number > 0 ? String(number) : "失效");
    }
    btn.style.left = "clamp(0px, " + r / 8 + "% , 100% - 44px)";
    btn.style.top =
      "clamp(0px, " + ((b + t) * 50) / h + "% - 22px , 100% - 44px)";
    if (r > 735)
      btn.style.top = "clamp(0px, " + (b * 100) / h + "% , 100% - 44px)";
    if (number <= 0) btn.classList.add("missing");
  }
  if (groups.size) icons();
}
function tapCandidate(e) {
  if (e.pointerType !== "touch" && tool !== 3) return null;
  for (const element of linkLayer.querySelectorAll(".linkedText")) {
    const box = element.getBoundingClientRect();
    if (
      e.clientX >= box.left - 5 &&
      e.clientX <= box.right + 5 &&
      e.clientY >= box.top - 6 &&
      e.clientY <= box.bottom + 6
    )
      return {
        link: element.link,
        x: e.clientX,
        y: e.clientY,
        time: performance.now(),
      };
  }
  return null;
}
function backLabel() {
  const parent = trail.at(-1),
    b = $("#back");
  const same = parent?.id === current?.id;
  b.title = parent
    ? same
      ? "返回第 " + (position(current, parent.page) + 1) + " 頁"
      : "返回 " + parent.name
    : "回筆記庫";
  b.setAttribute("aria-label", b.title);
  $("#returnLabel").textContent = parent ? b.title : "";
}
function follow(link) {
  if (stroke || loading || !current) return;
  let dest = activeTarget(link.target);
  if (!dest || !dest.pages[position(dest, link.page)])
    return alert(
      "找不到連結的筆記或頁面。請先同步，或用套索圈選文字後修改連結。",
    );
  trail.push({
    id: current.id,
    name: current.name,
    page: logical(current, page),
    zoom,
    x: desk.scrollLeft,
    y: desk.scrollTop,
    tool,
  });
  if (trail.length > 25) trail.shift();
  flushInk();
  openNote(dest, { page: position(dest, link.page) });
}
// Internal clipboard holds only a snapshot of ink, never an entire notebook.
let inkClip = null;
function captureSelection() {
  const { left, top, right, bottom, items } = selected;
  const strokes = lines()
    .filter((s) => items.has(s))
    .map((s) => ({
      color: s.color,
      width: s.width,
      high: s.high,
      pts: offsetPoints(s.pts, -left, -top),
    }));
  return {
    strokes,
    w: Math.max(1, right - left),
    h: Math.max(1, bottom - top),
  };
}
function pasteControl() {
  const b = $("#pasteInk");
  if (!b) return;
  b.hidden = !inkClip || current.paused;
}
async function copySelection() {
  if (!selected || stroke || current.paused || loading) return;
  const owner = current,
    sourcePage = page,
    clip = captureSelection();
  const wait = modal(
    "複製手寫內容",
    '<div id="copyOptions"><label><input type="radio" name="copyMode" value="plain" checked>一般複製</label><p>在這一頁、其他頁或另一本筆記按「貼上」。只複製筆跡。</p><label><input type="radio" name="copyMode" value="toc">複製到目錄</label><p id="tocInfo"></p></div><label id="tocChoice" hidden>目錄頁<select id="tocPage"></select></label>',
    "複製",
  );
  const mode = $('input[value="toc"]'),
    dest = $("#tocPage");
  owner.pages.forEach((_, i) => {
    if (i !== sourcePage) dest.add(new Option("第 " + (i + 1) + " 頁", i));
  });
  dest.add(new Option("＋ 在最前面新增目錄頁", "first"));
  const explain = () => {
    $("#tocInfo").textContent =
      "自動連回第 " +
      (sourcePage + (dest.value === "first" ? 2 : 1)) +
      " 頁的原始內容。";
  };
  dest.onchange = explain;
  explain();
  $("#copyOptions").onchange = () => {
    $("#tocChoice").hidden = !mode.checked;
    $("dialog .primary").textContent = mode.checked ? "複製並前往目錄" : "複製";
  };
  if (!(await wait) || owner !== current || page !== sourcePage) return;
  if (!mode.checked) {
    inkClip = clip;
    clearLasso();
    pasteControl();
    $("#pasteInk").scrollIntoView({ block: "nearest", inline: "nearest" });
    $("#pasteInk").focus({ preventScroll: true });
    return;
  }
  const origin = logical(owner, sourcePage),
    first = dest.value === "first";
  const index = first ? addBlank(owner, 0) : Number(dest.value);
  if (!owner.pages[index] || (!first && index === sourcePage)) return;
  if (first) save(owner);
  leaveView();
  page = index;
  zoom = 1;
  desk.scrollLeft = 0;
  await show();
  if (owner !== current || page !== index || owner.paused) return;
  insertClip(clip, { target: owner.id, page: origin, group: uid() });
}
function insertClip(clip, link = null) {
  if (!clip || !current || stroke || loading || current.paused) return;
  const H = (800 * ink.height) / ink.width;
  const factor = Math.min(
    1,
    (link ? 620 : 740) / clip.w,
    Math.max(1, H - 60) / clip.h,
    link ? 68 / clip.h : 1,
  );
  const w = clip.w * factor,
    h = clip.h * factor;
  let x, y;
  if (link) {
    x = 64;
    const intervals = [];
    for (const s of lines()) {
      let lo = Infinity,
        hi = -Infinity;
      for (const [, py] of s.pts) {
        lo = Math.min(lo, py - s.width);
        hi = Math.max(hi, py + s.width);
      }
      intervals.push([lo, hi]);
    }
    intervals.sort((a, b) => a[0] - b[0]);
    y = 55;
    for (const [lo, hi] of intervals) {
      if (y + h + 20 < lo) break;
      if (hi + 20 >= y) y = hi + 36;
    }
    if (y + h + 24 > H) {
      inkClip = clip;
      pasteControl();
      alert(
        "目錄頁沒有足夠的空白列，未加入項目。已保留一般複本，請回來源頁改選另一個目錄頁。",
      );
      return;
    }
  } else {
    const r = desk.getBoundingClientRect(),
      spot = anchor(r.left + r.width / 2, r.top + r.height / 2);
    x = Math.max(12, Math.min(788 - w, spot.u * 800 - w / 2 + 16));
    y = Math.max(12, Math.min(H - h - 12, spot.v * H - h / 2 + 24));
  }
  const copies = clip.strokes.map((s) => ({
    ...s,
    width: s.width * factor,
    pts: s.pts.map(([a, b, p]) => [x + a * factor, y + b * factor, p]),
    ...(link ? { link } : {}),
  }));
  flushInk();
  remember(lines());
  current.pages[page] = [...lines(), ...copies];
  tool = LASSO;
  clearLasso();
  toolbar();
  paint();
  selectInk(
    [
      [x - 6, y - 6],
      [x + w + 6, y - 6],
      [x + w + 6, y + h + 6],
      [x - 6, y + h + 6],
    ],
    copies,
  );
  save();
  if (link)
    desk.scrollTop = Math.max(
      0,
      ((y + h / 2) * ink.clientWidth) / 800 - desk.clientHeight / 2,
    );
}

async function linkSelection() {
  if (!selected || stroke || current.paused) return;
  const owner = current,
    selection = selected,
    existing = [...selected.items].find((s) => s.link)?.link;
  const choices = chooseNotes(scopeNotes())
    .filter((n) => n !== owner && !n.paused)
    .sort((a, b) => b.time - a.time);
  if (owner.pages.length > 1) choices.unshift(owner);
  const wait = modal(
    existing ? "編輯連結" : "連結筆記",
    '<label>連結到<select id="destination"></select></label><label id="newLabel">新筆記名稱<input id="newTitle" maxlength="80" placeholder="例如：嘉義一日遊" required></label><label id="pageLabel">開啟頁面<select id="destPage"></select></label><p class="hint" id="linkInfo"></p>',
    "建立並開啟",
  );
  let dest = $("#destination"),
    name = $("#newTitle"),
    num = $("#destPage");
  dest.add(new Option("＋ 新增筆記", "new"));
  for (const n of choices) {
    const dir = tree.get(where(n))?.name;
    dest.add(
      new Option(
        n === owner
          ? "這本筆記 · " + n.name
          : n.name + (dir ? " · " + dir : "") + " · " + n.pages.length + " 頁",
        n.id,
      ),
    );
  }
  if (existing) {
    dest.add(new Option("移除連結，保留手寫內容", "unlink"));
    dest.value = choices.some((n) => n.id === existing.target)
      ? existing.target
      : "unlink";
  }
  dest.onchange = () => {
    const newNote = dest.value === "new",
      remove = dest.value === "unlink",
      n = choices.find((n) => n.id === dest.value);
    $("#newLabel").hidden = name.disabled = !newNote;
    $("#pageLabel").hidden = !n;
    num.replaceChildren();
    if (n)
      n.pages.forEach(
        (_, i) =>
          (n !== owner || i !== page) &&
          num.add(
            new Option(
              "第 " + (i + 1) + " 頁" + (n.pageNames?.[logical(n, i)] ? " · " + n.pageNames[logical(n, i)] : ""),
              i,
              false,
              n.id === existing?.target && logical(n, i) === existing.page,
            ),
          ),
      );
    $("#linkInfo").textContent = remove
      ? "只移除圈選筆畫的連結，不會刪除筆記。"
      : newNote
        ? "新筆記將放在同一個資料夾。"
        : "點一下連結文字就能跳到指定頁面。";
    $("dialog .primary").textContent = remove
      ? "移除連結"
      : newNote
        ? "建立並開啟"
        : "連結並開啟";
  };
  dest.onchange();
  if (!(await wait) || current !== owner || selected !== selection) return;
  if (dest.value === "unlink") {
    editSelection(({ link, ...s }) => s);
    clearLasso();
    return;
  }
  let id = dest.value,
    p = Number(num.value) || 0;
  if (id === "new") {
    const title = name.value.trim();
    if (!title) return alert("請輸入筆記名稱");
    const note = {
      space: target,
      dir: tree.get(owner.source)?.parent || owner.dir || target,
      id: uid(),
      name: title,
      paper: owner.src ? 0 : owner.paper,
      lineSpacing: owner.lineSpacing ?? newLineSpacing,
      src: "",
      source: "",
      external: false,
      color: 4 + (notes.length % 6),
      pages: [[]],
      original: 1,
    };
    await save(note);
    if (unsaved.has(note.id)) return alert("新筆記儲存失敗，未建立連結。");
    notes.push(note);
    id = note.id;
  }
  if (!activeTarget(id)) return alert("筆記已變更，請重新選擇。");
  const link = { group: uid(), target: id, page: logical(activeTarget(id), p) };
  editSelection((s) => ({ ...s, link }));
  follow(link);
}

let pinch = null,
  pull = 0,
  multi = false,
  activePen = false,
  ignoreTouchUntil = 0,
  loading = false;
for (const area of [$("#editor"), $("header")]) {
  for (const type of ["selectstart", "contextmenu"])
    area.addEventListener(type, (e) => {
      if (current) e.preventDefault();
    });
  // A resting hand must not change tools or pages mid-stroke.
  area.addEventListener(
    "click",
    (e) => {
      if (stroke) {
        e.preventDefault();
        e.stopPropagation();
      }
    },
    true,
  );
}
function resetTouch() {
  points.clear();
  tapLink = null;
  axis = null;
  pinch = null;
  pull = 0;
  multi = false;
  delete desk.dataset.turn;
}
function pair() {
  let [a, b] = points.values();
  return {
    x: (a.x + b.x) / 2,
    y: (a.y + b.y) / 2,
    d: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
  };
}
function anchor(x, y) {
  let r = sheet.getBoundingClientRect();
  return { u: (x - r.left) / r.width, v: (y - r.top) / r.height };
}
function zoomAt(z, x, y, at, mode = "write") {
  viewMode = mode;
  clearQuarter();
  zoom = mode === "read" ? z : Math.max(Math.min(0.5, viewport().fit), Math.min(4, z));
  scale();
  viewLabel();
  let r = sheet.getBoundingClientRect();
  desk.scrollLeft += r.left + at.u * r.width - x;
  desk.scrollTop += r.top + at.v * r.height - y;
}
function centerZoom(z) {
  let r = desk.getBoundingClientRect(),
    x = r.left + r.width / 2,
    y = r.top + r.height / 2;
  zoomAt(z, x, y, anchor(x, y));
}
function turn() {
  if (!current || multi) return 0;
  const threshold = viewMode === "write" ? 130 : 55;
  if (pull > threshold && page + 1 < current.pages.length) return 1;
  if (pull < -threshold && page > 0) return -1;
  return 0;
}
desk.addEventListener("pointerdown", (e) => {
  if (
    stroke ||
    (e.pointerType === "touch" && performance.now() < ignoreTouchUntil) ||
    !current ||
    loading ||
    (e.pointerType !== "touch" && tool !== 3)
  )
    return;
  if (e.target.closest("#noteLinks button")) return;
  tapLink = points.size ? null : tapCandidate(e);
  desk.setPointerCapture(e.pointerId);
  points.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (points.size === 2) {
    multi = true;
    pull = 0;
    delete desk.dataset.turn;
    let c = pair();
    pinch = { ...anchor(c.x, c.y), z: zoom, d: c.d };
  }
});
desk.addEventListener("pointermove", (e) => {
  let old = points.get(e.pointerId);
  if (!old || stroke) return;
  if (tapLink && Math.hypot(e.clientX - tapLink.x, e.clientY - tapLink.y) > 9)
    tapLink = null;
  points.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (points.size === 2 && pinch) {
    let p = pair();
    zoomAt((pinch.z * p.d) / pinch.d, p.x, p.y, pinch);
  } else if (points.size === 1) {
    let dy = old.y - e.clientY,
      dx = old.x - e.clientX,
      start = desk.scrollTop,
      left = desk.scrollLeft;
    desk.scrollLeft += dx;
    desk.scrollTop += dy;
    if (desk.scrollLeft !== left || desk.scrollTop !== start) {
      sheet.style.clipPath = "";
      quadrant = null;
    }
    if (!axis && Math.max(Math.abs(dx), Math.abs(dy)) > 1)
      axis = Math.abs(dx) > Math.abs(dy) * 1.3 ? "x" : "y";
    const horizontal = axis === "x",
      delta = horizontal ? dx : dy,
      moved = horizontal ? desk.scrollLeft - left : desk.scrollTop - start;
    if (delta * pull < 0 || Math.abs(moved) > 1) pull = 0;
    if (
      !multi &&
      axis &&
      Math.abs(delta) >= (horizontal ? Math.abs(dy) : Math.abs(dx))
    )
      pull += delta - moved;
    if (turn())
      desk.dataset.turn = turn() > 0 ? "放開前往下一頁" : "放開回到上一頁";
    else delete desk.dataset.turn;
  }
});
function lift(e) {
  if (!points.has(e.pointerId)) return;
  let step = e.type === "pointerup" ? turn() : 0;
  points.delete(e.pointerId);
  if (points.size === 2) {
    let p = pair();
    pinch = { ...anchor(p.x, p.y), z: zoom, d: p.d };
  }
  if (points.size) return;
  const horizontal = axis === "x";
  const tap =
    !multi &&
    e.type === "pointerup" &&
    tapLink &&
    performance.now() - tapLink.time < 500 &&
    Math.hypot(e.clientX - tapLink.x, e.clientY - tapLink.y) < 10
      ? tapLink.link
      : null;
  resetTouch();
  if (tap) {
    follow(tap);
    return;
  }
  if (step) {
    page += step;
    show(!horizontal && step < 0);
  }
}
for (let type of ["pointerup", "pointercancel", "lostpointercapture"])
  desk.addEventListener(type, lift);
for (let type of ["gesturestart", "gesturechange", "gestureend"])
  desk.addEventListener(type, (e) => e.preventDefault(), { passive: false });
function interruptInput() {
  resetTouch();
  finishStroke();
  flushInk();
  rememberView();
}
window.addEventListener("blur", interruptInput);
window.addEventListener("pagehide", interruptInput);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) interruptInput();
});
function scale() {
  refreshMap();
  let label = $("#ratio");
  if (label) label.textContent = Math.round(zoom * 100) + "%";
  $("#sheet").style.width =
    Math.min($("#desk").clientWidth - 32, 900) * zoom + "px";
}
// Display state belongs to this device. Keep it independent of synced ink.
let viewKey = "", viewMode = "", quadrant = null;
const quarters = $("#quarters");
// The minimap shares the rendered paper and ink; scrolling only moves its frame.
const miniMap = $("#miniMap"), mapPaper = $("#mapPaper"), mapWindow = $("#mapWindow");
let mapEnabled = localStorage.cheyuMap !== "off", mapFrame = 0, mapDirty = true, mapDrag = null;
// Fractions of the available travel keep the map on screen after rotation.
const mapHandle = $("#mapHandle");
let mapPosition = { x: 1, y: 0 };
try {
  const saved = JSON.parse(localStorage.getItem("cheyuMapPosition"));
  if (saved && [saved.x, saved.y].every(v => Number.isFinite(v) && v >= 0 && v <= 1))
    mapPosition = saved;
} catch {}
function placeMap() {
  const bounds = desk.getBoundingClientRect();
  const dx = Math.max(0, desk.clientWidth - miniMap.offsetWidth - 24);
  const dy = Math.max(0, deskBottom(bounds) - bounds.top - miniMap.offsetHeight - 24);
  miniMap.style.left = Math.round(desk.offsetLeft + 12 + mapPosition.x * dx) + "px";
  miniMap.style.top = Math.round(desk.offsetTop + 12 + mapPosition.y * dy) + "px";
  return { dx, dy };
}
function saveMapPosition() {
  try { localStorage.setItem("cheyuMapPosition", JSON.stringify(mapPosition)); } catch {}
}
function flipMap() {
  mapPosition.x = mapPosition.x >= .5 ? 0 : 1;
  placeMap();
  saveMapPosition();
}
mapHandle.onclick = e => {
  // Pointer taps are handled on release. Allow keyboard and assistive clicks.
  if (!e.detail && !e.pointerType && !stroke && !mapDrag) flipMap();
};
// Treat the brief lifts between strokes as a single writing session.
const mapIdleMs = 900;
let mapIdleTimer;
function resetMapFade() {
  clearTimeout(mapIdleTimer);
  miniMap.classList.remove("writing");
}
function refreshMap(redraw = false) {
  if (redraw === true) mapDirty = true;
  if (!mapFrame) mapFrame = requestAnimationFrame(updateMap);
}
function quarterCenter(q) {
  return typeof q === "object" ? q : { u: q % 2 ? .75 : .25, v: q >= 2 ? .75 : .25 };
}
function positionQuarter(q) {
  const { u, v } = quarterCenter(q);
  const { x, y } = viewport();
  const r = sheet.getBoundingClientRect();
  desk.scrollLeft += r.left + r.width * u - x;
  desk.scrollTop += r.top + r.height * v - y;
  sheet.style.clipPath = "inset(" + [v - .25, .75 - u, .75 - v, u - .25]
    .map(value => value * 100 + "%").join(" ") + ")";
  quadrant = q;
  refreshMap();
}
function visibleArea() {
  if (quadrant !== null) return { ...quarterCenter(quadrant), w: .5, h: .5 };
  const r = sheet.getBoundingClientRect(), d = desk.getBoundingClientRect();
  const left = Math.max(r.left, d.left), right = Math.min(r.right, d.left + desk.clientWidth);
  const top = Math.max(r.top, d.top), bottom = Math.min(r.bottom, deskBottom(d));
  return { u: ((left + right) / 2 - r.left) / r.width,
    v: ((top + bottom) / 2 - r.top) / r.height,
    w: (right - left) / r.width, h: (bottom - top) / r.height };
}
function updateMap() {
  mapFrame = 0;
  const toggle = $("#mapToggle");
  if (toggle) toggle.setAttribute("aria-pressed", "false");
  if (!mapEnabled || !current || !viewKey || loading || viewMode === "read") {
    miniMap.hidden = true;
    return;
  }
  const { u, v, w, h } = visibleArea();
  miniMap.hidden = w >= .999 && h >= .999;
  if (miniMap.hidden) return;
  if (toggle) toggle.setAttribute("aria-pressed", "true");
  const size = Math.min(112, desk.clientWidth * .21, desk.clientHeight * .22 * base.width / base.height);
  miniMap.style.width = size + "px";
  if (mapDirty && !stroke) {
    const scale = Math.min(256 / base.width, 360 / base.height);
    mapPaper.width = Math.max(1, Math.round(base.width * scale));
    mapPaper.height = Math.max(1, Math.round(base.height * scale));
    const ctx = mapPaper.getContext("2d");
    ctx.drawImage(base, 0, 0, mapPaper.width, mapPaper.height);
    ctx.globalCompositeOperation = "multiply";
    ctx.drawImage(ink, 0, 0, mapPaper.width, mapPaper.height);
    mapDirty = false;
  }
  placeMap();
  Object.assign(mapWindow.style, {
    left: (u - w / 2) * 100 + "%", top: (v - h / 2) * 100 + "%",
    width: w * 100 + "%", height: h * 100 + "%",
  });
}
function mapPoint(e) {
  const r = mapPaper.getBoundingClientRect();
  return { u: (e.clientX - r.left) / r.width, v: (e.clientY - r.top) / r.height };
}
function navigateMap(e) {
  if (!mapDrag || mapDrag.id !== e.pointerId || stroke || loading) return;
  if (mapDrag.handle) {
    const x = e.clientX - mapDrag.startX, y = e.clientY - mapDrag.startY;
    if (!mapDrag.moved && Math.hypot(x, y) < 5) return;
    mapDrag.moved = true;
    const { dx, dy, origin } = mapDrag;
    if (dx) mapPosition.x = Math.max(0, Math.min(1, origin.x + x / dx));
    if (dy) mapPosition.y = Math.max(0, Math.min(1, origin.y + y / dy));
    placeMap();
    return;
  }
  const p = mapPoint(e), { w, h } = visibleArea();
  const u = Math.min(1 - w / 2, Math.max(w / 2, p.u - mapDrag.du));
  const v = Math.min(1 - h / 2, Math.max(h / 2, p.v - mapDrag.dv));
  if (quadrant !== null) positionQuarter({ u, v });
  else {
    const r = sheet.getBoundingClientRect(), d = desk.getBoundingClientRect();
    const bottom = deskBottom(d);
    desk.scrollLeft += r.left + u * r.width - d.left - desk.clientWidth / 2;
    desk.scrollTop += r.top + v * r.height - (d.top + bottom) / 2;
    viewMode = "write";
    viewLabel();
    refreshMap();
  }
}
miniMap.onpointerdown = e => {
  if (stroke || loading || mapDrag || e.button !== 0 ||
      (e.pointerType === "touch" && performance.now() < ignoreTouchUntil)) return;
  e.preventDefault();
  resetTouch();
  miniMap.setPointerCapture(e.pointerId);
  if (mapHandle.contains(e.target)) {
    mapDrag = { handle: true, id: e.pointerId, startX: e.clientX, startY: e.clientY,
      origin: { ...mapPosition }, ...placeMap() };
    return;
  }
  const p = mapPoint(e), a = visibleArea();
  const inside = e.target === mapWindow;
  mapDrag = { id: e.pointerId, du: inside ? p.u - a.u : 0, dv: inside ? p.v - a.v : 0 };
  if (!inside) navigateMap(e);
};
miniMap.onpointermove = navigateMap;
miniMap.onpointerup = miniMap.onpointercancel = miniMap.onlostpointercapture = e => {
  if (mapDrag?.id !== e.pointerId) return;
  if (e.type === "pointerup") navigateMap(e);
  if (mapDrag.handle) {
    if (mapDrag.moved) saveMapPosition();
    else if (e.type === "pointerup" && !stroke) flipMap();
    mapDrag = null;
    return;
  }
  mapDrag = null;
  rememberView();
};
desk.addEventListener("scroll", () => refreshMap(), { passive: true });
new ResizeObserver(() => refreshMap()).observe(desk);
function clearQuarter() {
  quadrant = null;
  sheet.style.clipPath = "";
  desk.style.paddingInline = "";
}
// The calendar's navigation strip sits beside the paper in landscape.
function deskBottom(bounds) {
  const foot = $("footer").getBoundingClientRect();
  return foot.left >= bounds.right - 1 ? bounds.bottom : foot.top;
}
function viewport() {
  const r = desk.getBoundingClientRect(), css = getComputedStyle(desk);
  const w = desk.clientWidth - 2 * parseFloat(css.paddingLeft);
  const h = Math.max(1, Math.min(r.bottom - parseFloat(css.paddingBottom),
    deskBottom(r) - 8) - r.top - parseFloat(css.paddingTop));
  return {
    x: r.left + desk.clientWidth / 2, y: r.top + parseFloat(css.paddingTop) + h / 2,
    fit: Math.min(w, h * ink.width / ink.height) / Math.min(desk.clientWidth - 32, 900),
  };
}
function storedView() {
  try { return JSON.parse(localStorage.getItem(viewKey)) || {}; }
  catch { return {}; }
}
function rememberView() {
  if (!viewKey || !viewMode || !sheet.clientWidth) return;
  const { x, y } = viewport();
  const value = storedView();
  value.mode = viewMode;
  if (viewMode === "write")
    value.write = { ...anchor(x, y), zoom, quadrant };
  try { localStorage.setItem(viewKey, JSON.stringify(value)); } catch {}
}
function leaveView() {
  miniMap.hidden = true;
  resetMapFade();
  mapDrag = null;
  rememberView();
  viewKey = viewMode = "";
  clearQuarter();
  quarters.hidden = true;
}
function viewLabel() {
  const b = $("#viewToggle");
  if (!b) return;
  const writing = viewMode === "write";
  b.textContent = writing ? "整頁" : "書寫";
  b.title = writing ? "整頁閱讀" : "放大書寫";
  b.setAttribute("aria-label", b.title);
  b.classList.toggle("on", writing);
}
function setView(mode, q = null) {
  quarters.hidden = true;
  if (!viewKey || stroke) return;
  resetMapFade();
  if (viewMode === "write" && mode === "read") rememberView();
  clearQuarter();
  const { x, y, fit } = viewport();
  const saved = storedView().write;
  if (mode === "read") {
    zoomAt(fit, x, y, { u: 0.5, v: 0.5 }, mode);
    desk.scrollLeft = desk.scrollTop = 0;
  } else if (q === null && saved && saved.quadrant === null) {
    zoomAt(saved.zoom, x, y, saved);
  } else {
    q = q ?? saved?.quadrant ?? 0;
    zoomAt(2 * fit, x, y, quarterCenter(q));
    // Centre the chosen half-width even in landscape. A pan reveals the rest.
    desk.style.paddingInline = Math.max(0, (desk.clientWidth - sheet.offsetWidth / 2) / 2) + "px";
    positionQuarter(q);
  }
  rememberView();
}
function resizeView() {
  quarters.hidden = true;
  if (viewMode === "read" || quadrant !== null) setView(viewMode, quadrant);
  else scale();
}
window.onresize = resizeView;
// On smaller iPads switching to the lasso can wrap the toolbar onto two rows.
new ResizeObserver(() => {
  if (viewKey && !loading && !stroke && (viewMode === "read" || quadrant !== null))
    resizeView();
}).observe($("#bar"));
function viewButtons(foot) {
  const toggle = button(foot, "map", "迷你導航地圖", () => {
    if (!stroke) resetMapFade();
    mapEnabled = miniMap.hidden;
    localStorage.cheyuMap = mapEnabled ? "on" : "off";
    toggle.setAttribute("aria-pressed", mapEnabled);
    if (mapEnabled && (viewMode === "read" || viewport().fit >= zoom)) {
      setView("write");
      if (zoom <= viewport().fit) setView("write", 0);
    }
    refreshMap(true);
  });
  toggle.id = "mapToggle";
  toggle.setAttribute("aria-pressed", !miniMap.hidden);
  button(foot, "grid-2x2", "四區定位", () => {
    quarters.hidden = !quarters.hidden;
    for (const [i, b] of Array.from(quarters.children).entries())
      b.classList.toggle("on", i === quadrant || (i === 4 && viewMode === "read"));
  }).id = "locate";
  button(foot, "", "放大書寫", () =>
    setView(viewMode === "write" ? "read" : "write")).id = "viewToggle";
  viewLabel();
}
["左上", "右上", "左下", "右下"].forEach((name, i) =>
  button(quarters, "", name, () => setView("write", i), false, name));
button(quarters, "maximize", "顯示整頁", () => setView("read"), false, "顯示整頁");
document.addEventListener("pointerdown", (e) => {
  if (!e.target.closest("#quarters, #locate")) quarters.hidden = true;
}, true);
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") quarters.hidden = true;
});
async function show(fromBelow = false) {
  const previousMode = viewMode;
  leaveView();
  flushInk();
  resetTouch();
  clearLasso();
  loading = true;
  let key = ++epoch;
  $("#bar").replaceChildren();
  $("#journalBar").hidden = true;
  $("footer").replaceChildren();
  stroke = null;
  undo = [];
  redo = [];
  ink.style.pointerEvents = "none";
  let tmp = document.createElement("canvas");
  await background(tmp, current, page, pdf);
  if (epoch !== key) return;
  base.width = ink.width = tmp.width;
  base.height = ink.height = tmp.height;
  $("#lasso").setAttribute(
    "viewBox",
    "0 0 800 " + (800 * ink.height) / ink.width,
  );
  base.getContext("2d").drawImage(tmp, 0, 0);
  ink.style.pointerEvents = current.paused ? "none" : "auto";
  scale();
  paint();
  diaryControls();
  toolbar();
  loading = false;
  drawRail();
  viewKey = "cheyuView:" + current.id + ":" + logical(current, page);
  refreshMap(true);
  const mode = storedView().mode || previousMode || (isMonthPage(current, page) ? "read" : "");
  if (mode) setView(mode);
  else {
    desk.scrollLeft = 0;
    desk.scrollTop = fromBelow ? desk.scrollHeight : 0;
  }
}
function draw(ctx, s, start = 0) {
  ctx.save();
  ctx.scale(ctx.canvas.width / 800, ctx.canvas.width / 800);
  ctx.strokeStyle = s.color;
  ctx.globalAlpha = s.high ? 0.42 : 1;
  ctx.lineCap = ctx.lineJoin = "round";
  ctx.lineWidth = s.width;
  let pts = s.pts;
  ctx.beginPath();
  ctx.moveTo(...pts[0]);
  for (let i = start; i < pts.length; i++) {
    let [x, y, p] = pts[i];
    if (!s.high) {
      ctx.beginPath();
      ctx.lineWidth = s.width * p;
      ctx.moveTo(...(pts[i - 1] || pts[0]));
    }
    ctx.lineTo(x + 0.01, y);
    if (!s.high) ctx.stroke();
  }
  if (s.high) ctx.stroke();
  ctx.restore();
}
let lines = () => current.pages[page];
// Completed strokes are immutable. History shares their point arrays.
function remember(before, erased = false) {
  undo.push({ before, erased });
  if (undo.length > 50) undo.shift();
  redo = [];
}
function updateHistory(redraw = true) {
  if (redraw) renderLinks();
  if (current.paused) return;
  $("#undo").disabled = !undo.length && !lines().length;
  $("#redo").disabled = !redo.length && !undo.at(-1)?.erased;
}
function restore(forward) {
  clearLasso();
  if (forward && redo.length) {
    const action = redo.pop();
    undo.push({ before: lines(), erased: action.erased });
    current.pages[page] = action.after;
  } else {
    // Keep the existing restore-erasure shortcut and undo of saved strokes.
    const action = undo.pop();
    redo.push({ after: lines(), erased: action?.erased });
    current.pages[page] = action?.before ?? lines().slice(0, -1);
  }
  paint();
  save();
  updateHistory();
}

const LASSO = 4,
  outline = $("#lasso path");
let selected = null;
function clearLasso() {
  closePalette();
  selected = null;
  if ($("#linkSelection")) $("#linkSelection").disabled = true;
  if ($("#copyInk")) $("#copyInk").disabled = true;
  if (tool === LASSO) updateColorButton();
  outline.removeAttribute("d");
  outline.removeAttribute("transform");
  const hint = $("#lassoHint");
  if (hint) hint.textContent = "圈住手寫字";
}
function offsetPoints(pts, dx, dy) {
  return pts.map(([x, y, p]) => [x + dx, y + dy, p]);
}
function selectInk(pts, moved = null) {
  clearLasso();
  if (pts.length < 3) return;
  const d = "M" + pts.map(([x, y]) => x + "," + y).join("L") + "Z";
  const path = new Path2D(d),
    ctx = ink.getContext("2d");
  const items = new Set();
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity;
  for (const s of moved ?? lines()) {
    if (!moved) {
      // A stray intersection with a neighbouring letter shouldn't pick it up.
      let inside = 0;
      for (const [x, y] of s.pts) if (ctx.isPointInPath(path, x, y)) inside++;
      if (inside <= s.pts.length / 2) continue;
    }
    items.add(s);
    for (const [x, y, p] of s.pts) {
      const radius = (s.width * (s.high ? 1 : p)) / 2;
      left = Math.min(left, x - radius);
      top = Math.min(top, y - radius);
      right = Math.max(right, x + radius);
      bottom = Math.max(bottom, y + radius);
    }
  }
  if (!items.size) {
    $("#lassoHint").textContent = "沒圈到，請再圈一次";
    return;
  }
  selected = { pts, path, items, left, top, right, bottom };
  outline.setAttribute("d", d);
  $("#lassoHint").textContent = "圈內拖移或改色";
  let linkBtn = $("#linkSelection");
  linkBtn.disabled = false;
  $("#copyInk").disabled = false;
  linkBtn.querySelector("span").textContent = [...items].some((s) => s.link)
    ? "編輯連結"
    : "連結筆記";
  updateColorButton();
}
function editSelection(change, pts = selected.pts) {
  remember(lines());
  const edited = [];
  current.pages[page] = lines().map((s) => {
    if (!selected.items.has(s)) return s;
    const copy = change(s);
    edited.push(copy);
    return copy;
  });
  save();
  updateHistory();
  selectInk(pts, edited);
  paint();
}
function trackLasso(e) {
  const r = ink.getBoundingClientRect(),
    k = 800 / r.width;
  const x = (e.clientX - r.left) * k,
    y = (e.clientY - r.top) * k;
  const ctx = ink.getContext("2d");
  if (e.type === "pointerdown") {
    if (selected && ctx.isPointInPath(selected.path, x, y)) {
      stroke.origin = [x, y];
      cache.width = ink.width;
      cache.height = ink.height;
      const bg = cache.getContext("2d");
      for (const s of lines()) if (!selected.items.has(s)) draw(bg, s);
    } else clearLasso();
  }
  if (!stroke.origin) {
    const last = stroke.pts.at(-1);
    if (last && Math.hypot(x - last[0], y - last[1]) < k * 2) return;
    stroke.pts.push([x, y]);
    outline.setAttribute("d", "M" + stroke.pts.join("L"));
    return;
  }
  const { left, top, right, bottom, items } = selected;
  const clamp = (v, lo, hi) =>
    Math.max(Math.min(0, lo), Math.min(Math.max(0, hi), v));
  const dx = (stroke.dx = clamp(x - stroke.origin[0], -left, 800 - right));
  const dy = (stroke.dy = clamp(
    y - stroke.origin[1],
    -top,
    (800 * ink.height) / ink.width - bottom,
  ));
  outline.setAttribute("transform", "translate(" + dx + " " + dy + ")");
  ctx.clearRect(0, 0, ink.width, ink.height);
  ctx.drawImage(cache, 0, 0);
  ctx.save();
  ctx.translate((dx * ink.width) / 800, (dy * ink.width) / 800);
  for (const s of items) draw(ctx, s);
  ctx.restore();
}
function finishLasso(e) {
  if (e?.type !== "pointerup" || current.paused) {
    clearLasso();
    paint();
    return;
  }
  trackLasso(e);
  if (!stroke.origin) return selectInk(stroke.pts);
  const { dx, dy } = stroke;
  if (dx || dy) {
    editSelection(
      (s) => ({ ...s, pts: offsetPoints(s.pts, dx, dy) }),
      offsetPoints(selected.pts, dx, dy),
    );
  } else paint();
}
function paint() {
  let ctx = ink.getContext("2d");
  ctx.clearRect(0, 0, ink.width, ink.height);
  if (stroke && tool === 1) ctx.drawImage(cache, 0, 0);
  else lines().forEach((s) => draw(ctx, s));
  if (stroke && tool < 2) draw(ctx, stroke);
}
const eraserRing = $("#eraserRing");
function showEraser(x, y) {
  eraserRing.setAttribute("cx", x);
  eraserRing.setAttribute("cy", y);
  eraserRing.setAttribute("r", sizes[2] / 2);
}
function hideEraser() {
  eraserRing.setAttribute("r", 0);
}
// Test the round-ended segments used by draw(), including pressure. A fine
// eraser must still hit the space between two widely spaced pen samples.
function eraserHits(s, x, y, radius) {
  for (let i = 0; i < s.pts.length; i++) {
    const [a, b] = s.pts[i ? i - 1 : 0];
    const [c, d, pressure = 1] = s.pts[i];
    const reach = radius + s.width * (s.high ? 1 : pressure) / 2;
    if (x < Math.min(a, c) - reach || x > Math.max(a, c) + reach ||
        y < Math.min(b, d) - reach || y > Math.max(b, d) + reach) continue;
    const dx = c - a, dy = d - b, len2 = dx * dx + dy * dy;
    const t = len2 ? Math.max(0, Math.min(1, ((x - a) * dx + (y - b) * dy) / len2)) : 0;
    if ((x - a - t * dx) ** 2 + (y - b - t * dy) ** 2 <= reach ** 2) return true;
  }
  return false;
}
function move(e) {
  if (!stroke && tool === 2 && e.pointerType !== "touch" && !loading && current) {
    const r = ink.getBoundingClientRect(), scale = 800 / r.width;
    showEraser((e.clientX - r.left) * scale, (e.clientY - r.top) * scale);
    return;
  }
  if (!stroke || stroke.pointer !== e.pointerId) return;
  if (tool === LASSO) return trackLasso(e);
  let start = stroke.pts.length,
    r = ink.getBoundingClientRect(),
    k = 800 / r.width;
  const samples = e.type === "pointermove" && e.getCoalescedEvents?.();
  let erased = false;
  if (tool === 2) showEraser((e.clientX - r.left) * k, (e.clientY - r.top) * k);
  for (let m of samples?.length ? samples : [e]) {
    let x = (m.clientX - r.left) * k,
      y = (m.clientY - r.top) * k;
    if (tool === 2) {
      const i = lines().findLastIndex(s => eraserHits(s, x, y, stroke.width / 2));
      if (i >= 0) {
        lines().splice(i, 1);
        erased = true;
      }
    } else {
      const last = stroke.pts.at(-1);
      if (last && last[0] === x && last[1] === y) continue;
      const pressure = e.pointerType === "pen" ? 0.55 + (m.pressure ?? 0.5) : 1;
      stroke.pts.push([
        x,
        y,
        e.type === "pointerup" && last ? last[2] : pressure,
      ]);
    }
  }
  // Opaque ink can be appended. Highlighter needs a single translucent path.
  if (tool === 0) draw(ink.getContext("2d"), stroke, start);
  else if (tool !== 2 || erased) paint();
}
let stylusTouch = null;
function beginStroke(e, fromTouch = false) {
  if (
    !current ||
    current.paused ||
    loading ||
    tool === 3 ||
    e.pointerType === "touch" ||
    (e.button !== 0 &&
      !(e.pointerType === "pen" && e.button === -1 && e.buttons & 1))
  )
    return;
  if (stroke && e.pointerType !== "pen") return;
  if (!fromTouch) e.preventDefault();
  if (stroke) finishStroke();
  clearTimeout(mapIdleTimer);
  if (!miniMap.classList.contains("writing")) miniMap.classList.add("writing");
  const selection = window.getSelection();
  if (selection && !selection.isCollapsed) selection.removeAllRanges();
  resetTouch();
  if (!fromTouch) {
    try {
      ink.setPointerCapture(e.pointerId);
    } catch (error) {
      // A very short contact may already have ended when capture is requested.
      if (error.name !== "NotFoundError") throw error;
    }
  }
  if (tool === 1) {
    cache.width = ink.width;
    cache.height = ink.height;
    cache.getContext("2d").drawImage(ink, 0, 0);
  }
  stroke = {
    pointer: e.pointerId,
    color: colors[tool],
    high: tool === 1,
    width: sizes[tool],
    pts: [],
  };
  activePen = e.pointerType === "pen";
  if (tool === 2) stroke.before = lines().slice();
  move(e);
}
ink.onpointerdown = (e) => {
  if (stylusTouch !== null && stroke?.pointer === -1) {
    e.preventDefault();
    return;
  }
  beginStroke(e);
};
ink.onpointermove = move;
ink.onpointerleave = hideEraser;
function finishStroke(e) {
  if (!stroke || (e && stroke.pointer !== e.pointerId)) return;
  if (tool === 2) hideEraser();
  mapIdleTimer = setTimeout(resetMapFade, mapIdleMs);
  if (mapDirty) refreshMap();
  stylusTouch = null;
  if (e?.type === "pointerup" && tool < 2) move(e);
  if (activePen) ignoreTouchUntil = performance.now() + 200;
  if (tool === LASSO) {
    finishLasso(e);
    stroke = null;
    return;
  }
  if (tool < 2) {
    remember(lines().slice());
    lines().push(stroke);
  } else if (stroke.before.length !== lines().length) {
    remember(stroke.before, true);
  }
  stroke = null;
  save(current, tool < 2);
  updateHistory(tool === 2);
}
ink.onlostpointercapture = (e) => {
  if (!ink.hasPointerCapture(e.pointerId)) finishStroke(e);
};
ink.onpointerup = ink.onpointercancel = finishStroke;

// Safari may deliver both streams. Only use stylus touches to fill gaps,
// never treat a finger as ink or start a second stroke for one contact.
const stylusEvents = {
  touchstart: "pointerdown",
  touchmove: "pointermove",
  touchend: "pointerup",
  touchcancel: "pointercancel",
};
function stylusInput(event) {
  if (!current || current.paused || loading || tool >= 2) return;
  for (const t of event.changedTouches) {
    if (t.touchType !== "stylus") continue;
    if (event.cancelable) event.preventDefault();
    const type = stylusEvents[event.type];
    const sample = {
      type,
      pointerId: -1,
      pointerType: "pen",
      button: 0,
      clientX: t.clientX,
      clientY: t.clientY,
      pressure: t.force || 0.5,
    };
    if (type === "pointerdown") {
      if (!stroke || !activePen || stylusTouch !== null)
        beginStroke(sample, true);
      stylusTouch = t.identifier;
    } else if (stylusTouch === t.identifier && stroke) {
      sample.pointerId = stroke.pointer;
      if (type === "pointermove") {
        if (stroke.pointer === -1) move(sample);
      } else finishStroke(sample);
    }
  }
}
for (const type of Object.keys(stylusEvents))
  ink.addEventListener(type, stylusInput, { passive: false });

const inkPalette = $("#inkPalette");
const inkColors = [
  ["墨黑", "#192c43"],
  ["灰色", "#78818f"],
  ["棕色", "#854b2d"],
  ["淺棕", "#c58d59"],
  ["紅色", "#d93851"],
  ["橘色", "#ef791b"],
  ["黃色", "#ffda29"],
  ["黃綠", "#97ca41"],
  ["綠色", "#008462"],
  ["薄荷綠", "#50d9ab"],
  ["天藍", "#23b5e3"],
  ["藍色", "#2466da"],
  ["靛藍", "#4145a8"],
  ["紫色", "#853ac9"],
  ["薰衣草紫", "#bd93eb"],
  ["粉紅", "#ef65a1"],
];
function activeColor() {
  if (tool !== LASSO) return colors[tool];
  if (!selected) return null;
  const unique = new Set(Array.from(selected.items, (s) => s.color));
  return unique.size === 1 ? unique.values().next().value : null;
}
function updateColorButton() {
  const b = $("#inkColor");
  if (!b) return;
  for (let q of document.querySelectorAll(".quick"))
    q.setAttribute("aria-pressed", q.dataset.value === activeColor());
  b.disabled = tool === LASSO && !selected;
  b.style.setProperty("--ink-color", activeColor() || "");
}
function closePalette() {
  inkPalette.hidden = true;
  $("#inkColor")?.setAttribute("aria-expanded", "false");
}
function chooseColor(color) {
  if (stroke) return;
  closePalette();
  if (tool === LASSO) {
    if (selected && activeColor() !== color)
      editSelection((s) => ({ ...s, color }));
  } else {
    colors[tool] = color;
    savePens();
    updateColorButton();
  }
  $("#inkColor")?.focus({ preventScroll: true });
}
for (const [name, color] of inkColors) {
  const swatch = button($("#swatches"), "", name, () => chooseColor(color));
  swatch.style.setProperty("--ink-color", color);
  swatch.dataset.color = color;
  swatch.append(document.createElement("i"));
}
$("#customInk").onchange = (e) => chooseColor(e.target.value);
function togglePalette() {
  if (!inkPalette.hidden) return closePalette();
  const b = $("#inkColor"),
    r = b.getBoundingClientRect();
  const color = activeColor();
  for (const swatch of $("#swatches").children)
    swatch.setAttribute("aria-pressed", swatch.dataset.color === color);
  $("#customInk").value = color || colors[0];
  b.setAttribute("aria-expanded", "true");
  inkPalette.hidden = false;
  const side = !!current?.calendarYear;
  inkPalette.style.maxHeight = "";
  const top = side ? Math.max(8, Math.min(r.top, innerHeight - inkPalette.offsetHeight - 8)) : r.bottom + 6;
  inkPalette.style.top = top + "px";
  inkPalette.style.maxHeight = Math.max(46, innerHeight - top - 8) + "px";
  const width = inkPalette.offsetWidth;
  inkPalette.style.left =
    Math.max(
      8,
      Math.min(innerWidth - width - 8, side ? r.right + 10 : r.left + (r.width - width) / 2),
    ) + "px";
}
document.addEventListener(
  "pointerdown",
  (e) => {
    if (!inkPalette.hidden && !e.target.closest("#inkColor, #inkPalette"))
      closePalette();
  },
  true,
);
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !inkPalette.hidden) {
    closePalette();
    $("#inkColor")?.focus();
  }
});
window.addEventListener("resize", closePalette);
$("#bar").addEventListener("scroll", closePalette);
// draw() uses 800 units across the page. Manual PDF export uses half the
// backing canvas width in points, regardless of the current display zoom.
function pdfSize(canvas) {
  return [canvas.width / 2, canvas.height / 2];
}
function penWidthControl(bar) {
  const pen = tool;
  const holder = document.createElement("div");
  holder.className = current.calendarYear ? "penWidth verticalSize" : "penWidth";
  const range = document.createElement("input");
  range.type = "range";
  range.id = "penWidth";
  range.min = 1;
  range.max = maxWidths[pen];
  range.value = sizes[pen];
  range.setAttribute("aria-label", pen === 2 ? "橡皮擦直徑" : "粗細");
  const label = document.createElement("output");
  label.id = "penWidthValue";
  label.htmlFor.add(range.id);
  holder.title = pen === 2 ? "橡皮擦直徑，碰到筆跡會擦除整筆" : "匯出 PDF 的基準筆寬，筆尖壓力會影響實際筆跡";
  function displayWidth() {
    const mm = sizes[pen] * pdfSize(ink)[0] / 800 * 25.4 / 72;
    label.value = mm.toFixed(2) + " mm";
    range.setAttribute("aria-valuetext", label.value);
  }
  range.oninput = () => {
    sizes[pen] = range.valueAsNumber;
    displayWidth();
    savePens();
  };
  displayWidth();
  holder.append(label, range);
  bar.append(holder);
}
function toolbar() {
  hideEraser();
  closePalette();
  let bar = $("#bar"),
    foot = $("footer");
  bar.replaceChildren();
  foot.replaceChildren();
  ["pen-tool", "highlighter", "eraser", "hand", "lasso"].forEach((ic, i) =>
    button(
      bar,
      ic,
      ["筆", "螢光筆", "整筆擦除", "移動畫面", "套索"][i],
      () => {
        clearLasso();
        tool = i;
        savePens();
        toolbar();
      },
      tool === i,
    ),
  );
  ink.style.cursor = tool === 3 ? "grab" : "crosshair";
  if (tool < 2 || tool === LASSO) {
    const b = button(
      bar,
      "",
      tool === LASSO ? "變更圈選顏色" : "選擇顏色",
      togglePalette,
    );
    if (tool < 2)
      for (let i of tool ? [6, 9, 10, 15, 14] : [0, 11, 4, 8, 13]) {
        let [name, color] = inkColors[i],
          quick = button(bar, "", name + "筆色", () => chooseColor(color));
        quick.className = "quick";
        quick.dataset.value = color;
        quick.style.setProperty("--color", color);
      }
    bar.append(b);
    b.id = "inkColor";
    b.setAttribute("aria-controls", "inkPalette");
    b.setAttribute("aria-expanded", "false");
    b.append(document.createElement("i"));
    updateColorButton();
  }
  if (tool <= 2) penWidthControl(bar);
  button(bar, "undo-2", "復原", () => restore(false)).id = "undo";
  button(bar, "redo-2", "重做／還原擦除", () => restore(true)).id = "redo";
  bar.prepend($("#undo"), $("#redo"));
  updateHistory();
  if (tool === LASSO) {
    const hint = document.createElement("span");
    hint.id = "lassoHint";
    hint.textContent = "圈住手寫字";
    const linkBtn = button(bar, "link-2", "連結筆記", linkSelection);
    linkBtn.innerHTML += "<span>連結筆記</span>";
    linkBtn.disabled = !selected;
    linkBtn.id = "linkSelection";
    const copy = button(bar, "copy", "複製", copySelection, false, "複製");
    copy.id = "copyInk";
    copy.disabled = !selected;
    bar.append(hint);
  }
  let paste = button(
    foot,
    "clipboard",
    "貼上",
    () => insertClip(inkClip),
    false,
    "貼上",
  );
  paste.id = "pasteInk";
  pasteControl();
  button(foot, "chevron-left", "上一頁", () => {
    page--;
    show();
  }).disabled = !page;
  const counter = document.createElement("span");
  counter.className = "pageCount";
  counter.textContent = page + 1 + " / " + current.pages.length;
  foot.append(counter);
  button(foot, "chevron-right", "下一頁", () => {
    page++;
    show();
  }).disabled = page === current.pages.length - 1;
  button(foot, "file-plus", "加頁", () => {
    if (current.diary) return editDay();
    page = addBlank(current, current.pages.length);
    save();
    show();
  });
  button(foot, "zoom-out", "縮小", () => centerZoom(zoom - 0.25));
  button(
    foot,
    "",
    "回到 100%",
    () => centerZoom(1),
    false,
    Math.round(zoom * 100) + "%",
  ).id = "ratio";
  button(foot, "zoom-in", "放大", () => centerZoom(zoom + 0.25));
  viewButtons(foot);

  if (current.paused) {
    bar.textContent = "暫存副本 · 唯讀";
    foot.querySelector('[title="加頁"]').disabled = true;
  }
  icons();
}
async function exportPDF() {
  try {
    let n = current;
    (await renderPDF(n, pdf)).save(n.name.replace(/\.pdf$/i, "") + ".pdf");
  } catch (err) {
    alert(err.message);
  }
}
// Render the index as an image for Chinese font support, with PDF annotations
// above the rows. Extra index pages never enter the editable page order.
function diaryPDF(n, canvas) {
  const rows = [];
  for (const day of Object.keys(n.diary.days).sort().reverse()) {
    const entry = n.diary.days[day];
    entry.pages.forEach((id, i) => rows.push({
      date: dateLabel(n, day),
      label: (entry.title || "日記") + (i ? " · 續頁 " + (i + 1) : ""),
      page: position(n, id),
    }));
  }
  const perPage = 20, count = Math.ceil(rows.length / perPage);
  const out = new jspdf.jsPDF({ unit: "pt", format: [800, 1131] });
  const back = new Map();
  canvas.width = 1600;
  canvas.height = 2262;
  const ctx = canvas.getContext("2d");
  for (let i = 0; i < count; i++) {
    if (i) out.addPage([800, 1131]);
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, 1600, 2262);
    ctx.fillStyle = "#17685b";
    ctx.font = "bold 58px system-ui";
    ctx.fillText(n.name + " · 目錄", 78, 130, 1190);
    ctx.font = "36px system-ui";
    ctx.fillText((i + 1) + " / " + count, 1340, 130);
    const group = rows.slice(i * perPage, (i + 1) * perPage);
    group.forEach((row, j) => {
      const y = 255 + 98 * j;
      ctx.fillStyle = "#17685b";
      ctx.fillText(row.date, 78, y, 455);
      ctx.fillStyle = "#192c43";
      ctx.fillText(row.label, 565, y, 740);
      ctx.fillText("第 " + (count + row.page + 1) + " 頁", 1340, y, 186);
      ctx.fillStyle = "#dce5ec";
      ctx.fillRect(78, y + 31, 1444, 2);
    });
    out.addImage(canvas.toDataURL("image/jpeg", 0.94), "JPEG", 0, 0, 800, 1131);
    group.forEach((row, j) => {
      if (row.page < 0) return;
      out.link(39, 95 + 49 * j, 722, 49, { pageNumber: count + row.page + 1 });
      back.set(row.page, i + 1);
    });
  }
  return { out, back };
}
async function renderPDF(n, doc) {
  let out,
    c = document.createElement("canvas");
  if (!window.jspdf) await script("vendor/jspdf.umd.min.js");
  const index = n.diary && diaryPDF(n, c);
  if (index) out = index.out;
  for (let i = 0; i < n.pages.length; i++) {
    await background(c, n, i, doc);
    let ctx = c.getContext("2d");
    ctx.globalCompositeOperation = "multiply";
    n.pages[i].forEach((s) => draw(ctx, s));
    let format = pdfSize(c),
      orientation = c.width > c.height ? "l" : "p";
    if (!out) out = new jspdf.jsPDF({ unit: "pt", format, orientation });
    else out.addPage(format, orientation);
    out.addImage(c.toDataURL("image/jpeg", 0.94), "JPEG", 0, 0, ...format);
    if (index?.back.has(i))
      out.link(28, 12, 340, 44, { pageNumber: index.back.get(i) });
  }
  return out;
}
function script(src) {
  return new Promise((resolve, reject) => {
    let s = document.createElement("script");
    s.src = src;
    s.onload = resolve;
    s.onerror = () => reject(Error("無法載入 " + src));
    document.head.append(s);
  });
}
let client =
    localStorage.cheyuClient ||
    "293418572910-m0r6kqiipo7usjbbbdmng0ma7625vemm.apps.googleusercontent.com",
  apiKey = localStorage.cheyuPicker || "";
const root = "https://www.googleapis.com/drive/v3/",
  scope =
    "https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/drive.readonly";
async function request(url, opt = {}) {
  if (!token) throw Error("請連線 Google Drive");
  let r = await fetch(url, {
    ...opt,
    headers: { Authorization: "Bearer " + token, ...opt.headers },
  });
  if (r.status === 401) {
    if (settings() && !retryNeeded && Date.now() - lastVerified > 60000) {
      token = "";
      ready = false;
      expires = 0;
      scheduleWake();
    } else requireLogin();
    throw Error("請重新連線");
  }
  if (!r.ok)
    throw Error(
      r.status === 403
        ? "Drive 403，請確認雙向管理權限及檔案擁有權"
        : "Drive " + r.status,
    );
  return r;
}
const DEFAULT = "1SE1CHA_m6BPARXlphYxk2OOVYEeyzuAM",
  FOLDER = "application/vnd.google-apps.folder";
let target = localStorage.cheyuFolder || DEFAULT,
  here = target,
  tree = new Map(),
  ready = false;
const valid = (id) => /^[a-zA-Z0-9_-]{10,}$/.test(id);
const scopeNotes = () => notes.filter((n) => (n.space || DEFAULT) === target);
const where = (n) =>
  tree.get(n.source)?.parent || (tree.has(n.dir) ? n.dir : target);
let nav = document.createElement("section");
nav.className = "path";
$("#books").before(nav);
let managing = false,
  paused = false,
  full = false;
const pauseBtn = button(
  $(".tools"),
  "archive",
  "暫停同步的副本",
  () => {
    paused = !paused;
    favorites = false;
    $("#fav").classList.remove("on");
    pauseBtn.classList.toggle("on", paused);
    library();
  },
  false,
  "暫存",
);
pauseBtn.onclick = () => showMode("paused");
const createDir = button($(".foldersTitle"), "plus", "新增資料夾", makeFolder);
function available() {
  if (managing || busy || dirty) {
    alert("正在同步，請稍後再試");
    return false;
  }
  if (!ready || !token) {
    alert("請先按 Google Drive 登入並同步");
    return false;
  }
  return true;
}
async function mutate(fn) {
  if (!available()) return;
  managing = true;
  status("處理中…");
  try {
    await fn();
  } catch (e) {
    alert("操作未完全完成，請核對 Drive。" + e.message);
  } finally {
    managing = false;
    await sync();
  }
}
async function makeFolder() {
  if (!available()) return;
  setDrawer(false);
  let parent = here;
  if (
    !(await modal(
      "新增資料夾",
      '<label>名稱<input required id="dirname" maxlength="120" autofocus></label>',
      "建立",
    ))
  )
    return;
  let name = $("#dirname").value.trim();
  if (!name || !tree.has(parent)) return;
  await mutate(async () => {
    await request(root + "files?supportsAllDrives=true", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ parents: [parent], name, mimeType: FOLDER }),
    });
    $("#search").value = "";
    paused = false;
    pauseBtn.classList.remove("on");
    showMode("folder");
  });
}
async function patch(f, fields, to) {
  let q = new URLSearchParams({ supportsAllDrives: true });
  if (to && to !== f.parent) {
    q.set("addParents", to);
    q.set("removeParents", f.parent);
  }
  await request(root + "files/" + encodeURIComponent(f.id) + "?" + q, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(fields),
  });
}
function pathOf(f, exclude) {
  let result = [];
  while (f) {
    if (f.id === exclude) return "";
    result.unshift(f.name);
    f = tree.get(f.parent);
  }
  return result.join(" / ");
}
function editButtons(el, n, f) {
  let name = n?.name || f.name;
  let row = document.createElement("div");
  row.className = "actions";
  el.append(row);
  if (n?.paused) {
    row.textContent = "已暫停 · 僅供查看及匯出";
    return;
  }
  button(row, "folder-pen", "改名或移動 " + name, async () => {
    if (!available()) return;
    let origin = f?.parent || where(n);
    let done = modal(
      "改名或移動",
      '<label>名稱<input required maxlength="200" id="rename"></label><label>移至<select id="dest"></select></label>',
      "儲存",
    );
    $("#rename").value = name;
    for (let dir of tree.values())
      if (dir.mimeType === FOLDER) {
        let path = pathOf(dir, f?.id);
        if (path)
          $("#dest").add(new Option(path, dir.id, false, dir.id === origin));
      }
    if (!(await done)) return;
    let value = $("#rename").value.trim(),
      dest = $("#dest").value;
    if (!value || !tree.has(dest)) return;
    await mutate(async () => {
      if (f) await patch(f, { name: value }, dest);
      if (n && !f) {
        let out = (await scan()).outputs.get(n.id);
        if (out) await patch(out, { name: pdfName(value) }, dest);
        n.dir = dest;
        n.name = value;
        await save(n);
      }
    });
  });
  button(
    row,
    "trash-2",
    "刪除 " + name,
    async () => {
      if (!available()) return;
      let folder = f?.mimeType === FOLDER;
      let related = f
        ? scopeNotes().filter((x) => x.source === f.id).length
        : 0;
      let message = folder
        ? "整個資料夾及其中所有內容（含未顯示的檔案）會移至 Google Drive 垃圾桶。"
        : f
          ? "將 Drive 原檔與關聯筆記移至垃圾桶，保留備份。"
          : "將筆記與 PDF 移至垃圾桶，保留備份。";
      if (
        !(await modal(
          "刪除「" + name + "」？",
          message +
            (related > 1
              ? "此操作會影響同一原檔的 " + related + " 份紀錄。"
              : "") +
            "本機保留暫存副本。",
          "移至垃圾桶",
        ))
      )
        return;
      await mutate(async () => {
        let latest = await scan();
        if (
          n &&
          latest.files.some(
            (x) =>
              x.appProperties.note === n.id && x.appProperties.rev !== n.synced,
          )
        )
          throw Error("其他裝置已更新筆記，請先重新整理");
        if (f) {
          let live = await (
            await request(
              root +
                "files/" +
                encodeURIComponent(f.id) +
                "?supportsAllDrives=true&fields=name,parents,trashed",
            )
          ).json();
          if (
            live.trashed ||
            live.name !== f.name ||
            !live.parents?.includes(f.parent)
          )
            throw Error("文件已變更，請重新確認");
          await patch(f, { trashed: true });
        }
        for (let item of scopeNotes().filter(
          (x) => x === n || (f && x.source === f.id),
        )) {
          item.paused = true;
          await set(item.id, item);
          let out = latest.outputs.get(item.id),
            inkFile = latest.files.find(
              (x) => x.appProperties.note === item.id,
            );
          if (out && !item.source) await patch(out, { trashed: true });
          if (inkFile) await patch(inkFile, { trashed: true });
        }
      });
    },
    false,
    "刪除",
  );
}
const pdfName = (name) => name.replace(/\.(pdf|png|jpe?g|webp)$/i, "") + ".pdf";
async function reconcile(n, remote, out) {
  let source = tree.get(n.source);
  let missingSource = n.source && !n.external && !source;
  let missing =
    (!remote && (n.synced || n.paused)) ||
    missingSource ||
    (!out && remote && !n.source) ||
    (!source && !out && n.dir && n.dir !== target && !tree.has(n.dir));
  if (missing) {
    if (!n.paused) {
      n.paused = true;
      await set(n.id, n);
      if (n && n === current) {
        ink.style.pointerEvents = "none";
        diaryControls();
        if (indexDialog.open) {
          $("#indexNew").hidden = true;
          renderIndex();
        }
        toolbar();
      }
    }
    return false;
  }
  if (n.paused) {
    delete n.paused;
    await set(n.id, n);
  }
  if (n !== current && n.synced === n.rev) {
    let dir = source?.parent || out?.parent || n.dir;
    let name = source?.name || n.name;
    if (
      !source &&
      out &&
      out.name !== pdfName(n.name) &&
      !n.external &&
      !/_手寫版\.pdf$/i.test(out.name)
    )
      name = out.name.replace(/(_手寫版)?\.pdf$/i, "");
    if (n.name !== name || n.dir !== dir) {
      n.name = name;
      n.dir = dir;
      await set(n.id, n);
    }
  }
  return true;
}

function browse() {
  nav.replaceChildren();
  let path = [],
    f = tree.get(here);
  while (f) {
    path.unshift(f);
    f = tree.get(f.parent);
  }
  if (path.length === 1) path = [];
  for (let dir of path)
    button(
      nav,
      "folder",
      dir.name,
      () => {
        here = dir.id;
        library();
      },
      dir.id === here,
      dir.name,
    );
  if (paused) {
    nav.textContent =
      "雲端缺少檔案或已移出範圍。副本不會重新上傳，可開啟匯出 PDF。";
    return 0;
  }
  if (recent || favorites) {
    nav.replaceChildren();
    return 0;
  }
  let count = 0;
  for (let f of tree.values()) {
    if (
      f.parent !== here ||
      !f.name.toLowerCase().includes($("#search").value.toLowerCase())
    )
      continue;
    let folder = f.mimeType === FOLDER;
    if (
      !folder &&
      (!/^(application\/pdf|image\/(jpeg|png|webp)|application\/vnd\.google-apps\.(document|spreadsheet|presentation))$/.test(
        f.mimeType,
      ) ||
        scopeNotes().some((n) => !n.paused && n.source === f.id))
    )
      continue;
    let tile = document.createElement("div");
    tile.className = "tile";
    $("#books").append(tile);
    let b = button(
      tile,
      folder ? "folder" : "file-down",
      f.name,
      () => {
        if (folder) {
          here = f.id;
          library();
        } else importDrive(f);
      },
      false,
      f.name,
    );
    b.className = folder ? "folder" : "document";
    actions(tile, null, f);
    count++;
  }
  return count;
}
async function importDrive(f) {
  if (opening.has(f.id)) return;
  if (busy) {
    status("同步中，請稍後開啟");
    return;
  }
  opening.add(f.id);
  let startSpace = target;
  status("開啟中…");
  try {
    let old = chooseNotes(scopeNotes()).find(
      (n) => !n.paused && n.source === f.id,
    );
    f = tree.get(f.id) || f;
    if (old) {
      status("已開啟本機筆記");
      return openNote(old);
    }
    if (f.appProperties?.cnNote)
      throw Error("此檔已含筆跡，請先同步或還原對應的筆記資料，避免重複疊印");
    if (+f.size > 20 * 1024 * 1024 && !f.mimeType.includes("google-apps"))
      throw Error("超過 20 MB");
    let native = f.mimeType.startsWith("application/vnd.google-apps.");
    let res = await request(
      root +
        "files/" +
        encodeURIComponent(f.id) +
        (native
          ? "/export?mimeType=application%2Fpdf"
          : "?alt=media&supportsAllDrives=true"),
    );
    if (startSpace !== target) return;
    await ingest(
      new Blob([await res.blob()], {
        type: native ? "application/pdf" : f.mimeType,
      }),
      f.name,
      f.id,
    );
  } catch (err) {
    status("開啟失敗");
    alert("無法開啟 " + err.message);
  } finally {
    opening.delete(f.id);
  }
}
const folderField =
  '<label>同步資料夾網址或 ID<input required id="folder"></label><p>預設讀取全碟及管理 App 檔案。</p><label><input id="full" type="checkbox">允許雙向管理原檔（Google 會授予整個 Drive 讀寫權，程式只管理同步範圍內的原檔）</label><p>書寫後將先備份，再更新同一份 PDF 或圖片原檔，擁有存取權的人可能看得到。切換資料夾會切換筆記庫。</p><label class="auto"><input id="autoSync" type="checkbox">開啟 App 時自動同步</label><p class="hint">只在私人裝置開啟。請先把下方網址加入 Google Cloud 用戶端的「已授權的重新導向 URI」。啟動時會短暫前往 Google 驗證帳號。</p><input readonly aria-label="已授權的重新導向 URI" id="callbackURL">';
function fillFolder() {
  $("#autoSync").checked = !!settings();
  $("#callbackURL").value = callbackURL;
  $("#callbackURL").onclick = (e) => e.target.select();

  $("#full").checked = full || localStorage.cheyuFull === "1";
  $("#folder").value = "https://drive.google.com/drive/folders/" + target;
}
async function chooseFolder() {
  let value = $("#folder").value.trim(),
    id = value.match(/\/folders\/([\w-]+)/)?.[1] || value;
  if (!valid(id)) throw Error("資料夾 ID 不正確");
  let f = await (
    await request(
      root +
        "files/" +
        id +
        "?supportsAllDrives=true&fields=id,name,mimeType,trashed,shared,capabilities(canAddChildren)",
    )
  ).json();
  if (f.trashed || f.mimeType !== FOLDER || !f.capabilities?.canAddChildren)
    throw Error("請選擇有新增權限的資料夾");
  if (id !== target && current) throw Error("請返回筆記庫再切換資料夾");
  if (
    (!ready || target !== id) &&
    !confirm(
      "同步至「" +
        f.name +
        "」" +
        (f.shared ? "（已共用）" : "") +
        "？此筆記庫的本機筆記也會上傳。",
    )
  )
    return false;
  if (target !== id) inkClip = null;
  if (target !== id || !ready) {
    here = id;
    tree.clear();
  }
  target = localStorage.cheyuFolder = id;
  tree.set(id, f);
  ready = true;
  rememberConnection();
  return true;
}
async function children(id) {
  let files = [],
    next = "";
  do {
    let q = new URLSearchParams({
      q: "trashed=false and '" + id + "' in parents",
      fields:
        "nextPageToken,incompleteSearch,files(id,name,size,sha256Checksum,appProperties,mimeType)",
      pageSize: 1000,
      supportsAllDrives: true,
      includeItemsFromAllDrives: true,
    });
    if (next) q.set("pageToken", next);
    let data = await (await request(root + "files?" + q)).json();
    if (data.incompleteSearch) throw Error("清單不完整");
    files.push(...data.files);
    next = data.nextPageToken;
  } while (next);
  return files;
}

async function scan() {
  let map = new Map([[target, tree.get(target)]]),
    folder,
    outputs = new Map();
  for (let dir of map.values()) {
    if (dir.mimeType !== FOLDER) continue;
    for (let f of await children(dir.id)) {
      let props = f.appProperties || {};
      if (props.app === "cheyunote2") {
        if (props.kind === "data" && dir.id === target && f.mimeType === FOLDER)
          folder = f.id;
        if (props.kind === "pdf")
          outputs.set(props.note, { ...f, parent: dir.id });
        continue;
      }
      if (props.app === "cheyunote1" || map.has(f.id)) continue;
      map.set(f.id, { ...f, parent: dir.id });
    }
  }
  tree = map;
  if (!map.has(here)) here = target;
  return {
    folder,
    outputs,
    files: folder
      ? (await children(folder)).filter(
          (f) =>
            f.appProperties?.kind === "ink" &&
            f.appProperties.app === "cheyunote2",
        )
      : [],
  };
}
const bytesFromSource = (n) =>
  Uint8Array.from(atob(n.src.split(",")[1]), (v) => v.charCodeAt(0));
async function digest(bytes) {
  let hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}
async function uploadContent(meta, body, id) {
  let mime = meta.mimeType;
  let res = await request(
    "https://www.googleapis.com/upload/drive/v3/files" +
      (id ? "/" + encodeURIComponent(id) : "") +
      "?uploadType=resumable&supportsAllDrives=true&fields=id,sha256Checksum",
    {
      method: id ? "PATCH" : "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Upload-Content-Type": mime,
      },
      body: JSON.stringify(meta),
    },
  );
  let url = res.headers.get("location");
  if (!url || new URL(url).origin !== "https://www.googleapis.com")
    throw Error("無法取得上傳位置");
  return (
    await request(url, {
      method: "PUT",
      headers: { "Content-Type": mime },
      body,
    })
  ).json();
}
async function sendInk(n, remote, parent) {
  let meta = {
    name: n.name + ".cheyu.json",
    mimeType: "application/json",
    appProperties: {
      app: "cheyunote2",
      kind: "ink",
      note: n.id,
      rev: n.rev,
      source: n.source || "-",
    },
  };
  if (!remote) meta.parents = [parent];
  return uploadContent(meta, JSON.stringify(n), remote?.id);
}
async function backup(n, folder, raw, hash, mime) {
  let dirs = await children(folder);
  let dir = dirs.find(
    (f) =>
      f.mimeType === FOLDER &&
      f.appProperties?.kind === "originals" &&
      f.appProperties?.app === "cheyunote2",
  );
  if (!dir)
    dir = await (
      await request(root + "files?supportsAllDrives=true", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "原始文件備份",
          parents: [folder],
          mimeType: FOLDER,
          appProperties: { app: "cheyunote2", kind: "originals" },
        }),
      })
    ).json();
  if (!dir.id) throw Error("無法建立原始文件備份");
  let old = (await children(dir.id)).find(
    (f) => f.appProperties?.note === n.id && f.appProperties.kind === "backup",
  );
  let result =
    old ||
    (await uploadContent(
      {
        name: n.name,
        parents: [dir.id],
        mimeType: mime,
        appProperties: { app: "cheyunote2", kind: "backup", note: n.id },
      },
      raw,
    ));
  if (!result.id || result.sha256Checksum !== hash)
    throw Error("備份校驗失敗，未覆寫原檔");
  return result.id;
}
async function overlay(n, raw) {
  if (!window.PDFLib) await script("vendor/pdf-lib.min.js");
  const { PDFDocument, degrees, BlendMode } = PDFLib;
  let doc = await PDFDocument.load(raw, { updateMetadata: false });
  if (doc.getPageCount() !== n.original || !n.pages.length)
    throw Error("底稿頁數不符");
  const order = n.pages.map((_, i) => logical(n, i));
  const originals = order.filter(k => k < n.original).concat(n.removedOriginals || []);
  if (
    new Set(order).size !== order.length ||
    order.some((k) => !Number.isInteger(k) || k < 0 || k >= (n.nextPageId ?? order.length)) ||
    originals.length !== n.original ||
    originals.sort((a, b) => a - b).some((id, i) => id !== i)
  )
    throw Error("頁序資料不完整，未覆寫");
  if (order.length !== n.original || order.some((k, i) => k !== i)) {
    const sheets = doc.getPages().slice();
    for (let i = sheets.length - 1; i >= 0; i--) doc.removePage(i);
    for (const key of order) doc.addPage(key < n.original ? sheets[key] : [595, 842]);
  }
  for (let i = 0; i < n.pages.length; i++) {
    const ruledInsert = order[i] >= n.original && (n.pagePapers?.[order[i]] ?? n.paper ?? 2) !== 2;
    if (!n.pages[i].length && !ruledInsert) continue;
    let pg = doc.getPage(i);
    let box = pg.getCropBox(),
      rot = (pg.getRotation().angle + 360) % 360;
    let w = rot % 180 ? box.height : box.width,
      h = rot % 180 ? box.width : box.height;
    let canvas = document.createElement("canvas");
    canvas.width = Math.round((2200 * w) / Math.max(w, h));
    canvas.height = Math.round((2200 * h) / Math.max(w, h));
    if (ruledInsert) await background(canvas, n, i, null);
    let ctx = canvas.getContext("2d");
    for (let s of n.pages[i]) draw(ctx, s);
    let layer = await doc.embedPng(canvas.toDataURL());
    pg.drawImage(layer, {
      width: w,
      height: h,
      x: box.x + ([90, 180].includes(rot) ? box.width : 0),
      y: box.y + ([180, 270].includes(rot) ? box.height : 0),
      rotate: degrees(rot),
      blendMode: BlendMode.Multiply,
    });
    canvas.width = canvas.height = 1;
  }
  return doc.save({ updateFieldAppearances: false });
}
async function imageInk(n, mime) {
  if (n.pages.length !== 1) throw Error("多頁圖片請手動匯出 PDF，筆跡已存");
  let img = new Image();
  img.src = n.src;
  await img.decode();
  let canvas = document.createElement("canvas");
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  let ctx = canvas.getContext("2d");
  ctx.drawImage(img, 0, 0);
  ctx.globalCompositeOperation = "multiply";
  for (let s of n.pages[0]) draw(ctx, s);
  let blob = await new Promise((resolve) => canvas.toBlob(resolve, mime, 0.98));
  if (blob?.type !== mime) throw Error("裝置不支援原圖格式，未覆寫");
  return new Uint8Array(await blob.arrayBuffer());
}
async function mirror(note, out, folder, inkRemote) {
  let n = structuredClone(note),
    source = tree.get(n.source),
    mime = source?.mimeType || "application/pdf";
  if (n.source && !source) throw Error("範圍外文件只同步筆跡");
  if (
    source &&
    !["application/pdf", "image/jpeg", "image/png", "image/webp"].includes(mime)
  )
    throw Error("Google 原生文件只同步筆跡");
  if (
    source &&
    source.appProperties?.cnRev === n.rev &&
    source.appProperties.cnNote === n.id
  ) {
    if (source.sha256Checksum !== source.appProperties.cnHash)
      throw Error("原檔已變更，已停止覆寫");
    return;
  }
  if (
    !source &&
    out?.appProperties.rev === n.rev &&
    out.name === pdfName(n.name)
  ) {
    if (
      out.appProperties.cnHash &&
      out.sha256Checksum !== out.appProperties.cnHash
    )
      throw Error("雲端 PDF 已變更，停止覆寫");
    return;
  }
  const hasInk = hasWriting(n);
  if (source && mime.startsWith("image/") && n.removedOriginals?.includes(0)) return;
  if (source && !hasInk && source.appProperties?.cnNote !== n.id) return;
  if (source && !full) throw Error("請勾選允許雙向管理原檔，再重新授權");
  let raw = n.src ? bytesFromSource(n) : null;
  let originalHash = raw ? await digest(raw) : null;
  let before = source?.appProperties?.cnHash || originalHash;
  if (
    source &&
    (!raw ||
      source.sha256Checksum !== before ||
      (source.appProperties?.cnNote && source.appProperties.cnNote !== n.id))
  )
    throw Error("原檔已變更，已停止覆寫");
  if (
    source &&
    source.appProperties?.cnBase &&
    source.appProperties.cnBase !== originalHash
  )
    throw Error("底稿與備份不符");
  let backupId = raw
    ? await backup(
        n,
        folder,
        raw,
        originalHash,
        n.src.slice(5, n.src.indexOf(";")),
      )
    : null;
  let body;
  if (!hasInk && source) body = raw;
  else if (n.src.startsWith("data:application/pdf"))
    body = await overlay(n, raw);
  else if (source) body = await imageInk(n, mime);
  else body = new Uint8Array((await renderPDF(n, null)).output("arraybuffer"));
  if (note.rev !== n.rev) return;
  let hash = await digest(body);
  if (inkRemote?.id) {
    let check = await (
      await request(
        root +
          "files/" +
          inkRemote.id +
          "?supportsAllDrives=true&fields=trashed,appProperties",
      )
    ).json();
    if (check.trashed || check.appProperties?.rev !== n.rev)
      throw Error("筆記已有新版，請重新同步");
  }
  let meta = { mimeType: mime };
  if (source) {
    let live = await (
      await request(
        root +
          "files/" +
          encodeURIComponent(source.id) +
          "?supportsAllDrives=true&fields=parents,mimeType,trashed,sha256Checksum,appProperties",
      )
    ).json();
    if (
      live.trashed ||
      !live.parents?.includes(source.parent) ||
      live.mimeType !== mime ||
      live.sha256Checksum !== before
    )
      throw Error("原檔已變更，未覆寫");
    meta.appProperties = {
      cnNote: n.id,
      cnRev: n.rev,
      cnHash: hash,
      cnBase: originalHash,
      cnBackup: backupId,
    };
  } else {
    meta.name = pdfName(n.name);
    meta.appProperties = {
      app: "cheyunote2",
      kind: "pdf",
      note: n.id,
      rev: n.rev,
      cnHash: hash,
    };
    if (
      out?.appProperties.cnHash &&
      out.sha256Checksum !== out.appProperties.cnHash
    )
      throw Error("雲端 PDF 已變更，未覆寫");
    if (!out) meta.parents = [where(n)];
  }
  if (n.rev !== note.rev) return;
  let result = await uploadContent(meta, body, source?.id || out?.id);
  if (result.sha256Checksum !== hash)
    throw Error("Drive 回傳的校驗值不符，請核對檔案");
}
async function sync() {
  if (!navigator.onLine) {
    status("離線 · 已存本機");
    return false;
  }
  if (opening.size || managing || !ready || !token || busy || stroke || dirty)
    return false;
  busy = true;
  status("同步中…");
  try {
    let rootInfo = await (
      await request(
        root +
          "files/" +
          target +
          "?supportsAllDrives=true&fields=id,name,mimeType,trashed,capabilities(canAddChildren)",
      )
    ).json();
    if (rootInfo.trashed || !rootInfo.capabilities?.canAddChildren)
      throw Error("同步資料夾已移除或無權寫入");
    tree.set(target, rootInfo);
    let { folder, outputs, files } = await scan();
    let blocked = false,
      errors = [];
    for (let f of files.filter((f) => f.appProperties.note)) {
      let { note: id, rev } = f.appProperties,
        n = scopeNotes().find((x) => x.id === id);
      if (
        !n &&
        f.appProperties.source &&
        !outputs.has(id) &&
        !tree.has(f.appProperties.source)
      )
        continue;
      if (n?.rev === rev) {
        if (n.synced !== rev) {
          n.synced = rev;
          await set(id, n);
        }
        continue;
      }
      if (n?.synced === rev) continue;
      if (n && n === current) {
        blocked = true;
        continue;
      }
      let incoming = await (
        await request(
          root + "files/" + f.id + "?alt=media&supportsAllDrives=true",
        )
      ).json();
      if (
        incoming.id !== id ||
        incoming.rev !== rev ||
        !Array.isArray(incoming.pages)
      )
        throw Error("請稍後再同步");
      if (n && n === current) {
        blocked = true;
        continue;
      }
      if (n && !n.paused && n.synced !== n.rev) {
        let copy = {
          ...n,
          id: uid(),
          source: "",
          synced: null,
          name: n.name + "（本機衝突副本）",
          rev: uid(),
        };
        notes.push(copy);
        await set(copy.id, copy);
      }
      incoming.space = target;
      incoming.synced = rev;
      if (n) notes[notes.indexOf(n)] = incoming;
      else notes.push(incoming);
      await set(id, incoming);
    }
    let primary = chooseNotes(
      scopeNotes(),
      new Set(files.map((f) => f.appProperties.note)),
    );
    for (let n of primary) {
      if (stroke) break;
      let remote = files.find((f) => f.appProperties.note === n.id);
      try {
        if (!(await reconcile(n, remote, outputs.get(n.id)))) {
          if (current === n) blocked = true;
          continue;
        }
        if (remote && remote.appProperties.rev !== n.synced) {
          blocked = true;
          continue;
        }
        if (!folder)
          folder = (
            await (
              await request(root + "files?supportsAllDrives=true", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  name: "Cheyunote資料",
                  parents: [target],
                  mimeType: FOLDER,
                  appProperties: { app: "cheyunote2", kind: "data" },
                }),
              })
            ).json()
          ).id;
        if (!remote || n.synced !== n.rev) {
          let { synced, ...copy } = n;
          remote = await sendInk(copy, remote, folder);
          n.synced = copy.rev;
          await set(n.id, n);
        }
        let output = outputs.get(n.id);
        if (n.synced === n.rev) await mirror(n, output, folder, remote);
      } catch (e) {
        errors.push(n.name + "：" + e.message);
      }
    }
    if (errors.length) throw Error(errors[0]);
    status(
      blocked
        ? "雲端有更新，請返回筆記庫"
        : primary.some((n) => !n.paused && n.synced !== n.rev)
          ? "等待同步"
          : "已同步",
    );
    return !blocked;
  } catch (err) {
    status("同步失敗 " + err.message);
    return false;
  } finally {
    busy = false;
    library();
  }
}
setInterval(() => {
  wake();
}, 45000);
window.addEventListener("focus", scheduleWake);
window.addEventListener("online", scheduleWake);
document.addEventListener("visibilitychange", scheduleWake);
window.addEventListener("pageshow", (e) => {
  if (e.persisted) scheduleWake();
});
async function connect(pick = false) {
  try {
    if (restoring) return;
    if (token && (!pick || !apiKey)) {
      if (busy) return;
      let pending = modal(
        "Google Drive",
        "" +
          folderField +
          '<p><label>更新 Picker API 金鑰<input type="password" id="newKey" placeholder="留空沿用原設定"></label></p><p><button type="button" id="disconnect">中斷連線，保留本機資料</button></p>',
        "立即同步",
      );
      fillFolder();
      if (await pending) {
        if ($("#full").checked !== full) {
          localStorage.cheyuFull = $("#full").checked ? "1" : "0";
          localStorage.removeItem(prefKey);
          token = "";
          ready = false;
          status("請重新登入");
          return connect(pick);
        }
        if (busy || !(await chooseFolder())) return;
        if ($("#newKey").value.trim())
          apiKey = localStorage.cheyuPicker = $("#newKey").value.trim();
        if ((await sync()) && pick && apiKey) picker();
      }
      return;
    }
    if (!window.google?.accounts)
      await script("https://accounts.google.com/gsi/client");
    let dialog = modal(
      "連線 Google Drive",
      '<label>網頁用戶端 ID<input required id="cid"></label><label>Google Picker API 金鑰（從 Drive 選檔用）<input id="key" type="password"></label>' +
        folderField,
      "授權並同步",
    );
    fillFolder();
    $("#cid").value = client;
    $("#key").value = apiKey;
    if (!(await dialog)) return;
    client = localStorage.cheyuClient = $("#cid").value.trim();
    apiKey = localStorage.cheyuPicker = $("#key").value.trim();
    full = $("#full").checked;
    localStorage.cheyuFull = full ? "1" : "0";
    let access = full ? "https://www.googleapis.com/auth/drive" : scope;
    google.accounts.oauth2
      .initTokenClient({
        client_id: client,
        scope: access,
        include_granted_scopes: false,
        error_callback: (e) =>
          status(
            e.type === "popup_failed_to_open"
              ? "請允許登入彈窗"
              : e.type === "popup_closed"
                ? "登入視窗已關閉"
                : "登入未完成",
          ),
        callback: async (r) => {
          if (
            !r.access_token ||
            !google.accounts.oauth2.hasGrantedAllScopes(r, ...access.split(" "))
          ) {
            status("未授權");
            return;
          }
          try {
            let user = (
              await (
                await fetch(root + "about?fields=user(permissionId)", {
                  headers: { Authorization: "Bearer " + r.access_token },
                })
              ).json()
            ).user.permissionId;
            if (
              !user ||
              (localStorage.cheyuUser && localStorage.cheyuUser !== user)
            ) {
              token = "";
              alert("請使用原本帳號，避免混合筆記");
              return;
            }
            localStorage.cheyuUser = user;
            token = r.access_token;
            armExpiry(r.expires_in);
            ready = false;
            if (!(await chooseFolder())) {
              token = "";
              status("已取消");
              return;
            }
            if ((await sync()) && pick) picker();
          } catch (err) {
            token = "";
            status("連線失敗");
            alert(err.message + "，請檢查資料夾網址、帳號與 Drive API 權限");
          }
        },
      })
      .requestAccessToken();
  } catch (err) {
    alert(err.message);
  }
}
document.addEventListener("click", (e) => {
  if (e.target.id === "disconnect" && !busy) {
    inkClip = null;
    localStorage.removeItem(prefKey);
    sessionStorage.removeItem(attemptKey);
    expires = 0;
    retryNeeded = false;
    $("#resume").hidden = true;
    token = "";
    ready = false;
    tree.clear();
    here = target;
    library();
    $("dialog").close("cancel");
    status("僅存本機");
  }
});
async function picker() {
  if (!apiKey) {
    alert("請先設定 Picker API 金鑰");
    return;
  }
  try {
    if (!window.gapi) await script("https://apis.google.com/js/api.js");
    await new Promise((r) => gapi.load("picker", r));
    let p = google.picker,
      view = new p.DocsView(p.ViewId.DOCS)
        .setIncludeFolders(true)
        .setMimeTypes(
          "application/pdf,image/jpeg,image/png,image/webp,application/vnd.google-apps.document,application/vnd.google-apps.presentation,application/vnd.google-apps.spreadsheet",
        );
    new p.PickerBuilder()
      .setAppId(client.split("-")[0])
      .setDeveloperKey(apiKey)
      .setOAuthToken(token)
      .addView(view)
      .setCallback(async (data) => {
        if (data.action !== p.Action.PICKED) return;
        try {
          await importDrive(data.docs[0]);
        } catch (err) {
          alert("無法開啟 " + err.message);
        }
      })
      .build()
      .setVisible(true);
  } catch (err) {
    alert(err.message);
  }
}
$("#cloud").onclick = () => connect();
$("#pick").onclick = () => (token && apiKey ? picker() : connect(true));
library();

$("#resume").onclick = () =>
  settings() && !current ? launchAuth(true) : connect();
if (returned) {
  $("#cloud").disabled = true;
  $("#pick").disabled = true;
  await finishAuth();
} else if (settings()) wake();



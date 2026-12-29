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
let notes = await values(),
  current,
  page = 0,
  zoom = 1,
  favorites = false,
  token = "",
  timer,
  busy = false,
  stroke,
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
function library() {
  let list = scopeNotes()
    .filter(
      (n) =>
        (favorites || where(n) === here) &&
        (!favorites || n.star) &&
        n.name.toLowerCase().includes($("#search").value.toLowerCase()),
    )
    .sort((a, b) =>
      $("#sort").selectedIndex ? a.name.localeCompare(b.name) : b.time - a.time,
    );
  let el = $("#books");
  el.replaceChildren();
  if (!browse() && !list.length)
    el.textContent = notes.length
      ? "沒有符合的筆記"
      : "按「新增筆記」開始書寫，或匯入 PDF 和圖片。";
  for (let n of list) {
    let a = document.createElement("article");
    el.append(a);
    let b = button(a, "", n.name, () => openNote(n));
    b.className = "book";
    let [bg, mid, dark] = palettes[n.color % 4],
      c = document.createElement("div");
    c.className = "cover";
    c.style.background = bg;
    c.innerHTML =
      '<svg viewBox="0 0 200 256"><circle cx="133" cy="143" r="28" fill="#fff6da"/><path fill="' +
      mid +
      '" d="M0 190Q40 140 114 181T210 160V260H0Z"/><path fill="' +
      dark +
      '" d="M0 216Q44 235 108 193T210 186V260H0Z"/></svg>';
    c.append(n.name.slice(0, 14));
    b.append(c, n.name);
    let s = document.createElement("small");
    s.textContent =
      n.pages.length + " 頁 · " + new Date(n.time).toLocaleDateString("zh-TW");
    b.append(s);
    button(
      a,
      "star",
      "收藏 " + n.name,
      () => {
        n.star = !n.star;
        save(n);
        library();
      },
      n.star,
    ).classList.add("star");
  }
  icons();
}
$("#all").onclick = $("#fav").onclick = (e) => {
  favorites = e.currentTarget.id === "fav";
  $("#fav").classList.toggle("on", favorites);
  $("#all").classList.toggle("on", !favorites);
  library();
};
$("#sort").onchange = $("#search").oninput = library;
async function save(n = current) {
  n.time = Date.now();
  n.rev = uid();
  dirty = true;
  status("儲存中");
  try {
    await set(n.id, n);
    dirty = false;
    status(token ? "等待同步" : "已存本機");
    clearTimeout(timer);
    if (token) timer = setTimeout(sync, 2000);
  } catch {
    status("儲存失敗，請匯出");
  }
}
function create(name, paper = 0, src = "", count = 1, source = "") {
  let n = {
    space: target,
    dir: here,
    id: uid(),
    name,
    paper,
    src,
    source,
    color: notes.length % 4,
    pages: Array.from({ length: count }, () => []),
    original: count,
  };
  notes.push(n);
  save(n);
  openNote(n);
}
$("#add").onclick = async () => {
  if (
    await modal(
      "新增筆記",
      '<label>筆記名稱<input autofocus required maxlength="80" id="name" placeholder="例如：日語練習"></label><label>紙張<select id="paper"><option>橫線</option><option>方格</option><option>空白</option></select></label>',
      "開始書寫",
    )
  )
    create($("#name").value.trim() || "未命名", $("#paper").selectedIndex);
};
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
  create(name, 2, src, count, source);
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
async function openNote(n) {
  current = n;
  page = 0;
  zoom = 1;
  $("#home").hidden = true;
  $("#editor").hidden = $("#back").hidden = false;
  $("#title").textContent = n.name;
  pdf = null;
  try {
    if (n.src.startsWith("data:application/pdf")) pdf = await readPDF(n.src);
    if (current === n) await show();
  } catch {
    alert("無法讀取文件");
    $("#back").click();
  }
}
$("#back").onclick = () => {
  epoch++;
  current = null;
  setTimeout(sync, 200);
  $("#home").hidden = false;
  $("#editor").hidden = $("#back").hidden = true;
  $("#title").textContent = "";
  library();
};
async function background(canvas, n, p, doc) {
  let ctx = canvas.getContext("2d"),
    img,
    pg,
    v;
  canvas.width = 1600;
  canvas.height = 2262;
  if (n.src && p < n.original) {
    if (doc) {
      pg = await doc.getPage(p + 1);
      v = pg.getViewport({
        scale:
          2200 /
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
      let scale = 2200 / Math.max(img.width, img.height);
      canvas.width = img.width * scale;
      canvas.height = img.height * scale;
    }
  }
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  if (pg) await pg.render({ canvasContext: ctx, viewport: v }).promise;
  else if (img) ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  else if (n.paper !== 2) {
    ctx.fillStyle = "#dce5ec";
    for (let i = 80; i < canvas.height; i += n.paper ? 48 : 72) {
      ctx.fillRect(0, i, 1600, 2);
      if (n.paper) ctx.fillRect(i, 0, 2, canvas.height);
    }
  }
}
const cache = document.createElement("canvas");
let ink = $("#ink"),
  base = $("#base"),
  tool = 0,
  colors = ["#192c43", "#ffda29"],
  sizes = [3, 24];
function scale() {
  $("#sheet").style.width =
    Math.min($("#desk").clientWidth - 32, 900) * zoom + "px";
}
window.onresize = scale;
async function show() {
  let key = ++epoch;
  $("#bar").replaceChildren();
  $("footer").replaceChildren();
  stroke = null;
  redo = [];
  ink.style.pointerEvents = "none";
  let tmp = document.createElement("canvas");
  await background(tmp, current, page, pdf);
  if (epoch !== key) return;
  base.width = ink.width = tmp.width;
  base.height = ink.height = tmp.height;
  base.getContext("2d").drawImage(tmp, 0, 0);
  ink.style.pointerEvents = "auto";
  scale();
  paint();
  toolbar();
  $("#desk").scrollTop = 0;
}
function draw(ctx, s) {
  ctx.save();
  ctx.scale(ctx.canvas.width / 800, ctx.canvas.width / 800);
  ctx.strokeStyle = s.color;
  ctx.globalAlpha = s.high ? 0.42 : 1;
  ctx.lineCap = ctx.lineJoin = "round";
  ctx.lineWidth = s.width;
  let pts = s.pts;
  ctx.beginPath();
  ctx.moveTo(...pts[0]);
  pts.forEach(([x, y, p], i) => {
    if (!s.high) {
      ctx.beginPath();
      ctx.lineWidth = s.width * p;
      ctx.moveTo(...(pts[i - 1] || pts[0]));
    }
    ctx.lineTo(x + 0.01, y);
    if (!s.high) ctx.stroke();
  });
  if (s.high) ctx.stroke();
  ctx.restore();
}
let lines = () => current.pages[page];
function paint() {
  let ctx = ink.getContext("2d");
  ctx.clearRect(0, 0, ink.width, ink.height);
  if (stroke && tool < 2) ctx.drawImage(cache, 0, 0);
  else lines().forEach((s) => draw(ctx, s));
  if (stroke && tool < 2) draw(ctx, stroke);
}
function move(e) {
  if (!stroke || stroke.pointer !== e.pointerId) return;
  let r = ink.getBoundingClientRect(),
    k = 800 / r.width;
  for (let m of e.getCoalescedEvents?.().length
    ? e.getCoalescedEvents()
    : [e]) {
    let x = (m.clientX - r.left) * k,
      y = (m.clientY - r.top) * k;
    if (tool === 2) {
      let i = lines().findLastIndex((s) =>
        s.pts.some(([a, b]) => Math.hypot(x - a, y - b) < 14 + s.width / 2),
      );
      if (i >= 0) redo.push(lines().splice(i, 1)[0]);
    } else
      stroke.pts.push([x, y, m.pointerType === "pen" ? 0.55 + m.pressure : 1]);
  }
  paint();
}
ink.onpointerdown = (e) => {
  if (tool === 3 || stroke || e.pointerType === "touch" || e.button !== 0)
    return;
  ink.setPointerCapture(e.pointerId);
  if (tool < 2) {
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
  redo = [];
  move(e);
};
ink.onpointermove = move;
ink.onlostpointercapture =
  ink.onpointerup =
  ink.onpointercancel =
    (e) => {
      if (!stroke || stroke.pointer !== e.pointerId) return;
      if (tool < 2) lines().push(stroke);
      stroke = null;
      save();
      toolbar();
    };
function toolbar() {
  let bar = $("#bar"),
    foot = $("footer");
  bar.replaceChildren();
  foot.replaceChildren();
  ["pen-tool", "highlighter", "eraser", "hand"].forEach((ic, i) =>
    button(
      bar,
      ic,
      ["筆", "螢光筆", "整筆擦除", "移動畫面"][i],
      () => {
        tool = i;
        toolbar();
      },
      tool === i,
    ),
  );
  ink.style.touchAction = tool === 3 ? "auto" : "none";
  if (tool < 2) {
    for (let c of tool
      ? ["#ffda29", "#74ef91", "#ff80bf", "#63d9ff"]
      : ["#192c43", "#2466da", "#d93851", "#008462"]) {
      let b = button(
        bar,
        "",
        "選色 " + c,
        () => {
          colors[tool] = c;
          toolbar();
        },
        colors[tool] === c,
      );
      b.innerHTML = '<i style="background:' + c + '"></i>';
    }
    let color = document.createElement("input");
    color.type = "color";
    color.value = colors[tool];
    color.style.width = "44px";
    color.setAttribute("aria-label", "自訂顏色");
    color.oninput = () => (colors[tool] = color.value);
    bar.append(color);
    let range = document.createElement("input");
    range.type = "range";
    range.min = 1;
    range.max = tool ? 60 : 14;
    range.value = sizes[tool];
    range.setAttribute("aria-label", "粗細");
    range.oninput = () => (sizes[tool] = +range.value);
    bar.append(range);
  }
  button(bar, "undo-2", "復原", () => {
    redo.push(lines().pop());
    paint();
    save();
    toolbar();
  }).disabled = !lines().length;
  button(bar, "redo-2", "重做／還原擦除", () => {
    lines().push(redo.pop());
    paint();
    save();
    toolbar();
  }).disabled = !redo.length;
  button(foot, "chevron-left", "上一頁", () => {
    page--;
    show();
  }).disabled = !page;
  foot.append(page + 1 + " / " + current.pages.length);
  button(foot, "chevron-right", "下一頁", () => {
    page++;
    show();
  }).disabled = page === current.pages.length - 1;
  button(foot, "file-plus", "加頁", () => {
    page = current.pages.push([]) - 1;
    save();
    show();
  });
  for (let i of [-1, 1])
    button(foot, i < 0 ? "zoom-out" : "zoom-in", "縮放 " + i, () => {
      zoom = Math.min(4, Math.max(0.5, zoom + i * 0.25));
      scale();
    });
  button(foot, "download", "匯出 PDF", exportPDF, false, "PDF");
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
async function renderPDF(n, doc) {
  let out,
    c = document.createElement("canvas");
  if (!window.jspdf) await script("vendor/jspdf.umd.min.js");
  for (let i = 0; i < n.pages.length; i++) {
    await background(c, n, i, doc);
    let ctx = c.getContext("2d");
    ctx.globalCompositeOperation = "multiply";
    n.pages[i].forEach((s) => draw(ctx, s));
    let format = [c.width / 2, c.height / 2],
      orientation = c.width > c.height ? "l" : "p";
    if (!out) out = new jspdf.jsPDF({ unit: "pt", format, orientation });
    else out.addPage(format, orientation);
    out.addImage(c.toDataURL("image/jpeg", 0.94), "JPEG", 0, 0, ...format);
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
    token = "";
    throw Error("請重新連線");
  }
  if (!r.ok) throw Error("Drive " + r.status);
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
function browse() {
  nav.replaceChildren();
  let path = [],
    f = tree.get(here);
  while (f) {
    path.unshift(f);
    f = tree.get(f.parent);
  }
  if (!path.length) nav.append("本機筆記 · 連線 Google Drive 後顯示雲端文件");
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
  if (favorites) return 0;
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
        scopeNotes().some((n) => n.source === f.id))
    )
      continue;
    let b = button(
      $("#books"),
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
    count++;
  }
  return count;
}
async function importDrive(f) {
  try {
    let old = scopeNotes().find((n) => n.source === f.id);
    if (old) return openNote(old);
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
    await ingest(
      new Blob([await res.blob()], {
        type: native ? "application/pdf" : f.mimeType,
      }),
      f.name,
      f.id,
    );
  } catch (err) {
    alert("無法開啟 " + err.message);
  }
}
const folderField =
  '<label>同步資料夾網址或 ID<input required id="folder"></label><p>將要求 Drive 全碟唯讀權限以列出文件。筆記及手寫版 PDF 會寫入指定資料夾，擁有存取權的人可能看得到。切換資料夾會切換筆記庫。</p>';
function fillFolder() {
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
  if (target !== id || !ready) {
    here = id;
    tree.clear();
  }
  target = localStorage.cheyuFolder = id;
  tree.set(id, f);
  ready = true;
  return true;
}
async function children(id) {
  let files = [],
    next = "";
  do {
    let q = new URLSearchParams({
      q: "trashed=false and '" + id + "' in parents",
      fields:
        "nextPageToken,incompleteSearch,files(id,name,size,appProperties,mimeType)",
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
async function sendFile(n, remote, parent, body, kind) {
  let pdf = kind === "pdf",
    mime = pdf ? "application/pdf" : "application/json";
  let meta = {
    name: pdf
      ? n.name.replace(/\.(pdf|png|jpe?g|webp)$/i, "") + "_手寫版.pdf"
      : n.name + ".cheyu.json",
    mimeType: mime,
    appProperties: { app: "cheyunote2", kind, note: n.id, rev: n.rev },
  };
  if (!remote) meta.parents = [parent];
  let r = await request(
    "https://www.googleapis.com/upload/drive/v3/files" +
      (remote ? "/" + remote.id : "") +
      "?uploadType=resumable&supportsAllDrives=true",
    {
      method: remote ? "PATCH" : "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Upload-Content-Type": mime,
      },
      body: JSON.stringify(meta),
    },
  );
  let url = r.headers.get("location");
  if (!url || new URL(url).origin !== "https://www.googleapis.com")
    throw Error("無法取得上傳位置");
  await request(url, {
    method: "PUT",
    headers: { "Content-Type": mime },
    body,
  });
}
async function mirror(n, existing) {
  let snapshot = structuredClone(n),
    doc = snapshot.src.startsWith("data:application/pdf")
      ? await readPDF(snapshot.src)
      : null;
  try {
    let out = await renderPDF(snapshot, doc);
    if (n.rev === snapshot.rev)
      await sendFile(snapshot, existing, where(n), out.output("blob"), "pdf");
  } finally {
    await doc?.destroy();
  }
}
async function sync() {
  if (!ready || !token || busy || stroke || dirty) return false;
  busy = true;
  status("同步中…");
  try {
    let { folder, outputs, files } = await scan();
    let blocked = false;
    for (let f of files.filter((f) => f.appProperties.note)) {
      let { note: id, rev } = f.appProperties,
        n = scopeNotes().find((x) => x.id === id);
      if (n?.rev === rev) {
        if (n.synced !== rev) {
          n.synced = rev;
          await set(id, n);
        }
        continue;
      }
      if (n?.synced === rev) continue;
      if (n === current) {
        blocked = true;
        continue;
      }
      let incoming = await (
        await request(root + "files/" + f.id + "?alt=media")
      ).json();
      if (
        incoming.id !== id ||
        incoming.rev !== rev ||
        !Array.isArray(incoming.pages)
      )
        throw Error("請稍後再同步");
      if (n === current) {
        blocked = true;
        continue;
      }
      if (n && n.synced !== n.rev) {
        let copy = {
          ...n,
          id: uid(),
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
    for (let n of scopeNotes()) {
      if (stroke) break;
      let remote = files.find((f) => f.appProperties.note === n.id);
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
        await sendFile(copy, remote, folder, JSON.stringify(copy), "ink");
        n.synced = copy.rev;
        await set(n.id, n);
      }
      let output = outputs.get(n.id);
      if (n.synced === n.rev && output?.appProperties.rev !== n.rev)
        await mirror(n, output);
    }
    status(
      blocked
        ? "雲端有更新，請返回筆記庫"
        : scopeNotes().some((n) => n.synced !== n.rev)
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
  if (!document.hidden) sync();
}, 45000);
window.addEventListener("focus", () => {
  if (!current) sync();
});
async function connect(pick = false) {
  try {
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
    google.accounts.oauth2
      .initTokenClient({
        client_id: client,
        scope,
        include_granted_scopes: false,
        error_callback: () => status("登入未完成"),
        callback: async (r) => {
          if (
            !r.access_token ||
            !google.accounts.oauth2.hasGrantedAllScopes(r, ...scope.split(" "))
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

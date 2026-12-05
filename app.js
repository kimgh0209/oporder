import { firebaseConfig, pushConfig } from "./config.js";
import { h, today, uid, stamp, status, shrink, toCSV } from "./util.js";

const view = document.getElementById("view"), msgEl = document.getElementById("msg"), whoEl = document.getElementById("who");
const ISSUERS = ["소장", "팀장", "기타"];
const EQUIPS = ["GT", "ST", "HRSG", "C/T", "Chemical", "W/WWT", "기타"];
const MAX_PHOTOS = 10;
const blank = () => ({ q: "", status: "live", who: "", cat: "", from: "", to: "", unread: false });
let api, me, orders = [], myReads = new Map(), filter = blank(), stops = [];
let screen = 0;          // 화면이 바뀌면 늦게 도착한 결과를 버립니다.
let redrawList = null;
let filling = false;

const say = (t, err) => { msgEl.textContent = t || ""; msgEl.className = "msg" + (err ? " err" : ""); };
const isAdmin = () => !!me && me.role === "admin";
const isEditor = () => !!me && me.role === "editor";            // 팀장: 새 지시 등록, 본인이 올린 지시 수정·종료
const isStaff = () => isAdmin() || isEditor();
const canEdit = o => isAdmin() || (isEditor() && !!o.authorUid && o.authorUid === me.uid);
// 파트장(part)은 팀원(viewer)과 권한이 같고, 이름표만 다릅니다.
const roleName = r => (r === "admin" ? "관리자" : r === "editor" ? "팀장(등록 가능)" : r === "part" ? "파트장" : "팀원");
const ROLE_WORDS = { "팀원": "viewer", "파트장": "part", "팀장": "editor" };
const ID_OK = i => /^[a-z0-9._-]{3,30}$/.test(i) || /^[^\s@]{1,40}@[^\s@]+\.[^\s@]{2,}$/.test(i);
const field = (label, el) => h("label", {}, label, el);
const select = (id, opts, value, onchange) => h("select", { id, value, onchange }, opts.map(([v, t]) => h("option", { value: v }, t)));
const readState = o => { const r = myReads.get(o.id); return !r ? "none" : r.rev < o.rev ? "old" : "ok"; };
// 과거 자료(archive)는 팀원이 확인하지 않아도 되는 자료입니다.
// 확인(확인함)을 누르는 사람: 팀원·파트장·관리자. 팀장은 올리는 사람이라 확인 대상이 아니고, 본인이 올린 지시도 제외.
// (관리자도 팀원이자 파트장이라 다른 사람이 올린 지시는 확인함을 누릅니다.)
const canConfirm = () => !!me && me.role !== "editor";
const mustRead = o => canConfirm() && !o.archive && !(o.authorUid && o.authorUid === me.uid);
const needsRead = o => mustRead(o) && readState(o) !== "ok";
const uniq = key => [...new Set(orders.map(o => o[key]).filter(Boolean))].sort((a, b) => a.localeCompare(b, "ko"));
const fail = () => say("처리하지 못했습니다. 인터넷 연결을 확인하고 다시 시도하세요.", true);

/* 알림(푸시): 새 지시가 올라오면 폰에 알림. 기기마다 한 번 켜야 합니다. */
const pushOk = () => !api.demo && !!pushConfig.pushWorkerUrl && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const isIos = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const standalone = () => window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const keyBytes = s => { s = s.replace(/-/g, "+").replace(/_/g, "/"); while (s.length % 4) s += "="; return Uint8Array.from(atob(s), c => c.charCodeAt(0)); };
const pushReg = () => navigator.serviceWorker.register("sw.js").then(() => navigator.serviceWorker.ready);
const currentSub = async () => { const reg = await navigator.serviceWorker.getRegistration(); return reg ? reg.pushManager.getSubscription() : null; };
async function enablePush() {
  if (isIos && !standalone()) throw new Error("ios-browser");
  const perm = await Notification.requestPermission();
  if (perm !== "granted") throw new Error("denied");
  const reg = await pushReg();
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(pushConfig.vapidPublicKey) });
  await api.savePush(sub);
}
async function disablePush() {
  const sub = await currentSub();
  if (sub) { await api.removePush(sub.endpoint).catch(() => {}); await sub.unsubscribe(); }
}
// 로그인할 때 이미 알림을 켠 기기면 이 계정으로 다시 연결해 둡니다.
async function syncPush() {
  try { if (pushOk() && Notification.permission === "granted") { await pushReg(); const s = await currentSub(); if (s) await api.savePush(s); } } catch (e) { console.error(e); }
}
function pushError(e) {
  if (e.message === "ios-browser") return "아이폰은 홈 화면에 추가한 OP ORDER 앱에서만 알림을 켤 수 있어요. 공유 버튼 → 홈 화면에 추가를 한 뒤, 그 아이콘으로 열어서 다시 눌러 주세요.";
  if (e.message === "denied") return "알림이 막혀 있어요. 폰 설정에서 OP ORDER(또는 브라우저)의 알림을 허용해 주세요.";
  return "알림을 켜지 못했어요. 인터넷 연결을 확인하고 다시 시도하세요.";
}
function pushButton() {
  if (!pushOk()) return null;
  const b = h("button", { type: "button", id: "push-btn" }, "알림 확인 중…");
  let on = false;
  const refresh = async () => {
    const s = await currentSub().catch(() => null);
    on = !!s && Notification.permission === "granted";
    b.textContent = on ? "알림 끄기" : "알림 켜기";
  };
  b.addEventListener("click", async () => {
    b.disabled = true;
    try {
      if (on) { await disablePush(); say("이 기기의 알림을 껐어요."); }
      else { await enablePush(); say("알림을 켰어요. 새 지시가 올라오면 알려드려요."); }
    } catch (e) { console.error(e); say(pushError(e), true); }
    await refresh(); b.disabled = false;
  });
  refresh();
  return b;
}

function open(...nodes) { screen++; redrawList = null; view.replaceChildren(...nodes.filter(Boolean)); window.scrollTo(0, 0); return screen; }
const back = () => h("div", { class: "actions" }, h("button", { type: "button", onclick: () => { say(""); showList(); } }, "← 목록"));

// 누르는 동안 버튼을 잠가 두 번 저장되지 않게 합니다.
function action(label, fn, cls) {
  const b = h("button", { type: "button", class: cls || "", onclick: async () => {
    b.disabled = true;
    try { await fn(b); } catch (e) { console.error(e); fail(); }
    b.disabled = false;
  } }, label);
  return b;
}

/* 로그인 */
function showLogin() {
  const id = h("input", { id: "login-id", autocomplete: "username", autocapitalize: "none", autocorrect: "off" });
  const pw = h("input", { id: "login-pw", type: "password", autocomplete: "current-password" });
  const btn = h("button", { type: "submit", class: "primary" }, "로그인");
  open(h("form", { class: "panel", onsubmit: async e => {
    e.preventDefault(); say(""); btn.disabled = true;
    try { await api.login(id.value, pw.value); }
    catch (err) { say("로그인하지 못했습니다. 아이디, 비밀번호, 인터넷 연결을 확인하세요.", true); }
    btn.disabled = false;
  } }, field("아이디", id), field("비밀번호", pw), btn));
}

/* 목록 */
function matches(o) {
  if (filter.status !== "all" && status(o)[0] !== filter.status) return false;
  if (filter.unread && !needsRead(o)) return false;
  if (filter.who && o.who !== filter.who) return false;
  if (filter.cat && o.cat !== filter.cat) return false;
  if (filter.from && o.date < filter.from) return false;
  if (filter.to && o.date > filter.to) return false;
  const hay = [o.no, o.title, o.body, o.equip, o.who, o.cat, o.note, o.date].join(" ").toLowerCase();
  return filter.q.toLowerCase().split(/\s+/).every(w => hay.includes(w));
}

// 사진을 눌러 크게 보기
function zoom(src) {
  const close = () => { box.remove(); document.removeEventListener("keydown", onKey); };
  const onKey = e => { if (e.key === "Escape") close(); };
  const box = h("div", { class: "zoom", role: "dialog", "aria-label": "사진 크게 보기", onclick: close },
    h("img", { src, alt: "크게 본 사진" }), h("button", { type: "button", class: "zoomx", onclick: close }, "닫기"));
  document.addEventListener("keydown", onKey);
  document.body.append(box);
}

// 선택해서 삭제 (관리자)
let selecting = false;
const picked = new Set();

// 목록에서 바로 종료 처리 (관리자). 기한이 지나 저절로 종료된 건에는 버튼이 없습니다.
function quickClose(o) {
  if (status(o)[0] === "end" && !o.closed) return null;
  const closing = !o.closed, short = o.title.length > 28 ? o.title.slice(0, 28) + "…" : o.title;
  return action(closing ? "종료" : "다시 진행", async () => {
    await api.saveOrder({ ...o, closed: closing }, null);
    const i = orders.findIndex(x => x.id === o.id);
    if (i >= 0) orders[i] = { ...o, closed: closing };
    if (redrawList) redrawList();
    say(`"${short}" ${closing ? "종료 처리했어요." : "다시 진행으로 바꿨어요."} `);
    msgEl.append(h("button", { type: "button", class: "undo", onclick: async () => {
      try {
        await api.saveOrder({ ...o }, null);
        const j = orders.findIndex(x => x.id === o.id);
        if (j >= 0) orders[j] = o;
        if (redrawList) redrawList();
        say("되돌렸어요.");
      } catch (e) { console.error(e); fail(); }
    } }, "되돌리기"));
  }, "quick");
}

function showList() {
  selecting = false; picked.clear();
  const list = h("div", { class: "list" }), tabs = h("div", { class: "tabs" }), count = h("div", { class: "sub" });
  const selBar = h("div", { class: "selbar" });
  const toggle = (id, on) => { if (on === undefined ? !picked.has(id) : on) picked.add(id); else picked.delete(id); draw(); };
  const drawSelBar = found => {
    selBar.replaceChildren();
    if (!selecting) return;
    const n = picked.size, all = found.length > 0 && found.every(o => picked.has(o.id));
    let armed = false;
    const del = action(n ? `선택 삭제 (${n}건)` : "삭제할 항목을 고르세요", async b => {
      if (!picked.size) return;
      const targets = orders.filter(o => picked.has(o.id));
      if (!armed) { armed = true; b.textContent = `정말 삭제? 한 번 더 누르면 ${targets.length}건이 영구 삭제돼요`; return; }
      const gone = new Set();
      try {
        for (let i = 0; i < targets.length; i += 8) {
          const part = targets.slice(i, i + 8);
          await Promise.all(part.map(o => api.deleteOrder(o)));
          part.forEach(o => gone.add(o.id));
          say(`${gone.size} / ${targets.length}건 삭제 중…`);
        }
        orders = orders.filter(o => !gone.has(o.id));
        selecting = false; picked.clear(); draw();
        say(`${gone.size}건을 삭제했어요.`);
      } catch (e) {
        console.error(e);
        orders = orders.filter(o => !gone.has(o.id)); picked.clear(); draw();
        say(`${gone.size}건까지 삭제하고 나머지는 실패했어요. 다시 시도하세요.`, true);
      }
    }, "danger");
    del.disabled = !n;
    selBar.replaceChildren(
      h("button", { type: "button", onclick: () => { if (all) found.forEach(o => picked.delete(o.id)); else found.forEach(o => picked.add(o.id)); draw(); } },
        all ? "선택 모두 해제" : `이 화면 ${found.length}건 모두 선택`),
      del,
      h("button", { type: "button", onclick: () => { selecting = false; picked.clear(); draw(); } }, "선택 끝내기"));
  };
  // 지시자·분류 목록은 자료가 도착한 뒤에도 최신 값으로 다시 채웁니다.
  const whoSel = select("flt-who", [["", "모두"]], filter.who, e => { filter.who = e.target.value; draw(); });
  const catSel = select("flt-cat", [["", "모두"]], filter.cat, e => { filter.cat = e.target.value; draw(); });
  const fillSel = (sel, values, cur) => {
    sel.replaceChildren(...[["", "모두"], ...values.map(v => [v, v])].map(([v, t]) => h("option", { value: v }, t)));
    sel.value = values.includes(cur) ? cur : "";
  };
  const draw = () => {
    fillSel(whoSel, [...new Set([...ISSUERS, ...uniq("who")])], filter.who);
    fillSel(catSel, uniq("cat"), filter.cat);
    const found = orders.filter(matches);
    count.textContent = `${found.length} / ${orders.length}건` + (selecting ? ` · ${picked.size}건 선택` : "");
    drawSelBar(found);
    const tab = (label, on, click) => h("button", { type: "button", "aria-pressed": String(on), onclick: () => { click(); draw(); } }, label);
    const todo = orders.filter(o => status(o)[0] !== "end" && needsRead(o)).length;
    tabs.replaceChildren(
      ...[["all", "전체"], ["live", "진행중"], ["soon", "예정"], ["end", "종료"]].map(([v, t]) => tab(t, filter.status === v, () => { filter.status = v; })),
      ...(!canConfirm() ? [] : [tab(`미확인만 (진행·예정 ${todo})`, filter.unread, () => { filter.unread = !filter.unread; })]));
    if (!found.length) {
      list.replaceChildren(h("div", { class: "note" }, orders.length ? "조건에 맞는 지시가 없습니다." : "등록된 지시가 없습니다."));
      return;
    }
    list.replaceChildren(...found.map(o => {
      const [cls, label] = status(o), r = readState(o);
      const rowBtn = h("button", { type: "button", class: "row", onclick: () => { if (selecting) toggle(o.id); else { say(""); showDetail(o.id); } } },
        h("span", { class: "date" }, h("span", {}, o.date.slice(0, 4)), h("b", {}, o.date.slice(5).replace("-", "."))),
        h("span", { class: "body" }, h("strong", {}, o.title),
          h("span", { class: "meta" }, h("span", { class: "pill " + cls }, label), o.audience === "leaders" ? h("span", { class: "cat lead" }, "파트장 이상만") : null, o.cat ? h("span", { class: "cat" }, o.cat) : null, o.who,
            o.equip ? "· " + o.equip : null, o.photoCount ? "· 사진 " + o.photoCount : null,
            !mustRead(o) ? null : r === "ok" ? "· 확인함" : h("span", { class: "todo" }, r === "old" ? "수정됨 · 다시 확인" : "미확인"))));
      if (selecting) {
        const cb = h("input", { type: "checkbox", class: "pick", "aria-label": "선택: " + o.title, onchange: e => toggle(o.id, e.target.checked) });
        cb.checked = picked.has(o.id);
        return h("div", { class: "item" + (cb.checked ? " picked" : "") }, cb, rowBtn);
      }
      const quick = canEdit(o) ? quickClose(o) : null;
      return quick ? h("div", { class: "item" }, rowBtn, quick) : rowBtn;
    }));
  };
  const set = k => e => { filter[k] = e.target.value; draw(); };
  open(
    isStaff() ? h("div", { class: "actions" },
      h("button", { type: "button", class: "primary", onclick: () => showForm(null) }, "새 지시 등록"),
      ...(isAdmin() ? [
        h("button", { type: "button", onclick: () => { selecting = !selecting; picked.clear(); draw(); } }, "선택해서 삭제"),
        h("button", { type: "button", onclick: showMembers }, "사용자 관리"),
        h("button", { type: "button", onclick: showImport }, "자료 가져오기"),
        h("button", { type: "button", onclick: exportCSV }, "엑셀용 저장")] : [])) : null,
    h("div", { class: "tabs" }, h("input", { type: "search", id: "q", placeholder: "검색: 제목, 내용, 설비", "aria-label": "검색", value: filter.q, oninput: set("q") })),
    tabs,
    h("details", { open: (filter.who || filter.cat || filter.from || filter.to) ? "" : null }, h("summary", {}, "기간·지시자·분류로 찾기"),
      h("div", { class: "grid" },
        field("시작일", h("input", { type: "date", id: "from", value: filter.from, onchange: set("from") })),
        field("마지막일", h("input", { type: "date", id: "to", value: filter.to, onchange: set("to") })),
        field("지시자", whoSel),
        field("분류", catSel),
        h("button", { type: "button", onclick: () => { filter = blank(); showList(); } }, "조건 초기화"))),
    count, selBar, list,
    api.demo ? null : h("div", { class: "actions", style: "margin-top:16px" },
      pushButton(),
      h("button", { type: "button", onclick: showPassword }, "비밀번호 변경"),
      action("로그아웃", async () => {
        try { const s = pushOk() ? await currentSub() : null; if (s) await api.removePush(s.endpoint); } catch (e) { console.error(e); }
        await api.logout();
      })),
    !api.demo && pushOk() && isIos && !standalone() ? h("div", { class: "note" }, "아이폰에서 알림을 받으려면 공유 버튼 → `홈 화면에 추가`로 앱을 만든 뒤, 그 아이콘으로 열어서 `알림 켜기`를 눌러 주세요.") : null);
  redrawList = draw;
  draw();
}

function exportCSV() {
  const rows = [["문서번호", "지시일", "지시자", "분류", "대상설비", "제목", "내용", "시작일", "종료일", "상태", "비고"],
    ...orders.map(o => [o.no, o.date, o.who, o.cat, o.equip, o.title, o.body, o.start, o.end, status(o)[1], o.note])];
  const url = URL.createObjectURL(new Blob([toCSV(rows)], { type: "text/csv;charset=utf-8" }));
  const a = h("a", { href: url, download: `운전지시_${today()}.csv` });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

/* 상세 */
async function showDetail(id) {
  const o = orders.find(x => x.id === id);
  if (!o) return showList();
  const [cls, label] = status(o);
  const photoBox = h("div", { class: "photos" }, o.photoCount ? "사진 불러오는 중…" : null);
  const readBox = h("div", {});
  const dl = h("dl", {}, [o.no ? ["문서번호", o.no] : null, ["지시일", o.date], ["지시자", o.who], o.cat ? ["분류", o.cat] : null, ["대상 설비", o.equip || "-"], o.audience === "leaders" ? ["공개 범위", "파트장 이상만 (팀원에게는 안 보여요)"] : null,
    ["적용 기간", `${o.start || o.date} ~ ${o.end || "별도 해제 시까지"}`], o.src ? ["출처", o.src] : null, o.note ? ["비고", o.note] : null]
    .filter(Boolean).map(([k, v]) => [h("dt", {}, k), h("dd", {}, v)]).flat());
  let buttons;
  const confirmButtons = () => {
    const r = readState(o), mine = myReads.get(o.id);
    return r === "ok" ? [h("strong", {}, `${stamp(mine.at)} 확인함`)]
      : [action(r === "old" ? "수정 내용 확인함" : "확인함", async () => { await api.confirm(o); await showDetail(id); say("확인을 기록했습니다."); }, "primary")];
  };
  if (canEdit(o)) {
    let armed = false;
    buttons = [
      h("button", { type: "button", class: "primary", onclick: () => showForm(o) }, "수정"),
      action(o.closed ? "종료 해제" : "종료 처리", async () => { await api.saveOrder({ ...o, closed: !o.closed }, null); await showDetail(id); }),
      ...(isAdmin() ? [action("삭제", async b => {
        if (!armed) { armed = true; b.textContent = "한 번 더 누르면 삭제"; return; }
        await api.deleteOrder(o); showList(); say("삭제했습니다.");
      }, "danger")] : []),
      ...(mustRead(o) ? confirmButtons() : [])];
  } else if (o.archive) {
    buttons = [h("span", { class: "sub" }, "과거 자료예요. 확인하지 않아도 돼요.")];
  } else {
    buttons = mustRead(o) ? confirmButtons() : [];
  }
  const token = open(back(), h("article", { class: "panel" },
    h("div", {}, h("span", { class: "pill " + cls }, label)), h("h2", {}, o.title), dl,
    h("div", { class: "text" }, o.body || "(내용 없음)"), photoBox,
    h("div", { class: "actions" }, buttons)), readBox);
  try {
    const photos = await api.getPhotos(o);
    if (token !== screen) return;
    photoBox.replaceChildren(...photos.filter(p => p.startsWith("data:image/")).map((p, i) => h("figure", {}, h("img", { src: p, alt: "첨부 사진 " + (i + 1), onclick: () => zoom(p) }))));
    if (!canEdit(o) || o.archive) return;
    const [reads, members] = await Promise.all([api.getReads(o.id), api.listMembers()]);
    if (token !== screen) return;
    const done = new Map(reads.filter(r => r.rev >= o.rev).map(r => [r.uid, r]));
    // 확인 대상: 팀원·파트장·관리자 (팀장은 올리는 사람이라 제외, 올린 사람 본인도 제외)
    const targets = members.filter(m => m.active && m.role !== "editor" && m.uid !== o.authorUid
      && (o.audience !== "leaders" || m.role === "part" || m.role === "admin"));
    const confirmed = targets.filter(m => done.has(m.uid));
    readBox.replaceChildren(h("section", { class: "panel" },
      h("h3", {}, `확인 현황: ${targets.length}명 중 ${confirmed.length}명`),
      h("ul", { class: "people" },
        targets.filter(m => !done.has(m.uid)).map(m => h("li", {}, m.name, h("span", { class: "todo" }, "미확인"))),
        confirmed.map(m => h("li", {}, m.name, h("span", { class: "sub" }, stamp(done.get(m.uid).at)))))));
  } catch (e) {
    console.error(e);
    if (token === screen) say("사진이나 확인 현황을 불러오지 못했습니다. 다시 열어 보세요.", true);
  }
}

/* 등록·수정 (관리자) */
async function showForm(old) {
  say("");
  let photos = [], busy = 0, changedPhotos = false;
  const token = open(h("div", {}, "불러오는 중…"));
  if (old && old.photoCount) {
    try { photos = await api.getPhotos(old); }
    catch (e) { showList(); return fail(); }
    if (token !== screen) return;
  }
  const o = old || { date: today(), who: isEditor() ? me.name : "팀장", equip: "", title: "", body: "", start: "", end: "" };
  const input = (id, type, value) => h("input", { id, type, value });
  const listInput = (id, value, list) => h("input", { id, type: "text", value, list });
  const f = { date: input("f-date", "date", o.date), who: listInput("f-who", o.who, "dl-who"),
    title: input("f-title", "text", o.title), body: h("textarea", { id: "f-body", value: o.body }),
    note: h("textarea", { id: "f-note", value: o.note || "", style: "min-height:70px" }),
    start: input("f-start", "date", o.start), end: input("f-end", "date", o.end) };
  // 대상 설비: 목록에서 고르거나 '직접입력'
  const equipSel = h("select", { id: "f-equip-sel" }, [["", "선택 안 함"], ...EQUIPS.map(e => [e, e]), ["__custom", "직접입력"]].map(([v, t]) => h("option", { value: v }, t)));
  const customEquip = !!o.equip && !EQUIPS.includes(o.equip);
  const equipTxt = h("input", { id: "f-equip", type: "text", placeholder: "설비 이름을 직접 입력", value: customEquip ? o.equip : "" });
  equipSel.value = customEquip ? "__custom" : (o.equip || "");
  const syncEquip = () => { equipTxt.hidden = equipSel.value !== "__custom"; };
  equipSel.addEventListener("change", () => { syncEquip(); if (!equipTxt.hidden) equipTxt.focus(); });
  syncEquip();
  const getEquip = () => (equipSel.value === "__custom" ? equipTxt.value.trim() : equipSel.value);
  // 공개 범위: 전체(팀원 포함) / 파트장 이상만
  const audSel = select("f-aud", [["all", "전체 (팀원 포함)"], ["leaders", "파트장 이상만"]], o.audience || "all");
  const datalist = (id, values) => h("datalist", { id }, values.map(v => h("option", { value: v })));
  const archiveBox = h("input", { type: "checkbox", id: "f-archive", style: "width:auto;margin-right:8px" });
  archiveBox.checked = !!o.archive;
  const preview = h("div", { class: "photos" }), err = h("div", { class: "msg err", role: "alert" });
  const drawPhotos = () => preview.replaceChildren(...photos.map((p, i) => h("figure", {}, h("img", { src: p, alt: "첨부 사진 " + (i + 1), onclick: () => zoom(p) }),
    h("button", { type: "button", class: "danger", onclick: () => { photos.splice(i, 1); changedPhotos = true; drawPhotos(); } }, "사진 빼기"))));
  // 사진 넣기: 찍기 / 앨범·파일 / 복사한 화면 붙여넣기(Ctrl+V)
  const addFiles = async list => {
    const files = [...list].filter(x => x.type && x.type.startsWith("image/"));
    if (!files.length) return;
    err.textContent = ""; busy++;
    for (const file of files) {
      if (photos.length >= MAX_PHOTOS) { err.textContent = `사진은 ${MAX_PHOTOS}장까지 넣을 수 있습니다.`; break; }
      try { photos.push(await shrink(file)); changedPhotos = true; drawPhotos(); }
      catch (e) { err.textContent = "사진을 읽지 못했습니다. JPG나 PNG 사진을 선택하세요."; }
    }
    busy--;
  };
  const fileInput = (id, camera) => h("input", { type: "file", id, accept: "image/*", hidden: "", ...(camera ? { capture: "environment" } : { multiple: "" }),
    onchange: e => { const list = [...e.target.files]; e.target.value = ""; addFiles(list); } });
  const camIn = fileInput("f-cam", true), pick = fileInput("f-photo", false);
  const reconfirm = h("input", { type: "checkbox", id: "f-reconfirm", style: "width:auto;margin-right:8px" });
  reconfirm.checked = true;
  const notifyBox = h("input", { type: "checkbox", id: "f-notify", style: "width:auto;margin-right:8px" });
  notifyBox.checked = true;
  const submit = h("button", { type: "submit", class: "primary" }, "저장");
  open(h("form", { class: "panel", novalidate: "", onpaste: e => {
    const imgs = [...(e.clipboardData ? e.clipboardData.files : [])].filter(x => x.type && x.type.startsWith("image/"));
    if (imgs.length) { e.preventDefault(); addFiles(imgs); }
  }, onsubmit: async e => {
    e.preventDefault(); err.textContent = "";
    const v = Object.fromEntries(Object.entries(f).map(([k, el]) => [k, el.value.trim()]));
    v.equip = getEquip();
    if (!v.title) return void (err.textContent = "제목을 입력하세요.");
    if (!v.date) return void (err.textContent = "지시일을 선택하세요.");
    if (v.end && v.end < (v.start || v.date)) return void (err.textContent = "종료일이 시작일보다 빠릅니다.");
    if (busy) return void (err.textContent = "사진을 처리하는 중입니다. 잠시 후 저장하세요.");
    const next = { id: uid(), closed: false, rev: 1, photoCount: 0, authorUid: me.uid, ...(old || {}), ...v, audience: audSel.value === "leaders" ? "leaders" : "all", archive: isAdmin() ? archiveBox.checked : false };
    if (old && reconfirm.checked) next.rev = old.rev + 1;
    submit.disabled = true;
    try {
      await api.saveOrder(next, changedPhotos ? photos : null);
      const i = orders.findIndex(x => x.id === next.id);
      const saved = { ...next, photoCount: changedPhotos ? photos.length : next.photoCount };
      if (i >= 0) orders[i] = saved; else orders.push(saved);
      sortOrders(); showDetail(next.id); say("저장했습니다.");
      if (!old && notifyBox.checked && !next.archive && pushConfig.pushWorkerUrl) {
        say("저장했습니다. 팀원에게 알림을 보내는 중…");
        api.notifyNewOrder(pushConfig.pushWorkerUrl, next.audience)
          .then(r => say(`저장했습니다. 알림을 ${r.ok}명에게 보냈어요.`))
          .catch(() => say("지시는 저장했지만 알림은 보내지 못했어요.", true));
      }
    } catch (ex) { console.error(ex); err.textContent = "저장하지 못했습니다. 인터넷 연결을 확인하세요."; submit.disabled = false; }
  } },
    h("h2", {}, old ? "지시 수정" : "새 지시 등록"),
    field("제목 (필수)", f.title),
    h("div", { class: "grid" }, field("지시일", f.date), field("지시자", f.who), field("대상 설비", h("div", { class: "equip" }, equipSel, equipTxt)), field("공개 범위", audSel), field("적용 시작일", f.start), field("종료일 (없으면 비움)", f.end)),
    datalist("dl-who", [...new Set([...ISSUERS, ...uniq("who")])]),
    field("지시 내용", f.body), field("비고", f.note),
    h("section", { class: "photosec" }, h("h3", {}, "사진·캡처 첨부"),
      h("div", { class: "sub" }, `메일이나 문서는 찍거나 캡처해서 넣으세요. PC에서는 캡처한 화면을 복사한 뒤 이 화면에서 붙여넣기(Ctrl+V)도 돼요. 최대 ${MAX_PHOTOS}장.`),
      h("div", { class: "actions" }, h("button", { type: "button", onclick: () => camIn.click() }, "사진 찍기"),
        h("button", { type: "button", onclick: () => pick.click() }, "앨범·파일에서 고르기")), camIn, pick, preview),
    isAdmin() ? h("label", {}, archiveBox, "과거 자료로 두기 (팀원이 확인하지 않아도 됨)") : null,
    old ? h("label", {}, reconfirm, "팀원이 다시 확인하도록 하기") : (pushConfig.pushWorkerUrl ? h("label", {}, notifyBox, "저장하면 팀원에게 알림 보내기") : null), err,
    h("div", { class: "actions" }, submit, h("button", { type: "button", onclick: () => old ? showDetail(old.id) : showList() }, "취소"))));
  drawPhotos();
}

/* 자료 가져오기 (관리자): 정리해 둔 .json 파일을 한꺼번에 등록 */
const isDate = v => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
function cleanImport(o) {
  const s = (v, max = 20000) => (typeof v === "string" ? v.slice(0, max) : "");
  if (!o || typeof o.id !== "string" || !/^[A-Za-z0-9_-]{1,80}$/.test(o.id) || !s(o.title) || !isDate(o.date)) return null;
  return { id: o.id, no: s(o.no, 80), date: o.date, who: s(o.who, 80), equip: s(o.equip, 120), title: s(o.title, 300), body: s(o.body),
    start: isDate(o.start) ? o.start : "", end: isDate(o.end) ? o.end : "", closed: o.closed === true, rev: 1, photoCount: 0,
    cat: s(o.cat, 80), note: s(o.note, 2000), src: s(o.src, 80), audience: "all", archive: o.archive === true };
}

function showImport() {
  say("");
  let pending = [];
  const result = h("div", {}), file = h("input", { type: "file", id: "imp-file", accept: ".json,application/json" });
  const progress = h("div", { class: "sub", role: "status" });
  const go = action("등록하기", async b => {
    const total = pending.length;
    for (let i = 0; i < total; i += 25) {
      const part = pending.slice(i, i + 25);
      await api.importOrders(part);
      progress.textContent = `${Math.min(i + 25, total)} / ${total}건 등록함`;
    }
    pending.forEach(o => { if (!orders.some(x => x.id === o.id)) orders.push(o); });
    sortOrders(); showList(); say(`${total}건을 등록했습니다.`);
  }, "primary");
  go.hidden = true;
  file.addEventListener("change", async () => {
    result.replaceChildren(); progress.textContent = ""; go.hidden = true; pending = [];
    const f = file.files[0]; if (!f) return;
    let data;
    try { data = JSON.parse(await f.text()); if (data.app !== "oporder-import" || !Array.isArray(data.orders)) throw new Error("format"); }
    catch (e) { result.replaceChildren(h("div", { class: "msg err" }, "이 앱용 가져오기 파일(.json)이 아닙니다.")); return; }
    const have = new Set(orders.map(o => o.id));
    const all = data.orders.map(cleanImport).filter(Boolean);
    pending = all.filter(o => !have.has(o.id));
    const cnt = {}; pending.forEach(o => { const t = status(o)[1]; cnt[t] = (cnt[t] || 0) + 1; });
    result.replaceChildren(h("div", { class: "panel" }, h("h3", {}, `${all.length}건을 읽었어요`),
      h("dl", {}, [["새로 등록", `${pending.length}건 (${Object.entries(cnt).map(([k, v]) => `${k} ${v}`).join(", ") || "없음"})`],
        ["이미 있어서 건너뜀", `${all.length - pending.length}건`], ["읽지 못함", `${data.orders.length - all.length}건`]]
        .map(([k, v]) => [h("dt", {}, k), h("dd", {}, v)]).flat()),
      h("div", { class: "sub" }, "예: " + pending.slice(0, 3).map(o => o.title).join(" / "))));
    go.hidden = pending.length === 0;
  });
  open(back(), h("div", { class: "panel" }, h("h2", {}, "자료 가져오기"),
    h("div", { class: "sub" }, "정리해 둔 가져오기 파일(.json)을 고르면 건수를 먼저 보여 드려요. 이미 등록된 건은 덮어쓰지 않고 건너뛰어요."),
    field("가져오기 파일", file), result, progress, h("div", { class: "actions" }, go)));
}

/* 사용자 관리 (관리자) */
async function showMembers() {
  say("");
  const list = h("ul", { class: "people" }, h("li", {}, "불러오는 중…"));
  const name = h("input", { id: "m-name" });
  const id = h("input", { id: "m-id", autocapitalize: "none", autocomplete: "off" });
  const pw = h("input", { id: "m-pw", autocomplete: "off" });
  const roleSel = select("m-role", [["viewer", "팀원 (보기·확인만)"], ["part", "파트장 (팀원과 같은 권한)"], ["editor", "팀장 (새 지시 등록 가능)"]], "viewer");
  const add = h("button", { type: "submit", class: "primary" }, "사용자 추가");
  const form = h("form", { class: "panel", novalidate: "", onsubmit: async e => {
    e.preventDefault();
    const n = name.value.trim(), i = id.value.trim().toLowerCase();
    if (!n) return say("이름을 입력하세요.", true);
    if (!ID_OK(i)) return say("아이디는 영문 소문자와 숫자 3~30자, 또는 이메일 주소로 입력하세요.", true);
    if (pw.value.length < 8) return say("비밀번호는 8자 이상으로 입력하세요.", true);
    add.disabled = true;
    try { await api.addMember(i, pw.value, n, roleSel.value); name.value = id.value = pw.value = ""; say(`${n} 사용자를 추가했습니다.`); await load(); }
    catch (ex) {
      console.error(ex);
      say(ex.code === "auth/email-already-in-use" ? "이미 사용 중인 아이디입니다." : "추가하지 못했습니다. 인터넷 연결과 설정을 확인하세요.", true);
    }
    add.disabled = false;
  } }, h("h3", {}, "새 사용자"), field("이름", name), field("아이디", id), field("처음 비밀번호 (8자 이상)", pw), field("권한", roleSel), add);
  // 여러 명 한꺼번에 추가: 사번 목록을 붙여넣고, 처음 비밀번호는 모두 같은 값으로 만듭니다.
  const bulkText = h("textarea", { id: "bulk-text", style: "min-height:140px", placeholder: "한 줄에 한 명씩\nS1086 홍길동\nS1087 김철수 파트장\nS1088 이영희 팀장\n(엑셀의 사번·이름·직책 칸을 복사해 붙여넣어도 돼요)" });
  const bulkPw = h("input", { id: "bulk-pw", autocomplete: "off" });
  const bulkInfo = h("div", { class: "sub", role: "status" });
  let bulkRows = [];
  const parseBulk = () => {
    const rows = [], errs = [], seen = new Set();
    bulkText.value.split(/\r?\n/).forEach((raw, n) => {
      const line = raw.trim(); if (!line) return;
      let t = /[\t,]/.test(line) ? line.split(/[\t,]+/).map(s => s.trim()).filter(Boolean) : line.split(/\s+/);
      const last = t[t.length - 1];
      let role = "viewer";
      if (t.length >= 3 && ROLE_WORDS[last]) { role = ROLE_WORDS[last]; t = t.slice(0, -1); }
      const id = (t[0] || "").toLowerCase(), nm = t.slice(1).join(" ").trim();
      if (!ID_OK(id)) errs.push(`${n + 1}번째 줄: 아이디(사번)를 확인하세요`);
      else if (!nm) errs.push(`${n + 1}번째 줄: 이름이 없어요`);
      else if (seen.has(id)) errs.push(`${n + 1}번째 줄: ${id} 가 두 번 들어 있어요`);
      else { seen.add(id); rows.push({ id, name: nm, role }); }
    });
    return { rows, errs };
  };
  const bulkBtn = action("한꺼번에 추가", async b => {
    const { rows, errs } = parseBulk();
    if (errs.length) { bulkInfo.textContent = errs.slice(0, 5).join(" / "); return; }
    if (!rows.length) { bulkInfo.textContent = "추가할 사람이 없어요. 사번과 이름을 한 줄씩 넣어 주세요."; return; }
    if (bulkPw.value.length < 8) { bulkInfo.textContent = "처음 비밀번호는 8자 이상으로 입력하세요."; return; }
    const key = rows.map(r => r.id + ":" + r.role + ":" + r.name).join("|") + "|" + bulkPw.value.length;
    if (b.dataset.armed !== key) {
      b.dataset.armed = key;
      const cnt = rows.reduce((o, r) => (o[roleName(r.role)] = (o[roleName(r.role)] || 0) + 1, o), {});
      bulkInfo.textContent = `${rows.length}명 (${Object.entries(cnt).map(([k, v]) => `${k} ${v}`).join(", ")}). 맞으면 버튼을 한 번 더 누르세요.`;
      b.textContent = `${rows.length}명 추가하기`; return;
    }
    const done = [], failed = [];
    for (const r of rows) {
      try { await api.addMember(r.id, bulkPw.value, r.name, r.role); done.push(r.id); }
      catch (ex) { console.error(ex); failed.push(`${r.id}(${ex.code === "auth/email-already-in-use" ? "이미 있음" : "실패"})`); }
      bulkInfo.textContent = `${done.length + failed.length} / ${rows.length}명 처리 중…`;
    }
    b.dataset.armed = ""; b.textContent = "한꺼번에 추가";
    bulkInfo.textContent = `${done.length}명을 추가했어요.` + (failed.length ? ` 못 한 사람: ${failed.join(", ")}` : "");
    if (!failed.length) { bulkText.value = ""; bulkPw.value = ""; }
    await load();
  }, "primary");
  const bulk = h("details", { class: "panel" }, h("summary", {}, "여러 명 한꺼번에 추가 (사번 목록)"),
    h("div", { class: "sub" }, "아이디는 사번, 권한은 줄 끝에 `파트장` 또는 `팀장`을 적으면 되고 안 적으면 팀원이에요. 처음 비밀번호는 모두 같은 값으로 만들어져요."),
    field("사번 · 이름 · (직책) 목록", bulkText), field("처음 비밀번호 (8자 이상, 모두 같은 값)", bulkPw), bulkInfo, h("div", { class: "actions" }, bulkBtn));
  const token = open(back(), form, bulk, h("section", { class: "panel" }, h("h3", {}, "팀원 목록"), list));
  const roleDropdown = m => {
    const sel = h("select", { class: "rolesel", "aria-label": m.name + " 권한", onchange: async e => {
      try { await api.setMemberRole(m.uid, e.target.value); say(`${m.name}: ${roleName(e.target.value)}(으)로 바꿨어요.`); await load(); }
      catch (ex) { console.error(ex); fail(); await load(); }
    } }, [["viewer", "팀원"], ["part", "파트장"], ["editor", "팀장(등록 가능)"]].map(([v, t]) => h("option", { value: v }, t)));
    sel.value = ["viewer", "part", "editor"].includes(m.role) ? m.role : "viewer";
    return sel;
  };
  async function load() {
    const members = await api.listMembers();
    if (token !== screen) return;
    members.sort((a, b) => a.name.localeCompare(b.name, "ko"));
    list.replaceChildren(...members.map(m => h("li", { class: "member" },
      h("span", {}, `${m.name} (${m.id || "-"})`, h("br"), h("span", { class: "sub" }, roleName(m.role) + (m.active ? "" : " · 사용 중지"))),
      m.role === "admin" ? h("span", { class: "sub" }, "관리자")
        : h("span", { class: "actions" },
          roleDropdown(m),
          action(m.active ? "사용 중지" : "다시 사용", async () => { await api.setMemberActive(m.uid, !m.active); await load(); }, m.active ? "danger" : "")))));
  }
  load().catch(fail);
}

function showPassword() {
  say("");
  const a = h("input", { id: "p-old", type: "password", autocomplete: "current-password" });
  const b = h("input", { id: "p-new", type: "password", autocomplete: "new-password" });
  const btn = h("button", { type: "submit", class: "primary" }, "변경");
  open(back(), h("form", { class: "panel", onsubmit: async e => {
    e.preventDefault();
    if (b.value.length < 8) return say("새 비밀번호는 8자 이상으로 입력하세요.", true);
    btn.disabled = true;
    try { await api.changePassword(a.value, b.value); showList(); say("비밀번호를 변경했습니다."); }
    catch (ex) { say("변경하지 못했습니다. 현재 비밀번호를 확인하세요.", true); btn.disabled = false; }
  } }, field("현재 비밀번호", a), field("새 비밀번호", b), btn));
}

/* 시작 */
const sortOrders = () => orders.sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));

function onUser(user, problem) {
  stops.forEach(s => s()); stops = [];
  me = user; orders = []; myReads = new Map(); filter = blank();
  whoEl.textContent = user ? user.name : "";
  if (!user) { showLogin(); if (problem) say(problem, true); return; }
  say("");
  showList();
  syncPush();
  const lost = e => { console.error(e); say("자료를 불러오지 못했습니다. 인터넷 연결과 권한을 확인하세요.", true); };
  stops.push(api.watchOrders(list => {
    orders = list; sortOrders(); if (redrawList) redrawList();
    // 공개 범위 표시가 없는 예전 자료에는 관리자가 로그인할 때 '전체'를 한 번 달아 줍니다.
    const missing = orders.filter(o => !o.audience);
    if (isAdmin() && missing.length && !filling) {
      filling = true;
      const n = missing.length;
      api.fillAudience(missing).then(() => say(`예전 자료 ${n}건에 공개 범위(전체)를 채웠어요.`)).catch(e => { console.error(e); say("예전 자료의 공개 범위를 채우지 못했어요. 다시 로그인해 주세요.", true); }).finally(() => { filling = false; });
    }
  }, lost));
  stops.push(api.watchMyReads(list => { myReads = new Map(list.map(r => [r.orderId, r])); if (redrawList) redrawList(); }, lost));
}

async function main() {
  if (firebaseConfig.apiKey) {
    api = (await import("./backend-firebase.js")).createFirebase(firebaseConfig);
  } else {
    api = (await import("./backend-demo.js")).createDemo();
    const bar = h("div", { class: "note" }, "예시 모드: 가짜 자료이며 새로고침하면 처음으로 돌아갑니다. ",
      h("button", { type: "button", onclick: () => api.switchRole() }, "관리자 / 팀원 화면 바꾸기"));
    view.before(bar);
  }
  api.start(onUser);
}
main().catch(e => { console.error(e); view.textContent = "앱을 시작하지 못했습니다. 인터넷 연결과 config.js 설정을 확인하세요."; });

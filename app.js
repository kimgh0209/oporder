import { firebaseConfig } from "./config.js";
import { h, today, uid, stamp, status, shrink, toCSV } from "./util.js";

const view = document.getElementById("view"), msgEl = document.getElementById("msg"), whoEl = document.getElementById("who");
const ISSUERS = ["소장", "팀장", "기타"];
const MAX_PHOTOS = 5;
const blank = () => ({ q: "", status: "all", who: "", from: "", to: "", unread: false });
let api, me, orders = [], myReads = new Map(), filter = blank(), stops = [];
let screen = 0;          // 화면이 바뀌면 늦게 도착한 결과를 버립니다.
let redrawList = null;

const say = (t, err) => { msgEl.textContent = t || ""; msgEl.className = "msg" + (err ? " err" : ""); };
const isAdmin = () => me && me.role === "admin";
const field = (label, el) => h("label", {}, label, el);
const select = (id, opts, value, onchange) => h("select", { id, value, onchange }, opts.map(([v, t]) => h("option", { value: v }, t)));
const readState = o => { const r = myReads.get(o.id); return !r ? "none" : r.rev < o.rev ? "old" : "ok"; };
const fail = () => say("처리하지 못했습니다. 인터넷 연결을 확인하고 다시 시도하세요.", true);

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
  if (filter.unread && readState(o) === "ok") return false;
  if (filter.who && o.who !== filter.who) return false;
  if (filter.from && o.date < filter.from) return false;
  if (filter.to && o.date > filter.to) return false;
  const hay = [o.no, o.title, o.body, o.equip, o.who, o.date].join(" ").toLowerCase();
  return filter.q.toLowerCase().split(/\s+/).every(w => hay.includes(w));
}

function showList() {
  const list = h("div", { class: "list" }), tabs = h("div", { class: "tabs" }), count = h("div", { class: "sub" });
  const draw = () => {
    const found = orders.filter(matches);
    count.textContent = `${found.length} / ${orders.length}건`;
    const tab = (label, on, click) => h("button", { type: "button", "aria-pressed": String(on), onclick: () => { click(); draw(); } }, label);
    const todo = orders.filter(o => status(o)[0] !== "end" && readState(o) !== "ok").length;
    tabs.replaceChildren(
      ...[["all", "전체"], ["live", "진행중"], ["soon", "예정"], ["end", "종료"]].map(([v, t]) => tab(t, filter.status === v, () => { filter.status = v; })),
      ...(isAdmin() ? [] : [tab(`미확인만 (진행·예정 ${todo})`, filter.unread, () => { filter.unread = !filter.unread; })]));
    if (!found.length) {
      list.replaceChildren(h("div", { class: "note" }, orders.length ? "조건에 맞는 지시가 없습니다." : "등록된 지시가 없습니다."));
      return;
    }
    list.replaceChildren(...found.map(o => {
      const [cls, label] = status(o), r = readState(o);
      return h("button", { type: "button", class: "row", onclick: () => { say(""); showDetail(o.id); } },
        h("span", { class: "date" }, h("span", {}, o.date.slice(0, 4)), h("b", {}, o.date.slice(5).replace("-", "."))),
        h("span", { class: "body" }, h("strong", {}, o.title),
          h("span", { class: "meta" }, h("span", { class: "pill " + cls }, label), o.who,
            o.equip ? "· " + o.equip : null, o.photoCount ? "· 사진 " + o.photoCount : null,
            isAdmin() ? null : r === "ok" ? "· 확인함" : h("span", { class: "todo" }, r === "old" ? "수정됨 · 다시 확인" : "미확인"))));
    }));
  };
  const set = k => e => { filter[k] = e.target.value; draw(); };
  open(
    isAdmin() ? h("div", { class: "actions" },
      h("button", { type: "button", class: "primary", onclick: () => showForm(null) }, "새 지시 등록"),
      h("button", { type: "button", onclick: showMembers }, "사용자 관리"),
      h("button", { type: "button", onclick: exportCSV }, "엑셀용 저장")) : null,
    h("div", { class: "tabs" }, h("input", { type: "search", id: "q", placeholder: "검색: 제목, 내용, 설비, 번호", "aria-label": "검색", value: filter.q, oninput: set("q") })),
    tabs,
    h("details", { open: (filter.who || filter.from || filter.to) ? "" : null }, h("summary", {}, "기간·지시자로 찾기"),
      h("div", { class: "grid" },
        field("시작일", h("input", { type: "date", id: "from", value: filter.from, onchange: set("from") })),
        field("마지막일", h("input", { type: "date", id: "to", value: filter.to, onchange: set("to") })),
        field("지시자", select("who", [["", "모두"], ...ISSUERS.map(i => [i, i])], filter.who, set("who"))),
        h("button", { type: "button", onclick: () => { filter = blank(); showList(); } }, "조건 초기화"))),
    count, list,
    api.demo ? null : h("div", { class: "actions", style: "margin-top:16px" },
      h("button", { type: "button", onclick: showPassword }, "비밀번호 변경"),
      action("로그아웃", () => api.logout())));
  redrawList = draw;
  draw();
}

function exportCSV() {
  const rows = [["문서번호", "지시일", "지시자", "대상설비", "제목", "내용", "시작일", "종료일", "상태"],
    ...orders.map(o => [o.no, o.date, o.who, o.equip, o.title, o.body, o.start, o.end, status(o)[1]])];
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
  const dl = h("dl", {}, [["문서번호", o.no || "-"], ["지시일", o.date], ["지시자", o.who], ["대상 설비", o.equip || "-"],
    ["적용 기간", `${o.start || o.date} ~ ${o.end || "별도 해제 시까지"}`]].map(([k, v]) => [h("dt", {}, k), h("dd", {}, v)]).flat());
  let buttons;
  if (isAdmin()) {
    let armed = false;
    buttons = [
      h("button", { type: "button", class: "primary", onclick: () => showForm(o) }, "수정"),
      action(o.closed ? "종료 해제" : "종료 처리", async () => { await api.saveOrder({ ...o, closed: !o.closed }, null); await showDetail(id); }),
      action("삭제", async b => {
        if (!armed) { armed = true; b.textContent = "한 번 더 누르면 삭제"; return; }
        await api.deleteOrder(o); showList(); say("삭제했습니다.");
      }, "danger")];
  } else {
    const r = readState(o), mine = myReads.get(o.id);
    buttons = r === "ok" ? [h("strong", {}, `${stamp(mine.at)} 확인함`)]
      : [action(r === "old" ? "수정 내용 확인함" : "확인함", async () => { await api.confirm(o); await showDetail(id); say("확인을 기록했습니다."); }, "primary")];
  }
  const token = open(back(), h("article", { class: "panel" },
    h("div", {}, h("span", { class: "pill " + cls }, label)), h("h2", {}, o.title), dl,
    h("div", { class: "text" }, o.body || "(내용 없음)"), photoBox,
    h("div", { class: "actions" }, buttons)), readBox);
  try {
    const photos = await api.getPhotos(o);
    if (token !== screen) return;
    photoBox.replaceChildren(...photos.filter(p => p.startsWith("data:image/")).map((p, i) => h("figure", {}, h("img", { src: p, alt: "첨부 사진 " + (i + 1) }))));
    if (!isAdmin()) return;
    const [reads, members] = await Promise.all([api.getReads(o.id), api.listMembers()]);
    if (token !== screen) return;
    const done = new Map(reads.filter(r => r.rev >= o.rev).map(r => [r.uid, r]));
    const targets = members.filter(m => m.active && m.role !== "admin");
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
  const o = old || { no: "", date: today(), who: "팀장", equip: "", title: "", body: "", start: "", end: "" };
  const input = (id, type, value) => h("input", { id, type, value });
  const f = { no: input("f-no", "text", o.no), date: input("f-date", "date", o.date), who: select("f-who", ISSUERS.map(i => [i, i]), o.who),
    equip: input("f-equip", "text", o.equip), title: input("f-title", "text", o.title), body: h("textarea", { id: "f-body", value: o.body }),
    start: input("f-start", "date", o.start), end: input("f-end", "date", o.end) };
  const preview = h("div", { class: "photos" }), err = h("div", { class: "msg err", role: "alert" });
  const drawPhotos = () => preview.replaceChildren(...photos.map((p, i) => h("figure", {}, h("img", { src: p, alt: "첨부 사진 " + (i + 1) }),
    h("button", { type: "button", class: "danger", onclick: () => { photos.splice(i, 1); changedPhotos = true; drawPhotos(); } }, "사진 빼기"))));
  const pick = h("input", { type: "file", id: "f-photo", accept: "image/*", multiple: "", onchange: async () => {
    const files = [...pick.files]; pick.value = ""; err.textContent = ""; busy++;
    for (const file of files) {
      if (photos.length >= MAX_PHOTOS) { err.textContent = `사진은 ${MAX_PHOTOS}장까지 넣을 수 있습니다.`; break; }
      try { photos.push(await shrink(file)); changedPhotos = true; drawPhotos(); }
      catch (e) { err.textContent = "사진을 읽지 못했습니다. JPG나 PNG 사진을 선택하세요."; }
    }
    busy--;
  } });
  const reconfirm = h("input", { type: "checkbox", id: "f-reconfirm", style: "width:auto;margin-right:8px" });
  reconfirm.checked = true;
  const submit = h("button", { type: "submit", class: "primary" }, "저장");
  open(h("form", { class: "panel", novalidate: "", onsubmit: async e => {
    e.preventDefault(); err.textContent = "";
    const v = Object.fromEntries(Object.entries(f).map(([k, el]) => [k, el.value.trim()]));
    if (!v.title) return void (err.textContent = "제목을 입력하세요.");
    if (!v.date) return void (err.textContent = "지시일을 선택하세요.");
    if (v.end && v.end < (v.start || v.date)) return void (err.textContent = "종료일이 시작일보다 빠릅니다.");
    if (busy) return void (err.textContent = "사진을 처리하는 중입니다. 잠시 후 저장하세요.");
    const next = { id: uid(), closed: false, rev: 1, photoCount: 0, ...(old || {}), ...v };
    if (old && reconfirm.checked) next.rev = old.rev + 1;
    submit.disabled = true;
    try {
      await api.saveOrder(next, changedPhotos ? photos : null);
      const i = orders.findIndex(x => x.id === next.id);
      const saved = { ...next, photoCount: changedPhotos ? photos.length : next.photoCount };
      if (i >= 0) orders[i] = saved; else orders.push(saved);
      sortOrders(); showDetail(next.id); say("저장했습니다.");
    } catch (ex) { console.error(ex); err.textContent = "저장하지 못했습니다. 인터넷 연결을 확인하세요."; submit.disabled = false; }
  } },
    h("h2", {}, old ? "지시 수정" : "새 지시 등록"),
    field("제목 (필수)", f.title),
    h("div", { class: "grid" }, field("지시일", f.date), field("지시자", f.who), field("문서번호", f.no), field("대상 설비", f.equip), field("적용 시작일", f.start), field("종료일 (없으면 비움)", f.end)),
    field("지시 내용", f.body), field(`문서 사진 (최대 ${MAX_PHOTOS}장)`, pick), preview,
    old ? h("label", {}, reconfirm, "팀원이 다시 확인하도록 하기") : null, err,
    h("div", { class: "actions" }, submit, h("button", { type: "button", onclick: () => old ? showDetail(old.id) : showList() }, "취소"))));
  drawPhotos();
}

/* 사용자 관리 (관리자) */
async function showMembers() {
  say("");
  const list = h("ul", { class: "people" }, h("li", {}, "불러오는 중…"));
  const name = h("input", { id: "m-name" });
  const id = h("input", { id: "m-id", autocapitalize: "none", autocomplete: "off" });
  const pw = h("input", { id: "m-pw", autocomplete: "off" });
  const add = h("button", { type: "submit", class: "primary" }, "사용자 추가");
  const form = h("form", { class: "panel", novalidate: "", onsubmit: async e => {
    e.preventDefault();
    const n = name.value.trim(), i = id.value.trim().toLowerCase();
    if (!n) return say("이름을 입력하세요.", true);
    if (!/^[a-z0-9._-]{3,30}$/.test(i)) return say("아이디는 영문 소문자와 숫자 3~30자로 입력하세요.", true);
    if (pw.value.length < 8) return say("비밀번호는 8자 이상으로 입력하세요.", true);
    add.disabled = true;
    try { await api.addMember(i, pw.value, n); name.value = id.value = pw.value = ""; say(`${n} 사용자를 추가했습니다.`); await load(); }
    catch (ex) {
      console.error(ex);
      say(ex.code === "auth/email-already-in-use" ? "이미 사용 중인 아이디입니다." : "추가하지 못했습니다. 인터넷 연결과 설정을 확인하세요.", true);
    }
    add.disabled = false;
  } }, h("h3", {}, "새 팀원"), field("이름", name), field("아이디", id), field("처음 비밀번호 (8자 이상)", pw), add);
  const token = open(back(), form, h("section", { class: "panel" }, h("h3", {}, "팀원 목록"), list));
  async function load() {
    const members = await api.listMembers();
    if (token !== screen) return;
    members.sort((a, b) => a.name.localeCompare(b.name, "ko"));
    list.replaceChildren(...members.map(m => h("li", {},
      h("span", {}, `${m.name} (${m.id || "-"})`, m.active ? "" : " · 사용 중지"),
      m.role === "admin" ? h("span", { class: "sub" }, "관리자")
        : action(m.active ? "사용 중지" : "다시 사용", async () => { await api.setMemberActive(m.uid, !m.active); await load(); }, m.active ? "danger" : ""))));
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
  const lost = e => { console.error(e); say("자료를 불러오지 못했습니다. 인터넷 연결과 권한을 확인하세요.", true); };
  stops.push(api.watchOrders(list => { orders = list; sortOrders(); if (redrawList) redrawList(); }, lost));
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

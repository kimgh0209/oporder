// 예시 모드: 자료는 화면이 열려 있는 동안만 유지되고 어디로도 전송되지 않습니다.
import { shift, uid } from "./util.js";

export function createDemo() {
  const members = [
    { uid: "a", id: "admin", name: "관리자(예시)", role: "admin", active: true },
    { uid: "d", id: "park", name: "박팀장(예시)", role: "editor", active: true },
    { uid: "b", id: "kim", name: "김근무(예시)", role: "viewer", active: true },
    { uid: "c", id: "lee", name: "이교대(예시)", role: "viewer", active: true }
  ];
  const ex = (no, off, who, equip, title, body, s, e) => ({
    id: uid(), no, date: shift(off), who, equip, title, body,
    start: shift(s), end: e == null ? "" : shift(e), closed: false, rev: 1, photoCount: 0
  });
  let orders = [
    ex("예시-003", 0, "팀장", "냉각수 펌프 B", "[예시] 냉각수 펌프 B 진동 감시 강화", "1. 매 2시간마다 진동값을 기록한다.\n2. 평소보다 값이 올라가면 즉시 팀장에게 보고한다.", 0, 7),
    ex("예시-002", -1, "소장", "전 설비", "[예시] 동절기 동파 예방 순찰", "야간 근무조는 옥외 배관과 계기 보온 상태를 1회 이상 점검한다.", 2, 90),
    ex("예시-001", -12, "팀장", "공기압축기 A", "[예시] 공기압축기 A 우선 기동 순서 변경", "정비 완료 전까지 B호기를 주 운전기로 한다.", -12, -3)
  ];
  const photos = new Map();
  let reads = [{ orderId: orders[0].id, uid: "c", name: "이교대(예시)", rev: 1, at: new Date() }];
  let me = members[0], onUser, onOrders, onReads;
  const emit = () => {
    onOrders && onOrders(orders.slice());
    onReads && onReads(reads.filter(r => r.uid === me.uid));
  };
  return {
    demo: true,
    start(cb) { onUser = cb; cb(me); },
    switchRole() { me = members[(members.indexOf(me) + 1) % members.length]; onUser(me); },
    watchOrders(cb) { onOrders = cb; cb(orders.slice()); return () => { onOrders = null; }; },
    watchMyReads(cb) { onReads = cb; cb(reads.filter(r => r.uid === me.uid)); return () => { onReads = null; }; },
    async saveOrder(o, newPhotos) {
      const i = orders.findIndex(x => x.id === o.id);
      if (newPhotos) { photos.set(o.id, newPhotos.slice()); o.photoCount = newPhotos.length; }
      if (i >= 0) orders[i] = o; else orders.push(o);
      emit();
    },
    async importOrders(list) {
      list.forEach(o => { if (!orders.some(x => x.id === o.id)) orders.push({ ...o }); });
      emit();
    },
    async deleteOrder(o) {
      orders = orders.filter(x => x.id !== o.id);
      reads = reads.filter(r => r.orderId !== o.id);
      photos.delete(o.id); emit();
    },
    async getPhotos(o) { return (photos.get(o.id) || []).slice(); },
    async confirm(o) {
      reads = reads.filter(r => !(r.orderId === o.id && r.uid === me.uid));
      reads.push({ orderId: o.id, uid: me.uid, name: me.name, rev: o.rev, at: new Date() });
      emit();
    },
    async getReads(orderId) { return reads.filter(r => r.orderId === orderId); },
    async listMembers() { return members.map(m => ({ ...m })); },
    async savePush() {}, async removePush() {}, async notifyNewOrder() { return { total: 2, ok: 2 }; },
    async setMemberRole(id, role) { members.find(m => m.uid === id).role = role; },
    async addMember(id, password, name, role = "viewer") { members.push({ uid: uid(), id, name, role, active: true }); },
    async setMemberActive(id, active) { members.find(m => m.uid === id).active = active; }
  };
}

// 실제 공유 모드: Firebase 로그인 + Firestore 저장
import { initializeApp, deleteApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth, initializeAuth, inMemoryPersistence, onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword,
  signOut, updatePassword, reauthenticateWithCredential, EmailAuthProvider } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getFirestore, collection, doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, query, where, onSnapshot, writeBatch, serverTimestamp }
  from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

// 아이디를 Firebase 가 요구하는 이메일 형태로 바꿉니다. 실제 메일 주소가 아닙니다.
// "@"가 들어 있으면 이메일 주소로 만든 계정으로 보고 그대로 사용합니다.
export const toEmail = id => {
  const v = id.trim().toLowerCase();
  return v.includes("@") ? v : v + "@oporder.example.com";
};

export function createFirebase(config) {
  const app = initializeApp(config);
  const auth = getAuth(app);
  const db = getFirestore(app);
  let me = null;
  const rows = snap => snap.docs.map(d => ({ ...d.data(), id: d.id }));
  const toRead = r => ({ ...r, at: r.at ? r.at.toDate() : new Date() });

  return {
    demo: false,
    start(cb) {
      onAuthStateChanged(auth, async user => {
        me = null;
        if (!user) return cb(null);
        try {
          const s = await getDoc(doc(db, "members", user.uid));
          if (!s.exists() || s.data().active !== true) {
            await signOut(auth);
            return cb(null, "사용 권한이 없는 계정입니다. 관리자에게 문의하세요.");
          }
          me = { ...s.data(), uid: user.uid };
          cb(me);
        } catch (e) {
          await signOut(auth);
          cb(null, "사용자 정보를 읽지 못했습니다. 인터넷 연결과 설정을 확인하세요.");
        }
      });
    },
    // ===== 알림(푸시) 구독 =====
    pushId: async endpoint => me.uid + "_" + [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(endpoint)))].slice(0, 10).map(b => b.toString(16).padStart(2, "0")).join(""),
    async savePush(sub) {
      const j = sub.toJSON(), id = await this.pushId(sub.endpoint);
      await setDoc(doc(db, "push", id), { uid: me.uid, name: me.name, role: me.role, endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, at: serverTimestamp() });
    },
    async removePush(endpoint) { await deleteDoc(doc(db, "push", await this.pushId(endpoint))); },
    // 새 지시를 올린 뒤 팀원에게 알림을 보내 달라고 알림 서버에 요청
    async notifyNewOrder(url, audience = "all") {
      const token = await auth.currentUser.getIdToken();
      const r = await fetch(url, { method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }, body: JSON.stringify({ audience }) });
      if (!r.ok) throw new Error("push " + r.status);
      return r.json();
    },
    login: (id, pw) => signInWithEmailAndPassword(auth, toEmail(id), pw),
    logout: () => signOut(auth),
    async changePassword(oldPw, newPw) {
      await reauthenticateWithCredential(auth.currentUser, EmailAuthProvider.credential(auth.currentUser.email, oldPw));
      await updatePassword(auth.currentUser, newPw);
    },
    // 팀원은 '전체' 공개 지시만 불러옵니다. (파트장·팀장·관리자는 전부) 보안 규칙도 같은 기준으로 막습니다.
    watchOrders: (cb, fail) => onSnapshot(
      ["admin", "editor", "part"].includes(me.role) ? collection(db, "orders") : query(collection(db, "orders"), where("audience", "==", "all")),
      s => cb(rows(s)), fail),
    // 공개 범위 표시가 없는 예전 자료에 '전체'를 한 번 달아 줍니다 (관리자만 가능).
    async fillAudience(list) {
      for (let i = 0; i < list.length; i += 25) {
        const batch = writeBatch(db);
        list.slice(i, i + 25).forEach(o => batch.update(doc(db, "orders", o.id), { audience: "all" }));
        await batch.commit();
      }
    },
    watchMyReads: (cb, fail) => onSnapshot(query(collection(db, "reads"), where("uid", "==", me.uid)),
      s => cb(s.docs.map(d => toRead(d.data()))), fail),
    async saveOrder(order, newPhotos) {
      const { id, ...data } = order;
      const batch = writeBatch(db);
      if (newPhotos) {
        newPhotos.forEach((p, i) => batch.set(doc(db, "orders", id, "photos", String(i)), { data: p }));
        for (let i = newPhotos.length; i < (data.photoCount || 0); i++) batch.delete(doc(db, "orders", id, "photos", String(i)));
        data.photoCount = newPhotos.length;
      }
      batch.set(doc(db, "orders", id), data);
      await batch.commit();
    },
    // 정리해 둔 자료를 25건씩 나눠 한꺼번에 등록합니다. 같은 번호가 있으면 덮어씁니다(화면에서 미리 걸러냄).
    async importOrders(list) {
      const batch = writeBatch(db);
      list.forEach(({ id, ...data }) => batch.set(doc(db, "orders", id), data));
      await batch.commit();
    },
    async deleteOrder(o) {
      const reads = await getDocs(query(collection(db, "reads"), where("orderId", "==", o.id)));
      const batch = writeBatch(db);
      reads.forEach(r => batch.delete(r.ref));
      for (let i = 0; i < (o.photoCount || 0); i++) batch.delete(doc(db, "orders", o.id, "photos", String(i)));
      batch.delete(doc(db, "orders", o.id));
      await batch.commit();
    },
    async getPhotos(o) {
      const out = [];
      for (let i = 0; i < (o.photoCount || 0); i++) {
        const s = await getDoc(doc(db, "orders", o.id, "photos", String(i)));
        if (s.exists()) out.push(s.data().data);
      }
      return out;
    },
    confirm: o => setDoc(doc(db, "reads", o.id + "_" + me.uid),
      { orderId: o.id, uid: me.uid, name: me.name, rev: o.rev, at: serverTimestamp() }),
    async getReads(orderId) {
      const s = await getDocs(query(collection(db, "reads"), where("orderId", "==", orderId)));
      return s.docs.map(d => toRead(d.data()));
    },
    async listMembers() {
      const s = await getDocs(collection(db, "members"));
      return s.docs.map(d => ({ ...d.data(), uid: d.id }));
    },
    setMemberRole: (uid, role) => updateDoc(doc(db, "members", uid), { role }),
    async addMember(id, password, name, role = "viewer") {
      // 관리자 로그인이 유지되도록 별도의 임시 연결에서 계정을 만듭니다.
      const temp = initializeApp(config, "temp-" + Date.now());
      try {
        const tempAuth = initializeAuth(temp, { persistence: inMemoryPersistence });
        const cred = await createUserWithEmailAndPassword(tempAuth, toEmail(id), password);
        await setDoc(doc(db, "members", cred.user.uid), { id: id.trim().toLowerCase(), name, role: role === "editor" ? "editor" : role === "part" ? "part" : "viewer", active: true });
        await signOut(tempAuth);
      } finally { await deleteApp(temp); }
    },
    setMemberActive: (uid, active) => updateDoc(doc(db, "members", uid), { active })
  };
}

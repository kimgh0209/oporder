// Firebase 콘솔 > 프로젝트 설정 > 내 앱(웹)에 나오는 값을 따옴표 안에 붙여 넣으세요.
// 비워 두면 "예시 모드"로 동작합니다.
// 이 값들은 공개되어도 되는 접속 정보입니다. 자료 보호는 firestore.rules 가 담당합니다.
// 비밀번호나 서비스 계정 키는 절대 여기에 넣지 마세요.
export const firebaseConfig = {
  apiKey: "AIzaSyB7rNBYhJ_0YLiG6aj_fVCHgOPOlzFF0Mk",
  authDomain: "oporder-d29d8.firebaseapp.com",
  projectId: "oporder-d29d8",
  appId: "1:56045690838:web:3825af54ca1512a1510e77"
};

// 알림 (푸시) 설정. 둘 다 공개되어도 되는 값입니다. 비공개 키는 Cloudflare 쪽에만 둡니다.
// pushWorkerUrl 을 비워 두면 알림 기능이 꺼집니다.
export const pushConfig = {
  pushWorkerUrl: "https://oporder-push.kimgh870209.workers.dev/notify",
  vapidPublicKey: "BGwQOmCt1tzWTypkUh3LEIqqtLsRAjsT4dxoAxU-_fBGRm30mQMwZHzZoJPVRGTSsfxQW-hGx5w-aQiPzsyVgkQ"
};

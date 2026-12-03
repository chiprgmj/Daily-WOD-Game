// ─────────────────────────────────────────────
// 앱 쪽 진단 기록: 서버 로그만으로는 알 수 없는 일(앱이 기다리다 포기함, 교본으로 대체함 등)을
// 서버 로그에 남겨 원인을 추적할 수 있게 함. 개인정보(이름·이메일·목표 내용)는 보내지 않음.
// ─────────────────────────────────────────────

const TAG_KEY = "wod-client-tag";

/** 기기(브라우저)마다 한 번 만드는 익명 표시. 로그인 계정과 연결되지 않음 */
export function clientTag(): string {
  try {
    let t = localStorage.getItem(TAG_KEY);
    if (!t) {
      t = "d" + Math.random().toString(36).slice(2, 8);
      localStorage.setItem(TAG_KEY, t);
    }
    return t;
  } catch {
    return "d-unknown";
  }
}

/** 요청마다 붙이는 짧은 표시 (서버 로그의 같은 요청을 찾기 위함) */
export function newRequestId(): string {
  return "r" + Math.random().toString(36).slice(2, 8);
}

export type ClientEvent =
  | "pool_ok"            // 풀을 받아 적용함
  | "pool_timeout"       // 앱이 기다리다 포기함
  | "pool_error"         // 서버가 실패를 돌려줌
  | "pool_rate_limited"  // 한도에 걸림
  | "wod_template"       // 오늘의 WOD에 기본 교본 퀘스트가 들어감
  | "wod_swapped";       // 늦게 온 풀로 교본 퀘스트를 교체함

/** 서버 로그에 앱 쪽 사건을 남김 (실패해도 앱 동작에는 영향 없음) */
export function reportClientEvent(event: ClientEvent, info: { reqId?: string; sec?: number; detail?: string; count?: number } = {}): void {
  try {
    const body = JSON.stringify({ event, tag: clientTag(), ...info, detail: info.detail?.slice(0, 200) });
    if (navigator.sendBeacon) {
      navigator.sendBeacon("/api/client-log", new Blob([body], { type: "application/json" }));
    } else {
      fetch("/api/client-log", { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: true }).catch(() => {});
    }
  } catch {
    // 진단 기록 실패는 무시
  }
}

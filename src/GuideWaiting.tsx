// ─────────────────────────────────────────────
// AI가 퀘스트 두루마리를 쓰는 동안(보통 30초~1분) 지루하지 않게 보여 주는 대기 안내
// ─────────────────────────────────────────────
import { useEffect, useState } from "react";

// 시간이 지날수록 바뀌는 세계관 속 한마디
const LINES = [
  "길드 가이드가 깃펜을 깎는 중… ✒️",
  "용사가 따로 찾아다닐 필요 없게, 필요한 재료를 전부 두루마리에 담는 중… 🎒",
  "어제의 수련 기록을 모닥불 옆에서 넘겨 보는 중… 🔥",
  "호티가 잉크병을 엎질렀다. 다시 쓰는 중… 🦉💦",
  "너무 뻔한 퀘스트는 구겨서 버리는 중… (가이드는 깐깐하다) 🗑️",
  "마을 대장장이에게 오늘의 난이도를 물어보는 중… ⚒️",
  "예문 하나, 문제 하나 직접 손으로 쓰는 중이라 조금 걸린다네… 📜",
  "오늘의 운세: 기다린 용사에게 좋은 퀘스트가 온다 🔮",
];
const SLOW_LINE = "평소보다 마력이 더 드는 설계라네. 조금만 더 기다려 주시게… ✨";
const VERY_SLOW_LINE = "가이드가 깊은 고민에 빠졌다… 계속 늦어지면 기본 훈련 교본으로 먼저 시작하겠네. 🧭";

/** 경과 시간(초)을 1초마다 갱신 */
function useElapsed(since: number): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  return Math.max(0, Math.floor((now - since) / 1000));
}

function lineFor(sec: number): string {
  if (sec >= 70) return VERY_SLOW_LINE;
  if (sec >= 45) return SLOW_LINE;
  return LINES[Math.floor(sec / 4) % LINES.length]; // 4초마다 바뀜
}

/** 진행 막대: 처음엔 빠르게, 끝으로 갈수록 천천히 차오름 (100%에는 닿지 않음) */
function progressFor(sec: number): number {
  return Math.round(95 * (1 - Math.exp(-sec / 25)));
}

interface Props {
  since: number;        // 대기 시작 시각 (Date.now())
  goalNames: string[];  // 설계 중인 목표 이름
}

/** 오늘의 WOD를 처음 받을 때: 화면 전체를 덮는 대기 창 */
export function GuideWaitingModal({ since, goalNames }: Props) {
  const sec = useElapsed(since);
  const target = goalNames.length > 0 ? goalNames.map((n) => `「${n}」`).join(", ") : "용사의 목표";
  return (
    <div className="fixed inset-0 z-[100] flex flex-col items-center justify-center p-6 bg-black/85 backdrop-blur-md" onClick={(e) => e.stopPropagation()}>
      <div className="max-w-md w-full bg-[#12151F] border border-[#2E3650] rounded-2xl p-8 text-center shadow-[0_0_50px_rgba(232,180,76,0.15)] flex flex-col items-center">
        <div className="relative mb-5">
          <div className="w-16 h-16 rounded-full border-4 border-[#2E3650] border-t-[#E8B44C] animate-spin" />
          <span className="absolute inset-0 flex items-center justify-center text-2xl">🧙‍♂️</span>
        </div>
        <h3 className="disp text-lg text-[#E8B44C] font-bold mb-2 leading-relaxed">
          길드 가이드가 퀘스트 두루마리를 쓰는 중… 📜
        </h3>
        <p className="text-xs text-[#8B93A7] mb-4 leading-relaxed" style={{ wordBreak: "keep-all" }}>
          {target}에 맞춰 바로 따라 할 수 있는 재료까지 직접 써 넣느라 <b className="text-[#EDEAE0]">30초~1분</b> 정도 걸린다네.
        </p>
        <div className="w-full h-2 rounded-full bg-[#0C0F16] border border-[#2E3650] overflow-hidden mb-3">
          <div className="h-full bg-[#E8B44C] transition-all duration-1000" style={{ width: `${progressFor(sec)}%` }} />
        </div>
        <p key={lineFor(sec)} className="text-sm text-[#EDEAE0] min-h-[2.5rem] leading-relaxed" style={{ wordBreak: "keep-all", animation: "fadeIn 0.4s ease" }}>
          {lineFor(sec)}
        </p>
        <p className="text-[10px] text-[#8B93A7] mono mt-2">⏳ {sec}초 경과</p>
      </div>
    </div>
  );
}

/** 이미 오늘의 WOD가 있을 때 뒤에서 새 목표의 두루마리를 쓰는 동안: 작은 안내 띠 */
export function GuideWaitingBanner({ since, goalNames }: Props) {
  const sec = useElapsed(since);
  const target = goalNames.length > 0 ? goalNames.map((n) => `「${n}」`).join(", ") : "새 목표";
  return (
    <div className="rounded-2xl px-4 py-3 bg-[#12151F] border border-dashed border-[#E8B44C]/60 flex items-center gap-3">
      <div className="w-5 h-5 shrink-0 rounded-full border-2 border-[#2E3650] border-t-[#E8B44C] animate-spin" />
      <div className="min-w-0 flex-1">
        <div className="text-xs font-bold text-[#E8B44C]" style={{ wordBreak: "keep-all" }}>
          {target}의 퀘스트 두루마리를 쓰는 중 · {sec}초
        </div>
        <div key={lineFor(sec)} className="text-[11px] text-[#8B93A7] truncate" style={{ animation: "fadeIn 0.4s ease" }}>
          {lineFor(sec)} 다 쓰면 다음 WOD부터 반영된다네.
        </div>
      </div>
    </div>
  );
}

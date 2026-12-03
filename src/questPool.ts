// ─────────────────────────────────────────────
// 퀘스트 풀: AI는 목표마다 퀘스트 후보(풀)를 가끔 한 번에 만들고,
// 매일의 WOD는 이 파일의 로직이 풀에서 골라 앱 안에서 바로 설계한다.
// → AI 할당량이 바닥나도 오늘의 퀘스트는 항상 나온다.
// ─────────────────────────────────────────────

export type Pattern = "milestone" | "habit";

export interface PoolQuest {
  id: string;
  name: string;
  minutes: number;
  action: string;
  reason: string;
  stage: number; // 마일스톤형: 진행 순서(1부터), 습관형: 0
  material?: string; // 바로 쓰는 재료 (AI가 직접 쓴 표현·대본·문제 등)
  steps?: string[];  // 진행 순서 2~4단계
  doneWhen?: string; // 확인 가능한 완료 기준
}

// 풀 로직이 필요로 하는 목표 필드 (App의 Goal과 구조적으로 호환)
export interface PoolGoal {
  id: string;
  name: string;
  deadline: string | null;
  note: string;
  color: string;
  stars?: number;
  guideRequest?: string;
  type?: "milestone" | "habit" | "auto";
  status?: "active" | "completed" | "failed";
  pool?: PoolQuest[];
  poolKey?: string;        // 풀을 만들 때의 핵심 내용(이름·패턴·요청사항). 크게 바뀌면 새 풀 필요
  poolPattern?: Pattern;   // 'auto' 목표에 대해 AI가 판단한 패턴
  poolCreatedAt?: string;  // YYYY-MM-DD
  poolRejected?: string[]; // 사용자가 삭제하거나 재설계로 버린 풀 항목 id (다시 내보내지 않음)
}

export interface PoolDayQuest {
  id: string;
  goalId: string;
  name: string;
  minutes: number;
  action: string;
  reason: string;
  color: string;
  done: boolean;
  poolId?: string;
  fromTemplate?: boolean; // 기본 훈련 교본으로 만든 퀘스트 (맞춤 풀이 오면 교체 대상)
  material?: string;
  steps?: string[];
  doneWhen?: string;
}

export type DaysMap = Record<string, { quests?: PoolDayQuest[] } | undefined>;

export const ACTION_KEYS = ["battle", "mine", "build", "study", "train", "rest"];

// 풀 보충 기준
export const MILESTONE_REFILL_BELOW = 5;   // 마일스톤: 남은(미완료·안 버린) 단계가 이보다 적으면 보충
export const HABIT_ROTATIONS = 2;          // 습관형: 항목들이 평균 이 횟수만큼 배정되면 보충 (소비 속도에 자동 적응)
export const HABIT_LIVE_MIN = 6;           // 습관형: 버리지 않은 항목이 이보다 적으면 일찍 보충
export const POOL_MAX_AGE_DAYS = 30;       // 안전장치: 거의 안 써도 이 기간이 지나면 새로 받음
// 한 번 호출로 받는 풀 크기는 서버의 poolQuality.ts에서 정함 (습관형 12, 마일스톤형 15)

const clampMin = (m: number) => Math.max(10, Math.min(90, Math.round(Number(m) || 30)));
const uid = (): string => Math.random().toString(36).slice(2, 9);

// ── 이름 유사도 (풀 중복 걸러내기, 목표 수정의 크기 판단에 사용) ──
/**
 * 비교용 정규화: 공백·기호 제거.
 * ignoreNumbers면 숫자도 제거 → 습관형의 "영단어 15개"와 "영단어 20개"를 같은 것으로 봄.
 */
function normText(s: string, ignoreNumbers = false): string {
  const t = String(s || "").toLowerCase().replace(/[\s\p{P}\p{S}]/gu, "");
  return ignoreNumbers ? t.replace(/\d+/g, "") : t;
}
function bigrams(s: string): Set<string> {
  const out = new Set<string>();
  for (let i = 0; i < s.length - 1; i++) out.add(s.slice(i, i + 2));
  if (s.length === 1) out.add(s);
  return out;
}
/** 두 문장의 유사도 (글자 2개 묶음 기준 자카드, 0~1). 둘 다 비어 있으면 1 */
export function similarity(a: string, b: string, ignoreNumbers = false): number {
  const na = normText(a, ignoreNumbers), nb = normText(b, ignoreNumbers);
  if (!na && !nb) return 1;
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  const A = bigrams(na), B = bigrams(nb);
  let inter = 0;
  for (const x of A) if (B.has(x)) inter++;
  return inter / (A.size + B.size - inter);
}

// ── 목표 수정의 크기 판단 ──
// 새 풀이 필요한 "큰 수정": 이름이 다른 목표가 될 만큼 바뀜, 패턴(마일스톤/습관) 변경, 요청사항이 크게 바뀜.
// 기한·메모 변경이나 오탈자 수준의 수정은 바로 AI를 부르지 않고, 다음 보충 때 최신 내용으로 반영됨.
export const MAJOR_EDIT_SIMILARITY = 0.6; // 이보다 덜 비슷하면 큰 수정

/** 편집 거리 기반 유사도 (짧은 이름의 오탈자 판단용, 0~1) */
function editSimilarity(a: string, b: string): number {
  const x = normText(a), y = normText(b);
  if (!x && !y) return 1;
  if (!x || !y) return 0;
  const dp = Array.from({ length: y.length + 1 }, (_, j) => j);
  for (let i = 1; i <= x.length; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= y.length; j++) {
      const tmp = dp[j];
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (x[i - 1] === y[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return 1 - dp[y.length] / Math.max(x.length, y.length);
}

/** 수정 전후가 같은 목표로 볼 만큼 비슷한가 (오탈자·보완은 비슷함으로 판단) */
const sameEnough = (a: string, b: string) =>
  Math.max(similarity(a, b), editSimilarity(a, b)) >= MAJOR_EDIT_SIMILARITY;

interface PoolBasis { name: string; pattern: string; request: string }

function basisOf(g: PoolGoal): PoolBasis {
  return { name: g.name, pattern: patternOf(g), request: g.guideRequest || "" };
}

/** 풀을 만들 때 저장하는 핵심 내용 키 */
export function poolKeyOf(g: PoolGoal): string {
  return JSON.stringify(basisOf(g));
}

function parseKey(key: string): PoolBasis | null {
  try {
    const b = JSON.parse(key);
    if (b && typeof b.name === "string") return { name: b.name, pattern: b.pattern || "", request: b.request || "" };
  } catch {
    // 이전 형식 "이름|메모|패턴|요청|기한" 호환
    const parts = key.split("|");
    if (parts.length >= 5) return { name: parts[0], pattern: parts[2], request: parts[3] };
  }
  return null;
}

/** 저장된 키와 지금 목표를 비교해 큰 수정인지 판단 */
export function isMajorEdit(key: string | undefined, g: PoolGoal): boolean {
  const before = key ? parseKey(key) : null;
  if (!before) return true;
  const now = basisOf(g);
  const patternChanged = before.pattern !== now.pattern && !(before.pattern === "auto" || !before.pattern);
  return patternChanged || !sameEnough(before.name, now.name) || !sameEnough(before.request, now.request);
}

export function isActive(g: PoolGoal): boolean {
  return g.status !== "completed" && g.status !== "failed";
}

/** 목표의 실제 패턴 (사용자 지정 → AI 판단 → 기한 유무로 추정) */
export function patternOf(g: PoolGoal): Pattern {
  if (g.type === "milestone" || g.type === "habit") return g.type;
  if (g.poolPattern) return g.poolPattern;
  return g.deadline ? "milestone" : "habit";
}

/** 날짜 문자열(YYYY-MM-DD) 사이의 일수 */
export function daysBetween(a: string, b: string): number {
  return Math.round((new Date(b + "T00:00:00").getTime() - new Date(a + "T00:00:00").getTime()) / 86400000);
}

/** 풀 항목별 완료 여부와 마지막 배정일을 기록에서 계산 (별도 저장 불필요) */
export function poolUsage(days: DaysMap): { done: Set<string>; lastAssigned: Record<string, string> } {
  const done = new Set<string>();
  const lastAssigned: Record<string, string> = {};
  for (const date of Object.keys(days).sort()) {
    for (const q of days[date]?.quests || []) {
      if (!q.poolId) continue;
      lastAssigned[q.poolId] = date;
      if (q.done) done.add(q.poolId);
    }
  }
  return { done, lastAssigned };
}

/** 풀이 아예 없거나 목표 내용이 바뀌어 새로 만들어야 하는가 */
export function needsNewPool(g: PoolGoal): boolean {
  return !g.pool || g.pool.length === 0 || isMajorEdit(g.poolKey, g);
}

/** 버리지 않은 풀 항목 */
export function livePool(g: PoolGoal): PoolQuest[] {
  const rejected = new Set(g.poolRejected || []);
  return (g.pool || []).filter((p) => !rejected.has(p.id));
}

/** 풀 항목별 배정 횟수 */
function assignCounts(days: DaysMap): Record<string, number> {
  const c: Record<string, number> = {};
  for (const d of Object.values(days)) for (const q of d?.quests || []) if (q.poolId) c[q.poolId] = (c[q.poolId] || 0) + 1;
  return c;
}

/** 풀은 쓸 수 있지만 곧 바닥나서 보충이 필요한가 */
export function needsRefill(g: PoolGoal, days: DaysMap, today: string): boolean {
  if (needsNewPool(g)) return false;
  if (g.poolCreatedAt && daysBetween(g.poolCreatedAt, today) >= POOL_MAX_AGE_DAYS) return true;
  const live = livePool(g);
  if (patternOf(g) === "milestone") {
    const { done } = poolUsage(days);
    return live.filter((p) => !done.has(p.id)).length < MILESTONE_REFILL_BELOW;
  }
  if (live.length < HABIT_LIVE_MIN) return true;
  const counts = assignCounts(days);
  const assigned = live.reduce((s, p) => s + (counts[p.id] || 0), 0);
  return assigned / live.length >= HABIT_ROTATIONS;
}

/** 이 목표에서 지금까지 완료한 풀 퀘스트 이름 (보충 시 다음 단계를 이어가기 위한 맥락) */
export function doneNamesOf(g: PoolGoal, days: DaysMap, limit = 15): string[] {
  const { done } = poolUsage(days);
  return (g.pool || []).filter((p) => done.has(p.id)).map((p) => p.name).slice(-limit);
}

/** 보충할 때 AI에 전할 취향: 자주 완료한 것 / 버린 것 */
export function preferenceOf(g: PoolGoal, days: DaysMap, limit = 6): { liked: string[]; rejected: string[] } {
  const doneCount: Record<string, number> = {};
  for (const d of Object.values(days)) for (const q of d?.quests || []) if (q.poolId && q.done) doneCount[q.poolId] = (doneCount[q.poolId] || 0) + 1;
  const pool = g.pool || [];
  const liked = pool.filter((p) => (doneCount[p.id] || 0) >= 2)
    .sort((a, b) => (doneCount[b.id] || 0) - (doneCount[a.id] || 0)).slice(0, limit).map((p) => p.name);
  const rej = new Set(g.poolRejected || []);
  const rejected = pool.filter((p) => rej.has(p.id)).slice(-limit).map((p) => p.name);
  return { liked, rejected };
}

/** AI 응답을 풀 항목으로 정리 */
export function normalizePool(raw: any[]): PoolQuest[] {
  return (raw || [])
    .filter((q) => q && q.name)
    .map((q, i) => ({
      id: uid(),
      name: String(q.name).slice(0, 80),
      minutes: clampMin(q.minutes),
      action: ACTION_KEYS.includes(q.action) ? q.action : "study",
      reason: String(q.reason || ""),
      stage: Number(q.stage) || i + 1,
      ...(q.material ? { material: String(q.material) } : {}),
      ...(Array.isArray(q.steps) && q.steps.length ? { steps: q.steps.map(String).slice(0, 6) } : {}),
      ...(q.done_when || q.doneWhen ? { doneWhen: String(q.done_when || q.doneWhen) } : {}),
    }));
}

/** 보충: 마일스톤형은 완료한 단계는 남기고 뒤에 이어 붙이고, 습관형은 새 풀로 교체 */
export function mergePool(g: PoolGoal, fresh: PoolQuest[], days: DaysMap): PoolQuest[] {
  if (needsNewPool(g) || patternOf(g) === "habit") return fresh;
  const { done } = poolUsage(days);
  // 완료한 단계만 기록으로 남기고, 남아 있던 미완료 단계는 새 설계로 교체
  const kept = (g.pool || []).filter((p) => done.has(p.id));
  const base = kept.reduce((m, p) => Math.max(m, p.stage), 0);
  return [...kept, ...fresh.map((p, i) => ({ ...p, stage: base + i + 1 }))];
}

// ── AI 없이도 쓰는 기본 훈련 교본 (풀이 없을 때의 최후 대비책) ──
const TEMPLATES: Record<Pattern, { action: string; name: (n: string) => string; minutes: number; reason: string }[]> = {
  milestone: [
    { action: "mine", name: (n) => `「${n}」 다음에 할 일 3가지 적고 첫 번째를 10분 해 보기`, minutes: 20, reason: "길을 떠나기 전 지도를 펼쳐 보는 것이 순서라네." },
    { action: "study", name: (n) => `「${n}」 핵심 개념 한 가지 정리하기`, minutes: 30, reason: "기초가 단단해야 다음 관문이 열리는 법이오." },
    { action: "build", name: (n) => `「${n}」 결과물 한 조각 만들기`, minutes: 40, reason: "작은 조각이라도 손에 쥐어야 진짜 전진이라네." },
    { action: "battle", name: (n) => `「${n}」 가장 미뤄 둔 어려운 부분 정면 돌파`, minutes: 30, reason: "가장 무서운 마수부터 베면 남은 길이 가벼워지지." },
    { action: "train", name: (n) => `「${n}」 오늘 배운 것 다시 해 보며 점검하기`, minutes: 20, reason: "반복은 기술을 몸에 새기는 가장 확실한 주문이오." },
  ],
  habit: [
    { action: "train", name: (n) => `「${n}」 오늘의 기본 루틴 수행`, minutes: 20, reason: "매일의 작은 의식이 결국 용사를 만든다네." },
    { action: "study", name: (n) => `「${n}」 새로운 것 하나 익히기`, minutes: 20, reason: "어제와 다른 한 걸음이 지루함을 이겨내게 하지." },
    { action: "train", name: (n) => `「${n}」 가볍게 반복 연습`, minutes: 15, reason: "무리하지 말고 템포만 지키시게." },
    { action: "mine", name: (n) => `「${n}」 기록 돌아보고 한 줄 남기기`, minutes: 10, reason: "지나온 길을 돌아봐야 다음 길이 보인다오." },
  ],
};

function templateCandidates(g: PoolGoal): PoolQuest[] {
  return TEMPLATES[patternOf(g)].map((t, i) => ({
    id: `tpl-${g.id}-${i}`,
    name: t.name(g.name),
    minutes: t.minutes,
    action: t.action,
    reason: t.reason,
    stage: 0,
  }));
}

/** 목표별 시간 배분 가중치: 중요도(별) × 기한 임박도 */
export function weightOf(g: PoolGoal, ddayOf: (d: string | null) => number | null): number {
  const stars = Math.max(1, g.stars || 1);
  const d = ddayOf(g.deadline);
  const urgency = d === null ? 1 : d <= 3 ? 2 : d <= 7 ? 1.5 : d <= 14 ? 1.2 : 1;
  return stars * urgency;
}

export interface BuildOptions {
  goals: PoolGoal[];
  days: DaysMap;
  today: string;
  avail: number;              // 오늘 배분할 분
  excludePoolIds?: string[];  // 재설계 시 방금 버린 퀘스트는 다시 고르지 않음
  restMode: boolean;          // 과부하 상태면 휴식 퀘스트 포함
  ddayOf: (d: string | null) => number | null;
  shuffleSeed?: number;       // 재설계마다 다른 조합이 나오도록
}

export interface BuildResult {
  quests: PoolDayQuest[];
  usedTemplate: boolean; // 풀 대신 기본 교본을 쓴 목표가 있는가
}

/** 오늘의 WOD를 풀에서 골라 설계 (AI 호출 없음) */
export function buildDailyQuests(o: BuildOptions): BuildResult {
  const active = o.goals.filter(isActive);
  if (active.length === 0) return { quests: [], usedTemplate: false };

  const { done, lastAssigned } = poolUsage(o.days);
  const exclude = new Set(o.excludePoolIds || []);
  const yesterday = Object.keys(o.days).filter((k) => k < o.today).sort().pop();
  const yActions = new Set((o.days[yesterday || ""]?.quests || []).filter((q) => q.done).map((q) => `${q.goalId}:${q.action}`));
  let seed = o.shuffleSeed || 0;
  const jitter = () => { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };

  let usedTemplate = false;
  // 목표별 후보를 우선순위대로 정렬
  const queues: Record<string, PoolQuest[]> = {};
  for (const g of active) {
    let cands = needsNewPool(g) ? [] : livePool(g);
    if (patternOf(g) === "milestone") {
      // 아직 완료하지 않은 단계를 순서대로. 다 끝났으면 마지막 몇 단계를 복습용으로 재사용
      let open = cands.filter((p) => !done.has(p.id)).sort((a, b) => a.stage - b.stage);
      if (open.length === 0) open = cands.sort((a, b) => b.stage - a.stage).slice(0, 3);
      cands = open;
    } else {
      // 습관형: 가장 오래 안 한 것부터, 어제와 같은 행동은 뒤로
      cands.sort((a, b) => {
        const la = lastAssigned[a.id] || "", lb = lastAssigned[b.id] || "";
        if (la !== lb) return la < lb ? -1 : 1;
        const ya = yActions.has(`${g.id}:${a.action}`) ? 1 : 0, yb = yActions.has(`${g.id}:${b.action}`) ? 1 : 0;
        if (ya !== yb) return ya - yb;
        return jitter() - 0.5;
      });
    }
    // 재설계로 버린 것은 맨 뒤로 보냄
    cands = [...cands.filter((p) => !exclude.has(p.id)), ...cands.filter((p) => exclude.has(p.id))];
    if (cands.length === 0) {
      usedTemplate = true;
      cands = templateCandidates(g).sort(() => jitter() - 0.5);
    }
    queues[g.id] = cands;
  }

  const weights = Object.fromEntries(active.map((g) => [g.id, weightOf(g, o.ddayOf)]));
  const order = [...active].sort((a, b) => weights[b.id] - weights[a.id]);
  const avail = Math.max(15, o.avail);
  const maxCount = Math.max(2, Math.min(6, Math.round(avail / 25)));
  const picked: PoolDayQuest[] = [];
  const usedMin: Record<string, number> = {};
  let total = 0;

  const take = (g: PoolGoal, budget: number): boolean => {
    const q = queues[g.id];
    const idx = q.findIndex((p) => p.minutes <= budget);
    if (idx < 0) return false;
    const [p] = q.splice(idx, 1);
    const fromPool = !p.id.startsWith("tpl-");
    picked.push({
      id: uid(), goalId: g.id, name: p.name, minutes: p.minutes, action: p.action,
      reason: p.reason, color: g.color, done: false, ...(fromPool ? { poolId: p.id } : { fromTemplate: true }),
      ...(p.material ? { material: p.material } : {}),
      ...(p.steps ? { steps: p.steps } : {}),
      ...(p.doneWhen ? { doneWhen: p.doneWhen } : {}),
    });
    usedMin[g.id] = (usedMin[g.id] || 0) + p.minutes;
    total += p.minutes;
    return true;
  };

  // 휴식 모드: 회복 퀘스트를 먼저 확보
  if (o.restMode) {
    const g = order[0];
    picked.push({
      id: uid(), goalId: g.id, name: "모닥불 앞에서 회복의 시간 갖기", minutes: 15, action: "rest",
      reason: "최근 수련량이 많았소. 잠시 펜을 놓고 모닥불 앞에 앉아 숨을 고르시게.", color: g.color, done: false,
    });
    total += 15;
  }

  // 1차: 중요한 목표부터 하나씩
  for (const g of order) {
    if (picked.length >= maxCount) break;
    take(g, avail - total);
  }
  // 2차: 가중치 대비 덜 배분된 목표에 남은 시간을 채움 (10분까지는 초과 허용)
  while (picked.length < maxCount && total < avail * 0.9) {
    const next = order
      .filter((g) => queues[g.id].some((p) => p.minutes <= avail - total + 10))
      .sort((a, b) => (usedMin[a.id] || 0) / weights[a.id] - (usedMin[b.id] || 0) / weights[b.id])[0];
    if (!next || !take(next, avail - total + 10)) break;
  }

  return { quests: picked, usedTemplate };
}

/** 앱 안에서 만드는 가이드 한마디 */
export function localCoachNote(o: { goals: PoolGoal[]; restMode: boolean; streak: number; seed: number; ddayOf: (d: string | null) => number | null }): string {
  if (o.restMode) return "최근 수련이 고되었구려. 오늘은 잠시 펜을 놓고 모닥불 앞에서 숨을 고르는 것도 수련이라네.";
  const active = o.goals.filter(isActive);
  const urgent = active
    .map((g) => ({ g, d: o.ddayOf(g.deadline) }))
    .filter((x) => x.d !== null && x.d >= 0 && x.d <= 7)
    .sort((a, b) => (a.d as number) - (b.d as number))[0];
  if (urgent) return `「${urgent.g.name}」의 결전까지 ${urgent.d}일 남았소. 오늘은 그쪽에 힘을 더 실어 두었으니 흔들리지 마시게.`;
  const lines = [
    "오늘의 퀘스트 보드를 준비했소. 가장 무거운 것부터 하나씩 베어 나가시게.",
    `${o.streak > 0 ? `${o.streak}일째 이어진 발걸음이 ` : "첫 발걸음이 "}전설의 시작이라네. 오늘도 묵묵히 나아가시게.`,
    "작은 퀘스트라도 끝까지 해내면 그것이 곧 레벨업의 재료가 되오.",
    "어제와 다른 자극을 섞어 두었소. 지루할 틈이 없을 것이네.",
  ];
  return lines[Math.abs(o.seed) % lines.length];
}

/**
 * 맞춤 풀이 늦게 도착했을 때: 오늘 퀘스트 중 그 목표의 '기본 교본' 퀘스트(아직 안 한 것)를
 * 같은 시간만큼 풀에서 고른 퀘스트로 바꿔 끼움. 바뀐 게 없으면 null.
 */
export function swapTemplateQuests(
  todayQuests: PoolDayQuest[], goal: PoolGoal, days: DaysMap, today: string,
  ddayOf: (d: string | null) => number | null,
): PoolDayQuest[] | null {
  const targets = todayQuests.filter((q) => q.goalId === goal.id && q.fromTemplate && !q.done);
  if (targets.length === 0 || needsNewPool(goal)) return null;
  const minutes = targets.reduce((s, q) => s + q.minutes, 0);
  const { quests } = buildDailyQuests({
    goals: [goal], days, today, avail: minutes, restMode: false, ddayOf,
    excludePoolIds: todayQuests.filter((q) => q.poolId).map((q) => q.poolId as string),
  });
  const fresh = quests.filter((q) => !q.fromTemplate);
  if (fresh.length === 0) return null;
  const removeIds = new Set(targets.map((q) => q.id));
  return [...todayQuests.filter((q) => !removeIds.has(q.id)), ...fresh];
}

/** 처음 풀을 받을 때 먼저(화면을 막고) 받을 목표 수. 나머지는 뒤에서 받아 교체 */
export const FIRST_POOL_GOALS = 2;
/** 한 번의 요청에 담는 최대 목표 수 (응답이 길어져 시간 초과되는 것을 막음) */
export const MAX_GOALS_PER_REQUEST = 3;

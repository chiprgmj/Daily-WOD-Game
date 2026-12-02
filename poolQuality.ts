import { similarity } from "./src/questPool";

// ─────────────────────────────────────────────
// 퀘스트 풀 품질 관리: 풀 크기 계산, 이름이 거의 같은 퀘스트 걸러내기
// ─────────────────────────────────────────────

// 한 번 호출로 품질을 지킬 수 있는 크기 (src/questPool.ts의 POOL_SIZE와 같은 값)
export const POOL_SIZE: Record<string, number> = { habit: 12, milestone: 15 };
export const POOL_TOTAL_CAP = 45; // 한 번 호출의 총 퀘스트 수 상한
export const POOL_MIN_PER_GOAL = 8;
export const SIMILARITY_THRESHOLD = 0.75; // 이 이상 비슷하면 중복으로 봄

/** 목표별 요청 개수: 패턴별 기본 크기를, 총합이 상한을 넘으면 비율대로 줄임 */
export function poolCounts(goals: { patternHint?: string }[]): number[] {
  const base = goals.map((g) => POOL_SIZE[g.patternHint === "milestone" ? "milestone" : "habit"]);
  const sum = base.reduce((a, b) => a + b, 0);
  if (sum <= POOL_TOTAL_CAP) return base;
  const ratio = POOL_TOTAL_CAP / sum;
  return base.map((n) => Math.max(POOL_MIN_PER_GOAL, Math.floor(n * ratio)));
}

/** 중복 제거: 목록 안에서 서로 비슷한 것, 그리고 이미 한 퀘스트(avoid)와 비슷한 것을 뺌 */
export function dedupeQuests<T extends { name: string }>(quests: T[], avoid: string[] = [], ignoreNumbers = false): { kept: T[]; removed: number } {
  const kept: T[] = [];
  let removed = 0;
  const same = (a: string, b: string) => similarity(a, b, ignoreNumbers) >= SIMILARITY_THRESHOLD;
  for (const q of quests) {
    const dup = kept.some((k) => same(k.name, q.name)) || avoid.some((n) => same(n, q.name));
    if (dup) removed++;
    else kept.push(q);
  }
  return { kept, removed };
}

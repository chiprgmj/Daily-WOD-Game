import { similarity } from "./src/questPool";

// ─────────────────────────────────────────────
// 퀘스트 풀 품질 관리: 풀 크기 계산, 이름이 거의 같은 퀘스트 걸러내기
// ─────────────────────────────────────────────

// 한 번 호출로 품질을 지킬 수 있는 크기 (src/questPool.ts의 POOL_SIZE와 같은 값)
// 퀘스트마다 재료·순서·완료 기준이 붙어 길어졌으므로 개수는 줄임
export const POOL_SIZE: Record<string, number> = { habit: 10, milestone: 12 };
export const POOL_TOTAL_CAP = 36; // 한 번 호출의 총 퀘스트 수 상한
export const POOL_MIN_PER_GOAL = 6;
export const SUPPLEMENT_MIN_DEFICIT = 3; // 검사에서 이만큼 이상 모자라면 한 번 더 요청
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

// ─────────────────────────────────────────────
// 실행 가능성 검사: "보자마자 따라 할 수 있는 퀘스트"만 통과
// ─────────────────────────────────────────────
// 사용자가 뭔가를 따로 찾아야 하는 표현
const SEARCH_VERBS = /찾아보|찾아서|찾기|알아보|검색(해|하|으로|을)|조사(해|하)|리서치|탐색(해|하)|골라(서|보)|선택해서/;

export interface RawQuest {
  name?: string;
  material?: string;
  steps?: string[];
  done_when?: string;
  youtube_query?: string;
  action?: string;
}

/** 통과 못 한 이유 목록 (빈 배열이면 통과) */
export function actionabilityIssues(q: RawQuest): string[] {
  const issues: string[] = [];
  const name = String(q.name || "");
  const material = String(q.material || "");
  const steps = Array.isArray(q.steps) ? q.steps.map(String) : [];
  const isRest = q.action === "rest";
  // 영상 퀘스트는 서버가 실제 링크를 붙이므로 재료로 인정
  if (material.trim().length < 15 && !q.youtube_query && !isRest) issues.push("재료 없음");
  if (steps.length < 2) issues.push("순서 부족");
  if (String(q.done_when || "").trim().length < 4) issues.push("완료 기준 없음");
  if (SEARCH_VERBS.test(name) || steps.some((s) => SEARCH_VERBS.test(s))) issues.push("찾아야 하는 표현");
  return issues;
}

/** 검사 통과분과 탈락 사유 집계 */
export function filterActionable<T extends RawQuest>(quests: T[]): { kept: T[]; rejected: { name: string; issues: string[] }[] } {
  const kept: T[] = [];
  const rejected: { name: string; issues: string[] }[] = [];
  for (const q of quests) {
    const issues = actionabilityIssues(q);
    if (issues.length === 0) kept.push(q);
    else rejected.push({ name: String(q.name || ""), issues });
  }
  return { kept, rejected };
}

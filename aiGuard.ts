// ─────────────────────────────────────────────
// AI 호출 보호막
// 1) 모델 순서: 앞 모델이 할당량 초과·오류면 다음 모델로 넘어감
// 2) 사용자별 한도: 하루 한도 + 짧은 시간(창) 한도, 전체 하루 상한
// 모든 값은 환경변수로 바꿀 수 있음 (.env.example 참고)
// ─────────────────────────────────────────────
import { GoogleGenAI } from "@google/genai";
import fs from "fs";
import path from "path";

const num = (v: string | undefined, d: number) => (v !== undefined && v !== "" && !isNaN(Number(v)) ? Number(v) : d);

// 선호 순서. 실제로는 이 API 키로 쓸 수 있는 모델만 골라서 사용 (effectiveChain 참고)
// 실제 운영 로그상 3.5-flash는 혼잡(503)으로 2분 가까이 묶이는 일이 잦아, 빠르고 안정적인 Flash-Lite를 앞에 둠
export const MODEL_CHAIN = (process.env.AI_MODELS || "gemini-3.5-flash-lite,gemini-3.1-flash-lite,gemini-3.5-flash,gemini-2.5-flash")
  .split(",").map((s) => s.trim()).filter(Boolean);

export const LIMITS = {
  user: {
    daily: num(process.env.AI_USER_DAILY_LIMIT, 10),
    window: num(process.env.AI_USER_WINDOW_LIMIT, 3),
  },
  guest: {
    daily: num(process.env.AI_GUEST_DAILY_LIMIT, 4),
    window: num(process.env.AI_GUEST_WINDOW_LIMIT, 2),
  },
  windowMinutes: num(process.env.AI_WINDOW_MINUTES, 10),
  globalDaily: num(process.env.AI_GLOBAL_DAILY_LIMIT, 300), // 0이면 제한 없음
};

// ── 한도 기록 (서버 메모리. 서버가 재시작되면 초기화됨) ──
const hits = new Map<string, number[]>(); // key → 호출 시각 목록
let globalDay = "";
let globalCount = 0;

/** 한국 시간 기준 날짜 */
function kstDay(t = Date.now()): string {
  return new Date(t + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

export interface LimitResult {
  ok: boolean;
  scope?: "window" | "daily" | "global"; // 막힌 이유
  retryAfterSec?: number;                // 다시 시도 가능한 시각까지 남은 초
}

/** 호출 가능 여부를 확인하고, 가능하면 기록까지 남김 */
export function checkAndRecord(key: string, isGuest: boolean, now = Date.now()): LimitResult {
  const lim = isGuest ? LIMITS.guest : LIMITS.user;
  const day = kstDay(now);
  if (globalDay !== day) { globalDay = day; globalCount = 0; }

  const list = (hits.get(key) || []).filter((t) => kstDay(t) === day);
  const windowMs = LIMITS.windowMinutes * 60 * 1000;
  const inWindow = list.filter((t) => now - t < windowMs);
  const nextKstMidnight = Date.parse(day + "T00:00:00+09:00") + 86400000;

  if (LIMITS.globalDaily > 0 && globalCount >= LIMITS.globalDaily) {
    return { ok: false, scope: "global", retryAfterSec: Math.ceil((nextKstMidnight - now) / 1000) };
  }
  if (list.length >= lim.daily) {
    return { ok: false, scope: "daily", retryAfterSec: Math.ceil((nextKstMidnight - now) / 1000) };
  }
  if (inWindow.length >= lim.window) {
    return { ok: false, scope: "window", retryAfterSec: Math.ceil((inWindow[0] + windowMs - now) / 1000) };
  }
  list.push(now);
  hits.set(key, list);
  globalCount++;
  return { ok: true };
}

/** 실패한 호출은 한도에서 되돌려 줌 (모든 모델이 실패한 경우) */
export function refund(key: string) {
  const list = hits.get(key);
  if (list && list.length) list.pop();
  if (globalCount > 0) globalCount--;
}

// ── 사용자 식별: Firebase 로그인 토큰을 검증해 uid를 얻고, 없으면 IP로 구분 ──
let webApiKey: string | null | undefined;
function firebaseWebApiKey(): string | null {
  if (webApiKey !== undefined) return webApiKey;
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(process.cwd(), "firebase-applet-config.json"), "utf8"));
    webApiKey = cfg.apiKey || null;
  } catch {
    webApiKey = null;
  }
  return webApiKey;
}

const tokenCache = new Map<string, { uid: string; exp: number }>();

export async function identify(authHeader: string | undefined, ip: string): Promise<{ key: string; isGuest: boolean }> {
  const token = authHeader?.startsWith("Bearer ") ? authHeader.slice(7) : "";
  const apiKey = firebaseWebApiKey();
  if (token && apiKey) {
    const cached = tokenCache.get(token);
    if (cached && cached.exp > Date.now()) return { key: `u:${cached.uid}`, isGuest: false };
    try {
      const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${apiKey}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idToken: token }),
      });
      if (r.ok) {
        const data = await r.json();
        const uid = data?.users?.[0]?.localId;
        if (uid) {
          tokenCache.set(token, { uid, exp: Date.now() + 30 * 60 * 1000 });
          return { key: `u:${uid}`, isGuest: false };
        }
      }
    } catch (e) {
      console.warn("[aiGuard] 토큰 확인 실패, IP 기준으로 제한합니다:", e);
    }
  }
  return { key: `ip:${ip}`, isGuest: true };
}

// ── 모델 순서대로 호출 ──
export function isQuotaError(error: any): boolean {
  if (!error) return false;
  const status = Number(error.status ?? error.code);
  if (status === 429) return true;
  // 숫자 "429"가 요청 id 등에 섞여 오판하지 않도록 문구로만 판단
  const s = `${error.status ?? ""} ${error.message ?? ""}`.toLowerCase();
  return /resource_exhausted|quota|rate[_ -]?limit|\b429\b/.test(s);
}

/** 디버깅용: 모델별 실패 사유 요약 (키 등 민감 정보는 담지 않음) */
export interface Attempt { model: string; status: string; quota: boolean; message: string; quotaId?: string; quotaValue?: string; retryDelay?: string }

let client: GoogleGenAI | null = null;
function getClient(): GoogleGenAI {
  if (!client) {
    if (!process.env.GEMINI_API_KEY) throw new Error("GEMINI_API_KEY environment variable is required.");
    client = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY, httpOptions: { headers: { "User-Agent": "aistudio-build" } } });
  }
  return client;
}

export class AllModelsFailedError extends Error {
  constructor(public quota: boolean, public lastError: any, public attempts: Attempt[] = []) {
    super(quota ? "모든 AI 모델의 할당량이 소진되었습니다." : "모든 AI 모델 호출이 실패했습니다.");
  }
}

/**
 * 프롬프트를 모델 순서대로 시도하고, parse가 성공한 첫 결과를 돌려줌.
 * Gemma 계열은 시스템 지시·검색 도구를 지원하지 않아 프롬프트 앞에 합쳐서 보냄.
 */
// 할당량 초과가 난 모델은 잠시, 없는 모델(404)은 하루 동안 건너뜀
const MODEL_COOLDOWN_MS = num(process.env.AI_MODEL_COOLDOWN_MINUTES, 10) * 60 * 1000;
const MODEL_MISSING_MS = 24 * 60 * 60 * 1000;
const modelBlockedUntil = new Map<string, number>();

// ── 이 키로 쓸 수 있는 모델 목록 (6시간마다 갱신) ──
let modelListCache: { at: number; names: string[] } | null = null;

/** 글 생성이 가능한 모델 이름 목록 (조회 실패 시 null) */
export async function availableModels(): Promise<string[] | null> {
  if (modelListCache && Date.now() - modelListCache.at < 6 * 3600 * 1000) return modelListCache.names;
  try {
    const names: string[] = [];
    const pager = await getClient().models.list({ config: { pageSize: 100 } });
    for await (const m of pager) {
      const actions = m.supportedActions || [];
      if (m.name && (actions.length === 0 || actions.includes("generateContent"))) names.push(m.name.replace(/^models\//, ""));
    }
    modelListCache = { at: Date.now(), names };
    return names;
  } catch (e: any) {
    console.warn("[aiGuard] 모델 목록 조회 실패, 설정된 순서 그대로 사용:", e?.message || e);
    return null;
  }
}

/** 실제로 시도할 모델 순서: 선호 순서 중 쓸 수 있는 것 + 비상용으로 다른 텍스트 Flash 모델 */
export async function effectiveChain(): Promise<string[]> {
  const avail = await availableModels();
  if (!avail) return MODEL_CHAIN;
  const preferred = MODEL_CHAIN.filter((m) => avail.includes(m));
  const extra = avail.filter((m) => /flash/.test(m) && !/image|tts|audio|live|embed|preview|exp/.test(m) && !preferred.includes(m));
  const chain = [...preferred, ...extra.slice(0, 2)];
  return chain.length > 0 ? chain : MODEL_CHAIN;
}

// 구글 검색 연동(grounding)은 별도 할당량을 쓰므로 기본은 끄고, 필요한 목표에만 켬
// AI_SEARCH_MODE: "auto"(기본, 최신 정보가 필요한 마일스톤형 목표에만) | "always" | "never"
export const SEARCH_MODE = (process.env.AI_SEARCH_MODE || "auto").toLowerCase();
let searchBlockedUntil = 0; // 검색이 할당량에 막히면 1시간 동안 끔

// 시험·자격증·채용·대회처럼 일정과 범위가 바뀌는 목표를 알아보는 단서
const CURRENT_INFO_HINT = /시험|자격증|기사|산업기사|기능사|토익|토플|텝스|오픽|아이엘츠|jlpt|hsk|공무원|임용|수능|입시|편입|면접|채용|공고|취업|이직|대회|공모전|올림피아드|접수|일정|출제|개정|최신|트렌드|exam|toeic|toefl|ielts|certif|license|interview/i;

/** 이 목표에 검색이 필요한가: 마일스톤형이면서 최신 정보가 필요한 경우만 */
export function needsSearch(g: { name?: string; note?: string; guideRequest?: string; patternHint?: string; type?: string }): boolean {
  if (SEARCH_MODE === "never") return false;
  if (SEARCH_MODE === "always") return true;
  const milestone = g.type === "milestone" || (g.type !== "habit" && g.patternHint === "milestone");
  return milestone && CURRENT_INFO_HINT.test(`${g.name || ""} ${g.note || ""} ${g.guideRequest || ""}`);
}

/** 할당량 오류 본문에서 어떤 할당량에 걸렸는지 추출 */
function quotaDetail(e: any): { quotaId?: string; quotaValue?: string; retryDelay?: string } {
  try {
    const m = String(e?.message || "");
    const body = JSON.parse(m.slice(m.indexOf("{")));
    const details: any[] = body?.error?.details || [];
    const v = details.flatMap((d) => d?.violations || [])[0] || {};
    const retry = details.find((d) => d?.retryDelay)?.retryDelay;
    return { quotaId: v.quotaId || v.quotaMetric, quotaValue: v.quotaValue, retryDelay: retry };
  } catch {
    return {};
  }
}

// 모델 하나가 이 시간 안에 답하지 않으면 끊고 다음 모델로 (혼잡한 모델에 묶여 전체가 시간 초과되는 것 방지)
const MODEL_TIMEOUT_MS = num(process.env.AI_MODEL_TIMEOUT_SECONDS, 40) * 1000;
const MIN_ATTEMPT_MS = 15 * 1000; // 남은 시간이 이보다 적으면 더 시도하지 않음

export async function generateWithFallback<T>(
  prompt: string,
  system: string,
  parse: (text: string) => T,
  opts: { search?: boolean; deadline?: number; logTag?: string } = {},
): Promise<{ model: string; result: T }> {
  let sawQuota = false;
  let lastError: any = null;
  const attempts: Attempt[] = [];
  const now = Date.now();
  const chain = await effectiveChain();
  const available = chain.filter((m) => (modelBlockedUntil.get(m) || 0) <= now);
  // 전부 쉬는 중이면 그래도 순서대로 한 번은 시도
  for (const model of available.length > 0 ? available : chain) {
    const isGemma = model.startsWith("gemma");
    // 검색을 쓸 수 있으면 검색 포함 → 할당량에 막히면 같은 모델로 검색 없이 한 번 더
    const variants = !isGemma && opts.search && Date.now() >= searchBlockedUntil ? [true, false] : [false];
    for (const search of variants) {
      // 전체 마감 시간 안에서만 시도
      const remaining = (opts.deadline ?? Infinity) - Date.now();
      if (remaining < MIN_ATTEMPT_MS) {
        attempts.push({ model, status: "skipped", quota: false, message: "마감 시간이 부족해 시도하지 않음" });
        break;
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), Math.min(MODEL_TIMEOUT_MS, remaining));
      try {
        const response = await getClient().models.generateContent({
          model,
          contents: isGemma ? `${system}\n\n${prompt}` : prompt,
          config: isGemma ? { abortSignal: controller.signal } : {
            systemInstruction: system,
            abortSignal: controller.signal,
            // 검색을 쓰지 않을 때는 JSON 모드로 받아 형식 오류를 줄임
            ...(search ? { tools: [{ googleSearch: {} }] } : { responseMimeType: "application/json" }),
          },
        });
        clearTimeout(timer);
        const text = response.text;
        if (!text) throw new Error("Empty response");
        // 검색을 원했는데 빼고 성공한 경우에만 표시
        return { model: !search && opts.search ? `${model} (검색 없이)` : model, result: parse(text) };
      } catch (e: any) {
        clearTimeout(timer);
        if (controller.signal.aborted) e = Object.assign(new Error(`응답 시간 초과(${Math.round(Math.min(MODEL_TIMEOUT_MS, remaining) / 1000)}초)`), { status: "timeout" });
        lastError = e;
        const quota = isQuotaError(e);
        attempts.push({
          model: search ? `${model} +검색` : model,
          status: String(e?.status ?? e?.code ?? e?.name ?? "error"),
          quota,
          ...quotaDetail(e),
          message: String(e?.message || e).replace(/key=[^&\s"]+/gi, "key=***").slice(0, 200),
        });
        console.warn(`[aiGuard]${opts.logTag ? " " + opts.logTag : ""} ${model}${search ? " +검색" : ""} 실패:`, String(e?.message || e).slice(0, 500));
        if (quota && search) {
          searchBlockedUntil = Date.now() + 60 * 60 * 1000; // 검색 할당량 문제일 수 있으니 1시간 검색 끔
          continue; // 같은 모델을 검색 없이 재시도
        }
        if (quota) {
          sawQuota = true;
          modelBlockedUntil.set(model, Date.now() + MODEL_COOLDOWN_MS);
        } else if (Number(e?.status) === 404) {
          modelBlockedUntil.set(model, Date.now() + MODEL_MISSING_MS); // 없는 모델은 하루 동안 시도 안 함
        } else if (Number(e?.status) === 503 || e?.status === "timeout" || /UNAVAILABLE|high demand/i.test(String(e?.message))) {
          modelBlockedUntil.set(model, Date.now() + MODEL_COOLDOWN_MS); // 혼잡하거나 느린 모델은 잠시 건너뜀
        }
        break; // 다음 모델로
      }
    }
  }
  console.warn(`[aiGuard]${opts.logTag ? " " + opts.logTag : ""} 모든 모델 실패:`, JSON.stringify(attempts));
  throw new AllModelsFailedError(sawQuota, lastError, attempts);
}

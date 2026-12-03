import "dotenv/config"; // 다른 모듈이 환경변수를 읽기 전에 가장 먼저 불러옴
import express from "express";
import path from "path";
import { createServer as createViteServer } from "vite";
import { poolCounts, dedupeQuests, filterActionable, SUPPLEMENT_MIN_DEFICIT } from "./poolQuality";
import { needsSearch, SEARCH_MODE, generateWithFallback, checkAndRecord, refund, identify, AllModelsFailedError, MODEL_CHAIN, LIMITS, effectiveChain, availableModels } from "./aiGuard";


const app = express();
const PORT = 3000;

app.set("trust proxy", true); // Cloud Run 등 프록시 뒤에서 실제 IP 사용
app.use(express.json());

// Check if Gemini API Key exists
if (!process.env.GEMINI_API_KEY) {
  console.warn("Warning: GEMINI_API_KEY is not defined in environment variables.");
}

function parseJsonFromText(text: string): any {
  if (!text) return {};
  const raw = text.trim();
  // 1) JSON 모드 응답은 그대로 파싱
  try { return JSON.parse(raw); } catch { /* 아래 방법 시도 */ }
  // 2) 코드 블록: 재료 안에 ``` 가 들어 있어도 잘리지 않게 첫 ```json 부터 '마지막' ``` 까지
  const open = raw.indexOf("```");
  const close = raw.lastIndexOf("```");
  if (open !== -1 && close > open) {
    const inner = raw.slice(raw.indexOf("\n", open) + 1, close).trim();
    try { return JSON.parse(inner); } catch { /* 아래 방법 시도 */ }
  }
  // 3) 가장 바깥 중괄호 범위
  const startIdx = raw.indexOf("{");
  const endIdx = raw.lastIndexOf("}");
  if (startIdx !== -1 && endIdx > startIdx) {
    try { return JSON.parse(raw.slice(startIdx, endIdx + 1)); } catch { /* 실패 */ }
  }
  throw new Error("JSON parsing failed. Raw response(앞부분): " + raw.slice(0, 300));
}

function parseISO8601DurationToSeconds(duration: string): number {
  const match = duration.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
  if (!match) return 0;
  const hours = parseInt(match[1] || "0", 10);
  const minutes = parseInt(match[2] || "0", 10);
  const seconds = parseInt(match[3] || "0", 10);
  return hours * 3600 + minutes * 60 + seconds;
}

async function searchYouTube(query: string): Promise<string> {
  const apiKey = process.env.YOUTUBE_API_KEY;
  if (!apiKey) {
    console.warn("YOUTUBE_API_KEY is not defined in environment variables.");
    const fallbackUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
    return `\n\n📺 추천 검색 링크: [유튜브 검색] "${query}" (${fallbackUrl})`;
  }

  try {
    // 1. Search for video IDs first
    const searchUrl = `https://www.googleapis.com/youtube/v3/search?part=id&maxResults=8&q=${encodeURIComponent(query)}&type=video&key=${apiKey}`;
    const searchRes = await fetch(searchUrl);
    if (!searchRes.ok) {
      const errText = await searchRes.text();
      console.error(`YouTube Search API returned error status ${searchRes.status}: ${errText}`);
      const fallbackUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
      return `\n\n📺 추천 검색 링크: [유튜브 검색] "${query}" (${fallbackUrl})`;
    }

    const searchData = await searchRes.json();
    if (!searchData.items || searchData.items.length === 0) {
      const fallbackUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
      return `\n\n📺 추천 검색 링크: [유튜브 검색] "${query}" (${fallbackUrl})`;
    }

    const videoIds = searchData.items
      .map((item: any) => item.id?.videoId)
      .filter(Boolean)
      .join(",");

    if (!videoIds) {
      const fallbackUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
      return `\n\n📺 추천 검색 링크: [유튜브 검색] "${query}" (${fallbackUrl})`;
    }

    // 2. Fetch details (snippet and contentDetails) for these videos
    const videosUrl = `https://www.googleapis.com/youtube/v3/videos?part=snippet,contentDetails&id=${videoIds}&key=${apiKey}`;
    const videosRes = await fetch(videosUrl);
    if (!videosRes.ok) {
      const errText = await videosRes.text();
      console.error(`YouTube Videos API returned error status ${videosRes.status}: ${errText}`);
      const fallbackUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
      return `\n\n📺 추천 검색 링크: [유튜브 검색] "${query}" (${fallbackUrl})`;
    }

    const videosData = await videosRes.json();
    if (!videosData.items || videosData.items.length === 0) {
      const fallbackUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
      return `\n\n📺 추천 검색 링크: [유튜브 검색] "${query}" (${fallbackUrl})`;
    }

    // 3. Filter out videos under 3 minutes (180 seconds)
    let filteredItems = (videosData.items || []).filter((item: any) => {
      const durationStr = item.contentDetails?.duration || "";
      const seconds = parseISO8601DurationToSeconds(durationStr);
      // Filter out shorts/videos shorter than 3 minutes (180 seconds)
      return seconds >= 180;
    });

    // Fallback if everything was filtered out (e.g. only short videos found)
    if (filteredItems.length === 0) {
      // Allow videos longer than 1 minute (60 seconds)
      filteredItems = (videosData.items || []).filter((item: any) => {
        const durationStr = item.contentDetails?.duration || "";
        const seconds = parseISO8601DurationToSeconds(durationStr);
        return seconds >= 60;
      });
    }

    // Ultimate fallback to original videos if still empty
    if (filteredItems.length === 0) {
      filteredItems = videosData.items;
    }

    // Take up to 2 items
    const finalItems = filteredItems.slice(0, 2);

    let recommendationsText = "\\n\\n📺 추천 유튜브 영상:";
    for (const item of finalItems) {
      const videoId = item.id;
      if (!videoId) continue;
      const title = item.snippet?.title || "추천 영상";
      const channelTitle = item.snippet?.channelTitle || "유튜브";
      const videoUrl = `https://www.youtube.com/watch?v=${videoId}`;
      
      const cleanTitle = title
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>');

      recommendationsText += `\\n- [${channelTitle}] "${cleanTitle}"\\n  🔗 ${videoUrl}`;
    }
    // Convert escaped double backslashes to single newlines
    return recommendationsText.replace(/\\n/g, "\n");
  } catch (error) {
    console.error("YouTube search error:", error);
    const fallbackUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
    return `\n\n📺 추천 검색 링크: [유튜브 검색] "${query}" (${fallbackUrl})`;
  }
}

// ─────────────────────────────────────────────
// 퀘스트 풀 생성: 목표마다 여러 날 쓸 퀘스트 후보를 한 번에 설계
// (매일의 WOD는 클라이언트가 이 풀에서 골라 만들기 때문에 AI는 가끔만 호출됨)
// ─────────────────────────────────────────────
const MAX_YOUTUBE_PER_CALL = 6;

// 로그에 남길 짧은 표시만 허용 (영문·숫자 16자 이내)
const safeTag = (v: unknown) => String(v || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 16) || "-";

app.post("/api/coach/pool", async (req, res) => {
  const startedAt = Date.now();
  const logTag = `req=${safeTag(req.headers["x-request-id"])} tag=${safeTag(req.headers["x-client-tag"])}`;
  const { goals, userState } = req.body || {};
  if (!Array.isArray(goals) || goals.length === 0) {
    return res.status(400).json({ error: "goals is required" });
  }

  // 사용자별 한도 확인
  const who = await identify(req.headers.authorization, req.ip || "unknown");
  const limit = checkAndRecord(who.key, who.isGuest);
  if (!limit.ok) {
    res.setHeader("Retry-After", String(limit.retryAfterSec));
    return res.status(429).json({
      code: "RATE_LIMITED",
      scope: limit.scope,
      retryAfterSec: limit.retryAfterSec,
      error: limit.scope === "window"
        ? "가이드가 방금 설계를 마쳐 숨을 고르는 중이오. 잠시 뒤 다시 부르시게."
        : "오늘 가이드에게 부탁할 수 있는 설계 횟수를 모두 썼소. 내일 다시 오시게.",
    });
  }

  // 품질을 지킬 수 있는 크기로 목표별 개수 결정 (습관형 12, 마일스톤형 15, 호출당 총 45개 이하)
  const targetGoals = goals.slice(0, 8);
  const counts = poolCounts(targetGoals);
  const list = (arr: any) => (Array.isArray(arr) ? arr.filter(Boolean).map(String).slice(0, 15) : []);

  // 최신 정보가 필요한 마일스톤형 목표가 있을 때만 구글 검색 연동을 켬
  const searchFlags = targetGoals.map((g: any) => needsSearch(g));
  const useSearch = searchFlags.some(Boolean);

  const goalLines = targetGoals.map((g: any, i: number) => {
    const done = list(g.doneNames).length > 0
      ? `\n    · 이미 완료한 퀘스트(이 다음 단계부터 이어서 설계): ${list(g.doneNames).join(" / ")}` : "";
    const liked = list(g.liked).length > 0
      ? `\n    · 용사가 즐겨 완료한 퀘스트(이런 결을 살릴 것): ${list(g.liked).join(" / ")}` : "";
    const rejected = list(g.rejected).length > 0
      ? `\n    · 용사가 버린 퀘스트(이런 종류는 피할 것): ${list(g.rejected).join(" / ")}` : "";
    return `- id:"${g.id}" 목표:"${g.name}" → 퀘스트 ${counts[i]}개 / 기한:${g.deadline || "없음"} 중요도(별):${g.stars || 1}개 / 수련 패턴:${g.type || "auto"} / 누적 ${g.spent || 0}분 수행${g.note ? ` / 현재 상태(메모): ${g.note}` : ""}${g.guideRequest ? ` / 가이드에게 전하는 상세 요청사항: ${g.guideRequest}` : ""}${done}${liked}${rejected}${searchFlags[i] ? "\n    · [최신 정보 확인] 구글 검색으로 현재 시험 일정·출제 범위·공식 자료 등을 확인해 단계 설계에 반영할 것" : ""}`;
  }).join("\n");

  const system = "You are a professional, helpful, and retro-game-styled NPC AI coach named Guild Guide. Respond only with the requested JSON.";
  const prompt = `너는 16비트 레트로 게임에 나오는 현명하고 다정한 길드 가이드다. 사용자를 '용사'로 부르고, 게임 속 NPC처럼 따뜻하지만 필요할 땐 단호한 말투를 쓴다.
아래 각 목표마다 앞으로 여러 날에 걸쳐 하루에 몇 개씩 꺼내 쓸 "퀘스트 후보 목록(풀)"을 목표 옆에 적힌 개수만큼 설계하라. 개수를 채우려고 이름만 바꾼 비슷한 퀘스트를 넣지 말고, 서로 확실히 다른 행동으로 구성하라.

[용사의 현재 상태]
- Lv.${userState?.level || 1} ${userState?.title || "수련생"} · 연속 수행 ${userState?.streak || 0}일

[용사의 원정 목표 리스트]
${goalLines}

[수련 패턴별 설계 원칙]
수련 패턴이 'auto'면 목표 명칭·기한·요청사항을 보고 'milestone' 또는 'habit' 중 알맞은 것을 직접 판단해 pattern에 적어라.
1. milestone (계단형): 특정 결과나 기한이 있는 목표. '기초 → 실전 적용 → 심화 → 검증'처럼 난이도가 점점 오르는 순서로 설계하고, stage에 1부터 진행 순서를 매겨라. 같은 행동의 단순 반복은 피하라. "이미 완료한 퀘스트"가 있으면 그 다음 단계부터 이어서 설계하라.
2. habit (리추얼형): 매일 꾸준히 이어가는 목표. 무리하지 않는 지속 가능한 루틴을 여러 변형으로 설계해 매일 돌려 쓸 수 있게 하라. stage는 0으로 둬라.

[설계 규칙 — 가장 중요: 용사가 보자마자 그대로 따라 하면 끝나는 퀘스트]
1. 각 퀘스트는 15~60분. 이름에는 대상과 양을 넣어라 (나쁜 예: "영어 표현 공부하기", 좋은 예: "카페 주문 표현 5개 외우고 소리 내어 3번 말하기").
2. 필요한 재료는 네가 직접 써서 material에 담아라. 외울 표현과 예문, 따라 말할 대본, 풀어 볼 문제와 정답, 채워 넣을 템플릿, 체크리스트 등 실제 내용을 넣는다. 용사가 따로 자료를 찾거나 고르거나 검색해야 하는 퀘스트는 절대 만들지 마라 ("찾아보기", "알아보기", "검색하기", "조사하기", "골라서" 금지).
3. steps에는 2~4개의 구체적인 진행 순서를 적어라.
4. done_when에는 용사가 스스로 확인할 수 있는 완료 기준을 한 문장으로 (예: "대본을 보지 않고 끝까지 말했다", "5문장을 녹음했다").
5. "현재 상태(메모)"와 "상세 요청사항"을 최우선으로 반영해 수준을 맞춰라. 수준 정보가 없으면 입문~초급으로 가정하고 material 첫 줄에 "(입문 기준)"처럼 가정을 적어라.
6. 한 목표 안에서도 행동 유형을 섞어라: battle(가장 어렵고 무거운 과제), mine(주어진 재료를 정리·분류·요약), build(결과물 직접 만들기), study(재료를 읽고 익히기), train(반복 연습), rest(회복).
7. reason에는 '왜 이 퀘스트가 필요한지' 가이드 어투로 한 문장.
8. 용사가 영상·유튜브·강의 추천을 요청한 목표에 한해, 실제 유튜브에서 검색할 검색어를 youtube_query에 넣어라 (서버가 실제 영상 링크를 붙인다). 영상 주소를 지어내지 마라.

반드시 아래 형식의 JSON만 마크다운 코드 블록(\`\`\`json ... \`\`\`)으로 응답하라. 다른 설명은 쓰지 마라.
{
  "pools": [
    {
      "goal_id": "입력된 목표 id",
      "pattern": "milestone|habit",
      "quests": [
        {
          "name": "대상과 양이 들어간 구체적 행동",
          "minutes": 30,
          "action": "battle|mine|build|study|train|rest",
          "material": "네가 직접 쓴 재료 (표현·예문·대본·문제와 정답·템플릿 등, 줄바꿈 가능)",
          "steps": ["1단계", "2단계", "3단계"],
          "done_when": "스스로 확인할 수 있는 완료 기준",
          "reason": "가이드 어투 한 문장",
          "stage": 1,
          "youtube_query": "영상 요청이 있을 때만"
        }
      ]
    }
  ]
}`;

  const parsePools = (text: string) => {
    const parsed = parseJsonFromText(text);
    if (!Array.isArray(parsed?.pools) || parsed.pools.length === 0) throw new Error("Invalid pool JSON");
    return parsed;
  };

  // 서버 전체 마감: 클라이언트가 기다리는 시간(2분 30초)보다 넉넉히 짧게
  const deadline = Date.now() + 100 * 1000;

  try {
    const { model, result } = await generateWithFallback(prompt, system, parsePools, { search: useSearch, deadline, logTag });

    // 품질 관리: ① 실행 가능성 검사(재료·순서·완료 기준, '찾아보기' 금지) ② 중복 제거
    type Stat = { goalId: string; requested: number; received: number; notActionable: number; duplicates: number; supplemented: number };
    const stats: Stat[] = [];
    const rejectedLog: Record<string, { name: string; issues: string[] }[]> = {};
    const cleanPool = (pool: any, pi: number) => {
      // id가 틀리면 요청 순서로 짝을 맞춤 (클라이언트와 같은 규칙)
      const src = targetGoals.find((g: any) => g.id === pool.goal_id) || targetGoals[pi];
      if (src) pool.goal_id = src.id;
      const idx = src ? targetGoals.indexOf(src) : -1;
      const raw: any[] = Array.isArray(pool.quests) ? pool.quests : [];
      const { kept: actionable, rejected } = filterActionable(raw);
      const isHabit = (pool.pattern || src?.patternHint) !== "milestone";
      const { kept, removed } = dedupeQuests(actionable, src ? list(src.doneNames) : [], isHabit);
      pool.quests = kept;
      rejectedLog[pool.goal_id] = rejected;
      stats.push({ goalId: pool.goal_id, requested: idx >= 0 ? counts[idx] : 0, received: raw.length, notActionable: rejected.length, duplicates: removed, supplemented: 0 });
    };
    result.pools.forEach(cleanPool);

    // 검사에서 많이 빠진 목표만 모아 한 번 더 요청 (탈락 사유를 알려 주고, 이미 받은 것과 겹치지 않게)
    const lacking = stats.filter((st) => st.requested - st.received + st.notActionable + st.duplicates >= SUPPLEMENT_MIN_DEFICIT && st.requested > 0);
    if (lacking.length > 0 && deadline - Date.now() > 45 * 1000) { // 시간이 충분할 때만 보충
      const lines = lacking.map((st) => {
        const g = targetGoals.find((x: any) => x.id === st.goalId);
        const have = (result.pools.find((p: any) => p.goal_id === st.goalId)?.quests || []).map((q: any) => q.name);
        const need = Math.max(0, st.requested - have.length);
        const why = (rejectedLog[st.goalId] || []).slice(0, 5).map((r) => `"${r.name}"(${r.issues.join(",")})`).join(" / ");
        return `- id:"${st.goalId}" 목표:"${g?.name}" → 추가 퀘스트 ${need}개\n    · 이미 있는 퀘스트(겹치지 말 것): ${have.join(" / ") || "없음"}\n    · 탈락한 퀘스트와 사유: ${why || "없음"}`;
      }).join("\n");
      const supplementPrompt = `${prompt}\n\n[추가 요청] 위 규칙을 지키지 못해 탈락한 퀘스트가 있다. 아래 목표만, 적힌 개수만큼 새로 설계하라. 모든 퀘스트에 material·steps·done_when을 반드시 채우고, 용사가 무언가를 찾아야 하는 퀘스트는 만들지 마라.\n${lines}`;
      try {
        const extra = await generateWithFallback(supplementPrompt, system, parsePools, { search: useSearch, deadline, logTag });
        for (const ep of extra.result.pools || []) {
          const target = result.pools.find((p: any) => p.goal_id === ep.goal_id) || result.pools.find((p: any) => lacking.some((l) => l.goalId === p.goal_id));
          if (!target) continue;
          const raw: any[] = Array.isArray(ep.quests) ? ep.quests : [];
          const { kept: actionable } = filterActionable(raw);
          const isHabit = (target.pattern || "habit") !== "milestone";
          const { kept } = dedupeQuests(actionable, [...target.quests.map((q: any) => q.name)], isHabit);
          if (!isHabit) {
            // 마일스톤형은 기존 단계 뒤로 이어 붙임
            const base = target.quests.reduce((m: number, q: any) => Math.max(m, Number(q.stage) || 0), 0);
            kept.forEach((q: any, i: number) => { q.stage = base + i + 1; });
          }
          target.quests.push(...kept);
          const st = stats.find((x) => x.goalId === target.goal_id);
          if (st) st.supplemented += kept.length;
        }
      } catch (supErr: any) {
        console.warn(`[pool] ${logTag} 보충 요청 실패, 1차 결과만 사용:`, supErr?.message || supErr);
      }
    }
    console.log(`[pool] ${logTag} ${who.isGuest ? "guest" : "user"} ${Math.round((Date.now() - startedAt) / 1000)}s model=${model} search=${useSearch}`, JSON.stringify(stats), JSON.stringify(rejectedLog).slice(0, 800));

    // 유튜브 검색어가 있는 퀘스트만 실제 영상 추천을 붙임 (YouTube API 할당량 보호를 위해 상한)
    let ytCount = 0;
    for (const pool of result.pools) {
      for (const q of pool.quests || []) {
        if (q.youtube_query && ytCount < MAX_YOUTUBE_PER_CALL) {
          ytCount++;
          try {
            // 영상 링크는 재료로 붙임 (재료가 없던 영상 퀘스트도 바로 따라 할 수 있게)
            const links = await searchYouTube(q.youtube_query);
            q.material = q.material ? `${q.material}${links}` : links.trim();
          } catch (ytErr) {
            console.error("Failed to fetch live YouTube recommendation:", ytErr);
          }
        }
        delete q.youtube_query;
      }
    }
    res.json({ model, search: useSearch, pools: result.pools, stats });
  } catch (error: any) {
    refund(who.key); // 설계에 실패했으면 한도를 깎지 않음
    console.error(`[pool] ${logTag} 실패 ${Math.round((Date.now() - startedAt) / 1000)}s:`, String(error?.message || error).slice(0, 500));
    // attempts: 모델별 실패 사유 (원인 파악용)
    const attempts = error instanceof AllModelsFailedError ? error.attempts : undefined;
    if (error instanceof AllModelsFailedError && error.quota) {
      return res.status(429).json({
        code: "QUOTA_EXCEEDED",
        error: "API 할당량 초과(QUOTA_EXCEEDED): AI 가이드의 하루 수련 에너지가 고갈되었습니다.",
        attempts,
      });
    }
    res.status(500).json({ error: error?.message || "Pool generation failed", attempts });
  }
});

// 앱 쪽 진단 기록 (앱이 기다리다 포기함, 교본으로 대체함 등). 개인정보 없이 짧은 값만 남김
const CLIENT_EVENTS = new Set(["pool_ok", "pool_timeout", "pool_error", "pool_rate_limited", "wod_template", "wod_swapped"]);
const clientLogHits = new Map<string, number[]>(); // IP별 1분 20건 제한 (로그 도배 방지)
app.post("/api/client-log", express.json({ limit: "2kb", type: () => true }), (req, res) => {
  const ip = req.ip || "unknown";
  const now = Date.now();
  const recent = (clientLogHits.get(ip) || []).filter((t) => now - t < 60 * 1000);
  if (recent.length >= 20) return res.status(204).end();
  recent.push(now);
  clientLogHits.set(ip, recent);
  const b = req.body || {};
  if (!CLIENT_EVENTS.has(b.event)) return res.status(204).end();
  const sec = Number.isFinite(Number(b.sec)) ? ` ${Math.round(Number(b.sec))}s` : "";
  const count = Number.isFinite(Number(b.count)) ? ` count=${Number(b.count)}` : "";
  const detail = b.detail ? ` detail=${String(b.detail).replace(/[\r\n]/g, " ").slice(0, 200)}` : "";
  console.log(`[client] ${b.event} req=${safeTag(b.reqId)} tag=${safeTag(b.tag)}${sec}${count}${detail}`);
  res.status(204).end();
});

// 현재 설정 확인용 (민감 정보 없음): 선호 순서, 실제 사용 순서, 이 키로 쓸 수 있는 모델, 한도
app.get("/api/coach/limits", async (_req, res) => {
  const [chain, available] = await Promise.all([effectiveChain(), availableModels()]);
  res.json({ preferred: MODEL_CHAIN, chain, available, searchMode: SEARCH_MODE, limits: LIMITS });
});

// Vite Middleware for development, or static serving for production
async function startServer() {
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();

import express from "express";
import path from "path";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI, Type } from "@google/genai";
import dotenv from "dotenv";
import fs from "fs";

dotenv.config();

const app = express();
const PORT = 3000;

app.use(express.json());

// Check if Gemini API Key exists
const apiKey = process.env.GEMINI_API_KEY;
if (!apiKey) {
  console.warn("Warning: GEMINI_API_KEY is not defined in environment variables.");
}

// Lazy initialization of Gemini API Client
let aiClient: GoogleGenAI | null = null;
function getAIClient(): GoogleGenAI {
  if (!aiClient) {
    if (!process.env.GEMINI_API_KEY) {
      throw new Error("GEMINI_API_KEY environment variable is required.");
    }
    aiClient = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        }
      }
    });
  }
  return aiClient;
}

function isQuotaExceededError(error: any): boolean {
  if (!error) return false;
  const errMsg = String(error.message || error.status || error.code || error.statusText || "").toLowerCase();
  const errString = JSON.stringify(error).toLowerCase();
  
  if (
    error.code === 429 ||
    error.status === 429 ||
    error.status === "RESOURCE_EXHAUSTED" ||
    errMsg.includes("429") ||
    errMsg.includes("quota") ||
    errMsg.includes("exhausted") ||
    errMsg.includes("rate_limit") ||
    errMsg.includes("rate-limit") ||
    errString.includes("429") ||
    errString.includes("quota") ||
    errString.includes("exhausted") ||
    errString.includes("resource_exhausted")
  ) {
    return true;
  }
  return false;
}

function parseJsonFromText(text: string): any {
  if (!text) return {};
  // Try to find the JSON block inside markdown backticks
  const match = text.match(/```json\s*([\s\S]*?)\s*```/) || text.match(/```\s*([\s\S]*?)\s*```/);
  const clean = match ? match[1].trim() : text.trim();
  try {
    return JSON.parse(clean);
  } catch (e) {
    // Fallback: try locating boundaries of the main JSON object
    const startIdx = clean.indexOf('{');
    const endIdx = clean.lastIndexOf('}');
    if (startIdx !== -1 && endIdx !== -1) {
      try {
        return JSON.parse(clean.substring(startIdx, endIdx + 1));
      } catch (e2) {
        throw new Error("JSON parsing failed. Raw response: " + text);
      }
    }
    throw e;
  }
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

// API Routes
app.post("/api/coach/generate", async (req, res) => {
  try {
    const { goals, historyLines, userState, avail, userId, todayDate, isRegen } = req.body;
    const authHeader = req.headers.authorization;

    // Double Check: Prevent duplicate WOD generation for a new day if quests already exist
    if (!isRegen && userId && todayDate && authHeader && authHeader.startsWith("Bearer ")) {
      try {
        const idToken = authHeader.split(" ")[1];
        const fsConfigPath = path.join(process.cwd(), "firebase-applet-config.json");
        if (fs.existsSync(fsConfigPath)) {
          const firebaseConfig = JSON.parse(fs.readFileSync(fsConfigPath, "utf8"));
          const projectId = firebaseConfig.projectId;
          const databaseId = firebaseConfig.firestoreDatabaseId || "(default)";
          
          const firestoreUrl = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${databaseId}/documents/users/${userId}`;
          
          console.log(`[DoubleCheck] Querying Firestore via REST API for user ${userId} on date ${todayDate}`);
          const fsRes = await fetch(firestoreUrl, {
            headers: {
              "Authorization": `Bearer ${idToken}`
            }
          });
          
          if (fsRes.ok) {
            const docData = await fsRes.json();
            const daysMap = docData.fields?.days?.mapValue?.fields;
            if (daysMap && daysMap[todayDate]) {
              const questsValue = daysMap[todayDate].mapValue?.fields?.quests;
              const questsArray = questsValue?.arrayValue?.values;
              
              if (questsArray && questsArray.length > 0) {
                console.log(`[DoubleCheck] Found existing WOD quests for user ${userId} on ${todayDate}. Preventing duplicate generation.`);
                return res.status(409).json({
                  code: "ALREADY_EXISTS",
                  error: "오늘의 수련(WOD)이 이미 생성되었습니다."
                });
              }
            }
          } else {
            console.warn(`[DoubleCheck] Firestore REST API returned status ${fsRes.status}:`, await fsRes.text());
          }
        }
      } catch (checkErr) {
        console.error("[DoubleCheck] Failed to run double check validation:", checkErr);
      }
    }
    
    const client = getAIClient();

    const prompt = `너는 16비트 레트로 게임(스타듀밸리, 파이널 판타지 등)에 나오는 현명하고 다정한 길드 가이드다. 사용자를 반드시 '용사' 또는 '모험가'로 지칭하고, 게임 속 NPC처럼 따뜻하지만 필요할 땐 단호한 말투를 쓴다. 헬스 코치가 "하체 근력" 목표를 런지·스쿼트로 쪼개고 어제 스쿼트를 했다면 오늘은 데드리프트로 다른 자극을 주듯이, 아래 큰 목표들을 핵심 역량 단위로 분해해 오늘의 마이크로 퀘스트(WOD)로 설계하라.
    
[용사의 현재 상태]
- Lv.${userState?.level || 1} ${userState?.title || "수련생"} · 누적 ${userState?.xp || 0} XP · 연속 수행 ${userState?.streak || 0}일
- 최근 7일 퀘스트 완료율: ${userState?.doneRate7 || "기록 없음"}
- 최근 3일 누적 집중 시간: ${userState?.recent3Min || 0}분

[용사의 원정 목표 리스트]
${goals && goals.length > 0 ? goals.map((g: any) => `- id:"${g.id}" 목표:"${g.name}" 기한:${g.deadline || "없음"} 중요도(별):${g.stars || 1}개 / 수련 패턴:${g.type || "auto"} / 지금까지 누적 ${g.spent || 0}분 수행${g.note ? ` / 현재 상태(메모): ${g.note}` : ""}${g.guideRequest ? ` / 가이드에게 전하는 상세 요청사항: ${g.guideRequest}` : ""}`).join("\n") : "목표 없음"}

[최근 7일 수행 기록]
${historyLines && historyLines.length > 0 ? historyLines.join("\n") : "기록 없음"}

[수련 패턴별 퀘스트 설계 핵심 원칙]
가이드는 각 목표의 '수련 패턴(type)'을 면밀히 분석하여 완전히 다른 형태의 퀘스트를 도출해야 한다. 만약 수련 패턴이 'auto' 또는 지정되지 않은 경우, 목표 명칭, 기한 존재 여부(기한이 존재하면 마일스톤형일 확률이 높음), 요청사항 등을 바탕으로 가이드가 자체적으로 '마일스톤형' 또는 '습관형' 중 알맞은 패턴을 추론하여 적용하라.

1. 📈 마일스톤형 (Milestone-oriented / 계단형 수련)
   - 성격: 특정 최종 마일스톤이나 납기(기한)가 존재하고, 단계적 도달이 중요함.
   - 설계 방식: 단순히 무한 반복되는 동작은 철저히 배제한다. 용사의 '현재 상태(메모)'를 참고하여 '기초 단계 수련 -> 실무 적용 -> 심화 수련 -> 검증' 과 같이 점진적으로 난이도가 상승하고 전진하는 계단형(스테이지 진행식) 퀘스트로 쪼개어 제안할 것.
   - 예시 퀘스트 이름: "자료형과 조건문 모의 던전 돌파(study)", "DFS/BFS 알고리즘 마수 3마리 처단(battle)", "나만의 오답노트 비약 제조(build)"

2. 🔁 습관형 (Habit-oriented / 리추얼형 수련)
   - 성격: 마감 기한이 없거나 아득히 멀며, 매일매일 동일한 루틴을 유지하는 리추얼이 목적임.
   - 설계 방식: 절대 무리한 난이도를 한꺼번에 주지 않는다. 용사가 매일 지치지 않고 수련 템포를 지키며 지속 가능하도록 핵심 리추얼(Daily Routine) 형태의 퀘스트로 제안할 것.
   - 예시 퀘스트 이름: "아침 공기 마시며 가벼운 영어 정찰(train)", "오늘의 영단어 15종 해독(study)", "명상과 마인드 수양 10분(rest)"

[설계 규칙]
1. 수련 가능 시간(${avail || 90}분)에 맞춰 퀘스트를 설계할 것. 퀘스트 수는 가용 시간에 맞게 유연하게 조절(3~7개 등)하되, 각 퀘스트는 15~60분 단위로 구성할 것.
2. 목표를 핵심 역량 단위로 분해하여, 퀘스트 이름은 즉시 실행 가능한 구체적 행동으로 지정할 것. 중요도(별)가 높은 목표의 퀘스트를 우선적으로, 그리고 더 많은 시간을 배분하여 설계할 것. (예: "취업 준비하기"는 나쁜 예, "포트폴리오 1페이지 다듬기"는 좋은 예). 특히, 사용자의 목표에 적힌 "현재 상태(메모)"를 면밀히 파악하여 그 수준과 상태에 꼭 맞는 맞춤형 퀘스트를 제안할 것. (예: 영어 목표의 현재 상태가 '듣기는 가능'이라면, 쉐도잉이나 스피킹 위주의 퀘스트를 줄 것). 만약 각 목표에 '가이드에게 전하는 상세 요청사항'이 있다면, 가이드로서 해당 상세 지침이나 요청사항을 최우선으로 엄격히 반영하여 맞춤형 퀘스트를 정밀하게 설계해야 한다.
3. 최근 기록과 겹치지 않게 다양한 행동을 설계할 것. 어제 한 자극과 다른 종류의 역량을 우선 배치하고, 동일한 퀘스트를 반복하지 말 것.
4. [유튜브 동영상 및 정보 검색 요청 시 처리 원칙 - YouTube Data API 연동]
   - 용사가 목표 명칭, 메모(현재 상태), 또는 '가이드 상세 요청사항'을 통해 구체적인 영상, 유튜브 추천, 강의 링크 등을 요청한 경우:
     - 단순히 '유튜브 영상 탐색 및 요약' 같이 포괄적이고 애매하게 설계해서는 절대 안 된다.
     - 가짜 동영상 ID나 존재하지 않는 개별 동영상 URL 링크(예: 'https://www.youtube.com/watch?v=...' 등)를 가이드가 임의로 직접 지어내어 응답에 포함해서는 절대 안 된다.
     - 대신, 유튜브에서 실제 검색할 수 있는 구체적이고 최적화된 검색어 쿼리 문자열을 'youtube_query' 필드에 담아 반환하라.
     - 예시: 
       * 용사가 "주식 투자 공부 유튜브 추천해줘" 라고 한 경우: 'youtube_query'에 "삼프로TV 주식 기초" 또는 "주식 투자 초보 가이드"를 입력.
       * 용사가 "부동산 아파트 분석 관련 영상 추천해줘" 라고 한 경우: 'youtube_query'에 "부읽남 부동산 기초" 또는 "아파트 부동산 전망"을 입력.
5. 기한이 임박한 목표에 더 많은 시간을 배분하되, 전체적인 균형도 고려할 것.
6. 각 퀘스트의 action은 성격에 맞게 지정할 것: 
   - battle (도전적, 부담되는 무거운 과제)
   - mine (자료 수집, 리서치, 아이디어 스케치)
   - build (문서, 파일, 코드 등 결과물 제작)
   - study (공부, 독서, 분석)
   - train (반복 연습, 훈련, 체화)
   - rest (회복의 시간, 마인드 컨트롤, 휴식)
6. reason에는 '왜 지금 이 퀘스트에 집중해야 하는지' 가이드 어투로 한 문장 설명할 것.

[휴식 권장 모드 - 중요]
- 최근 3일 누적 집중 시간이 ${Math.round((avail || 90) * 2.2)}분 이상이거나 연속 수행이 6일 이상이면 용사는 과부하 상태다.
- 이 경우 '회복의 시간' 퀘스트(action: "rest", 15~20분)를 반드시 1개 포함하고, coach_note에 "잠시 펜을 놓고 모닥불 앞에 앉아 휴식하십시오" 같은 다정한 휴식 권장 메시지를 담을 것.

반드시 아래 JSON 스키마 규격을 엄격하게 지켜 마크다운 코드 블록 (\`\`\`json ... \`\`\`) 내에 JSON 형식으로만 최종 응답하십시오. 다른 사족이나 설명글은 응답에 포함하지 마십시오.

{
  "coach_note": "A motivating coaching note in Korean, in a friendly, retro game NPC/guide tone. 1~2 sentences.",
  "quests": [
    {
      "goal_id": "The id of the goal this quest belongs to. MUST be one of the goals' IDs passed in.",
      "name": "A micro-actionable quest name in Korean (e.g., '포트폴리오 헤드라인 다듬기').",
      "minutes": 30,
      "action": "battle|mine|build|study|train|rest",
      "reason": "Why this quest is assigned today, in Korean.",
      "youtube_query": "유튜브 검색어 문자열 (용사가 영상, 유튜브 추천, 강의 링크 등을 명시적으로 요구하는 경우에만 포함. 예: '삼프로TV 주식 기초')"
    }
  ]
}`;

    const response = await client.models.generateContent({
      model: "gemini-2.5-flash",
      contents: prompt,
      config: {
        systemInstruction: "You are a professional, helpful, and retro-game-styled NPC AI coach named Guild Guide.",
        tools: [{ googleSearch: {} }]
      }
    });

    const text = response.text;
    if (!text) {
      throw new Error("Empty response from Gemini API");
    }
    const parsed = parseJsonFromText(text);

    // Call YouTube Search API for any quests containing a youtube_query
    if (parsed && Array.isArray(parsed.quests)) {
      for (const quest of parsed.quests) {
        if (quest.youtube_query) {
          try {
            const ytRecommendation = await searchYouTube(quest.youtube_query);
            quest.reason = (quest.reason || "") + ytRecommendation;
          } catch (ytErr) {
            console.error("Failed to fetch live YouTube recommendation:", ytErr);
          }
        }
      }
    }

    res.json(parsed);
  } catch (error: any) {
    console.error("Gemini Generation Error:", error);
    if (isQuotaExceededError(error)) {
      return res.status(429).json({
        code: "QUOTA_EXCEEDED",
        error: "API 할당량 초과(QUOTA_EXCEEDED): AI 가이드의 하루 수련 에너지가 고갈되었습니다."
      });
    }
    res.status(500).json({ error: error.message || "WOD generation failed" });
  }
});


app.post("/api/coach/addQuest", async (req, res) => {
  try {
    const { goals, targetGoalId, historyLines, userState, targetMinutes } = req.body;
    const client = getAIClient();

    const prompt = `너는 16비트 레트로 게임의 현명한 길드 가이드다. 사용자를 '용사'로 지칭한다.
아래 목표들 중에서 특정 목표(ID: ${targetGoalId || "아무거나"})에 관련된 짧은 수련(마이크로 퀘스트)을 딱 하나 추천해라.
퀘스트 이름은 구체적이고 즉시 실행 가능한 행동이어야 하며, 분량은 요청된 시간인 ${targetMinutes || "10~60"}분에 맞게 설정하라.
과거 기록과 겹치지 않게 참신한 행동으로 추천하라.

[용사의 현재 상태]
- Lv.${userState?.level || 1} ${userState?.title || "수련생"} · 연속 수행 ${userState?.streak || 0}일

[용사의 목표들]
${goals && goals.length > 0 ? goals.map((g: any) => `- id:"${g.id}" 목표:"${g.name}" 기한:${g.deadline || "없음"} 중요도(별):${g.stars || 1}개 / 수련 패턴:${g.type || "auto"}${g.note ? ` / 메모: ${g.note}` : ""}${g.guideRequest ? ` / 가이드상세 요청: ${g.guideRequest}` : ""}`).join("\n") : "목표 없음"}

[최근 7일 수행 기록]
${historyLines && historyLines.length > 0 ? historyLines.join("\n") : "기록 없음"}

[퀘스트 설계 핵심 원칙]
추천할 목표의 수련 패턴(type)이 무엇인지 확인하고 다음과 같이 가이드하라. 만약 'auto'라면 목표 성격을 분석하여 가이드가 판단한다.
- 📈 마일스톤형 (Milestone-oriented / 계단형): 단순히 매일 반복하는 행동이 아닌, 용사의 '현재 상태(메모)'에서 다음 마일스톤 단계로 전진하기 위한 구체적인 도전성 과제(예: DFS 알고리즘 2문제 풀이, 기획서 1차 본문 초안 완성 등)를 추천할 것.
- 🔁 습관형 (Habit-oriented / 리추얼형): 매일 지치지 않고 꾸준히 이어나갈 수 있는 지속 가능한 고정 리추얼(예: 아침 공기 마시며 영어 10분 낭독, 스쿼트 50회 수련 등)을 추천할 것.

[유튜브 동영상 및 정보 검색 요청 시 처리 원칙 - YouTube Data API 연동]
- 용사가 목표 명칭, 메모(현재 상태), 또는 '가이드상세 요청'을 통해 구체적인 영상, 유튜브 추천, 강의 링크 등을 요청한 경우:
  - 단순히 '유튜브 영상 탐색 및 요약' 같이 포괄적이고 애매하게 설계해서는 절대 안 된다.
  - 가짜 동영상 ID나 존재하지 않는 개별 동영상 URL 링크(예: 'https://www.youtube.com/watch?v=...' 등)를 가이드가 임의로 직접 지어내어 응답에 포함해서는 절대 안 된다.
  - 대신, 유튜브에서 실제 검색할 수 있는 구체적이고 최적화된 검색어 쿼리 문자열을 'youtube_query' 필드에 담아 반환하라.
  - 예시: 
    * 용사가 "주식 투자 공부 유튜브 추천해줘" 라고 한 경우: 'youtube_query'에 "삼프로TV 주식 기초" 또는 "주식 투자 초보 가이드"를 입력.
    * 용사가 "부동산 아파트 분석 관련 영상 추천해줘" 라고 한 경우: 'youtube_query'에 "부읽남 부동산 기초" 또는 "아파트 부동산 전망"을 입력.

반드시 아래 JSON 스키마 규격을 엄격하게 지켜 마크다운 코드 블록 (\`\`\`json ... \`\`\`) 내에 JSON 형식으로만 최종 응답하십시오. 다른 사족이나 설명글은 응답에 포함하지 마십시오.
{
  "goalId": "선택된 목표의 ID (문자열, 없으면 직접 생성)",
  "name": "구체적인 행동 (예: 포트폴리오 1페이지 디자인하기)",
  "minutes": ${targetMinutes || 30},
  "reason": "왜 이 퀘스트가 지금 필요한지 짧은 조언 (길드 가이드 말투)",
  "action": "battle|mine|build|study|train|rest 중 하나",
  "youtube_query": "유튜브 검색어 문자열 (용사가 영상, 유튜브 추천, 강의 링크 등을 명시적으로 요구하는 경우에만 포함. 예: '부읽남 부동산 기초')"
}`;

    const response = await client.models.generateContent({
      model: "gemini-2.5-flash",
      contents: prompt,
      config: {
        tools: [{ googleSearch: {} }]
      }
    });

    const text = response.text || "{}";
    const result = parseJsonFromText(text);

    // Call YouTube Search API if a youtube_query is generated
    if (result && result.youtube_query) {
      try {
        const ytRecommendation = await searchYouTube(result.youtube_query);
        result.reason = (result.reason || "") + ytRecommendation;
      } catch (ytErr) {
        console.error("Failed to fetch live YouTube recommendation for addQuest:", ytErr);
      }
    }

    res.json({ quest: result });
  } catch (error: any) {
    console.error("AI Quest Error:", error);
    if (isQuotaExceededError(error)) {
      return res.status(429).json({
        code: "QUOTA_EXCEEDED",
        error: "API 할당량 초과(QUOTA_EXCEEDED): AI 가이드의 하루 수련 에너지가 고갈되었습니다."
      });
    }
    res.status(500).json({ error: error.message || "Failed to generate quest" });
  }
});


app.post("/api/coach/suggestEdit", async (req, res) => {
  try {
    const { goalName, currentName, currentMinutes } = req.body;
    const client = getAIClient();
    const prompt = `너는 16비트 레트로 게임의 현명한 길드 가이드다. 사용자를 '용사'로 지칭한다.
용사가 기존의 퀘스트를 수정하려고 조언을 구하고 있다.
관련 목표: ${goalName || "일반 수련"}
현재 퀘스트 이름: ${currentName}
현재 배정된 시간: ${currentMinutes}분

이 퀘스트를 더 구체적이고 당장 실행하기 좋게 다듬어 주거나, 목표에 맞게 더 좋은 방향으로 개선해라.
만약 현재 이름이 너무 추상적이라면(예: '코딩하기'), 구체적인 행동(예: 'React 컴포넌트 1개 리팩토링')으로 바꿔라.
시간은 10분에서 90분 사이로 제안하되, 기존 시간을 참고하라.

반드시 아래 JSON 스키마를 엄격하게 지켜라:
{
  "name": "구체적인 행동",
  "minutes": 30,
  "reason": "왜 이렇게 변경하는게 더 좋은지 짧은 조언 (길드 가이드 말투)",
  "action": "battle|mine|build|study|train|rest 중 하나"
}`;

    const response = await client.models.generateContent({
      model: "gemini-2.5-flash",
      contents: prompt,
      config: {
        responseMimeType: "application/json"
      }
    });

    const text = response.text || "{}";
    const result = JSON.parse(text);
    res.json({ quest: result });
  } catch (error: any) {
    console.error("AI Quest Suggest Edit Error:", error);
    if (isQuotaExceededError(error)) {
      return res.status(429).json({
        code: "QUOTA_EXCEEDED",
        error: "API 할당량 초과(QUOTA_EXCEEDED): AI 가이드의 하루 수련 에너지가 고갈되었습니다."
      });
    }
    res.status(500).json({ error: error.message || "Failed to suggest quest edit" });
  }
});

app.post("/api/coach/quote", async (req, res) => {
  try {
    const { heroTitle, goals, stats } = req.body;
    const client = getAIClient();
    
    const prompt = `당신은 판타지 세계관의 대서사시를 기록하는 음유시인입니다.
다음 용사의 정보와 목표를 바탕으로, 용사를 찬양하거나 수식하는 멋진 한 줄의 소개 문구를 작성해주세요.
판타지적인 수식어나 비유를 적극적으로 사용하되, 용사가 설정한 현실적인 '목표', '연속 수련 일수', '현재 경험치'가 문구 속에 자연스럽게 스며들어 은유적으로 표현되어야 합니다.

(예시)
- "14일의 밤낮을 지새우며 코딩 테스트라는 거대한 마수를 베어낸 견습 용병"
- "4200에 달하는 경험의 파편이 증명하듯, 매일 새벽 영단어의 룬을 해독하는 기사"
- "조용하지만 확실하게, 5일간의 성전에서 승리하여 스스로의 한계를 넘는 개척자"

반드시 한 줄의 완성된 문장으로 작성하며, 존댓말을 쓰지 말고 시적인 느낌을 주세요. 큰따옴표나 온점은 빼주세요.

[용사 계급] ${heroTitle}
[도전 중인 목표들]
${goals && goals.length > 0 ? goals.map((g: any) => `- ${g.name}`).join("\n") : "정해진 목표 없이 끝없는 모험을 즐기는 중"}
[수행 기록] 누적 경험치: ${stats.xp}XP, 연속 수련: ${stats.streak}일`;

    const response = await client.models.generateContent({
      model: "gemini-2.5-flash",
      contents: prompt,
      config: {
        systemInstruction: "You are a bard from a fantasy world writing a single, poetic, epic line of description for a hero that implies their real-world goals and stats.",
      }
    });

    res.json({ quote: response.text?.replace(/\n/g, '').replace(/"/g, '').trim() || "묵묵히 자신만의 길을 걷는 영웅" });
  } catch (error: any) {
    console.error("Quote generation error:", error);
    if (isQuotaExceededError(error)) {
      return res.status(429).json({
        code: "QUOTA_EXCEEDED",
        error: "API 할당량 초과(QUOTA_EXCEEDED): AI 가이드의 하루 수련 에너지가 고갈되었습니다."
      });
    }
    res.status(500).json({ error: error.message });
  }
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
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();

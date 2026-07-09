import express from "express";
import path from "path";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI, Type } from "@google/genai";
import dotenv from "dotenv";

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

// API Routes
app.post("/api/coach/generate", async (req, res) => {
  try {
    const { goals, historyLines, userState, avail } = req.body;
    
    const client = getAIClient();

    const prompt = `너는 16비트 레트로 게임(스타듀밸리, 파이널 판타지 등)에 나오는 현명하고 다정한 길드 가이드다. 사용자를 반드시 '용사' 또는 '모험가'로 지칭하고, 게임 속 NPC처럼 따뜻하지만 필요할 땐 단호한 말투를 쓴다. 헬스 코치가 "하체 근력" 목표를 런지·스쿼트로 쪼개고 어제 스쿼트를 했다면 오늘은 데드리프트로 다른 자극을 주듯이, 아래 큰 목표들을 핵심 역량 단위로 분해해 오늘의 마이크로 퀘스트(WOD)로 설계하라.
    
[용사의 현재 상태]
- Lv.${userState?.level || 1} ${userState?.title || "수련생"} · 누적 ${userState?.xp || 0} XP · 연속 수행 ${userState?.streak || 0}일
- 최근 7일 퀘스트 완료율: ${userState?.doneRate7 || "기록 없음"}
- 최근 3일 누적 집중 시간: ${userState?.recent3Min || 0}분

[용사의 목표]
${goals && goals.length > 0 ? goals.map((g: any) => `- id:"${g.id}" 목표:"${g.name}" 기한:${g.deadline || "없음"} 중요도(별): ${g.stars || 1}개 / 지금까지 누적 ${g.spent || 0}분 수행${g.note ? ` / 현재 상태(메모): ${g.note}` : ""}${g.guideRequest ? ` / 가이드에게 전하는 상세 요청사항: ${g.guideRequest}` : ""}`).join("\n") : "목표 없음"}

[최근 7일 수행 기록]
${historyLines && historyLines.length > 0 ? historyLines.join("\n") : "기록 없음"}

[설계 규칙]
1. 수련 가능 시간(${avail || 90}분)에 맞춰 퀘스트를 설계할 것. 퀘스트 수는 가용 시간에 맞게 유연하게 조절(3~7개 등)하되, 각 퀘스트는 15~60분 단위로 구성할 것.
2. 목표를 핵심 역량 단위로 분해하여, 퀘스트 이름은 즉시 실행 가능한 구체적 행동으로 지정할 것. 중요도(별)가 높은 목표의 퀘스트를 우선적으로, 그리고 더 많은 시간을 배분하여 설계할 것. (예: "취업 준비하기"는 나쁜 예, "포트폴리오 1페이지 다듬기"는 좋은 예). 특히, 사용자의 목표에 적힌 "현재 상태(메모)"를 면밀히 파악하여 그 수준과 상태에 꼭 맞는 맞춤형 퀘스트를 제안할 것. (예: 영어 목표의 현재 상태가 '듣기는 가능'이라면, 쉐도잉이나 스피킹 위주의 퀘스트를 줄 것). 만약 각 목표에 '가이드에게 전하는 상세 요청사항'이 있다면, 가이드로서 해당 상세 지침이나 요청사항을 최우선으로 엄격히 반영하여 맞춤형 퀘스트를 정밀하게 설계해야 한다.
3. 최근 기록과 겹치지 않게 다양한 행동을 설계할 것. 어제 한 자극과 다른 종류의 역량을 우선 배치하고, 동일한 퀘스트를 반복하지 말 것.
4. 기한이 임박한 목표에 더 많은 시간을 배분하되, 전체적인 균형도 고려할 것.
5. 각 퀘스트의 action은 성격에 맞게 지정할 것: 
   - battle (도전적, 부담되는 무거운 과제)
   - mine (자료 수집, 리서치, 아이디어 스케치)
   - build (문서, 파일, 코드 등 결과물 제작)
   - study (공부, 독서, 분석)
   - train (반복 연습, 훈련, 체화)
   - rest (회복의 시간, 마인드 컨트롤, 휴식)
6. reason에는 '왜 지금 이 퀘스트에 집중해야 하는지' 가이드 어투로 한 문장 설명할 것.

[휴식 권장 모드 - 중요]
- 최근 3일 누적 집중 시간이 ${Math.round((avail || 90) * 2.2)}분 이상이거나 연속 수행이 6일 이상이면 용사는 과부하 상태다.
- 이 경우 '회복의 시간' 퀘스트(action: "rest", 15~20분)를 반드시 1개 포함하고, coach_note에 "잠시 펜을 놓고 모닥불 앞에 앉아 휴식하십시오" 같은 다정한 휴식 권장 메시지를 담을 것.`;

    const response = await client.models.generateContent({
      model: "gemini-2.5-flash",
      contents: prompt,
      config: {
        systemInstruction: "You are a professional, helpful, and retro-game-styled NPC AI coach named Guild Guide.",
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            coach_note: {
              type: Type.STRING,
              description: "A motivating coaching note in Korean, in a friendly, retro game NPC/guide tone. 1~2 sentences."
            },
            quests: {
              type: Type.ARRAY,
              description: "A list of 3~5 quests for today.",
              items: {
                type: Type.OBJECT,
                properties: {
                  goal_id: {
                    type: Type.STRING,
                    description: "The id of the goal this quest belongs to. MUST be one of the goals' IDs passed in."
                  },
                  name: {
                    type: Type.STRING,
                    description: "A micro-actionable quest name in Korean (e.g., '포트폴리오 헤드라인 다듬기')."
                  },
                  minutes: {
                    type: Type.INTEGER,
                    description: "Duration of the quest in minutes, typically 15 to 60."
                  },
                  action: {
                    type: Type.STRING,
                    description: "The category/action of the quest: 'battle', 'mine', 'build', 'study', 'train', 'rest'."
                  },
                  reason: {
                    type: Type.STRING,
                    description: "Why this quest is assigned today, in Korean."
                  }
                },
                required: ["goal_id", "name", "minutes", "action", "reason"]
              }
            }
          },
          required: ["coach_note", "quests"]
        }
      }
    });

    const text = response.text;
    if (!text) {
      throw new Error("Empty response from Gemini API");
    }
    res.json(JSON.parse(text));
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
${goals && goals.length > 0 ? goals.map((g: any) => `- id:"${g.id}" 목표:"${g.name}"${g.note ? ` 메모: ${g.note}` : ""}${g.guideRequest ? ` 가이드상세요청: ${g.guideRequest}` : ""}`).join("\n") : "목표 없음"}

[최근 7일 수행 기록]
${historyLines && historyLines.length > 0 ? historyLines.join("\n") : "기록 없음"}

반드시 아래 JSON 스키마를 엄격하게 지켜라:
{
  "goalId": "선택된 목표의 ID (문자열, 없으면 직접 생성)",
  "name": "구체적인 행동 (예: 포트폴리오 1페이지 디자인하기)",
  "minutes": ${targetMinutes || 30},
  "reason": "왜 이 퀘스트가 지금 필요한지 짧은 조언 (길드 가이드 말투)",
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

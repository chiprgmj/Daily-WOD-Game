import { useState, useEffect, useRef } from "react";
import { auth, db, googleProvider, signInWithPopup, signOut, onAuthStateChanged, doc, setDoc, onSnapshot, User, getDoc, deleteDoc } from "./firebase";

// ─────────────────────────────────────────────
// 데일리 퀘스트 WOD v2 — AI 코치가 큰 목표를 오늘의 퀘스트로 쪼개주는 앱
// ─────────────────────────────────────────────

interface Goal {
  id: string;
  name: string;
  deadline: string | null;
  note: string;
  color: string;
  stars?: number;
  guideRequest?: string;
  type?: "milestone" | "habit" | "auto";
  status?: "active" | "completed" | "failed";
}

interface Quest {
  id: string;
  goalId: string;
  name: string;
  minutes: number;
  action: string;
  reason: string;
  color: string;
  done: boolean;
}

interface DayEntry {
  quests: Quest[];
  coachNote: string;
  bonus: boolean;
  penalized?: boolean;
  freeAdds?: number;
  regenCount?: number;
}

interface ItemsMap {
  [itemId: string]: number;
}

interface ItemDef {
  id: string;
  emoji: string;
  name: string;
  rarity: "common" | "rare" | "epic" | "legendary";
}


interface Hero {
  id: string;
  title: string;
  avatar: string;
  town: string;
  xp: number;
  level: number;
  reincarnatedAt: string;
  gender?: "M" | "F";
}

interface PointLog {
  id: string;
  amount: number;
  description: string;
  timestamp: string;
}

const C = {
  bg: "#0C0F16",
  card: "#12151F",
  cardSoft: "#1C2130",
  line: "#2E3650",
  gold: "#E8B44C",
  goldDim: "#8A6B2E",
  green: "#7BC98F",
  red: "#E07A6B",
  blue: "#6FA8DC",
  text: "#EDEAE0",
  sub: "#8B93A7",
};

const GOAL_COLORS = ["#E8B44C", "#7BC98F", "#6FA8DC", "#C08BD6", "#E07A6B", "#5FC9C0"];

// 포인트 경제: 소모 비용과 보상
const COST = { EDIT: 10, ADD: 5, DELETE: 15, REGEN: 20 };
const REWARD = { QUEST: 15, ALLCLEAR: 30 };
// 미수행 패널티: 지난 날 미완료 퀘스트 1개당 차감 (하루 상한 있음)
const PENALTY = { PER_QUEST: 5, DAILY_CAP: 15 };
// 시작 지원 포인트
const START_POINTS = 100;

// 캐릭터 성장 라인: 꼬마 수련생 → 모험가 → 전설의 용사로 진화
const BGM_TRACKS = [
  "/1.Hidden Village at Dawn.mp3",
  "/2.Campfire Chronicles.mp3",
  "/3.Pixel Campfire Tales.mp3",
  "/4.Mercenary Guild.mp3"
];

const getBGM = (reincarnationCount: number) => {
  return encodeURI(BGM_TRACKS[Math.min(reincarnationCount, BGM_TRACKS.length - 1)]);
};

const TOWNS = [
  "고요한 시작의 숲",
  "여명의 전초기지",
  "활기찬 야영지",
  "먼지 낀 용병 길드",
  "떠들썩한 주점 뒷골목",
  "상업 도시의 광장",
  "검은 모루 대장간",
  "새벽 기사단의 전초기지",
  "은빛 성채의 훈련소",
  "찬란한 왕궁 수비대",
  "비밀스러운 마법탑",
  "고대의 대도서관",
  "수정 골짜기 피난처",
  "비룡의 둥지",
  "천공의 부유성",
  "정령들의 성소",
  "시간의 균열 지대",
  "구름 위의 판테온",
  "별무리의 요람",
  "끝없는 은하의 심장",
  "차원의 끝자락"
];

const getTown = (reincarnationCount: number) => {
  return TOWNS[Math.min(reincarnationCount, TOWNS.length - 1)];
};

const LEVELS = [
  { xp: 0, title: "무명의 개척자", avatar: "🧒" },
  { xp: 120, title: "수련생", avatar: "🧑🎒" },
  { xp: 360, title: "견습 모험가", avatar: "🧑🌾" },
  { xp: 720, title: "초보 용병", avatar: "🗡️" },
  { xp: 1200, title: "숙련된 용병", avatar: "🤺" },
  { xp: 1800, title: "모험가", avatar: "🥷" },
  { xp: 2500, title: "베테랑 모험가", avatar: "🏹" },
  { xp: 3300, title: "기사", avatar: "🛡️" },
  { xp: 4200, title: "정예 기사", avatar: "⚔️" },
  { xp: 5200, title: "왕실 근위대", avatar: "🏰" },
  { xp: 6400, title: "마스터", avatar: "🧝" },
  { xp: 7800, title: "그랜드 마스터", avatar: "🧙" },
  { xp: 9400, title: "영웅", avatar: "🦸" },
  { xp: 11200, title: "대영웅", avatar: "🦹" },
  { xp: 13200, title: "전설", avatar: "🤴" },
  { xp: 15400, title: "신화", avatar: "🧞" },
  { xp: 18000, title: "불멸자", avatar: "🧛" },
  { xp: 21000, title: "반신", avatar: "👼" },
  { xp: 25000, title: "초월자", avatar: "🌌" },
  { xp: 30000, title: "우주의 지배자", avatar: "👑" },
];

// 아이템 희귀도: 드롭 확률과 표시 색상
const RARITY: Record<string, { label: string; color: string; value: number }> = {
  common:    { label: "일반", color: "#8B93A7", value: 5 },
  rare:      { label: "레어", color: "#6FA8DC", value: 15 },
  epic:      { label: "에픽", color: "#C08BD6", value: 50 },
  legendary: { label: "전설", color: "#E8B44C", value: 200 },
};

// 랜덤 드롭 아이템 도감: 엉뚱하지만 재미있는 전리품들
const ITEMS: ItemDef[] = [
  { id: "potato", emoji: "🥔", name: "그냥 감자", rarity: "common" },
  { id: "sock", emoji: "🧦", name: "구멍 난 양말 한 짝", rarity: "common" },
  { id: "rock", emoji: "🪨", name: "어디서나 볼 수 있는 돌", rarity: "common" },
  { id: "baguette", emoji: "🥖", name: "무기로도 쓰는 바게트", rarity: "common" },
  { id: "log", emoji: "🪵", name: "지극히 평범한 통나무", rarity: "common" },
  { id: "water", emoji: "💧", name: "성수 한 방울", rarity: "rare" },
  { id: "feather", emoji: "🪶", name: "그리폰의 깃털", rarity: "rare" },
  { id: "ring", emoji: "💍", name: "녹슨 은반지", rarity: "rare" },
  { id: "potion", emoji: "🧪", name: "정체불명의 포션", rarity: "rare" },
  { id: "scroll", emoji: "📜", name: "낡은 주문서", rarity: "rare" },
  { id: "crown", emoji: "👑", name: "고블린 왕의 왕관", rarity: "epic" },
  { id: "sword", emoji: "🗡️", name: "용사의 낡은 검", rarity: "epic" },
  { id: "shield", emoji: "🛡️", name: "부서진 용의 방패", rarity: "epic" },
  { id: "gem", emoji: "💎", name: "영롱한 푸른 보석", rarity: "legendary" },
  { id: "dragon", emoji: "🐲", name: "아기 드래곤의 비늘", rarity: "legendary" },
  { id: "bone", emoji: "🦴", name: "알 수 없는 뼈다귀", rarity: "common" },
  { id: "apple", emoji: "🍎", name: "벌레 먹은 사과", rarity: "common" },
  { id: "mushroom", emoji: "🍄", name: "수상한 버섯", rarity: "common" },
  { id: "flower", emoji: "🌸", name: "길가의 야생화", rarity: "common" },
  { id: "leaf", emoji: "🍂", name: "마른 낙엽", rarity: "common" },
  { id: "shell", emoji: "🐚", name: "바스라진 조개껍질", rarity: "common" },
  { id: "coin", emoji: "💰", name: "찌그러진 동전", rarity: "common" },
  { id: "nail", emoji: "🔩", name: "녹슨 못", rarity: "common" },
  { id: "string", emoji: "🧵", name: "엉킨 실타래", rarity: "common" },
  { id: "bottle", emoji: "🍾", name: "빈 유리병", rarity: "common" },
  { id: "candle", emoji: "🕯️", name: "타다 남은 양초", rarity: "common" },
  { id: "key", emoji: "🔑", name: "어디 쓰일지 모르는 열쇠", rarity: "common" },
  { id: "book", emoji: "📖", name: "찢어진 페이지", rarity: "common" },
  { id: "map", emoji: "🗺️", name: "알아볼 수 없는 지도", rarity: "common" },
  { id: "cheese", emoji: "🧀", name: "구멍난 치즈", rarity: "common" },
  { id: "carrot", emoji: "🥕", name: "토끼가 남긴 당근", rarity: "common" },
  { id: "egg", emoji: "🥚", name: "조금 금이 간 알", rarity: "common" },
  { id: "bread", emoji: "🍞", name: "돌덩이 같은 빵", rarity: "common" },
  { id: "meat", emoji: "🍖", name: "누군가 먹다 만 고기", rarity: "common" },
  { id: "fish", emoji: "🐟", name: "마른 생선", rarity: "common" },
  { id: "net", emoji: "🕸️", name: "끈적한 거미줄", rarity: "common" },
  { id: "dust", emoji: "💨", name: "한 줌의 먼지", rarity: "common" },
  { id: "ash", emoji: "🌋", name: "식어버린 화산재", rarity: "common" },
  { id: "sand", emoji: "🏜️", name: "신발에 들어간 모래", rarity: "common" },
  { id: "snow", emoji: "❄️", name: "녹지 않는 눈송이", rarity: "common" },
  { id: "ice", emoji: "🧊", name: "투명한 얼음조각", rarity: "common" },
  { id: "crystal", emoji: "🔮", name: "탁한 수정", rarity: "common" },
  { id: "glass", emoji: "🥃", name: "깨진 유리 조각", rarity: "common" },
  { id: "mirror", emoji: "🪞", name: "금 간 거울", rarity: "common" },
  { id: "comb", emoji: "🪮", name: "이 빠진 빗", rarity: "common" },
  { id: "horn", emoji: "📯", name: "사냥꾼의 뿔피리", rarity: "rare" },
  { id: "bell", emoji: "🔔", name: "녹슨 종", rarity: "rare" },
  { id: "compass", emoji: "🧭", name: "고장난 나침반", rarity: "rare" },
  { id: "telescope", emoji: "🔭", name: "먼지 낀 망원경", rarity: "rare" },
  { id: "hourglass", emoji: "⏳", name: "시간이 멈춘 모래시계", rarity: "rare" },
  { id: "scale", emoji: "⚖️", name: "기울어진 저울", rarity: "rare" },
  { id: "lantern", emoji: "🏮", name: "기름 없는 랜턴", rarity: "rare" },
  { id: "torch", emoji: "🔥", name: "꺼지지 않는 불꽃", rarity: "rare" },
  { id: "flashlight", emoji: "🔦", name: "마력 깃든 손전등", rarity: "rare" },
  { id: "gem_red", emoji: "♦️", name: "붉은 결정의 파편", rarity: "rare" },
  { id: "gem_blue", emoji: "🔷", name: "푸른 마나석", rarity: "rare" },
  { id: "gem_green", emoji: "🔶", name: "황록색 호박석", rarity: "rare" },
  { id: "clover", emoji: "🍀", name: "네잎 클로버", rarity: "rare" },
  { id: "star", emoji: "⭐", name: "별똥별 조각", rarity: "rare" },
  { id: "moon", emoji: "🌙", name: "달빛 맺힌 이슬", rarity: "rare" },
  { id: "sun", emoji: "☀️", name: "햇살 담긴 구슬", rarity: "rare" },
  { id: "cloud", emoji: "☁️", name: "병에 담긴 구름", rarity: "rare" },
  { id: "lightning", emoji: "⚡", name: "번개가 친 자리의 흙", rarity: "rare" },
  { id: "wind", emoji: "🌪️", name: "바람의 숨결", rarity: "rare" },
  { id: "rain", emoji: "💧", name: "천년 묵은 빗방울", rarity: "rare" },
  { id: "fire", emoji: "🔥", name: "용암의 잔해", rarity: "rare" },
  { id: "heart", emoji: "❤️", name: "생명의 조각", rarity: "rare" },
  { id: "skull", emoji: "💀", name: "저주받은 해골", rarity: "rare" },
  { id: "ghost", emoji: "👻", name: "길 잃은 유령", rarity: "rare" },
  { id: "alien", emoji: "👽", name: "외계의 금속", rarity: "rare" },
  { id: "robot", emoji: "🤖", name: "태엽 인형의 심장", rarity: "rare" },
  { id: "ufo", emoji: "🛸", name: "미확인 비행 물체의 부품", rarity: "rare" },
  { id: "rocket", emoji: "🚀", name: "소형 로켓 추진기", rarity: "rare" },
  { id: "satellite", emoji: "🛰️", name: "인공위성의 파편", rarity: "rare" },
  { id: "planet", emoji: "🪐", name: "작은 행성 모형", rarity: "rare" },
  { id: "helmet", emoji: "🪖", name: "투사의 찌그러진 투구", rarity: "epic" },
  { id: "armor", emoji: "🦺", name: "빛바랜 미스릴 갑옷", rarity: "epic" },
  { id: "gloves", emoji: "🧤", name: "대마법사의 장갑", rarity: "epic" },
  { id: "boots", emoji: "🥾", name: "바람을 가르는 장화", rarity: "epic" },
  { id: "cape", emoji: "🦸", name: "투명 망토 조각", rarity: "epic" },
  { id: "staff", emoji: "🪄", name: "현자의 지팡이", rarity: "epic" },
  { id: "bow", emoji: "🏹", name: "엘프의 활", rarity: "epic" },
  { id: "arrow", emoji: "💘", name: "사랑의 큐피드 화살", rarity: "epic" },
  { id: "axe", emoji: "🪓", name: "드워프의 전투도끼", rarity: "epic" },
  { id: "hammer", emoji: "🔨", name: "토르의 장난감 망치", rarity: "epic" },
  { id: "whip", emoji: "🪢", name: "인디아나의 채찍", rarity: "epic" },
  { id: "boomerang", emoji: "🪃", name: "돌아오지 않는 부메랑", rarity: "epic" },
  { id: "slingshot", emoji: "🪀", name: "다윗의 새총", rarity: "epic" },
  { id: "gun", emoji: "🔫", name: "스페이스 건", rarity: "epic" },
  { id: "bomb", emoji: "💣", name: "시한 폭탄", rarity: "epic" },
  { id: "dynamite", emoji: "🧨", name: "다이너마이트 묶음", rarity: "epic" },
  { id: "poison", emoji: "🧪", name: "맹독 버섯 추출물", rarity: "epic" },
  { id: "antidote", emoji: "💊", name: "만병 통치약", rarity: "epic" },
  { id: "bandage", emoji: "🩹", name: "요정의 재생 붕대", rarity: "epic" },
  { id: "syringe", emoji: "💉", name: "강화 아드레날린", rarity: "epic" },
  { id: "excalibur", emoji: "🗡️", name: "성검 엑스칼리버", rarity: "legendary" },
  { id: "aegis", emoji: "🛡️", name: "이지스의 방패", rarity: "legendary" },
  { id: "mjolnir", emoji: "🔨", name: "묠니르", rarity: "legendary" },
  { id: "gungnir", emoji: "🏹", name: "궁니르", rarity: "legendary" },
  { id: "triforce", emoji: "🔺", name: "트라이포스의 조각", rarity: "legendary" },
];
// 드롭 확률: 완료 시 40% (올클리어는 100%), 희귀도는 가중 추첨
const DROP_RATE = 0.4;

const PALETTE: Record<string, string> = {
  h: "#5C3A21", s: "#F1C27D", c: "#A3A3A3", p: "#5E4B3C", b: "#2D231C",
  L: "#8B5A2B", I: "#C0C0C0", D: "#6A6A6A", W: "#FFFFFF", G: "#E8B44C",
  H: "#D32F2F", S: "#8B5A2B", O: "#111111", M: "#4FC3F7", ".": "transparent",
  f: "#FFD54F", // Female hair (Bright yellow/blonde)
  v: "#EC407A", // Female clothing/dress (Bright pink/rose)
  k: "#EF5350", // Female hair ribbon/bow (Bright red)
  K: "#B71C1C", // Female hair ribbon shadow (Dark red)
  F: "#FFB300"  // Female hair shadow (Darker blonde)
};

const TIERS = [
  // 1: Novice
  [
    "............",
    "............",
    "....OOOO....",
    "...OhhhhO...",
    "...OsOsOO...",
    "...OsssO....",
    "....OcccO...",
    "...OccccoO..",
    "...OOpOpO...",
    "....ObObO...",
    "....OOOO....",
    "............",
  ],
  // 2: Leather + Dagger
  [
    "............",
    "............",
    "....OOOO....",
    "...OhhhhO...",
    "...OsOsOO...",
    "...OsssO....",
    "....OLLLO...",
    "...OLLLLoOW.",
    "...OOpOpOOD.",
    "....ObObO...",
    "....OOOO....",
    "............",
  ],
  // 3: Iron + Sword
  [
    "............",
    "..........W.",
    "....OOOO..W.",
    "...OIIIIO.W.",
    "...OIIIIO.W.",
    "...OIIIIO.W.",
    "....OIIIO.W.",
    "...OIIIIOOW.",
    "...OOpOpOOG.",
    "....OIOIO...",
    "....OOOO....",
    "............",
  ],
  // 4: Knight + Shield
  [
    "....OO......",
    "...OHHO...W.",
    "..OIIIIO..W.",
    ".OIIIIIIO.W.",
    ".OIIIIIIO.W.",
    "..OIIIIO..W.",
    ".OOOIIIO..W.",
    ".OSOIIIOO.W.",
    ".OSOIIIOO.G.",
    ".OOOIIIO....",
    "....OOOO....",
    "............",
  ],
  // 5: Paladin
  [
    "....OO....M.",
    "...OHHO...M.",
    "..OGGGGO..W.",
    ".OGGGGGGO.W.",
    ".OGGGGGGO.W.",
    "..OGGGGO..W.",
    ".OOOGGGO..W.",
    ".OSOGGGOO.W.",
    ".OSOGGGOO.G.",
    ".OOOGGGO....",
    "....OOOO....",
    "............",
  ]
];

const TIERS_FEMALE = [
  // 1: Novice (Female)
  [
    "............",
    "....OkKO....",
    "....OOOO....",
    "...OffffO...",
    "..OfsOsOfO..",
    "..OfsssOfO..",
    "....OvvvO...",
    "...OvvvvOO..",
    "...OOvOvO...",
    "....OvOvO...",
    "....OOOO....",
    "............",
  ],
  // 2: Leather + Dagger (Female)
  [
    "............",
    "....OkKO....",
    "....OOOO....",
    "...OffffO...",
    "..OfsOsOfO..",
    "..OfsssOfO..",
    "....OLLLO...",
    "...OLLLLOOW.",
    "...OOvOvOOD.",
    "....OvOvO...",
    "....OOOO....",
    "............",
  ],
  // 3: Iron + Sword (Female)
  [
    "............",
    "..........W.",
    "....OOOO..W.",
    "...OffffO.W.",
    "..OfsOsOfOW.",
    "..OfsssOfOW.",
    "....OIIIO.W.",
    "...OIIIIOOW.",
    "...OOvOvOOG.",
    "....OIOIO...",
    "....OOOO....",
    "............",
  ],
  // 4: Knight + Shield (Female)
  [
    "....OO......",
    "...OHHO...W.",
    "..OIIIIO..W.",
    ".OIIIIIIO.W.",
    ".OIIIIIIO.W.",
    "..OfIIIOf.W.",
    ".OOOfIIIO.W.",
    ".OSOfIIIOO.W.",
    ".OSOfIIIOO.G.",
    ".OOOIIIO....",
    "....OOOO....",
    "............",
  ],
  // 5: Paladin (Female)
  [
    "....OO....v.",
    "...OHHO...v.",
    "..OGGGGO..W.",
    ".OGGGGGGO.W.",
    ".OGGGGGGO.W.",
    "..OfGGGOf.W.",
    ".OOOfGGGO.W.",
    ".OSOfGGGOO.W.",
    ".OSOfGGGOO.G.",
    ".OOOGGGO....",
    "....OOOO....",
    "............",
  ]
];

function getGenderAvatar(level: number, gender: "M" | "F"): string {
  const defaults = [
    "🧒", "🧑🎒", "🧑🌾", "🗡️", "🤺", "🥷", "🏹", "🛡️", "⚔️", "🏰",
    "🧝", "🧙", "🦸", "🦹", "🤴", "🧞", "🧛", "👼", "🌌", "👑"
  ];
  if (gender === "M") {
    return defaults[level - 1] || "👑";
  }
  const femaleAvatars = [
    "👧", "👩‍🎓🎒", "👩‍🌾", "🗡️👩", "🤺👩", "🥷👩", "🏹👩", "🛡️👩", "⚔️👩", "🏰👩",
    "🧝‍♀️", "🧙‍♀️", "🦸‍♀️", "🦹‍♀️", "👸", "🧞‍♀️", "🧛‍♀️", "🧚‍♀️", "🌌✨", "👑👸"
  ];
  return femaleAvatars[level - 1] || "👑👸";
}

function PixelHero({ tier, gender = "M", className = "", style = {} }: { tier: number, gender?: "M" | "F", className?: string, style?: any }) {
  const tiersToUse = gender === "F" ? TIERS_FEMALE : TIERS;
  const grid = tiersToUse[Math.max(0, Math.min(tier - 1, 4))];
  const size = 12;
  return (
    <svg viewBox={`0 0 ${size} ${size}`} className={className} style={{ shapeRendering: "crispEdges", ...style }}>
      {grid.map((row, y) => 
        row.split("").map((char, x) => {
          if (char === ".") return null;
          return <rect key={`${x}-${y}`} x={x} y={y} width="1" height="1" fill={PALETTE[char]} />;
        })
      )}
    </svg>
  );
}

function getHeroTier(level: number) {
  if (level <= 4) return 1;
  if (level <= 8) return 2;
  if (level <= 12) return 3;
  if (level <= 16) return 4;
  return 5;
}

// 퀘스트 액션: 코치가 퀘스트 성격에 맞게 지정하는 도트 장면 (아이콘·효과음·라벨)
const ACTIONS: Record<string, { icon: string; label: string; sound: string }> = {
  battle: { icon: "⚔️", label: "몬스터 토벌", sound: "hit" },   // 도전적·어려운 과제
  mine:   { icon: "⛏️", label: "광산 채굴",   sound: "mine" },  // 자료 수집·리서치
  build:  { icon: "🔨", label: "집 건설",     sound: "build" }, // 문서·결과물 제작
  study:  { icon: "📖", label: "고서 연구",   sound: "study" }, // 공부·읽기
  train:  { icon: "🏋️", label: "수련장 단련", sound: "train" }, // 반복 연습·훈련
  rest:   { icon: "🔥", label: "모닥불 휴식", sound: "rest" },  // 회복의 시간
};

// 퀘스트 완료 시 출력되는 전리품·보상 묘사 텍스트
const LOOT: Record<string, string[]> = {
  battle: ["전리품: 반짝이는 마정석을 획득했다!", "몬스터를 쓰러뜨렸다! 경험의 증표 획득", "전리품: 낡았지만 단단한 검을 획득했다!"],
  mine:   ["광석 주머니가 묵직해졌다 💎", "곡괭이 끝에서 희귀 원석이 반짝인다!", "숨겨진 광맥을 발견했다!"],
  build:  ["집이 한 층 더 단단해졌다 🧱", "골조 완성! 건축 숙련도가 올랐다", "지붕이 올라갔다! 완성이 머지않았다"],
  study:  ["고서의 한 장을 해독했다 ✨", "지혜의 두루마리를 획득했다!", "새로운 지식이 머릿속에 새겨졌다"],
  train:  ["근육이 기억했다 💪", "수련의 땀방울이 결정이 되었다!", "한계를 한 뼘 넘어섰다"],
  rest:   ["모닥불의 온기로 HP가 가득 찼다 🔥", "충분한 휴식, 내일의 검이 더 날카로워진다 🌙"],
};

function renderTextWithLinks(text: string) {
  if (!text) return null;
  const regex = /(\[([^\]]+)\]\((https?:\/\/[^\s\)]+)\))|(https?:\/\/[^\s\)]+)/g;
  const parts = [];
  let lastIndex = 0;
  let match;
  const localRegex = new RegExp(regex);
  while ((match = localRegex.exec(text)) !== null) {
    const matchIndex = match.index;
    if (matchIndex > lastIndex) {
      parts.push(text.substring(lastIndex, matchIndex));
    }
    if (match[1]) {
      const label = match[2];
      const url = match[3];
      parts.push(
        <a
          key={matchIndex}
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          className="text-[#6FA8DC] hover:text-[#8fc0ef] underline font-semibold break-all transition-all inline-flex items-center gap-1"
        >
          {label}
        </a>
      );
    } else {
      const url = match[4] || match[0];
      parts.push(
        <a
          key={matchIndex}
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          className="text-[#6FA8DC] hover:text-[#8fc0ef] underline font-semibold break-all transition-all inline-flex items-center gap-1"
        >
          {url}
        </a>
      );
    }
    lastIndex = localRegex.lastIndex;
  }
  if (lastIndex < text.length) {
    parts.push(text.substring(lastIndex));
  }
  return <>{parts}</>;
}

function todayKey(offset = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function levelInfo(xp: number) {
  let idx = 0;
  for (let i = 0; i < LEVELS.length; i++) if (xp >= LEVELS[i].xp) idx = i;
  const cur = LEVELS[idx];
  const next = LEVELS[idx + 1] || null;
  const progress = next ? (xp - cur.xp) / (next.xp - cur.xp) : 1;
  return { level: idx + 1, ...cur, next, progress };
}

function getPoeticQuote(title: string, goals: any[], xp: number, streak: number): string {
  const activeGoals = (goals || []).filter(g => g.status !== "completed" && g.status !== "failed");
  const primaryGoal = activeGoals.length > 0 ? activeGoals[0].name : "끝없는 자아 수련";
  const templates = [
    `${streak > 0 ? `${streak}일의 밤낮을 지새우며 ` : ""}'${primaryGoal}'의 비전서를 완독해 나가는 ${title}`,
    `${xp}XP에 달하는 경험의 파편이 증명하듯, 매일 '${primaryGoal}'의 마수를 묵묵히 꺾어내는 기사`,
    `치열하게 '${primaryGoal}'에 임하며 세속의 한계를 허물어가는 굳건한 수도자`,
    `${streak > 0 ? `${streak}일간의 성전에서 승리하여 ` : ""}'${primaryGoal}'의 성화를 우뚝 세운 위대한 ${title}`,
    `${xp}XP의 신성한 지혜를 쌓아 올리며 오직 '${primaryGoal}'이라는 한 길만을 개척하는 탐구자`,
    `${streak > 0 ? `${streak}일간 타오르는 의지로 ` : ""}'${primaryGoal}'의 영웅담을 기록 중인 명예로운 ${title}`
  ];
  
  const idx = (primaryGoal.length + streak + xp) % templates.length;
  return templates[idx];
}

// 마감일까지 남은 일수 계산
function dday(deadline: string | null): number | null {
  if (!deadline) return null;
  const diff = Math.ceil((new Date(deadline + "T23:59:59").getTime() - new Date().getTime()) / 86400000);
  return diff;
}

function fmt(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function isDeepEqual(a: any, b: any): boolean {
  if (a === b) return true;
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    if (Array.isArray(a)) {
      if (!Array.isArray(b) || a.length !== b.length) return false;
      for (let i = 0; i < a.length; i++) {
        if (!isDeepEqual(a[i], b[i])) return false;
      }
      return true;
    }
    const keys = Object.keys(a);
    if (keys.length !== Object.keys(b).length) return false;
    for (const key of keys) {
      if (!Object.prototype.hasOwnProperty.call(b, key)) return false;
      if (!isDeepEqual(a[key], b[key])) return false;
    }
    return true;
  }
  return false;
}

function findQuestInDays(daysObj: any, qid: string): { quest: any; date: string } | null {
  if (!daysObj || typeof daysObj !== "object") return null;
  for (const date in daysObj) {
    const quests = daysObj[date]?.quests;
    if (Array.isArray(quests)) {
      const quest = quests.find((q: any) => q && q.id === qid);
      if (quest) return { quest, date };
    }
  }
  return null;
}

const STORAGE_KEY = "wod-state-v2";
const uid = (): string => Math.random().toString(36).slice(2, 9);

const formatGoalTime = (totalMinutes: number) => {
  if (totalMinutes <= 0) {
    return {
      formatted: "0분",
      literal: "0",
      d: 0, h: 0, m: 0
    };
  }

  const d = Math.floor(totalMinutes / (24 * 60));
  const h = Math.floor((totalMinutes % (24 * 60)) / 60);
  const m = totalMinutes % 60;
  
  // 0인 단위는 한글 표시에서 생략
  const parts: string[] = [];
  if (d > 0) parts.push(`${d}일`);
  if (h > 0) parts.push(`${h}시간`);
  if (m > 0) parts.push(`${m}분`);
  const formatted = parts.join(" ") || "0분";

  // 기준 상한에 따라 리터럴 포맷 생략 설정 (ex. d가 0이면 h:mm만, h도 0이면 m만)
  let literal = "";
  if (d > 0) {
    const hh = String(h).padStart(2, "0");
    const mm = String(m).padStart(2, "0");
    literal = `${d}:${hh}:${mm}`;
  } else if (h > 0) {
    const mm = String(m).padStart(2, "0");
    literal = `${h}:${mm}`;
  } else {
    literal = `${m}`;
  }
  
  return {
    formatted,
    literal,
    d, h, m
  };
};

// Robust key-value storage helper with cloud and localStorage support
const storageHelper = {
  async get(key: string): Promise<string | null> {
    if (typeof window !== "undefined" && (window as any).storage?.get) {
      try {
        const res = await (window as any).storage.get(key);
        return res?.value || null;
      } catch (e) {
        console.warn("Platform storage get error:", e);
      }
    }
    if (typeof window !== "undefined" && window.localStorage) {
      return window.localStorage.getItem(key);
    }
    return null;
  },
  async set(key: string, value: string): Promise<void> {
    if (typeof window !== "undefined" && (window as any).storage?.set) {
      try {
        await (window as any).storage.set(key, value);
        return;
      } catch (e) {
        console.warn("Platform storage set error:", e);
      }
    }
    if (typeof window !== "undefined" && window.localStorage) {
      window.localStorage.setItem(key, value);
    }
  }
};

export default function DailyQuestWOD() {
  // ── 전역 상태 ──
  const [loaded, setLoaded] = useState<boolean>(false);
  const [isFetchingCloud, setIsFetchingCloud] = useState<boolean>(true);
  const [goals, setGoals] = useState<Goal[]>([]);            // [{id, name, deadline, note, color}]
  const [xp, setXp] = useState<number>(0);
  const [points, setPoints] = useState<number>(START_POINTS); // 시작 지원금 100P
  const [weekdayMin, setWeekdayMin] = useState<number | string>(90);    // 평일 수련 가능 시간(분)
  const [weekendMin, setWeekendMin] = useState<number | string>(120);   // 주말 수련 가능 시간(분)
  const [days, setDays] = useState<Record<string, DayEntry>>({}); // { 'YYYY-MM-DD': {quests:[...], coachNote, bonus} }
  const [items, setItems] = useState<ItemsMap>({});            // 획득 아이템 모음집 { itemId: 개수 }
  const [tab, setTab] = useState<string>("today");
  const [gender, setGender] = useState<"M" | "F">("M");
  const [notifyEnabled, setNotifyEnabled] = useState<boolean>(false);
  const [notifyTime, setNotifyTime] = useState<string>("09:00");
  const [tempNotifyEnabled, setTempNotifyEnabled] = useState<boolean>(false);
  const [tempNotifyTime, setTempNotifyTime] = useState<string>("09:00");
  const [showHootyModal, setShowHootyModal] = useState<boolean>(false);
  const [showHootyGuide, setShowHootyGuide] = useState<boolean>(false);
  const isIAB = typeof navigator !== "undefined" && /kakaotalk|instagram|fb_iab|fbav|line/i.test(navigator.userAgent);
  const lastNotifiedDateRef = useRef<string | null>(null);
  const [showAllItems, setShowAllItems] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [generating, setGenerating] = useState<boolean>(false);
  const generatingRef = useRef<boolean>(false);
  const [quotaExceededModalOpen, setQuotaExceededModalOpen] = useState<boolean>(false);
  const [shuffleSeed, setShuffleSeed] = useState<number>(0);
  const [calYear, setCalYear] = useState<number>(new Date().getFullYear());
  const [bgmEnabled, setBgmEnabled] = useState<boolean>(false);
  const bgmAudioRef = useRef<HTMLAudioElement | null>(null);

  const [heroes, setHeroes] = useState<Hero[]>([]);
  const [pointLogs, setPointLogs] = useState<PointLog[]>([]);
  const [showPointHistory, setShowPointHistory] = useState<boolean>(false);
  const [showResetConfirmModal, setShowResetConfirmModal] = useState<boolean>(false);
  const [showCompletedQuests, setShowCompletedQuests] = useState<boolean>(false);
  const [showQuestTransitionModal, setShowQuestTransitionModal] = useState<boolean>(false);
  const [pendingStartQuest, setPendingStartQuest] = useState<Quest | null>(null);

  useEffect(() => {
    if (bgmAudioRef.current) {
      if (bgmEnabled) {
        bgmAudioRef.current.play().catch(() => {
          // Auto-play might be blocked
          setBgmEnabled(false);
        });
      } else {
        bgmAudioRef.current.pause();
      }
    }
  }, [bgmEnabled, heroes.length]);
  const [shareModal, setShareModal] = useState<boolean>(false);
  const [showGenderModal, setShowGenderModal] = useState<boolean>(false);
  const [selectedGender, setSelectedGender] = useState<"M" | "F">("M");
  const [shareQuote, setShareQuote] = useState<string>("");
  const [isShareLoading, setIsShareLoading] = useState<boolean>(false);
  const shareRef = useRef<HTMLDivElement>(null);
  const [calMonth, setCalMonth] = useState<number>(new Date().getMonth());
  const [selectedCalDate, setSelectedCalDate] = useState<string | null>(null);

  // ── 타이머 상태 ──
  const [activeQuest, setActiveQuest] = useState<string | null>(null);
  const [remaining, setRemaining] = useState<number>(0);
  const [running, setRunning] = useState<boolean>(false);
  const [timerEndTime, setTimerEndTime] = useState<number | null>(null);
  const [timerPausedRemaining, setTimerPausedRemaining] = useState<number | null>(null);
  const tickRef = useRef<any>(null);

  // ── 휴식 타이머 ──
  const [breakPromptFor, setBreakPromptFor] = useState<string | null>(null);
  const [breakRemaining, setBreakRemaining] = useState<number>(0);
  const [breakRunning, setBreakRunning] = useState<boolean>(false);
  const breakTickRef = useRef<any>(null);

  // ── 폼 상태 ──
  const [goalName, setGoalName] = useState<string>("");
  const [goalDeadline, setGoalDeadline] = useState<string>("");
  const [goalNote, setGoalNote] = useState<string>("");
  const [goalStars, setGoalStars] = useState<number>(0);
  const [goalGuideRequest, setGoalGuideRequest] = useState<string>("");
  const [goalType, setGoalType] = useState<"milestone" | "habit" | "auto">("auto");
  const [editingGoalId, setEditingGoalId] = useState<string | null>(null);
  const [editGoalName, setEditGoalName] = useState<string>("");
  const [editGoalDeadline, setEditGoalDeadline] = useState<string>("");
  const [editGoalNote, setEditGoalNote] = useState<string>("");
  const [editGoalStars, setEditGoalStars] = useState<number>(0);
  const [editGoalGuideRequest, setEditGoalGuideRequest] = useState<string>("");
  const [editGoalType, setEditGoalType] = useState<"milestone" | "habit" | "auto">("auto");
  const [editingId, setEditingId] = useState<string | null>(null);  // 수정 중인 퀘스트 id
  const [editName, setEditName] = useState<string>("");
  const [editMin, setEditMin] = useState<number | string>(30);
  const [editReason, setEditReason] = useState<string>("직접 수정한 퀘스트");
  const [editAction, setEditAction] = useState<string>("");
  const [showAdd, setShowAdd] = useState<boolean>(false);     // 퀘스트 추가 폼 표시
  const [addName, setAddName] = useState<string>("");
  const [addMin, setAddMin] = useState<number | string>(30);
  const [addGoalId, setAddGoalId] = useState<string>("");

  const lastSavedCloudPayloadRef = useRef<any>(null);
  const addAreaRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let startX = 0;
    let startY = 0;
    let startTarget: Node | null = null;

    function handlePointerDown(event: PointerEvent) {
      startX = event.clientX;
      startY = event.clientY;
      startTarget = event.target as Node;
    }

    function handlePointerUp(event: PointerEvent) {
      if (!showAdd || !addAreaRef.current) return;

      const endX = event.clientX;
      const endY = event.clientY;
      const endTarget = event.target as Node;

      // 드래그나 스크롤 판정 (움직인 거리가 8px을 초과하면 닫지 않음)
      const dx = endX - startX;
      const dy = endY - startY;
      const distance = Math.sqrt(dx * dx + dy * dy);
      if (distance > 8) return;

      // 터치 시작점이나 끝점이 퀘스트 추가 영역 내부라면 닫지 않음
      if (addAreaRef.current.contains(startTarget) || addAreaRef.current.contains(endTarget)) {
        return;
      }

      if (!document.body.contains(endTarget)) return;

      setShowAdd(false);
    }

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("pointerup", handlePointerUp);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("pointerup", handlePointerUp);
    };
  }, [showAdd]);

  // Tab change auto-scroll for mobile
  useEffect(() => {
    if (window.innerWidth < 1024) {
      const element = document.getElementById("active-tab-content-anchor");
      if (element) {
        element.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    }
  }, [tab]);

  const today = todayKey();
  const todayEntry = days[today];
  const todayQuests = todayEntry?.quests || [];

  // ── 8비트 사운드 엔진 (Web Audio API 스퀘어파 합성) ──
  const [soundOn, setSoundOn] = useState<boolean>(true);
  const soundOnRef = useRef<boolean>(true);           // 타이머 콜백에서 최신 값을 읽기 위한 ref
  const [timerSoundOn, setTimerSoundOn] = useState<boolean>(true);
  const timerSoundOnRef = useRef<boolean>(true);
  const audioRef = useRef<AudioContext | null>(null);
  useEffect(() => { soundOnRef.current = soundOn; }, [soundOn]);
  useEffect(() => { timerSoundOnRef.current = timerSoundOn; }, [timerSoundOn]);

  function audioCtx(): AudioContext {
    if (!audioRef.current) {
      audioRef.current = new ((window as any).AudioContext || (window as any).webkitAudioContext)();
    }
    if (audioRef.current.state === "suspended") {
      audioRef.current.resume();
    }
    return audioRef.current;
  }

  // 단일 비프음: 주파수, 시작 지연(초), 길이(초), 파형, 볼륨
  function beep(freq: number, start: number, dur: number, type: OscillatorType = "square", vol = 0.12) {
    try {
      const ac = audioCtx();
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = type;
      osc.frequency.value = freq;
      const t = ac.currentTime + start;
      gain.gain.setValueAtTime(vol, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
      osc.connect(gain);
      gain.connect(ac.destination);
      osc.start(t);
      osc.stop(t + dur + 0.02);
    } catch (e) {
      // Ignore web audio exceptions cleanly
    }
  }

  // 효과음 뱅크: 상황별 8비트 멜로디
  function play(name: string) {
    if (!soundOnRef.current) return;
    try {
      switch (name) {
        case "start":    beep(523, 0, 0.08); beep(784, 0.09, 0.12); break;                       // 퀘스트 시작: 도→솔
        case "pause":    beep(392, 0, 0.1); break;                                               // 일시정지
        case "resume":   beep(523, 0, 0.1); break;                                               // 재개
        case "clear":    [523, 659, 784, 1047].forEach((f, i) => beep(f, i * 0.09, 0.12)); break; // 클리어: 도미솔도
        case "levelup":  [392, 523, 659, 784, 1047, 1319].forEach((f, i) => beep(f, i * 0.1, 0.14)); beep(1568, 0.62, 0.32, "square", 0.15); break; // 레벨업 팡파르
        case "allclear": [523, 523, 784, 784, 1047, 1319, 1568].forEach((f, i) => beep(f, i * 0.1, 0.13)); break; // 올클리어
        case "spend":    beep(330, 0, 0.07); beep(262, 0.08, 0.1); break;                        // 포인트 소모: 하강음
        case "penalty":  beep(220, 0, 0.15, "sawtooth", 0.1); beep(175, 0.16, 0.28, "sawtooth", 0.1); break; // 패널티: 우울한 하강
        case "add":      beep(659, 0, 0.07); beep(880, 0.08, 0.1); break;                        // 추가/등록
        case "tick":     beep(880, 0, 0.05, "square", 0.07); break;                              // 종료 10초 전 카운트다운
        case "hit":      beep(196, 0, 0.06, "square", 0.12); beep(131, 0.05, 0.08, "square", 0.1); break;      // 몬스터 타격: 둔탁한 하강 펀치
        case "mine":     beep(1319, 0, 0.04, "triangle", 0.13); beep(1760, 0.035, 0.05, "triangle", 0.09); break; // 곡괭이: 금속성 챙-
        case "build":    beep(233, 0, 0.06, "square", 0.13); beep(165, 0.055, 0.07, "square", 0.1); break;     // 망치: 통통 두드림
        case "study":    beep(1047, 0, 0.05, "triangle", 0.1); beep(1319, 0.06, 0.06, "triangle", 0.08); break; // 책장 넘김: 사각사각
        case "train":    beep(294, 0, 0.06, "square", 0.12); beep(392, 0.07, 0.07, "square", 0.1); break;      // 단련: 기합 리듬
        case "rest":     beep(196, 0, 0.25, "triangle", 0.07); beep(147, 0.3, 0.3, "triangle", 0.05); break;   // 모닥불: 낮고 따뜻한 웅웅
        case "drop":     [1047, 1319, 1568, 2093].forEach((f, i) => beep(f, i * 0.06, 0.09, "triangle", 0.11)); break; // 아이템 드롭: 반짝이는 아르페지오
      }
    } catch (e) {
      // Ignore audio playback block
    }
  }

  function showToast(msg: string, ms = 2500) {
    setToast(msg);
    setTimeout(() => setToast(null), ms);
  }

  // ── Web Notifications Trigger & Scheduler Logic (Mystery Theme) ──
  useEffect(() => {
    if (!notifyEnabled) return;

    const interval = setInterval(() => {
      const now = new Date();
      const currentHHMM = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
      
      if (currentHHMM === notifyTime) {
        const todayStr = todayKey();
        if (lastNotifiedDateRef.current !== todayStr) {
          lastNotifiedDateRef.current = todayStr;
          triggerMysteryNotification();
        }
      }
    }, 20000); // Check every 20s

    return () => clearInterval(interval);
  }, [notifyEnabled, notifyTime]);

  const MYSTERY_MESSAGES = [
    "오늘의 성장을 위한 3개의 퀘스트가 봉인되어 있습니다. 탭해서 잠금 해제!"
  ];

  function triggerMysteryNotification() {
    if (!("Notification" in window)) return;
    
    if (Notification.permission === "granted") {
      const msg = MYSTERY_MESSAGES[0];
      
      const isMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
      
      if (isMobile && navigator.serviceWorker) {
        navigator.serviceWorker.ready.then((reg) => {
          reg.showNotification("⚔️ [훈련소] 용사여, 두루마리를 펼치십시오.", {
            body: msg,
            icon: "/favicon.ico",
            tag: "mystery-wod-notif"
          });
        }).catch((err) => {
          console.warn("ServiceWorker showNotification failed, trying fallback:", err);
          fallbackNativeNotification(msg);
        });
      } else {
        fallbackNativeNotification(msg);
      }

      play("drop");
    }
  }

  function fallbackNativeNotification(msg: string) {
    try {
      const notif = new Notification("⚔️ [훈련소] 용사여, 두루마리를 펼치십시오.", {
        body: msg,
        icon: "/favicon.ico",
        tag: "mystery-wod-notif"
      });

      notif.onclick = () => {
        window.focus();
        setTab("today");
      };
    } catch (err) {
      console.warn("Native Notification construction failed, trying service worker fallback:", err);
      if (navigator.serviceWorker) {
        navigator.serviceWorker.ready.then((reg) => {
          reg.showNotification("⚔️ [훈련소] 용사여, 두루마리를 펼치십시오.", {
            body: msg,
            icon: "/favicon.ico",
            tag: "mystery-wod-notif"
          });
        }).catch(e => console.warn("ServiceWorker notification failed:", e));
      }
    }
  }

  function handleTestNotification() {
    if (!("Notification" in window)) {
      showToast("이 브라우저는 웹 알림을 지원하지 않습니다. 😿");
      return;
    }

    try {
      if (Notification.permission === "default") {
        Notification.requestPermission().then((permission) => {
          if (permission === "granted") {
            showToast("알림 권한 허용 완료! 🔔");
            triggerMysteryNotification();
          } else {
            showToast("알림 권한이 거부되었습니다. 😿 (미리보기 화면인 경우 새 창에서 열어보세요!)");
            triggerMysteryNotification(); // Try anyway
          }
        }).catch((err) => {
          console.error(err);
          showToast("권한 요청 실패: 미리보기 iframe 환경 제한으로 우선 발송을 시도합니다! 🦉");
          triggerMysteryNotification();
        });
      } else if (Notification.permission === "granted") {
        triggerMysteryNotification();
        showToast("수련 서신 배달 완료! 알림을 확인하세요 🦉");
      } else {
        showToast("브라우저 설정에서 알림 권한을 켜주세요! 우선 발송을 시도합니다! ⚙️");
        triggerMysteryNotification();
      }
    } catch (e) {
      console.error(e);
      showToast("알림 시도 중 오류 발생. 우선 전송을 시도합니다! 🦉");
      triggerMysteryNotification();
    }
  }

  function addPointLog(amount: number, description: string) {
    const now = new Date();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const date = String(now.getDate()).padStart(2, '0');
    const hour = String(now.getHours()).padStart(2, '0');
    const minute = String(now.getMinutes()).padStart(2, '0');
    const timestamp = `${month}/${date} ${hour}:${minute}`;

    const log: PointLog = {
      id: uid(),
      amount,
      description,
      timestamp,
    };
    setPointLogs((prev) => [log, ...prev].slice(0, 100));
  }

  const [user, setUser] = useState<User | null>(null);

  // ── 저장/불러오기 ──
  useEffect(() => {
    (async () => {
      try {
        const storedStr = await storageHelper.get(STORAGE_KEY);
        if (storedStr) {
          const s = JSON.parse(storedStr);
          setGoals(s.goals || []);
          setXp(s.xp || 0);
          setGender(s.gender || "M");

          let pts = s.points ?? START_POINTS;
          if (!s.starterGrant && pts < START_POINTS) pts = START_POINTS;

          setWeekdayMin(s.weekdayMin || s.dailyMinutes || 90);
          setWeekendMin(s.weekendMin || s.dailyMinutes || 120);
          setSoundOn(s.soundOn ?? true);
          setItems(s.items || {});
          setHeroes(s.heroes || []);
          setNotifyEnabled(s.notifyEnabled ?? false);
          setNotifyTime(s.notifyTime || "09:00");

          const localActiveQuest = s.activeQuest || null;
          const localTimerEndTime = s.timerEndTime || null;
          const localTimerPausedRemaining = s.timerPausedRemaining || null;
          const localRunning = s.running || false;

          setActiveQuest(localActiveQuest);
          setTimerEndTime(localTimerEndTime);
          setTimerPausedRemaining(localTimerPausedRemaining);

          const prevDays = s.days || {};

          if (localRunning && localTimerEndTime) {
            const diff = Math.max(0, Math.floor((localTimerEndTime - Date.now()) / 1000));
            if (diff <= 0) {
              setRemaining(0);
              setRunning(false);
              setTimerEndTime(null);
              setTimerPausedRemaining(0);
              if (localActiveQuest) {
                setTimeout(() => {
                  showToast("⏱️ 자리를 비우신 동안 수련 시간이 경과한 수련이 있습니다! 수련 완료를 수령해 주세요. 🎉", 4500);
                }, 2000);
              }
            } else {
              setRemaining(diff);
              setRunning(true);
              setTimeout(() => {
                showToast("⚔️ 현재 수행 중인 수련이 존재합니다. 계속 힘내십시오!", 3500);
              }, 2000);
            }
          } else {
            setRemaining(localTimerPausedRemaining || 0);
            setRunning(localRunning);
            if (localActiveQuest && localTimerPausedRemaining !== null) {
              setTimeout(() => {
                showToast("⏸️ 일시정지 상태인 수련이 있습니다.", 3500);
              }, 2000);
            }
          }
          const newDays = { ...prevDays };
          let totalPenalty = 0;
          Object.keys(prevDays).forEach((k) => {
            if (k >= todayKey()) return;
            const entry = prevDays[k];
            if (!entry || entry.penalized) return;
            const undone = (entry.quests || []).filter((q: Quest) => !q.done).length;
            if (undone > 0) totalPenalty += Math.min(undone * PENALTY.PER_QUEST, PENALTY.DAILY_CAP);
            newDays[k] = { ...entry, penalized: true };
          });
          if (totalPenalty > 0) {
            pts = Math.max(0, pts - totalPenalty);
            setTimeout(() => { play("penalty"); showToast(`미수행 패널티 -${totalPenalty}P · 지난 미완료 퀘스트 정산 😿`, 4000); }, 800);
          }
          setPoints(pts);
          setDays(newDays);
          setPointLogs(s.pointLogs || []);
        }
      } catch (e) {
        console.warn("로컬 데이터 로드 실패", e);
      } finally {
        setLoaded(true);
      }
    })();

    let unsubSnapshot = () => {};
    const unsubAuth = onAuthStateChanged(auth, async (currentUser) => {
      setUser(currentUser);
      if (currentUser) {
        setIsFetchingCloud(true);
        try {
          unsubSnapshot = onSnapshot(doc(db, "users", currentUser.uid), async (snap) => {
            // Ignore events that are caused by local writes
            if (snap.metadata.hasPendingWrites) return;

            if (snap.exists()) {
              const s = snap.data();
              const cloudGoals = s.goals || [];
              const localStr = await storageHelper.get(STORAGE_KEY);
              if (cloudGoals.length === 0 && localStr) {
                  const localData = JSON.parse(localStr);
                  if (localData.goals && localData.goals.length > 0) {
                      console.log("클라우드 데이터가 비어있어 로컬 데이터를 유지합니다.");
                      setIsFetchingCloud(false);
                      await setDoc(doc(db, "users", currentUser.uid), { ...localData, lastLogin: new Date().toISOString() }, { merge: true });
                      return;
                  }
              }

               setGoals(cloudGoals);
              setXp(s.xp || 0);
              setGender(s.gender || "M");
              let pts = s.points ?? START_POINTS;
              if (!s.starterGrant && pts < START_POINTS) pts = START_POINTS;
              setPoints(pts); // 누락되었던 setPoints 호출!
              setWeekdayMin(s.weekdayMin || s.dailyMinutes || 90);
              setWeekendMin(s.weekendMin || s.dailyMinutes || 120);
              setSoundOn(s.soundOn ?? true);
              setItems(s.items || {});
              setHeroes(s.heroes || []);
              setNotifyEnabled(s.notifyEnabled ?? false);
              setNotifyTime(s.notifyTime || "09:00");

              const cloudActiveQuest = s.activeQuest || null;
              const cloudTimerEndTime = s.timerEndTime || null;
              const cloudTimerPausedRemaining = s.timerPausedRemaining || null;
              const cloudRunning = s.running || false;

              setActiveQuest(cloudActiveQuest);
              setTimerEndTime(cloudTimerEndTime);
              setTimerPausedRemaining(cloudTimerPausedRemaining);

              const prevDays = s.days || {};

              if (cloudRunning && cloudTimerEndTime) {
                const diff = Math.max(0, Math.floor((cloudTimerEndTime - Date.now()) / 1000));
                if (diff <= 0) {
                  setRemaining(0);
                  setRunning(false);
                  setTimerEndTime(null);
                  setTimerPausedRemaining(0);
                  if (cloudActiveQuest) {
                    setTimeout(() => {
                      showToast("⏱️ 자리를 비우신 동안 수련 시간이 경과한 수련이 있습니다! 수련 완료를 수령해 주세요. 🎉", 4500);
                    }, 2000);
                  }
                } else {
                  setRemaining(diff);
                  setRunning(true);
                  setTimeout(() => {
                    showToast("⚔️ 현재 수행 중인 수련이 존재합니다. 계속 힘내십시오!", 3500);
                  }, 2000);
                }
              } else {
                setRemaining(cloudTimerPausedRemaining || 0);
                setRunning(cloudRunning);
                if (cloudActiveQuest && cloudTimerPausedRemaining !== null) {
                  setTimeout(() => {
                    showToast("⏸️ 일시정지 상태인 수련이 있습니다.", 3500);
                  }, 2000);
                }
              }
              const newDays = { ...prevDays };
              let totalPenalty = 0;
              Object.keys(prevDays).forEach((k) => {
                if (k >= todayKey()) return;
                const entry = prevDays[k];
                if (!entry || entry.penalized) return;
                const undone = (entry.quests || []).filter((q) => !q.done).length;
                if (undone > 0) totalPenalty += Math.min(undone * PENALTY.PER_QUEST, PENALTY.DAILY_CAP);
                newDays[k] = { ...entry, penalized: true };
              });
              if (totalPenalty > 0) {
                pts = Math.max(0, pts - totalPenalty);
                setTimeout(() => { play("penalty"); showToast(`미수행 패널티 -${totalPenalty}P · 지난 미완료 퀘스트 정산 😿`, 4000); }, 800);
                
                const pLog: PointLog = {
                  id: uid(),
                  amount: -totalPenalty,
                  description: "미수행 퀘스트 정산 패널티",
                  timestamp: `${String(new Date().getMonth() + 1).padStart(2, '0')}/${String(new Date().getDate()).padStart(2, '0')} ${String(new Date().getHours()).padStart(2, '0')}:${String(new Date().getMinutes()).padStart(2, '0')}`
                };
                setPointLogs([pLog, ...(s.pointLogs || [])].slice(0, 100));
              } else {
                setPointLogs(s.pointLogs || []);
              }
              setPoints(pts);
              setDays(newDays);

              // ── Sync Loop / Quota Prevention ──
              lastSavedCloudPayloadRef.current = {
                goals: cloudGoals,
                xp: s.xp || 0,
                points: pts,
                weekdayMin: s.weekdayMin || s.dailyMinutes || 90,
                weekendMin: s.weekendMin || s.dailyMinutes || 120,
                days: newDays,
                items: s.items || {},
                heroes: s.heroes || [],
                soundOn: s.soundOn ?? true,
                starterGrant: true,
                pointLogs: s.pointLogs || [],
                notifyEnabled: s.notifyEnabled ?? false,
                notifyTime: s.notifyTime || "09:00",
                activeQuest: cloudActiveQuest,
                timerEndTime: cloudTimerEndTime,
                timerPausedRemaining: cloudTimerPausedRemaining,
                running: cloudRunning,
                gender: s.gender || "M"
              };
            }
            setIsFetchingCloud(false);
          }, (err) => {
            console.warn("Snapshot error:", err);
            setIsFetchingCloud(false);
          });
        } catch (e) {
          console.warn("오프라인 상태이거나 불러오기를 실패했습니다. 로컬 데이터를 사용합니다.");
          setIsFetchingCloud(false);
        }
      } else {
        unsubSnapshot();
        setIsFetchingCloud(false);
      }
    });
    return () => {
      unsubAuth();
      unsubSnapshot();
    };
  }, []);

  const lastSyncPayloadRef = useRef<string | null>(null);
  
  useEffect(() => {
    if (!loaded || isFetchingCloud) return;
    
    const payload = { goals, xp, points, weekdayMin: Number(weekdayMin) || 90, weekendMin: Number(weekendMin) || 120, days, items,
      heroes, soundOn, starterGrant: true, pointLogs, notifyEnabled, notifyTime,
      activeQuest, timerEndTime, timerPausedRemaining, running, gender };

    // ── Sync Loop / Quota Prevention ──
    // If the local state matches the last saved/loaded cloud payload, completely avoid scheduling a write.
    if (lastSavedCloudPayloadRef.current && isDeepEqual(lastSavedCloudPayloadRef.current, payload)) {
      return;
    }
        
    let computedStreak = 0;
    for (let i = 0; i < 365; i++) {
      const k = todayKey(-i);
      const dq = days[k]?.quests || [];
      if (dq.some((q) => q.done)) computedStreak++;
      else if (i === 0) continue;
      else break;
    }

    const jsonPayload = JSON.stringify(payload);
    
    // Prevent infinite loops by comparing with the last saved payload synchronously
    if (lastSyncPayloadRef.current === jsonPayload) {
        return; // No actual changes, skip sync
    }
    
    // Save locally immediately
    storageHelper.set(STORAGE_KEY, jsonPayload);
    lastSyncPayloadRef.current = jsonPayload;

    // Debounce cloud sync to avoid quota exhaustion
    const syncTimeout = setTimeout(async () => {
      // If we already hit a quota error this session, don't spam the server
      if ((window as any)._quotaExceeded) return;

      if (user) {
        try {
          await setDoc(doc(db, "users", user.uid), { ...JSON.parse(jsonPayload), streak: computedStreak, lastLogin: new Date().toISOString() }, { merge: true });
          console.log("Cloud sync successful");
          lastSavedCloudPayloadRef.current = payload; // Record successfully saved state
        } catch (e: any) {
          if (e.code === 'resource-exhausted' || e.message?.includes('Quota')) {
             console.error("Firebase Quota Exceeded. Disabling cloud sync for this session.");
             (window as any)._quotaExceeded = true;
          } else {
             console.warn("클라우드 저장 실패", e);
          }
        }
      }
    }, 10000); // 10 second debounce to be gentle on Firestore quota

    return () => clearTimeout(syncTimeout);
  }, [goals, xp, points, weekdayMin, weekendMin, days, items,
      heroes, soundOn, loaded, user, isFetchingCloud, pointLogs, notifyEnabled, notifyTime,
      activeQuest, timerEndTime, timerPausedRemaining, running, gender]);

  // 새로운 날: 목표가 있는데 오늘 WOD가 없으면 AI 코치가 자동 설계
  useEffect(() => {
    if (!loaded || isFetchingCloud || generating || generatingRef.current) return;
    const activeGoals = goals.filter((g) => g.status !== "completed" && g.status !== "failed");
    if (activeGoals.length > 0 && !days[today]) {
      generateWOD(false);
    }
  }, [loaded, isFetchingCloud, goals, days]);

  // 오늘 요일 기준 가용 시간 (토/일 = 주말)
  function availToday(): number {
    const dow = new Date().getDay();
    return Number(dow === 0 || dow === 6 ? weekendMin : weekdayMin) || 90;
  }

  // ─────────────────────────────────────────────
  // AI 코치: 목표·기한·최근 수행 기록을 보고 오늘의 WOD 설계
  // ─────────────────────────────────────────────
  async function generateWOD(isRegen: boolean) {
    if (generatingRef.current) return;
    const activeGoals = goals.filter((g) => g.status !== "completed" && g.status !== "failed");
    if (activeGoals.length === 0) return;
    const today = todayKey();
    if (!isRegen && days[today] && days[today].quests && days[today].quests.length > 0) {
      return;
    }
    
    generatingRef.current = true;
    setGenerating(true);

    try {
      const avail = availToday();

      // 기존에 완료한 퀘스트 보존 (재생성 시)
      const doneQuests = isRegen ? (days[today]?.quests || []).filter((q) => q.done) : [];
      const doneMinutes = doneQuests.reduce((s, q) => s + q.minutes, 0);
      const actualAvail = Math.max(15, avail - doneMinutes); // 최소 15분은 할당

      // 최근 7일 수행 기록 요약 (목표별로 어떤 퀘스트를 얼마나 했는지)
      const historyLines: string[] = [];
      for (let i = 1; i <= 7; i++) {
        const k = todayKey(-i);
        const dq = days[k]?.quests || [];
        const done = dq.filter((q) => q.done);
        if (done.length > 0) {
          historyLines.push(`${i}일 전: ${done.map((q) => `[${goalNameOf(q.goalId)}] ${q.name}(${q.minutes}분)`).join(", ")}`);
        }
      }

      // 용사 상태 요약: 코칭 톤·휴식 권장 판단의 근거
      const lv = levelInfo(xp);
      let done7 = 0, total7 = 0, recent3Min = 0;
      for (let i = 1; i <= 7; i++) {
        const dq = days[todayKey(-i)]?.quests || [];
        done7 += dq.filter((q) => q.done).length;
        total7 += dq.length;
        if (i <= 3) recent3Min += dq.filter((q) => q.done).reduce((s, q) => s + q.minutes, 0);
      }
      const doneRate7 = total7 > 0 ? `${Math.round((done7 / total7) * 100)}% (${done7}/${total7})` : "기록 없음";

      // 연속 수행일수 계산
      let stk = 0;
      for (let i = 1; i <= 365; i++) {
        const dq = days[todayKey(-i)]?.quests || [];
        if (dq.some((q) => q.done)) stk++;
        else break;
      }

      const goalsSummary = activeGoals.map((g) => ({
        id: g.id,
        name: g.name,
        deadline: g.deadline,
        spent: totalMinutesOf(g.id),
        note: g.note,
        stars: g.stars || 1,
        guideRequest: g.guideRequest || "",
        type: g.type || "auto",
      }));

      try {
        const idToken = user ? await user.getIdToken() : "";
        const response = await fetch("/api/coach/generate", {
          method: "POST",
          headers: { 
            "Content-Type": "application/json",
            ...(idToken ? { "Authorization": `Bearer ${idToken}` } : {})
          },
          body: JSON.stringify({
            userId: user?.uid || null,
            todayDate: today,
            isRegen,
            goals: goalsSummary,
            historyLines,
            userState: {
              level: lv.level,
              title: lv.title,
              xp: xp,
              streak: stk,
              doneRate7,
              recent3Min
            },
            avail: actualAvail,
          }),
        });

        if (!response.ok) {
          let isQuota = response.status === 429;
          let isAlreadyExists = response.status === 409;
          let errMsg = "WOD generation request failed";
          try {
            const errData = await response.json();
            if (errData?.code === "QUOTA_EXCEEDED") {
              isQuota = true;
            }
            if (errData?.code === "ALREADY_EXISTS") {
              isAlreadyExists = true;
            }
            if (errData?.error) {
              errMsg = errData.error;
            }
          } catch (_) {}
          
          const errObj: any = new Error(errMsg);
          if (isQuota) {
            errObj.code = "QUOTA_EXCEEDED";
          }
          if (isAlreadyExists) {
            errObj.code = "ALREADY_EXISTS";
          }
          throw errObj;
        }

        const parsed = await response.json();

        const quests: Quest[] = (parsed.quests || []).slice(0, 6).map((q: any) => {
          const goal = goals.find((g) => g.id === q.goal_id) || goals[0];
          const nid = uid();
          return {
            id: nid,
            goalId: goal.id,
            name: String(q.name || "수련"),
            minutes: Math.max(10, Math.min(90, Number(q.minutes) || 30)),
            action: ACTIONS[q.action] ? q.action : actionOf(nid),
            reason: q.reason || "",
            color: goal.color,
            done: false,
          };
        });

        if (quests.length === 0) {
          throw new Error("Empty response");
        }

        setDays((d) => {
          const prevRegen = d[today]?.regenCount || 0;
          return {
            ...d,
            [today]: {
              quests: isRegen ? [...doneQuests, ...quests] : quests,
              coachNote: parsed.coach_note || "",
              bonus: d[today]?.bonus || false,
              freeAdds: d[today]?.freeAdds || 0,
              regenCount: isRegen ? prevRegen + 1 : prevRegen,
            }
          };
        });
        if (isRegen) {
          showToast("가이드가 퀘스트 보드를 다시 짰다 📋");
        }
      } catch (e: any) {
        if (e?.code === "ALREADY_EXISTS") {
          console.log("WOD already exists in Firestore, skipping generation and fallback.");
          return;
        }
        console.warn("AI Generation Error, falling back to local auto distribution:", e);
        const isQuota = e?.code === "QUOTA_EXCEEDED";

        // API 실패 시 대비책: 기한 임박 순으로 시간을 단순 배분
        const sorted = [...goals].sort((a, b) => (dday(a.deadline) ?? 9999) - (dday(b.deadline) ?? 9999));
        const per = Math.max(20, Math.floor(actualAvail / Math.max(1, sorted.length)));
        const fallbackActs = ["battle", "mine", "build", "study"];
        const quests: Quest[] = sorted.slice(0, 4).map((g, i) => ({
          id: uid(),
          goalId: g.id,
          name: `「${g.name}」 집중 수련`,
          minutes: per,
          action: fallbackActs[i % fallbackActs.length],
          reason: "가이드와 연결이 닿지 않아 기본 배분으로 짰다, 용사여.",
          color: g.color,
          done: false,
        }));
        setDays((d) => {
          const prevRegen = d[today]?.regenCount || 0;
          return {
            ...d,
            [today]: {
              quests: isRegen ? [...doneQuests, ...quests] : quests,
              coachNote: isQuota 
                ? "가이드의 수련 에너지가 소진되어 모닥불 곁에 임시 수련 보드를 준비했소." 
                : "길드가 다소 혼잡하여 가이드와의 서신 연결이 원활하지 못해 임시 WOD를 발급했소.",
              bonus: d[today]?.bonus || false,
              freeAdds: d[today]?.freeAdds || 0,
              regenCount: isRegen ? prevRegen + 1 : prevRegen,
            }
          };
        });

        if (isQuota) {
          setQuotaExceededModalOpen(true);
        } else {
          showToast("가이드 연결에 실패해 기본 WOD로 배분했다");
        }
      }
    } finally {
      generatingRef.current = false;
      setGenerating(false);
    }
  }

  function goalNameOf(gid: string): string {
    return goals.find((g) => g.id === gid)?.name || "기타";
  }

  function renderTextWithLinks(text: string) {
    if (!text) return null;
    const urlRegex = /(https?:\/\/[^\s]+)/g;
    const parts = text.split(urlRegex);
    return (
      <>
        {parts.map((part, index) => {
          if (urlRegex.test(part)) {
            return (
              <a
                key={index}
                href={part}
                target="_blank"
                rel="noopener noreferrer"
                className="text-[#6FA8DC] hover:underline break-all font-semibold inline-flex items-center gap-0.5"
              >
                {part} 🔗
              </a>
            );
          }
          return part;
        })}
      </>
    );
  }

  // 액션이 지정되지 않은 퀘스트(직접 추가 등)는 id 기반으로 기본 장면 배정
  function actionOf(q: any): string {
    if (q?.action && ACTIONS[q.action]) return q.action;
    const id = typeof q === "string" ? q : q?.id || "aa";
    const acts = ["battle", "mine", "build"];
    return acts[(id.charCodeAt(0) + (id.charCodeAt(1) || 0)) % 3];
  }

  function totalMinutesOf(gid: string): number {
    let min = 0;
    (Object.values(days) as DayEntry[]).forEach((d) => d.quests.forEach((q) => { if (q.goalId === gid && q.done) min += q.minutes; }));
    return min;
  }

  // ── 포인트 소모 공통 처리 ──
  function spend(cost: number, label: string): boolean {
    if (points < cost) {
      showToast(`포인트 부족! ${label}에는 ${cost}P 필요 (보유 ${points}P)`);
      return false;
    }
    setPoints((p) => p - cost);
    addPointLog(-cost, label);
    play("spend");
    return true;
  }

  // ── 퀘스트 완료: XP + 포인트 지급, 올클리어 보너스 ──
  function completeQuest(qid: string, dateKey = today) {
    const targetEntry = days[dateKey] || { quests: [], coachNote: "", bonus: false, freeAdds: 0 };
    const questsOfDate = targetEntry.quests || [];
    const q = questsOfDate.find((x) => x.id === qid);
    if (!q || q.done) return;
    const gainedXp = q.minutes;

    const before = levelInfo(xp).level;
    const after = levelInfo(xp + gainedXp).level;

    const updated = questsOfDate.map((x) => (x.id === qid ? { ...x, done: true } : x));
    const allDone = updated.length > 0 && updated.every((x) => x.done);
    const bonusNow = allDone && !targetEntry?.bonus;

    setXp((v) => v + gainedXp);
    setPoints((p) => p + REWARD.QUEST + (bonusNow ? REWARD.ALLCLEAR : 0));
    addPointLog(REWARD.QUEST, `퀘스트 완료: ${q.name}`);
    if (bonusNow) {
      addPointLog(REWARD.ALLCLEAR, `하루 올클리어 보너스!`);
    }
    setDays((d) => {
      const currentDay = d[dateKey] || { quests: [], coachNote: "", bonus: false, freeAdds: 0 };
      return {
        ...d,
        [dateKey]: {
          ...currentDay,
          quests: updated,
          bonus: currentDay.bonus || bonusNow,
          freeAdds: currentDay.freeAdds || 0
        }
      };
    });
    
    if (activeQuest === qid) {
      stopTimer();
    }

    // 게임적 보상 묘사: 액션별 전리품 텍스트를 무작위로 출력
    const act = actionOf(q);
    const loot = LOOT[act][Math.floor(Math.random() * LOOT[act].length)];

    // ── 확률적 랜덤 아이템 드롭: 기본 40%, 올클리어는 확정 ──
    let dropLine = "";
    if (bonusNow || Math.random() < DROP_RATE) {
      const r = Math.random();
      const rarity = r < 0.6 ? "common" : r < 0.87 ? "rare" : r < 0.97 ? "epic" : "legendary";
      const pool = ITEMS.filter((it) => it.rarity === rarity);
      const item = pool[Math.floor(Math.random() * pool.length)];
      setItems((m) => ({ ...m, [item.id]: (m[item.id] || 0) + 1 }));
      dropLine = `\n${item.emoji} 「${item.name}」 획득! [${RARITY[rarity].label}]`;
      setTimeout(() => play("drop"), 500);
    }

    const motives = ["잘 해냈습니다, 용사여!", "위대한 한 걸음입니다!", "목표에 한층 더 가까워졌습니다!", "이 기세를 몰아 계속 전진합시다!"];
    const m = motives[Math.floor(Math.random() * motives.length)];

    if (after > before) {
      const info = LEVELS[after - 1];
      play("levelup");
      showToast(`레벨 업 팡파르가 울린다! Lv.${after} ${info.title} ${getGenderAvatar(after, gender)}\n🎉 "눈부신 성장입니다!"\n${loot}${dropLine}`, 4500);
    } else if (bonusNow) {
      play("allclear");
      showToast(`올 클리어! +${gainedXp} XP · +${REWARD.QUEST + REWARD.ALLCLEAR}P 🏆\n🔥 "오늘의 훈련을 완벽하게 마쳤습니다!"\n${loot}${dropLine}`, 4000);
    } else {
      play("clear");
      showToast(`퀘스트 클리어! +${gainedXp} XP · +${REWARD.QUEST}P ⚔️\n✨ "${m}"\n${loot}${dropLine}`, 3500);
    }

    // 백그라운드 알림 전송
    if (typeof window !== "undefined" && "Notification" in window && Notification.permission === "granted") {
      try {
        new Notification("수련 완료! ⚔️", {
          body: `"${q.name}" 퀘스트를 성공적으로 마쳤습니다!\n+${gainedXp} XP 획득`,
        });
      } catch (e) {
        console.warn(e);
      }
    }
  }

  // ── 퀘스트 수정/추가/삭제 (포인트 소모) ──
  function startEdit(q: Quest) {
    setEditingId(q.id);
    setEditName(q.name);
    setEditMin(q.minutes);
    setEditReason("직접 수정한 퀘스트");
    setEditAction(q.action || "");
  }

  function saveEdit() {
    if (!spend(COST.EDIT, "퀘스트 변경")) return;
    setDays((d) => ({
      ...d,
      [today]: {
        ...d[today],
        quests: d[today].quests.map((q) =>
          q.id === editingId ? { ...q, name: editName.trim() || q.name, minutes: Math.max(10, Math.min(90, Number(editMin) || q.minutes)), reason: editReason, action: editAction || q.action } : q
        ),
      },
    }));
    setEditingId(null);
    showToast(`퀘스트를 변경했다 (-${COST.EDIT}P)`);
  }
  async function suggestEdit(q: Quest) {
    if (generatingRef.current) return;
    const goal = goals.find(g => g.id === q.goalId);
    generatingRef.current = true;
    setGenerating(true);
    try {
      const response = await fetch("/api/coach/suggestEdit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          goalName: goal?.name || "",
          currentName: editName,
          currentMinutes: editMin
        })
      });

      if (!response.ok) {
        let isQuota = response.status === 429;
        try {
          const errData = await response.json();
          if (errData?.code === "QUOTA_EXCEEDED") {
            isQuota = true;
          }
        } catch (_) {}
        const errObj: any = new Error("Failed to suggest quest edit");
        if (isQuota) {
          errObj.code = "QUOTA_EXCEEDED";
        }
        throw errObj;
      }

      const data = await response.json();
      if (data.quest) {
        setEditName(data.quest.name);
        setEditMin(data.quest.minutes);
        setEditReason(data.quest.reason || "가이드 추천 퀘스트");
        if (data.quest.action) setEditAction(data.quest.action);
        showToast("가이드의 조언이 반영되었습니다.");
      } else if (data.error) {
        showToast("길드 가이드가 바쁩니다. 잠시 후 다시 시도해주세요. (AI 모델 혼잡)");
      }
    } catch (e: any) {
      console.warn(e);
      if (e?.code === "QUOTA_EXCEEDED") {
        setQuotaExceededModalOpen(true);
      } else {
        showToast("조언을 가져오는데 실패했습니다.");
      }
    } finally {
      generatingRef.current = false;
      setGenerating(false);
    }
  }


  
  async function addAiQuest() {
    if (generatingRef.current) return;
    const activeGoals = goals.filter((g) => g.status !== "completed" && g.status !== "failed");
    if (activeGoals.length === 0) {
      showToast("먼저 수립된 활성 목표가 있어야 합니다.");
      return;
    }
    
    let usedFree = false;
    if (todayEntry?.freeAdds && todayEntry.freeAdds > 0) {
      usedFree = true;
    } else {
      if (!spend(COST.ADD, "AI 추천 퀘스트 추가")) return;
    }

    generatingRef.current = true;
    setGenerating(true);

    try {
      // 통계 요약
      const goalsSummary = activeGoals.map(g => {
        const matchingQuests = Object.values(days).flatMap((d: any) => d.quests || []).filter(q => q.goalId === g.id);
        const spent = matchingQuests.filter(q => q.done).reduce((s, q) => s + q.minutes, 0);
        return { ...g, spent };
      });

      const historyLines = Object.entries(days)
        .sort((a, b) => b[0].localeCompare(a[0]))
        .slice(0, 7)
        .map(([date, d]: [string, any]) => {
          const dqs = d.quests || [];
          if (dqs.length === 0) return null;
          const doneC = dqs.filter(q => q.done).length;
          return `[${date}] ${doneC}/${dqs.length} 완료 | ${dqs.map((q: any) => `${q.name}(${q.done ? 'O' : 'X'})`).join(', ')}`;
        })
        .filter(Boolean);

      const lv = levelInfo(xp);

      const response = await fetch("/api/coach/addQuest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          goals: goalsSummary,
          targetGoalId: addGoalId || "",
          historyLines,
          targetMinutes: Number(addMin) || 30,
          userState: {
            level: lv.level,
            title: lv.title,
            streak
          }
        }),
      });

      if (!response.ok) {
        let isQuota = response.status === 429;
        try {
          const errData = await response.json();
          if (errData?.code === "QUOTA_EXCEEDED") {
            isQuota = true;
          }
        } catch (_) {}
        const errObj: any = new Error("Failed to generate quest");
        if (isQuota) {
          errObj.code = "QUOTA_EXCEEDED";
        }
        throw errObj;
      }

      const data = await response.json();
      const q = data.quest;
      
      const targetGoal = goals.find(g => g.id === q.goalId) || goals[0];

      setDays((d) => {
        const currentDay = d[today] || { quests: [], coachNote: "", bonus: false, freeAdds: 0 };
        return {
          ...d,
          [today]: {
            ...currentDay,
            freeAdds: usedFree ? Math.max(0, (currentDay.freeAdds || 0) - 1) : currentDay.freeAdds,
            quests: [...(currentDay.quests || []), {
              id: uid(), goalId: targetGoal.id, name: q.name || "알 수 없는 임무", minutes: q.minutes || 30,
              reason: q.reason || "길드의 추천 임무입니다.", color: targetGoal.color || C.sub, done: false,
              action: q.action || "study"
            }],
          },
        };
      });
      
      setAddName("");
      setShowAdd(false);
      showToast(`가이드 추천 퀘스트가 추가되었습니다!\n"${q.name}"`);
    } catch (err: any) {
      console.warn(err);
      if (!usedFree) {
        setPoints((p) => p + COST.ADD); // 환불
        addPointLog(COST.ADD, "추천 실패로 인한 환불");
      }
      if (err?.code === "QUOTA_EXCEEDED") {
        setQuotaExceededModalOpen(true);
      } else {
        showToast("퀘스트 추천에 실패했습니다.");
      }
    } finally {
      generatingRef.current = false;
      setGenerating(false);
    }
  }

  function addQuest() {
    const name = addName.trim();
    if (!addGoalId) {
      showToast("어떤 목표와 관련된 퀘스트인지 선택해주세요!");
      return;
    }
    if (!name) {
      showToast("수행할 구체적인 행동(이름)을 입력해주세요!");
      return;
    }

    let usedFree = false;
    if (todayEntry?.freeAdds && todayEntry.freeAdds > 0) {
      usedFree = true;
    } else {
      if (!spend(COST.ADD, "퀘스트 추가")) return;
    }

    const goal = goals.find((g) => g.id === addGoalId);
    setDays((d) => {
      const currentDay = d[today] || { quests: [], coachNote: "", bonus: false, freeAdds: 0 };
      return {
        ...d,
        [today]: {
          ...currentDay,
          freeAdds: usedFree ? Math.max(0, (currentDay.freeAdds || 0) - 1) : currentDay.freeAdds,
          quests: [...(currentDay.quests || []), {
            id: uid(), goalId: addGoalId, name, minutes: Math.max(10, Math.min(90, Number(addMin) || 30)),
            reason: "직접 추가한 퀘스트", color: goal?.color || C.sub, done: false,
            action: "build"
          }],
        },
      };
    });
    setAddName(""); setAddMin(30); setShowAdd(false);
    if (usedFree) {
      showToast(`퀘스트 완료 보너스로 무료 퀘스트를 추가했다! (0P)`);
    } else {
      showToast(`퀘스트를 추가했다 (-${COST.ADD}P)`);
    }
  }

  function deleteQuest(qid: string) {
    if (!spend(COST.DELETE, "퀘스트 삭제")) return;
    if (activeQuest === qid) stopTimer();
    setDays((d) => ({ ...d, [today]: { ...d[today], quests: d[today].quests.filter((q) => q.id !== qid) } }));
    showToast(`퀘스트를 삭제했다 (-${COST.DELETE}P)`);
  }

  function regenWOD() {
    const currentRegenCount = todayEntry?.regenCount || 0;
    if (currentRegenCount >= 2) {
      showToast("⚠️ 오늘의 WOD 재생성 횟수(하루 최대 2회)를 모두 소모하였습니다.", 3500);
      return;
    }
    if (!spend(COST.REGEN, "WOD 재생성")) return;
    stopTimer();
    generateWOD(true);
  }

  // ── 아이템 분해 ──
  function disassemble(id: string, name: string, rarity: string) {
    if (!items[id] || items[id] <= 0) return;
    const val = RARITY[rarity].value;
    setItems((prev) => ({ ...prev, [id]: prev[id] - 1 }));
    setPoints((p) => p + val);
    addPointLog(val, `아이템 분해: ${name}`);
    showToast(`[${name}] 분해 완료! (+${val}P)`, 2000);
    play("drop");
  }

  // ── 타이머 ──
  function handleTransitionWithSave() {
    if (!activeQuest || !pendingStartQuest) return;
    const activeQ = todayQuests.find((x) => x.id === activeQuest);
    if (activeQ) {
      const remainingMinutes = Math.max(1, Math.ceil(remaining / 60));
      setDays((prev) => {
        const currentToday = todayKey();
        const entry = prev[currentToday];
        if (!entry) return prev;
        const updatedQuests = entry.quests.map((x) => {
          if (x.id === activeQuest) {
            return { ...x, minutes: remainingMinutes };
          }
          return x;
        });
        return {
          ...prev,
          [currentToday]: {
            ...entry,
            quests: updatedQuests,
          },
        };
      });
      showToast(`[${activeQ.name}]의 남은 시간이 ${remainingMinutes}분으로 저장되었습니다! 💾`);
    }
    const nextQuest = pendingStartQuest;
    setPendingStartQuest(null);
    setShowQuestTransitionModal(false);
    startTimer(nextQuest);
  }

  function handleTransitionWithoutSave() {
    if (!pendingStartQuest) return;
    const nextQuest = pendingStartQuest;
    setPendingStartQuest(null);
    setShowQuestTransitionModal(false);
    startTimer(nextQuest);
  }

  function startTimer(q: Quest) {
    stopTimer();
    setActiveQuest(q.id);
    const endTime = Date.now() + q.minutes * 60 * 1000;
    setTimerEndTime(endTime);
    setTimerPausedRemaining(null);
    setRemaining(q.minutes * 60);
    setRunning(true);
    play("start");
    
    if (typeof window !== "undefined" && "Notification" in window && Notification.permission === "default") {
      Notification.requestPermission().catch(console.warn);
    }
  }

  function toggleTimer() {
    if (!activeQuest) return;
    const nextRunning = !running;
    if (nextRunning) {
      // Resuming
      play("resume");
      const newEndTime = Date.now() + remaining * 1000;
      setTimerEndTime(newEndTime);
      setTimerPausedRemaining(null);
      setRunning(true);
    } else {
      // Pausing
      play("pause");
      setTimerPausedRemaining(remaining);
      setTimerEndTime(null);
      setRunning(false);
    }
  }

  function stopTimer() {
    setActiveQuest(null);
    setTimerEndTime(null);
    setTimerPausedRemaining(null);
    setRunning(false);
    if (tickRef.current) {
      clearInterval(tickRef.current);
    }
  }

  useEffect(() => {
    if (!running || !activeQuest) return;
    const q = todayQuests.find((x) => x.id === activeQuest);
    const workSound = ACTIONS[actionOf(q || activeQuest)]?.sound || "hit";
    tickRef.current = setInterval(() => {
      if (timerEndTime) {
        const diff = Math.max(0, Math.floor((timerEndTime - Date.now()) / 1000));
        setRemaining(diff);
        
        if (diff <= 0) {
          clearInterval(tickRef.current);
          setRunning(false);
          setTimerEndTime(null);
          setTimerPausedRemaining(0);
          play("clear");
          showToast("⏱️ 수련 시간이 완료되었습니다! 전광판에서 완료 보상을 수령해 주세요! 🎉", 4500);
          return;
        }

        if (timerSoundOnRef.current) {
          if (diff <= 10) {
            play("tick");
          } else {
            play(workSound);
          }
        }
      } else {
        setRemaining((r) => {
          if (r <= 1) {
            clearInterval(tickRef.current);
            setRunning(false);
            setTimerEndTime(null);
            setTimerPausedRemaining(0);
            play("clear");
            showToast("⏱️ 수련 시간이 완료되었습니다! 전광판에서 완료 보상을 수령해 주세요! 🎉", 4500);
            return 0;
          }
          if (timerSoundOnRef.current) {
            if (r - 1 <= 10) {
              play("tick");
            } else {
              play(workSound);
            }
          }
          return r - 1;
        });
      }
    }, 1000);
    return () => {
      if (tickRef.current) clearInterval(tickRef.current);
    };
  }, [running, activeQuest, timerEndTime]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── 목표 관리 ──
  function addGoal() {
    const name = goalName.trim();
    if (!name) return;
    const g: Goal = {
      id: uid(),
      name,
      deadline: goalDeadline || null,
      note: goalNote.trim(),
      color: GOAL_COLORS[goals.length % GOAL_COLORS.length],
      stars: goalStars,
      guideRequest: goalGuideRequest.trim(),
      type: goalType
    };
    setGoals((gs) => [...gs, g]);
    setGoalName(""); setGoalDeadline(""); setGoalNote(""); setGoalStars(0); setGoalGuideRequest(""); setGoalType("auto");
    play("add");
    showToast("목표 등록 완료. 다음 WOD 설계에 반영된다");
  }

  function saveEditGoal(gid: string) {
    const name = editGoalName.trim();
    if (!name) return;
    setGoals(gs => gs.map(g => g.id === gid ? { ...g, name, deadline: editGoalDeadline || null, note: editGoalNote.trim(), stars: editGoalStars, guideRequest: editGoalGuideRequest.trim(), type: editGoalType } : g));
    setEditingGoalId(null);
    showToast("목표가 수정되었습니다.");
  }

  function removeGoal(gid: string) {
    setGoals((gs) => gs.filter((g) => g.id !== gid));
    setDays((d) => {
      if (!d[today]) return d;
      return { ...d, [today]: { ...d[today], quests: d[today].quests.filter((q) => q.goalId !== gid || q.done) } };
    });
  }

  function completeGoal(gid: string, success: boolean) {
    const targetGoal = goals.find((g) => g.id === gid);
    if (!targetGoal) return;
    
    const finalStatus = success ? "completed" : "failed";
    setGoals((gs) => gs.map((g) => g.id === gid ? { ...g, status: finalStatus } : g));
    
    if (success) {
      setXp((prev) => prev + 200);
      setPoints((prev) => prev + 100);
      addPointLog(100, `🏆 목표 원정 성공: [${targetGoal.name}]`);
      play("levelup");
      showToast(`🏆 원정 대성공! [${targetGoal.name}] 목표를 완수하여 명예를 높였습니다! (+200XP / +100P) 🎉`, 5000);
    } else {
      setXp((prev) => prev + 50);
      setPoints((prev) => prev + 20);
      addPointLog(20, `💀 목표 원정 종결: [${targetGoal.name}]`);
      play("penalty");
      showToast(`💀 [${targetGoal.name}] 목표 원정이 종결되었습니다. 아카이브에 기록됩니다. (+50XP / +20P 격려 보상)`, 5000);
    }
  }

  function reactivateGoal(gid: string) {
    const targetGoal = goals.find((g) => g.id === gid);
    if (!targetGoal) return;
    setGoals((gs) => gs.map((g) => g.id === gid ? { ...g, status: "active" } : g));
    play("add");
    showToast(`📜 [${targetGoal.name}] 목표를 다시 활성화했습니다. 원정을 이어나가십시오!`);
  }

  const resetAllData = async () => {
    setIsFetchingCloud(true);
    try {
      if (user) {
        await deleteDoc(doc(db, "users", user.uid));
      }
      if (typeof window !== "undefined" && window.localStorage) {
        window.localStorage.removeItem(STORAGE_KEY);
      }
      if (typeof window !== "undefined" && (window as any).storage?.set) {
        try {
          await (window as any).storage.set(STORAGE_KEY, "");
        } catch (e) {
          console.warn("Platform storage set error:", e);
        }
      }
      
      setGoals([]);
      setXp(0);
      setPoints(START_POINTS);
      setWeekdayMin(90);
      setWeekendMin(120);
      setDays({});
      setItems({});
      setGender("M");
      setNotifyEnabled(false);
      setNotifyTime("09:00");
      setActiveQuest(null);
      setTimerEndTime(null);
      setTimerPausedRemaining(null);
      setRunning(false);
      setHeroes([]);
      setPointLogs([]);
      
      lastSyncPayloadRef.current = null;
      lastSavedCloudPayloadRef.current = null;
      
      showToast("모든 데이터가 성공적으로 삭제되었으며, 처음부터 다시 시작합니다! ⚡", 3500);
      setTimeout(() => {
        if (typeof window !== "undefined") {
          window.location.reload();
        }
      }, 1500);
    } catch (error) {
      console.error("데이터 삭제 중 오류 발생:", error);
      showToast("데이터 삭제 중 오류가 발생했습니다. 다시 시도해주세요.");
    } finally {
      setIsFetchingCloud(false);
    }
  };

  // ── 파생 데이터 ──
  const doneCount = todayQuests.filter((q) => q.done).length;
  const totalCount = todayQuests.length;
  const allClear = totalCount > 0 && doneCount === totalCount;
  const info = levelInfo(xp);

  // 누적 전적 데이터 집계
  const dayEntries = Object.values(days) as DayEntry[];

  const allTimeWodCompletes = dayEntries.filter(
    (entry) => entry.quests && entry.quests.length > 0 && entry.quests.every((q) => q.done)
  ).length;

  const allTimeCompletedQuests = dayEntries.reduce(
    (sum, entry) => sum + (entry.quests ? entry.quests.filter((q) => q.done).length : 0),
    0
  );

  const allTimeTotalQuests = dayEntries.reduce(
    (sum, entry) => sum + (entry.quests ? entry.quests.length : 0),
    0
  );

  const allTimeSuccessRate = allTimeTotalQuests > 0 
    ? Math.round((allTimeCompletedQuests / allTimeTotalQuests) * 100) 
    : 0;

  // ── 영웅 환생 로직 ──
  const reincarnateHero = () => {
    if (info.level < 20) return;
    const newHero: Hero = {
      id: uid(),
      title: info.title,
      avatar: getGenderAvatar(info.level, gender),
      town: getTown(heroes.length),
      xp: xp,
      level: info.level,
      reincarnatedAt: new Date().toISOString(),
      gender: gender
    };
    const nextHeroes = [...heroes, newHero];
    setHeroes(nextHeroes);
    setXp(0);
    showToast(`위대한 영웅이 명예의 전당에 기록되었습니다! (환생 ${nextHeroes.length}회차) 새로운 서사시가 시작됩니다. 🌟`, 4500);
  };

  // ── 한 줄 소개 생성 및 공유 모달 ──
  const openShareModal = async () => {
    setShareModal(true);
    setIsShareLoading(true);
    setShareQuote("");
    
    try {
      const dateStr = todayKey();
      const cachedQuoteKey = `daily_quote_${dateStr}`;
      const cachedQuote = await storageHelper.get(cachedQuoteKey);
      if (cachedQuote) {
        setShareQuote(cachedQuote);
        setIsShareLoading(false);
        return;
      }

      const titleStr = `${info.title} (환생 ${heroes.length}회차)`;
      
      // Calculate current streak for the client-side generator
      let currentStreak = 0;
      for (let i = 0; i < 365; i++) {
        const k = todayKey(-i);
        const dq = days[k]?.quests || [];
        if (dq.some((q) => q.done)) currentStreak++;
        else if (i === 0) continue;
        else break;
      }

      const quote = getPoeticQuote(titleStr, goals, xp, currentStreak);
      setShareQuote(quote);
      await storageHelper.set(cachedQuoteKey, quote);
    } catch (e) {
      setShareQuote(`수련의 룬을 해독하는 과정에 정체가 발생했습니다.`);
    } finally {
      setIsShareLoading(false);
    }
  };

  const handleShareImage = async () => {
    if (!shareRef.current) return;
    try {
      const { toPng } = await import("html-to-image");
      const dataUrl = await toPng(shareRef.current, { cacheBust: true, backgroundColor: "#0C0F16" });
      const link = document.createElement("a");
      link.download = `hero_profile_${new Date().getTime()}.png`;
      link.href = dataUrl;
      link.click();
      showToast("이미지가 성공적으로 저장되었습니다!");
    } catch (err) {
      console.warn(err);
      showToast("이미지 저장에 실패했습니다.");
    }
  };

  const handleNativeShare = async () => {
    if (!shareRef.current) return;
    try {
      const { toPng } = await import("html-to-image");
      const dataUrl = await toPng(shareRef.current, { cacheBust: true, backgroundColor: "#0C0F16" });
      
      const blob = await (await fetch(dataUrl)).blob();
      const file = new File([blob], `hero_profile_${new Date().getTime()}.png`, { type: blob.type });
      
      if (navigator.share && navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({
          files: [file],
          title: `Lv.${info.level} ${info.title}`,
          text: `"${shareQuote}"\n📍 ${getTown(heroes.length)}`,
        });
        showToast("공유 성공!");
      } else {
        handleShareImage();
      }
    } catch (err) {
      console.warn(err);
      if (err instanceof Error && err.name !== "AbortError") {
        showToast("공유 중 오류가 발생했습니다.");
      }
    }
  };


  let streak = 0;
  for (let i = 0; i < 365; i++) {
    const k = todayKey(-i);
    const dq = days[k]?.quests || [];
    if (dq.some((q) => q.done)) streak++;
    else if (i === 0) continue;
    else break;
  }

  const week = [];
  for (let i = 6; i >= 0; i--) {
    const k = todayKey(-i);
    const dq = days[k]?.quests || [];
    week.push({
      key: k, label: k.slice(5).replace("-", "/"),
      done: dq.filter((q) => q.done).length, total: dq.length,
      minutes: dq.filter((q) => q.done).reduce((s, q) => s + q.minutes, 0),
    });
  }
  const goalTotals = goals.map((g) => ({ ...g, min: totalMinutesOf(g.id) }));
  const activeQ = todayQuests.find((q) => q.id === activeQuest);

  if (!loaded) {
    return (
      <div style={{ background: C.bg, color: C.sub }} className="min-h-screen flex items-center justify-center">
        불러오는 중…
      </div>
    );
  }


  const renderTodayWOD = () => (
              <div className="flex flex-col gap-6 w-full">
                {/* WOD 설계 중 로딩 */}
                {generating && (
                  <div className="rounded-2xl p-8 text-center bg-[#12151F] border border-[#2E3650]">
                    <div className="inline-block rounded-full mb-3" style={{ width: 32, height: 32, border: `3px solid #2E3650`, borderTopColor: C.gold, animation: "spin 0.9s linear infinite" }} />
                    <div className="disp text-lg text-[#E8B44C]">가이드가 오늘의 WOD를 설계하는 중…</div>
                    <div className="text-xs mt-1 text-[#8B93A7]">목표 기한과 최근 수행 기록을 분석하고 있다</div>
                  </div>
                )}

                {/* 가이드 한마디 */}
                {!generating && todayEntry?.coachNote && (
                  <div className="p-4 rounded-2xl border-l-4 border-l-[#6FA8DC] bg-gradient-to-br from-[#1C2130] to-[#141824] flex gap-4 items-center shadow-lg">
                    <div className="text-3xl shrink-0">🧑🏫</div>
                    <div className="text-sm italic text-[#EDEAE0] opacity-90">
                      "{renderTextWithLinks(todayEntry.coachNote)}"
                    </div>
                  </div>
                )}

                {allClear && !generating && (
                  <div className="rounded-2xl p-4 text-center disp text-lg bg-[#E8B44C]18 border border-[#E8B44C] text-[#E8B44C]">
                    오늘의 WOD 올 클리어! 하루를 완벽하게 정복했다 ⚡
                  </div>
                )}

                {/* 퀘스트 목록 Checklist */}
                <div className="flex flex-col gap-4">
                  <div className="flex items-center justify-between border-b border-[#2E3650] pb-2">
                    <h3 className="text-lg font-bold text-[#E8B44C] uppercase tracking-tighter italic">오늘의 퀘스트 목록</h3>
                    <div className="flex items-center gap-3">
                      {totalCount > 1 && (
                        <>
                          {shuffleSeed !== 0 && (
                            <button onClick={() => setShuffleSeed(0)} className="text-xs px-3 py-1 rounded-lg bg-[#1C2130] text-[#8B93A7] font-bold border border-[#2E3650] hover:bg-[#2E3650] transition-all shadow-sm" title="기본 우선순위 정렬로 되돌립니다">
                              ⬆️ 우선순위 정렬
                            </button>
                          )}
                          <button onClick={() => setShuffleSeed(Date.now())} className="text-xs px-3 py-1 rounded-lg bg-[#2E3650] text-[#E8B44C] font-bold border border-[#2E3650] hover:bg-[#3d4766] hover:border-[#E8B44C] transition-all shadow-sm" title="우선순위에 얽매이지 않고 운명에 따라 퀘스트를 뽑습니다">
                            🎲 운명에 맡기기
                          </button>
                        </>
                      )}
                      <span className="mono text-xs text-[#8B93A7]">완료 {doneCount}/{totalCount}</span>
                    </div>
                  </div>

                  {!generating && totalCount === 0 ? (
                    <div className="w-full border border-[#2E3650] rounded-3xl bg-gradient-to-b from-[#1C2130] to-[#12151F] p-8 flex flex-col items-center justify-center text-center py-12">
                      <div className="text-5xl mb-4 animate-bounce">⚔️</div>
                      <h3 className="text-xl font-bold text-[#E8B44C] mb-2">대기 중인 퀘스트가 없습니다</h3>
                      <p className="text-sm text-[#8B93A7] max-w-sm mb-6">
                        큰 목표를 등록하면 가이드가 매일 수련할 WOD를 설계해줍니다. 먼저 목표를 설정하십시오.
                      </p>
                      <button onClick={() => setTab("goals")} className="px-5 py-2 rounded-xl text-sm font-bold bg-[#E8B44C] text-[#1A1408]">
                        목표 등록하기
                      </button>
                    </div>
                  ) : (
                    <div className="flex flex-col gap-3">
                      {(() => {
                        const pendingQuests = todayQuests.filter(q => !q.done);
                    const completedQuests = todayQuests.filter(q => q.done);

                    const sortQuests = (list: Quest[]) => {
                      return [...list].sort((a, b) => {
                        // 진행 중인 퀘스트가 있다면 최상단으로 우선 배치
                        if (activeQuest !== null) {
                          if (a.id === activeQuest) return -1;
                          if (b.id === activeQuest) return 1;
                        }

                        if (shuffleSeed === 0) {
                          const gA = goals.find(g => g.id === a.goalId);
                          const gB = goals.find(g => g.id === b.goalId);
                          const starsDiff = (gB?.stars || 0) - (gA?.stars || 0);
                          if (starsDiff !== 0) return starsDiff;
                          return 0;
                        }
                        
                        // 완전 랜덤 셔플
                        const hashA = ((a.id.charCodeAt(0) + a.id.charCodeAt(1)) * shuffleSeed) % 100;
                        const hashB = ((b.id.charCodeAt(0) + b.id.charCodeAt(1)) * shuffleSeed) % 100;
                        return hashA - hashB;
                      });
                    };

                    const pendingSorted = sortQuests(pendingQuests);
                    const completedSorted = sortQuests(completedQuests);

                    const renderQuestCard = (q: Quest) => {
                      const isDone = q.done;
                      const isActive = activeQuest === q.id;
                      return (
                        <div key={q.id} className={`rounded-2xl p-4 transition-all relative ${isActive ? "animate-pulse" : ""}`}
                          style={{
                            background: "linear-gradient(145deg, #1C2130, #141824)",
                            border: isActive ? "2px solid #E8B44C" : isDone ? "2px solid #7BC98F" : "1px solid #2E3650",
                            boxShadow: isActive ? "0 0 25px rgba(232,180,76,0.5)" : "none",
                            opacity: isDone ? 0.6 : 1
                          }}>
                          {isActive ? (
                            /* Active Timer/Scene view directly in the card */
                            <div className="w-full flex flex-col items-center relative p-1">
                              <div className="absolute top-0 right-0 text-xs text-[#7BC98F] font-bold animate-pulse flex items-center gap-1">
                                <span className={`w-1.5 h-1.5 rounded-full ${remaining <= 0 ? "bg-[#7BC98F]" : running ? "bg-[#7BC98F]" : "bg-[#E07A6B]"}`}></span>
                                {remaining <= 0 ? "수련 완료 🎉" : running ? "수행 중" : "일시정지"}
                              </div>
                              <div className="text-xs text-[#8B93A7] font-bold uppercase tracking-widest self-start mb-4">
                                {remaining <= 0 ? "🔔 완료된 수련이 있습니다" : "진행 중인 퀘스트"}
                              </div>

                              {(() => {
                                const total = q.minutes * 60;
                                const prog = total > 0 ? Math.min(1, 1 - remaining / total) : 0;
                                const act = actionOf(q);
                                const enemies = ["👾", "🐗", "🧟", "🐺", "💀", "🐲"];
                                const enemy = enemies[q.id.charCodeAt(2) % enemies.length];
                                const houseStages = ["🧱", "🛖", "🏠", "🏰"];
                                const house = houseStages[Math.min(3, Math.floor(prog * 4))];
                                const SCENE: Record<string, any> = {
                                  battle: { target: enemy, tool: "🗡️", pop: "타격!",  charAnim: "lunge 0.9s", targetAnim: "shake 0.9s", hp: true },
                                  mine:   { target: "🪨",  tool: "⛏️", pop: "+💎",   charAnim: "bob 1s",     targetAnim: "shake 0.9s" },
                                  build:  { target: house, tool: "🔨", pop: "+🧱",   charAnim: "bob 1s",     targetAnim: "none" },
                                  study:  { target: "📖",  tool: "✒️", pop: "+✨",   charAnim: "bob 1s",     targetAnim: "bob 1.4s" },
                                  train:  { target: "🏋️", tool: "🥊", pop: "+💪",   charAnim: "lunge 0.9s", targetAnim: "shake 0.9s" },
                                  rest:   { target: "🔥",  tool: null,  pop: "♨️",    charAnim: "bob 2s",     targetAnim: "shake 1.6s", rest: true },
                                };
                                const sc = SCENE[act] || SCENE.battle;
                                const label = `${ACTIONS[act]?.label || "수련"} 중`;
                                const play_ = running ? "running" : "paused";
                                return (
                                  <div className="w-full flex flex-col items-center">
                                    {/* RPG Scene Graphic */}
                                    <div className="flex items-end justify-center gap-4 sm:gap-8 md:gap-12 mb-6 mt-2 min-h-[80px]">
                                      <div className="w-14 h-14 sm:w-16 sm:h-16 filter drop-shadow-[0_0_15px_rgba(255,255,255,0.2)] shrink-0 select-none">
                                        <PixelHero tier={getHeroTier(info.level)} gender={gender} style={{ animation: `${sc.charAnim} ease-in-out infinite`, animationPlayState: play_ }} className="w-full h-full" />
                                      </div>
                                      {sc.tool && (
                                        <div style={{ fontSize: 28, marginLeft: -30, marginBottom: 10, transformOrigin: "bottom left", animation: "swing 0.7s ease-in-out infinite", animationPlayState: play_ }} className="shrink-0 select-none">
                                          {sc.tool}
                                        </div>
                                      )}
                                      <div style={{ position: "relative" }} className="shrink-0 select-none">
                                        {running && (
                                          <div style={{ position: "absolute", top: -28, left: "50%", transform: "translateX(-50%)", fontSize: 11, fontWeight: 700, color: "#E8B44C", whiteSpace: "nowrap", animation: "pop 1.2s ease-out infinite" }}>
                                            {sc.pop}
                                          </div>
                                        )}
                                        <div style={{ fontSize: 56, animation: sc.targetAnim === "none" ? "none" : `${sc.targetAnim} ease-in-out infinite`, animationPlayState: play_ }} className="filter drop-shadow-[0_0_15px_rgba(232,180,76,0.3)]">
                                          {sc.target}
                                        </div>
                                      </div>
                                    </div>

                                    <div className="w-full max-w-md flex flex-col items-center">
                                      <div className="text-center mb-3">
                                        <h2 className="text-lg md:text-xl font-bold mb-1 tracking-tight text-[#EDEAE0]">{q.name}</h2>
                                        <p className="text-xs text-[#8B93A7]">
                                          {label} · {goalNameOf(q.goalId)} · {
                                            remaining <= 0 ? (
                                              <span className="text-[#7BC98F] font-bold">🎉 수련 완료! 완수 보상을 수령하십시오!</span>
                                            ) : (
                                              sc.hp ? `몬스터 HP ${Math.round((1 - prog) * 100)}%` : sc.rest ? `회복도 ${Math.round(prog * 100)}%` : `진행도 ${Math.round(prog * 100)}%`
                                            )
                                          }
                                        </p>
                                      </div>

                                      {/* Huge Timer */}
                                      <div className={`text-center mono text-4xl md:text-5xl font-bold text-[#E8B44C] mb-4 ${remaining <= 0 ? "animate-bounce" : ""}`}>
                                        {fmt(remaining)}
                                      </div>

                                      {/* Progress Bar */}
                                      <div className="h-2 w-full bg-[#12151F] border border-[#2E3650] rounded-full mb-6 relative overflow-hidden">
                                        <div className="h-full rounded-full transition-all duration-1000"
                                          style={{
                                            width: `${Math.round(prog * 100)}%`,
                                            background: sc.hp ? "linear-gradient(90deg, #E07A6B, #FF9E9E)" : "linear-gradient(90deg, #8A6B2E, #E8B44C)",
                                            boxShadow: "0 0 10px rgba(232,180,76,0.5)"
                                          }} />
                                      </div>

                                      {/* Controls */}
                                      {remaining <= 0 ? (
                                        <div className="flex gap-2 w-full flex-wrap sm:flex-nowrap">
                                          <button onClick={() => startTimer(q)}
                                            className="flex-1 py-2 px-3 bg-[#1C2130] border border-[#E8B44C] rounded-xl font-bold text-[#E8B44C] hover:bg-[#E8B44C]/10 transition-colors text-xs flex items-center justify-center gap-1">
                                            <span>🔄</span> 다시시작
                                          </button>
                                          <button onClick={() => setTimerSoundOn(!timerSoundOn)}
                                            className="flex-1 py-2 px-3 bg-[#1C2130] border border-[#2E3650] rounded-xl font-bold text-[#6FA8DC] hover:bg-[#232A3D] transition-colors text-xs">
                                            {timerSoundOn ? "작업음 끄기" : "작업음 켜기"}
                                          </button>
                                          <button onClick={() => completeQuest(q.id)}
                                            className="flex-1 py-2 px-3 bg-[#7BC98F] text-[#0E1A12] rounded-xl font-bold hover:bg-[#8CDAA0] transition-all shadow-[0_0_15px_rgba(123,201,143,0.5)] text-xs animate-pulse">
                                            완료
                                          </button>
                                          <button onClick={stopTimer}
                                            className="px-3 py-2 border border-[#E07A6B]/30 bg-transparent text-[#E07A6B] hover:bg-[#E07A6B]/10 rounded-xl transition-all text-xs">
                                            중단
                                          </button>
                                        </div>
                                      ) : (
                                        <div className="flex gap-2 w-full flex-wrap sm:flex-nowrap">
                                          <button onClick={toggleTimer}
                                            className="flex-1 py-2 px-3 bg-[#1C2130] border border-[#2E3650] rounded-xl font-bold text-[#E07A6B] hover:bg-[#232A3D] transition-colors text-xs">
                                            {running ? "일시정지" : "재개"}
                                          </button>
                                          <button onClick={() => setTimerSoundOn(!timerSoundOn)}
                                            className="flex-1 py-2 px-3 bg-[#1C2130] border border-[#2E3650] rounded-xl font-bold text-[#6FA8DC] hover:bg-[#232A3D] transition-colors text-xs">
                                            {timerSoundOn ? "작업음 끄기" : "작업음 켜기"}
                                          </button>
                                          <button onClick={() => completeQuest(q.id)}
                                            className="flex-1 py-2 px-3 bg-[#7BC98F] text-[#0E1A12] rounded-xl font-bold hover:brightness-110 transition-all shadow-[0_0_15px_rgba(123,201,143,0.3)] text-xs">
                                            즉시 완료
                                          </button>
                                          <button onClick={stopTimer}
                                            className="px-3 py-2 border border-[#2E3650] bg-transparent text-[#8B93A7] hover:text-[#EDEAE0] rounded-xl transition-colors text-xs">
                                            중단
                                          </button>
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                );
                              })()}
                            </div>
                          ) : (
                            /* Normal View */
                            <div>
                              {isDone && <div className="absolute top-2 right-4 text-[#7BC98F] font-bold text-xs">DONE</div>}
                              <div className="flex items-center gap-4">
                                <div className="w-10 h-10 rounded-lg bg-[#0C0F16] border border-[#2E3650] flex items-center justify-center text-xl shrink-0">
                                  {ACTIONS[actionOf(q)]?.icon || "⚔️"}
                                </div>
                                <div className="flex-1 min-w-0">
                                  <div className="text-sm font-bold break-words whitespace-normal text-[#EDEAE0]" style={{ textDecoration: isDone ? "line-through" : "none", wordBreak: 'keep-all' }}>
                                    {renderTextWithLinks(q.name)}
                                  </div>
                                  <div className="text-[10px] text-[#8B93A7] mono mt-1">
                                    {ACTIONS[actionOf(q)]?.label || "수련"} · {goalNameOf(q.goalId)} · {q.minutes} MIN · +{q.minutes} XP · +{REWARD.QUEST}P
                                  </div>
                                </div>
                                {!isDone && (
                                  <div className="flex gap-2 shrink-0">
                                    <button onClick={() => {
                                      if (activeQuest !== null && activeQuest !== q.id) {
                                        setPendingStartQuest(q);
                                        setShowQuestTransitionModal(true);
                                        play("click");
                                        return;
                                      }
                                      startTimer(q);
                                    }}
                                      className="px-3 py-2 rounded-xl text-xs font-bold transition-all border"
                                      style={{
                                        background: isActive ? "#E8B44C" : "#1C2130",
                                        color: isActive ? "#1A1408" : "#E8B44C",
                                        borderColor: isActive ? "#E8B44C" : "#2E3650"
                                      }}>
                                      {isActive ? "수련 중" : "▶ 시작"}
                                    </button>
                                    <button onClick={() => completeQuest(q.id)}
                                      className="px-3 py-2 rounded-xl text-xs font-bold bg-[#7BC98F] text-[#0E1A12] hover:brightness-110 transition-all">
                                      완료
                                    </button>
                                  </div>
                                )}
                              </div>
                              {q.reason && <div className="text-xs mt-3 pt-3 border-t border-[#2E3650] text-[#8B93A7] italic whitespace-pre-wrap">왜?: {renderTextWithLinks(q.reason)}</div>}
                              {!isDone && (
                                <div className="flex gap-3 mt-2 pl-4 sm:pl-14">
                                  <button onClick={() => deleteQuest(q.id)} className="text-xs text-[#E07A6B] hover:underline bg-none border-none p-0">
                                    삭제 (-{COST.DELETE}P)
                                  </button>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    };

                    return (
                      <div className="flex flex-col gap-3">
                        {/* 수행하지 못한 퀘스트 상단 배치 */}
                        {pendingSorted.length > 0 ? (
                          pendingSorted.map(renderQuestCard)
                        ) : (
                          completedSorted.length === 0 && (
                            <div className="text-sm text-[#8B93A7] italic p-4 text-center">오늘 등록된 퀘스트가 없습니다.</div>
                          )
                        )}

                        {/* 완수한 퀘스트는 아래에 그룹핑 & 접고 펼치기 */}
                        {completedSorted.length > 0 && (
                          <div className="mt-4 border-t border-[#2E3650]/50 pt-4">
                            <button
                              onClick={() => {
                                setShowCompletedQuests(!showCompletedQuests);
                                play("click");
                              }}
                              className="w-full flex items-center justify-between p-3.5 rounded-2xl bg-[#1C2130]/40 border border-[#2E3650]/50 text-[#EDEAE0] hover:bg-[#1C2130]/60 hover:border-[#7BC98F]/30 transition-all cursor-pointer text-xs font-bold"
                            >
                              <div className="flex items-center gap-2">
                                <span>✅ 오늘의 완수 수련</span>
                                <span className="mono bg-[#7BC98F]/10 text-[#7BC98F] px-2 py-0.5 rounded-full text-[10px]">
                                  {completedSorted.length}개 완료
                                </span>
                              </div>
                              <span className="text-[#8B93A7] transition-transform duration-300 shrink-0" style={{ transform: showCompletedQuests ? "rotate(180deg)" : "rotate(0deg)" }}>
                                ▼
                              </span>
                            </button>

                            {showCompletedQuests && (
                              <div className="flex flex-col gap-3 mt-3 animate-fadeIn">
                                {completedSorted.map(renderQuestCard)}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })()}

                      {/* 퀘스트 추가 & WOD 재생성 */}
                      {showAdd ? (
                        <div ref={addAreaRef} 
                          onMouseDown={(e) => e.stopPropagation()}
                          onTouchStart={(e) => e.stopPropagation()}
                          onPointerDown={(e) => e.stopPropagation()}
                          className="rounded-2xl p-4 border border-dashed border-[#6FA8DC] bg-[#12151F] mt-4 relative"
                        >
                          {generating && (
                            <div className="absolute inset-0 bg-[#0C0F16]/80 flex items-center justify-center rounded-2xl z-10">
                              <div className="text-[#E8B44C] text-sm font-bold flex items-center gap-2">
                                <div className="w-4 h-4 rounded-full border-2 border-[#E8B44C] border-t-transparent animate-spin"></div>
                                가이드가 고민 중...
                              </div>
                            </div>
                          )}
                          <div className="flex items-center gap-2 mb-2 w-full">
                            <select value={addGoalId} onChange={(e) => setAddGoalId(e.target.value)}
                              className="w-full px-3 py-2 rounded-lg text-sm bg-[#0C0F16] text-[#EDEAE0] border border-[#2E3650] overflow-hidden text-ellipsis whitespace-nowrap">
                              <option value="">어떤 목표의 퀘스트를 추가할까요? (목표 선택)</option>
                              {goals.filter(g => g.status !== "completed" && g.status !== "failed").map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                            </select>
                          </div>
                          <input value={addName} onChange={(e) => setAddName(e.target.value)} placeholder="수기로 추가하려면 직접 입력하세요 (선택)"
                            className="w-full px-3 py-2 rounded-lg text-sm mb-2 bg-[#0C0F16] text-[#EDEAE0] border border-[#2E3650]" />
                          <div className="flex items-center gap-2">
                            <div className="text-xs text-[#8B93A7] whitespace-nowrap">예상 소요 시간 :</div>
                            <input 
                              type="text" 
                              pattern="\d*"
                              inputMode="numeric"
                              value={addMin} 
                              onChange={(e) => {
                                const val = e.target.value.replace(/[^0-9]/g, '');
                                setAddMin(val);
                              }}
                              className="w-20 px-3 py-2 rounded-lg text-sm mono text-center bg-[#0C0F16] text-[#EDEAE0] border border-[#2E3650]" 
                            />
                            <span className="text-xs text-[#8B93A7]">분</span>
                          </div>
                          <div className="flex gap-2 mt-4">
                            <button onClick={addQuest} className="flex-1 py-2 rounded-lg text-xs font-bold bg-[#6FA8DC] text-[#0A1420] hover:opacity-80">
                              수기로 추가 ({(todayEntry?.freeAdds || 0) > 0 ? '0P' : `-${COST.ADD}P`})
                            </button>
                            <button onClick={addAiQuest} className="flex-1 py-2 rounded-lg text-xs font-bold bg-[#E8B44C] text-[#0A1420] hover:opacity-80">
                              가이드 추천 추가 ({(todayEntry?.freeAdds || 0) > 0 ? '0P' : `-${COST.ADD}P`})
                            </button>
                            <button onClick={() => setShowAdd(false)} className="px-3 py-2 rounded-lg text-xs text-[#8B93A7] border border-[#2E3650] hover:bg-[#1C2130]">
                              취소
                            </button>
                          </div>
                        </div>
                      ) : (
                        !generating && totalCount > 0 && (
                          <div className="flex flex-col sm:flex-row gap-3 mt-2">
                            <button onClick={() => { setShowAdd(true); setAddGoalId(goals[0]?.id || ""); }}
                              className="flex-1 py-3.5 rounded-xl text-xs font-bold border border-[#2E3650] text-[#6FA8DC] hover:bg-[#1C2130] transition-colors relative">
                              {((todayEntry?.freeAdds || 0) > 0) && (
                                <span className="absolute -top-2 -right-2 bg-[#E07A6B] text-white text-[10px] px-2 py-0.5 rounded-full font-bold animate-pulse">
                                  FREE (+{todayEntry.freeAdds})
                                </span>
                              )}
                              + 퀘스트 추가 ({(todayEntry?.freeAdds || 0) > 0 ? '0P' : `-${COST.ADD}P`})
                            </button>
                            <button onClick={regenWOD}
                              className="flex-1 py-3.5 rounded-xl text-xs font-bold border border-[#2E3650] text-[#8B93A7] hover:bg-[#1C2130] transition-colors">
                              🔄 WOD 재생성 (-{COST.REGEN}P) [오늘 {todayEntry?.regenCount || 0}/2]
                            </button>
                          </div>
                        )
                      )}
                    </div>
                  )}
                </div>
              </div>
  );
  return (
    <div style={{ background: C.bg, color: C.text, fontFamily: "'IBM Plex Sans KR', sans-serif" }} className="min-h-screen pb-10">
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Do+Hyeon&family=IBM+Plex+Sans+KR:wght@400;500;700&family=IBM+Plex+Mono:wght@500;700&display=swap');
        .disp { font-family: 'Do Hyeon', sans-serif; letter-spacing: 0.02em; }
        .mono { font-family: 'IBM Plex Mono', monospace; }
        button { cursor: pointer; }
        input, select, textarea { outline: none; }
        .rpg-glow { box-shadow: 0 0 20px rgba(232, 180, 76, 0.15); }
        .item-card { background: linear-gradient(145deg, #1C2130, #141824); border: 1px solid #2E3650; }
        .active-border { border: 2px solid #E8B44C; box-shadow: 0 0 15px rgba(232, 180, 76, 0.3); }
        .progress-gold { background: linear-gradient(90deg, #8A6B2E, #E8B44C); }
        .scene-bg { background: radial-gradient(circle at center, #1C2130 0%, #0C0F16 100%); }
        @keyframes lunge { 0%, 100% { transform: translateX(0); } 50% { transform: translateX(16px); } }
        @keyframes shake { 0%, 100% { transform: translateX(0) rotate(0); } 25% { transform: translateX(-3px) rotate(-7deg); } 75% { transform: translateX(3px) rotate(7deg); } }
        @keyframes swing { 0%, 100% { transform: rotate(-25deg); } 50% { transform: rotate(30deg); } }
        @keyframes bob { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-5px); } }
        @keyframes pop { 0% { opacity: 0; transform: translate(-50%, 0) scale(0.6); } 30% { opacity: 1; } 100% { opacity: 0; transform: translate(-50%, -26px) scale(1.15); } }
        @keyframes spin { to { transform: rotate(360deg); } }
        @media (prefers-reduced-motion: reduce) { * { transition: none !important; animation: none !important; } }
      `}</style>

      {/* ── 토스트 ── */}
      {toast && (
        <div className="fixed top-4 left-1/2 z-50 px-5 py-3 rounded-xl text-sm font-bold"
          style={{ transform: "translateX(-50%)", background: C.gold, color: "#1A1408", boxShadow: "0 8px 24px rgba(232,180,76,0.4)", maxWidth: "90vw", whiteSpace: "pre-line", textAlign: "center", width: "max-content" }}>
          {toast}
        </div>
      )}

      <div className="w-full max-w-6xl mx-auto px-4 pt-6 flex flex-col gap-6">
        <audio
          ref={bgmAudioRef}
          src={getBGM(heroes.length)}
          loop
        />
        
        {/* In-App Browser Warning Banner */}
        {isIAB && (
          <div className="w-full bg-[#E07A6B]/15 border border-[#E07A6B] p-4 rounded-2xl flex items-start gap-3 shadow-[0_0_15px_rgba(224,122,107,0.15)] animate-pulse shrink-0">
            <span className="text-lg leading-none shrink-0">⚠️</span>
            <div className="flex-1 space-y-1">
              <h4 className="text-xs font-black text-[#E07A6B] uppercase tracking-wider">카카오톡/인앱 브라우저 차단 알림</h4>
              <p className="text-[11px] text-[#EDEAE0] leading-relaxed">
                현재 카카오톡, 인스타 등의 <strong>인앱 브라우저</strong> 환경입니다. 스마트폰 시스템 보안 정책상 <strong>올빼미 우편(알림)</strong> 수신이 원천 차단됩니다. 우측 상단의 메뉴(점 3개 또는 지구본 모양)를 눌러 <strong>[다른 브라우저로 열기]</strong> 또는 <strong>Chrome(크롬)</strong>으로 다시 열어주세요! 🦉
              </p>
            </div>
          </div>
        )}
        
        {/* ── Top Immersive Status Bar ── */}
        <header className="w-full rounded-2xl border border-[#2E3650] bg-[#12151F] p-4 md:px-8 md:py-5 flex flex-col md:flex-row items-center justify-between gap-6 shadow-[0_0_20px_rgba(232,180,76,0.15)] shrink-0">
          {/* ── Profile & Hooty Widget Group ── */}
          <div className="flex items-center gap-4 w-full md:w-auto flex-wrap">
            {/* Clickable Profile Avatar (Standalone Hover & Highlight) */}
            <div className="shrink-0">
              <button 
                className="w-16 h-16 rounded-xl border-2 border-[#E8B44C] bg-[#1C2130] hover:bg-[#1C2130]/80 flex items-center justify-center shadow-[0_0_10px_rgba(232,180,76,0.2)] hover:shadow-[0_0_15px_rgba(232,180,76,0.35)] shrink-0 p-1 cursor-pointer transition-all active:scale-95 select-none"
                onClick={() => openShareModal()}
                title="나의 용사 프로필 공유 이미지 생성"
              >
                <PixelHero tier={getHeroTier(info.level)} gender={gender} className="w-full h-full drop-shadow-md" />
              </button>
            </div>
            
            {/* Profile Info & Level Stats */}
            <div className="flex-1">
              <div className="flex items-center gap-2.5 flex-wrap">
                {/* Gender Selector Button placed to the left of LV */}
                <button
                  onClick={() => {
                    setSelectedGender(gender);
                    setShowGenderModal(true);
                    play("click");
                  }}
                  className="flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-[#1C2130] border border-[#2E3650] hover:border-[#E8B44C] text-[#EDEAE0] text-xs font-bold transition-all active:scale-95 select-none shrink-0 hover:bg-[#232A3D]"
                  title="용사 성별 변경"
                >
                  {gender === "F" ? "👧 여성" : "🧒 남성"}
                </button>

                <span className="text-[#E8B44C] font-bold text-lg md:text-xl tracking-tight uppercase">
                  Lv.{info.level} {info.title} 
                  <span className="text-sm ml-1 text-[#7BC98F] font-normal">(환생 {heroes.length}회차)</span>
                </span>
                
                <span className="text-xs text-[#8B93A7] mono bg-[#1C2130] px-2 py-0.5 rounded border border-[#2E3650] shrink-0">
                  XP {xp} / {info.next ? info.next.xp : "MAX"}
                </span>

                {/* 🦉 전령 올빼미 '호티' 위젯 (XP 바로 옆으로 이동시켜 모바일 대응 및 일치화) */}
                <button
                  onClick={() => {
                    setTempNotifyEnabled(notifyEnabled);
                    setTempNotifyTime(notifyTime);
                    setShowHootyModal(true);
                    play("click");
                  }}
                  className={`flex items-center gap-1.5 px-2 py-0.5 rounded-lg border text-[10px] transition-all active:scale-95 group relative select-none shrink-0 cursor-pointer ${
                    notifyEnabled 
                      ? "bg-[#E8B44C]/15 border-[#E8B44C] text-[#E8B44C] shadow-[0_0_8px_rgba(232,180,76,0.15)]" 
                      : "bg-[#1C2130] border-[#2E3650] text-[#8B93A7] hover:text-[#EDEAE0] hover:border-[#8B93A7]"
                  }`}
                  title="전령 올빼미 호티의 편지 배달 설정"
                >
                  <div className="relative flex items-center justify-center">
                    <span className={`text-xs ${notifyEnabled ? 'animate-bounce' : 'group-hover:rotate-12 duration-200'}`}>
                      🦉
                    </span>
                    {notifyEnabled && (
                      <span className="absolute -top-0.5 -right-0.5 flex h-1 w-1">
                        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#E8B44C] opacity-75"></span>
                        <span className="relative inline-flex rounded-full h-1 w-1 bg-[#E8B44C]"></span>
                      </span>
                    )}
                  </div>
                  <span className="font-bold font-mono tracking-wide leading-none">
                    {notifyEnabled ? `${notifyTime} 📬` : "호티 Zzz 💤"}
                  </span>
                </button>
              </div>
              
              <div className="text-sm font-bold text-[#7BC98F] mt-1">📍 {getTown(heroes.length)}</div>
              
              <div className="w-full max-w-[12rem] md:max-w-[16rem] h-2 bg-[#0C0F16] rounded-full mt-1 overflow-hidden relative">
                <div className="h-full rounded-full bg-gradient-to-r from-[#8A6B2E] to-[#E8B44C]" style={{ width: `${Math.round(info.progress * 100)}%`, transition: "width 0.6s" }}></div>
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between md:justify-end gap-8 w-full md:w-auto border-t md:border-t-0 pt-4 md:pt-0 border-[#2E3650]">
            <button onClick={() => setShowPointHistory(true)} className="text-right focus:outline-none group">
              <div className="text-[#8B93A7] text-[10px] uppercase tracking-widest font-bold flex items-center justify-end gap-1 group-hover:text-[#6FA8DC] transition-colors">
                보유 포인트
              </div>
              <div className="text-xl md:text-2xl font-bold text-[#6FA8DC] mono flex items-center justify-end gap-1 transition-all active:scale-95 cursor-pointer">
                <span className="select-none">💠</span>
                <span className="group-hover:underline decoration-[#6FA8DC]/70 decoration-dashed underline-offset-4">
                  {points}P
                </span>
              </div>
            </button>
            <div className="text-right">
              <div className="text-[#8B93A7] text-[10px] uppercase tracking-widest font-bold">연속 수련일</div>
              <div className="text-xl md:text-2xl font-bold text-[#7BC98F] mono">🔥 {streak}일</div>
            </div>

            {/* Sound & Logout Toggles */}
            <div className="pl-4 border-l border-[#2E3650] flex gap-2">
              <button onClick={() => setBgmEnabled(!bgmEnabled)}
                title={bgmEnabled ? "배경음 끄기" : "배경음 켜기"}
                className="w-10 h-10 rounded-xl bg-[#1C2130] hover:bg-[#232A3D] border flex items-center justify-center text-lg transition-all"
                style={{ borderColor: bgmEnabled ? "#E8B44C" : "#2E3650" }}>
                {bgmEnabled ? "🎵" : "🤫"}
              </button>
              <button onClick={() => { const next = !soundOn; setSoundOn(next); if (next) { soundOnRef.current = true; play("resume"); } }}
                title={soundOn ? "효과음 끄기" : "효과음 켜기"}
                className="w-10 h-10 rounded-xl bg-[#1C2130] hover:bg-[#232A3D] border flex items-center justify-center text-lg transition-all"
                style={{ borderColor: soundOn ? "#E8B44C" : "#2E3650" }}>
                {soundOn ? "🔊" : "🔇"}
              </button>
              {user ? (
                <button onClick={() => signOut(auth)}
                  title="로그아웃"
                  className="w-10 h-10 rounded-xl bg-[#1C2130] hover:bg-[#232A3D] border border-[#2E3650] flex items-center justify-center text-lg transition-all">
                  🚪
                </button>
              ) : (
                <button onClick={() => signInWithPopup(auth, googleProvider)}
                  title="로그인하여 저장"
                  className="px-3 h-10 rounded-xl bg-[#1C2130] hover:bg-[#E8B44C] hover:text-[#0A1420] text-[#E8B44C] font-bold text-xs tracking-tight border border-[#E8B44C] flex items-center justify-center transition-all">
                  저장하기
                </button>
              )}
            </div>
          </div>
        </header>

        {/* ── Main Layout Workspace ── */}
        <div className="flex flex-col lg:flex-row gap-6 items-start">
          
          {/* Left Column: Navigation & Goals Preview */}
          <nav className="w-full lg:w-64 bg-[#12151F] border border-[#2E3650] rounded-2xl p-4 flex flex-col gap-6 shrink-0">
            <div className="flex flex-col gap-2">
              {[
                { key: "today", label: "⚔️ 오늘의 WOD", badge: todayQuests.filter(q => !q.done).length },
                { key: "stats", label: "📊 성장 기록" },
                { key: "collection", label: "💎 모음집" },
                { key: "goals", label: "📜 목표 관리" },
                { key: "heroes", label: "👑 명예의 전당" }
              ].map((item) => (
                <button key={item.key} onClick={() => setTab(item.key)}
                  className={`w-full py-3 px-4 rounded-xl font-bold text-left flex items-center justify-between transition-all`}
                  style={{
                    background: tab === item.key ? "#E8B44C" : "#1C2130",
                    color: tab === item.key ? "#1A1408" : "#8B93A7",
                    border: tab === item.key ? "1px solid #E8B44C" : "1px solid #2E3650"
                  }}>
                  <span>{item.label}</span>
                  {item.badge !== undefined && item.badge > 0 && (
                    <span className="text-[10px] px-1.5 py-0.5 rounded font-bold"
                      style={{
                        background: tab === item.key ? "#1A1408" : "#E8B44C",
                        color: tab === item.key ? "#E8B44C" : "#1A1408"
                      }}>
                      {item.badge}
                    </span>
                  )}
                </button>
              ))}
            </div>





            {/* Playful Title */}
            <div className="mt-4 pt-4 border-t border-[#2E3650] text-center text-[#8B93A7] opacity-60 hover:opacity-100 transition-opacity">
              <h1 className="text-[10px] font-bold tracking-[0.2em] italic uppercase">
                WORK<span className="line-through mx-1 text-[#E07A6B]">OUT</span> of the DAY
              </h1>
            </div>
          </nav>

          <div id="active-tab-content-anchor" className="scroll-mt-6" />

          {/* Mobile ONLY: Today WOD */}
          {tab === "today" && (
            <div className="flex lg:hidden w-full flex-col gap-6">
              {renderTodayWOD()}
            </div>
          )}

          {/* Center Column: Active Tab Content */}
          <section className="flex-1 w-full min-w-0 flex flex-col gap-6">
            
            {/* Desktop ONLY: Today WOD */}
            {tab === "today" && (
              <div className="hidden lg:flex w-full flex-col gap-6">
                {renderTodayWOD()}
              </div>
            )}
            {/* 성장 기록 (stats tab) */}
            {tab === "stats" && (
              <div className="w-full flex flex-col gap-6">
                {!user && (
                  <div className="rounded-2xl p-6 border-2 border-[#E8B44C] bg-[#1C2130] flex flex-col items-center justify-center text-center shadow-[0_0_20px_rgba(232,180,76,0.15)] relative overflow-hidden">
                    <div className="absolute -top-4 -right-4 text-[80px] opacity-10">☁️</div>
                    <h2 className="text-xl font-bold tracking-tight mb-2 text-[#E8B44C]">진행사항 클라우드 저장</h2>
                    <p className="text-sm text-[#8B93A7] mb-6 max-w-sm">구글 계정으로 로그인하고 언제 어디서나 수련을 이어가세요. 안전하게 기록을 연동할 수 있습니다.</p>
                    <button onClick={() => signInWithPopup(auth, googleProvider)} className="px-8 py-3 rounded-xl bg-[#E8B44C] text-[#0A1420] font-bold tracking-widest hover:bg-[#F2C76E] transition-all relative z-10 shadow-lg">
                      구글 계정으로 연동하기
                    </button>
                  </div>
                )}
                
                <div className="rounded-2xl p-4 sm:p-6 bg-[#12151F] border border-[#2E3650]" style={{ boxShadow: "0 0 20px rgba(232, 180, 76, 0.05)" }}>
                  <div className="disp text-lg mb-4 text-[#E8B44C] tracking-wide uppercase font-bold italic">📊 최근 7일 수행 통계</div>
                  <div className="flex items-end gap-1 md:gap-3 pt-6 pb-2 px-0.5 sm:px-2" style={{ height: 180 }}>
                    {week.map((d, i) => {
                      const rate = d.total > 0 ? d.done / d.total : 0;
                      return (
                        <div key={d.key} className="flex-1 flex flex-col items-center gap-2">
                          <div className="mono text-[11px] text-[#8B93A7]">{d.total > 0 ? `${d.done}/${d.total}` : "-"}</div>
                          <div className="w-full rounded-t-lg relative group overflow-hidden"
                            style={{
                              height: `${Math.max(rate * 120, d.total > 0 ? 8 : 4)}px`,
                              background: rate === 1 ? "linear-gradient(180deg, #E8B44C, #8A6B2E)" : rate > 0 ? "linear-gradient(180deg, #6FA8DC, #2E3650)" : "#1C2130",
                              transition: "height 0.5s"
                            }}>
                            <div className="absolute inset-0 bg-white opacity-0 group-hover:opacity-10 transition-opacity"></div>
                          </div>
                          <div className="mono text-[9px] sm:text-[11px] whitespace-nowrap" style={{ color: i === 6 ? "#E8B44C" : "#8B93A7", fontWeight: i === 6 ? "bold" : "normal" }}>{d.label}</div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* 목표별 진행 상황 (원형 비중 그래프 & DD:HH:MM 시간 표시) */}
                <div className="rounded-2xl p-6 bg-[#12151F] border border-[#2E3650]">
                  <div className="disp text-lg mb-6 text-[#E8B44C] tracking-wide uppercase font-bold italic">🎯 목표별 누적 단련 시간 비중</div>
                  {goalTotals.length === 0 ? (
                    <div className="text-sm text-[#8B93A7] italic p-4 text-center">등록된 목표가 없습니다.</div>
                  ) : (() => {
                    const sortedGoals = [...goalTotals].sort((a, b) => b.min - a.min);
                    const totalMin = sortedGoals.reduce((sum, g) => sum + g.min, 0);
                    const radius = 38;
                    const strokeWidth = 8;
                    const circumference = 2 * Math.PI * radius;
                    let accumulatedPercent = 0;

                    return (
                      <div className="flex flex-col items-center gap-8">
                        {/* 상단: 원형 그래프 */}
                        <div className="w-full max-w-md flex flex-col items-center justify-center p-6 bg-[#1C2130]/30 rounded-2xl border border-[#2E3650]/40 relative">
                          <svg viewBox="0 0 100 100" className="w-56 h-56 sm:w-64 sm:h-64 filter drop-shadow-[0_0_12px_rgba(0,0,0,0.5)]">
                            {/* 백그라운드 원 */}
                            <circle
                              cx="50"
                              cy="50"
                              r={radius}
                              fill="transparent"
                              stroke="#12151F"
                              strokeWidth={strokeWidth}
                            />
                            {totalMin === 0 ? (
                              <circle
                                cx="50"
                                cy="50"
                                r={radius}
                                fill="transparent"
                                stroke="#2E3650"
                                strokeWidth={strokeWidth}
                                strokeDasharray={circumference}
                                strokeDashoffset={0}
                                transform="rotate(-90 50 50)"
                              />
                            ) : (
                              sortedGoals.map((g) => {
                                const pct = g.min / totalMin;
                                if (pct === 0) return null;
                                const strokeLength = pct * circumference;
                                const strokeDashoffset = -accumulatedPercent * circumference;
                                accumulatedPercent += pct;

                                return (
                                  <circle
                                    key={g.id}
                                    cx="50"
                                    cy="50"
                                    r={radius}
                                    fill="transparent"
                                    stroke={g.color || "#6FA8DC"}
                                    strokeWidth={strokeWidth}
                                    strokeDasharray={`${strokeLength.toFixed(2)} ${circumference.toFixed(2)}`}
                                    strokeDashoffset={strokeDashoffset.toFixed(2)}
                                    transform="rotate(-90 50 50)"
                                    className="transition-all duration-300 cursor-pointer hover:stroke-[10px]"
                                    style={{ strokeLinecap: "round" }}
                                  >
                                    <title>{g.name}: {g.min}분 ({Math.round(pct * 100)}%)</title>
                                  </circle>
                                );
                              })
                            )}

                            {/* 중앙 텍스트 정보 */}
                            <g className="select-none">
                              <text
                                x="50"
                                y="42"
                                textAnchor="middle"
                                className="text-[5.5px] font-bold fill-[#8B93A7] uppercase tracking-wider"
                              >
                                전체 단련 시간
                              </text>
                              <text
                                x="50"
                                y="54"
                                textAnchor="middle"
                                className="text-[9.5px] font-extrabold fill-[#EDEAE0] mono"
                              >
                                {totalMin.toLocaleString()}분
                              </text>
                              <text
                                x="50"
                                y="64"
                                textAnchor="middle"
                                className="text-[5px] font-medium fill-[#E8B44C] tracking-tight"
                              >
                                {(() => {
                                  const d = Math.floor(totalMin / (24 * 60));
                                  const h = Math.floor((totalMin % (24 * 60)) / 60);
                                  return d > 0 ? `${d}일 ${h}시간` : `${h}시간 ${totalMin % 60}분`;
                                })()}
                              </text>
                            </g>
                          </svg>
                        </div>

                        {/* 하단: DD:HH:MM 상세 목록 */}
                        <div className="w-full flex flex-col gap-3">
                          {sortedGoals.map((g) => {
                            const d = dday(g.deadline);
                            const pct = totalMin > 0 ? Math.round((g.min / totalMin) * 100) : 0;
                            const timeInfo = formatGoalTime(g.min);

                            return (
                              <div
                                key={g.id}
                                className="bg-[#1C2130] p-4 rounded-xl border border-[#2E3650] flex items-center justify-between gap-4 hover:border-[#E8B44C]/30 hover:bg-[#1C2130]/80 transition-all duration-300"
                              >
                                <div className="flex items-center gap-3 min-w-0">
                                  <div
                                    className="w-3 h-3 rounded-full shrink-0 shadow-[0_0_8px_currentColor]"
                                    style={{ color: g.color, backgroundColor: g.color }}
                                  />
                                  <div className="min-w-0">
                                    <div className="font-bold text-[#EDEAE0] truncate text-sm flex items-center gap-2">
                                      {g.name}
                                      {d !== null && (
                                        <span className="mono text-[10px] px-1.5 py-0.5 rounded bg-[#12151F] text-[#E07A6B] border border-[#2E3650]">
                                          D-{d}
                                        </span>
                                      )}
                                    </div>
                                    <div className="text-[10px] text-[#8B93A7] mt-1 flex items-center gap-1.5">
                                      <span>투입 비중</span>
                                      <span className="mono font-bold text-[#E8B44C] bg-[#E8B44C]/10 px-1.5 py-0.5 rounded">
                                        {pct}%
                                      </span>
                                    </div>
                                  </div>
                                </div>

                                <div className="text-right shrink-0">
                                  <div className="font-extrabold text-[#EDEAE0] text-sm tracking-tight">
                                    {timeInfo.formatted}
                                  </div>
                                  <div className="mono text-[10px] sm:text-xs text-[#8B93A7] font-semibold mt-0.5 tracking-wider">
                                    {timeInfo.literal}
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })()}
                </div>

                {/* 수행 이력 캘린더 */}
                <div className="rounded-2xl p-4 sm:p-6 bg-[#12151F] border border-[#2E3650]">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
                    <div className="disp text-lg text-[#E8B44C] tracking-wide uppercase font-bold italic">📅 수행 이력 캘린더</div>
                    <div className="flex items-center justify-between sm:justify-start gap-4 bg-[#1C2130] rounded-lg px-2.5 py-1.5 border border-[#2E3650] w-full sm:w-auto">
                      <button onClick={() => { if (calMonth === 0) { setCalYear(calYear - 1); setCalMonth(11); } else setCalMonth(calMonth - 1); }} className="p-1 hover:text-[#E8B44C] transition-colors text-sm">◀</button>
                      <span className="mono font-bold w-20 text-center text-[#EDEAE0] text-sm">{calYear}.{String(calMonth + 1).padStart(2, '0')}</span>
                      <button onClick={() => { if (calMonth === 11) { setCalYear(calYear + 1); setCalMonth(0); } else setCalMonth(calMonth + 1); }} className="p-1 hover:text-[#E8B44C] transition-colors text-sm">▶</button>
                    </div>
                  </div>
                  
                  <div className="grid grid-cols-7 gap-1 sm:gap-2 text-center mb-2">
                    {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(d => (
                      <div key={d} className="text-[9px] sm:text-[10px] text-[#8B93A7] uppercase tracking-wider font-bold">{d}</div>
                    ))}
                  </div>
                  
                  <div className="grid grid-cols-7 gap-1 sm:gap-2">
                    {(() => {
                      const daysInMonth = new Date(calYear, calMonth + 1, 0).getDate();
                      const firstDay = new Date(calYear, calMonth, 1).getDay();
                      const cells = [];
                      for (let i = 0; i < firstDay; i++) {
                        cells.push(<div key={`empty-${i}`} className="h-10"></div>);
                      }
                      for (let i = 1; i <= daysInMonth; i++) {
                        const dateStr = `${calYear}-${String(calMonth + 1).padStart(2, '0')}-${String(i).padStart(2, '0')}`;
                        const d = days[dateStr];
                        let bg = "#1C2130";
                        let border = "#2E3650";
                        let text = "#8B93A7";
                        if (d && d.quests && d.quests.length > 0) {
                          const doneCount = d.quests.filter(q => q.done).length;
                          const rate = doneCount / d.quests.length;
                          if (rate === 1) {
                            bg = "rgba(232, 180, 76, 0.2)"; // perfect
                            border = "#E8B44C";
                            text = "#E8B44C";
                          } else if (rate > 0) {
                            bg = "rgba(111, 168, 220, 0.2)"; // partial
                            border = "#6FA8DC";
                            text = "#6FA8DC";
                          } else {
                            bg = "rgba(224, 122, 107, 0.2)"; // 0 done
                            border = "#E07A6B";
                            text = "#E07A6B";
                          }
                        }
                        
                        const isSelected = selectedCalDate === dateStr;
                        if (isSelected) {
                          border = "#EDEAE0";
                        }
                        
                        cells.push(
                          <button
                            key={dateStr}
                            onClick={() => setSelectedCalDate(selectedCalDate === dateStr ? null : dateStr)}
                            className="h-8 sm:h-10 rounded-lg border flex items-center justify-center mono text-xs sm:text-sm font-bold transition-all hover:opacity-80"
                            style={{ background: bg, borderColor: border, color: text }}
                          >
                            {i}
                          </button>
                        );
                      }
                      return cells;
                    })()}
                  </div>

                  {selectedCalDate && (
                    <div className="mt-6 bg-[#1C2130] p-4 rounded-xl border border-[#2E3650] flex flex-col gap-3 transition-all">
                      {(() => {
                        const d = days[selectedCalDate];
                        if (!d || !d.quests || d.quests.length === 0) {
                          return <div className="text-sm text-[#8B93A7] italic text-center">선택한 날짜({selectedCalDate})에 수행한 퀘스트가 없습니다.</div>;
                        }
                        const completed = d.quests.filter(q => q.done);
                        const earnedPoints = completed.reduce((s, q) => s + Math.floor(q.minutes / 5), 0);
                        const perfectBonus = completed.length === d.quests.length && d.quests.length > 0 ? 10 : 0;
                        const totalEarned = earnedPoints + perfectBonus;
                        const undone = d.quests.length - completed.length;
                        const penaltyPoints = d.penalized ? Math.min(undone * PENALTY.PER_QUEST, PENALTY.DAILY_CAP) : 0;
                        return (
                          <>
                            <div className="flex items-center justify-between">
                              <div className="font-bold text-[#EDEAE0] mono text-sm flex items-center gap-2">
                                {selectedCalDate}
                                {perfectBonus > 0 && <span className="text-[10px] bg-[#E8B44C] text-[#1A1408] px-1.5 py-0.5 rounded uppercase tracking-wider">Perfect</span>}
                              </div>
                              <div className="flex items-center gap-3">
                                <div className="text-xs font-bold px-2 py-0.5 rounded bg-[#12151F] border border-[#2E3650] mono" style={{ color: completed.length === d.quests.length && d.quests.length > 0 ? '#E8B44C' : '#8B93A7' }}>
                                  {completed.length} / {d.quests.length} 완료
                                </div>
                              </div>
                            </div>
                            
                            <div className="grid grid-cols-2 gap-2 mt-2">
                              <div className="bg-[#12151F] p-3 rounded-lg border border-[#2E3650] flex flex-col items-center justify-center">
                                <div className="text-[10px] text-[#8B93A7] uppercase tracking-wider mb-1">획득 포인트</div>
                                <div className="text-lg font-bold text-[#E8B44C] mono">+{totalEarned}P</div>
                              </div>
                              <div className="bg-[#12151F] p-3 rounded-lg border border-[#2E3650] flex flex-col items-center justify-center">
                                <div className="text-[10px] text-[#8B93A7] uppercase tracking-wider mb-1">차감 패널티</div>
                                <div className="text-lg font-bold text-[#E07A6B] mono">{penaltyPoints > 0 ? `-${penaltyPoints}P` : '0P'}</div>
                              </div>
                            </div>

                            {completed.length > 0 ? (() => {
                              const completedByGoal: { [goalId: string]: { goalName: string; color: string; quests: Quest[] } } = {};

                              completed.forEach(q => {
                                const goal = goals.find(g => g.id === q.goalId);
                                const gid = q.goalId || "unassigned";
                                const gname = goal ? goal.name : "기타 및 삭제된 목표";
                                const gcolor = goal ? goal.color : (q.color || "#8B93A7");
                                
                                if (!completedByGoal[gid]) {
                                  completedByGoal[gid] = {
                                    goalName: gname,
                                    color: gcolor,
                                    quests: []
                                  };
                                }
                                completedByGoal[gid].quests.push(q);
                              });

                              return (
                                <div className="flex flex-col gap-3 mt-1 border-t border-[#2E3650] pt-3 text-left">
                                  {Object.entries(completedByGoal).map(([gid, group]) => {
                                    const groupMinutes = group.quests.reduce((sum, q) => sum + q.minutes, 0);
                                    return (
                                      <div key={gid} className="bg-[#12151F]/60 p-3 rounded-xl border border-[#2E3650]/40">
                                        <div className="flex items-center justify-between border-b border-[#2E3650]/30 pb-2 mb-2">
                                          <div className="flex items-center gap-2 min-w-0">
                                            <span className="w-2 h-2 rounded-full shrink-0 shadow-[0_0_6px_currentColor]" style={{ color: group.color, backgroundColor: group.color }}></span>
                                            <span className="font-bold text-xs text-[#EDEAE0] truncate">{group.goalName}</span>
                                          </div>
                                          <span className="mono text-[10px] font-bold text-[#E8B44C] bg-[#E8B44C]/10 px-1.5 py-0.5 rounded shrink-0">
                                            {groupMinutes}분 수련 완료
                                          </span>
                                        </div>
                                        <div className="flex flex-col gap-1.5">
                                          {group.quests.map(q => (
                                            <div key={q.id} className="text-xs text-[#8B93A7] flex items-center justify-between pl-3 gap-2">
                                              <div className="flex items-center gap-2 min-w-0">
                                                <span className="text-[#8B93A7] select-none text-[10px]">●</span>
                                                <span className="font-semibold text-[#EDEAE0] line-clamp-1">{q.name}</span>
                                              </div>
                                              <span className="opacity-70 shrink-0 mono text-[11px] text-[#8B93A7]">{q.minutes}분</span>
                                            </div>
                                          ))}
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              );
                            })() : (
                              <div className="text-xs text-[#E07A6B] mt-1 opacity-70 border-t border-[#2E3650] pt-3">
                                완료한 퀘스트가 없습니다.
                              </div>
                            )}
                          </>
                        );
                      })()}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* 모음집 (collection tab) */}
            {tab === "collection" && (
              <div className="w-full">
                <div className="rounded-2xl p-6 bg-[#12151F] border border-[#2E3650]">
                  <div className="flex items-baseline justify-between mb-2">
                    <div className="disp text-lg text-[#E8B44C] tracking-wide uppercase font-bold italic">👑 용사의 보물 가방 (아이템 도감)</div>
                    <div className="mono text-xs text-[#8B93A7]">
                      발견 {Object.keys(items).length} / {ITEMS.length}
                    </div>
                  </div>
                  <p className="text-xs text-[#8B93A7] mb-6">
                    오늘의 퀘스트를 클리어하면 전설의 확률로 아이템을 획득합니다 (WOD 완벽 완료 시 100% 확정 드롭)
                  </p>

                  {/* Rarity Legend */}
                  <div className="flex gap-4 mb-6 flex-wrap bg-[#1C2130] p-3 rounded-xl border border-[#2E3650]">
                    {Object.entries(RARITY).map(([k, r]) => (
                      <div key={k} className="flex items-center gap-2 text-xs font-bold" style={{ color: r.color }}>
                        <div className="rounded-full w-2.5 h-2.5 shadow-sm" style={{ background: r.color }} />
                        {r.label}
                      </div>
                    ))}
                  </div>

                  {/* Item grid */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-5 gap-3">
                    {(showAllItems ? ITEMS : ITEMS.slice(0, 28)).map((it) => {
                      const count = items[it.id] || 0;
                      const found = count > 0;
                      const discovered = it.id in items;
                      const rc = RARITY[it.rarity].color;
                      
                      let borderStyle = "1px solid #2E3650";
                      let opacityVal = 0.25;
                      let filterStyle = "grayscale(1) brightness(0.3)";
                      let emojiVal = "❓";
                      let nameVal = "???";
                      let shadowStyle = "none";
                      
                      if (found) {
                        borderStyle = `1px solid ${rc}`;
                        opacityVal = 1;
                        filterStyle = "none";
                        emojiVal = it.emoji;
                        nameVal = it.name;
                        shadowStyle = `0 0 10px ${rc}22`;
                      } else if (discovered) {
                        borderStyle = `1px dashed ${rc}aa`;
                        opacityVal = 0.55;
                        filterStyle = "grayscale(0.6) brightness(0.7)";
                        emojiVal = it.emoji;
                        nameVal = it.name;
                      }

                      return (
                        <div key={it.id} 
                          onClick={() => found && disassemble(it.id, it.name, it.rarity)}
                          className={`rounded-xl p-3 text-center relative transition-all ${found ? "cursor-pointer group hover:scale-105" : "select-none"}`}
                          style={{
                            background: "linear-gradient(145deg, #1C2130, #141824)",
                            border: borderStyle,
                            boxShadow: shadowStyle,
                            opacity: opacityVal
                          }}>
                          {found && count > 1 && (
                            <div className="mono absolute top-2 right-2 text-xs font-bold text-[#E8B44C]" style={{ color: rc }}>x{count}</div>
                          )}
                          {!found && discovered && (
                            <div className="mono absolute top-2 right-2 text-[10px] font-bold text-[#8B93A7]">x0</div>
                          )}
                          <div className="my-2 select-none" style={{ fontSize: 36, filter: filterStyle }}>
                            {emojiVal}
                          </div>
                          <div className="mt-1 font-bold text-xs" style={{ color: found ? "#EDEAE0" : discovered ? "#A0A8BC" : "#636B7F" }}>
                            {nameVal}
                          </div>
                          <div className="text-[9px] uppercase tracking-wider mt-1 font-bold" style={{ color: discovered ? rc : "#4A5268" }}>
                            {RARITY[it.rarity].label}
                          </div>
                          {found && (
                            <div className="absolute inset-0 bg-black/60 rounded-xl flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                              <span className="text-xs font-bold text-white bg-[#E07A6B] px-2 py-1 rounded">분해 (+{RARITY[it.rarity].value}P)</span>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                  {!showAllItems && ITEMS.length > 28 && (
                    <button 
                      onClick={() => setShowAllItems(true)}
                      className="w-full mt-4 py-3 rounded-xl border border-[#2E3650] text-[#8B93A7] hover:text-[#EDEAE0] hover:bg-[#2E3650] transition-colors text-sm font-bold tracking-widest uppercase">
                      + 전체보기
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* 목표 관리 (goals tab) */}
            {tab === "goals" && (
              <div className="w-full flex flex-col gap-6">
                <div className="rounded-2xl p-6 bg-[#12151F] border border-[#2E3650]">
                  <div className="disp text-lg mb-2 text-[#E8B44C] tracking-wide uppercase font-bold italic">📜 새 원정 목표 수립</div>
                  <p className="text-xs text-[#8B93A7] mb-4">
                    가이드에게 장기적 목표와 기한을 전송하십시오. 가이드가 매일 용사님의 체력을 감안하여 일일 퀘스트로 쪼개줍니다. (예: 영어 마스터, 포트폴리오 준비)
                  </p>

                  <div className="space-y-4">
                    <div>
                      <label className="block text-xs font-bold text-[#8B93A7] uppercase tracking-wider mb-1.5">목표 이름</label>
                      <div className="flex items-center gap-2">
                        <input value={goalName} onChange={(e) => setGoalName(e.target.value)}
                          placeholder="목표 (예: 코딩 테스트 합격하기)"
                          className="flex-1 px-4 py-3 rounded-xl text-sm bg-[#0C0F16] text-[#EDEAE0] border border-[#2E3650]" />
                        <div className="flex items-center bg-[#0C0F16] border border-[#2E3650] rounded-xl px-3 py-3 gap-1">
                          {[1, 2, 3].map((star) => (
                            <button key={star} onClick={() => setGoalStars(goalStars === star ? 0 : star)} className={`text-lg transition-colors ${goalStars >= star ? "text-[#E8B44C]" : "text-[#2E3650]"} hover:scale-110`} title="중요도">
                              ★
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs font-bold text-[#8B93A7] uppercase tracking-wider mb-1.5">달성 마감 기한</label>
                        <input type="date" value={goalDeadline} onChange={(e) => setGoalDeadline(e.target.value)}
                          className="w-full px-4 py-2.5 rounded-xl text-sm mono bg-[#0C0F16] text-[#EDEAE0] border border-[#2E3650]" style={{ colorScheme: "dark" }} />
                      </div>
                      <div>
                        <label className="block text-xs font-bold text-[#8B93A7] uppercase tracking-wider mb-1.5">현재 진행 상태 / 메모</label>
                        <input value={goalNote} onChange={(e) => setGoalNote(e.target.value)}
                          placeholder="예: 실전 모의고사 풀이 단계"
                          className="w-full px-4 py-2.5 rounded-xl text-sm bg-[#0C0F16] text-[#EDEAE0] border border-[#2E3650]" />
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-[#8B93A7] uppercase tracking-wider mb-1.5">가이드에게 전하는 상세 요청사항</label>
                      <textarea value={goalGuideRequest} onChange={(e) => setGoalGuideRequest(e.target.value)}
                        placeholder="가이드가 오늘의 WOD 퀘스트를 쪼갤 때 적극 반영할 지침을 적어주십시오. (예: 주말에는 복습 위주, 실습 과제는 하루 최대 1개만 제안 요망, 필요한 정보 검색 가이드 등)"
                        rows={3}
                        className="w-full px-4 py-3 rounded-xl text-sm bg-[#0C0F16] text-[#EDEAE0] border border-[#2E3650] focus:border-[#E8B44C] focus:outline-none transition-colors resize-none" />
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-[#8B93A7] uppercase tracking-wider mb-1.5">목표 타입 (수련 패턴)</label>
                      <div className="grid grid-cols-3 gap-2">
                        <button 
                          onClick={() => setGoalType("auto")} 
                          className={`py-2.5 px-3 rounded-xl text-xs font-bold border transition-all flex flex-col items-center justify-center gap-1 cursor-pointer ${goalType === "auto" ? "bg-[#E8B44C] text-[#1A1408] border-[#E8B44C] shadow-[0_0_10px_rgba(232,180,76,0.15)]" : "bg-[#1C2130] text-[#8B93A7] border-[#2E3650] hover:bg-[#2E3650]"}`}
                        >
                          <span className="text-sm">🪄</span>
                          <span>자동 감지</span>
                        </button>
                        <button 
                          onClick={() => setGoalType("milestone")} 
                          className={`py-2.5 px-3 rounded-xl text-xs font-bold border transition-all flex flex-col items-center justify-center gap-1 cursor-pointer ${goalType === "milestone" ? "bg-[#6FA8DC] text-[#12151F] border-[#6FA8DC] shadow-[0_0_10px_rgba(111,168,220,0.15)]" : "bg-[#1C2130] text-[#8B93A7] border-[#2E3650] hover:bg-[#2E3650]"}`}
                        >
                          <span className="text-sm">📈</span>
                          <span>마일스톤형</span>
                        </button>
                        <button 
                          onClick={() => setGoalType("habit")} 
                          className={`py-2.5 px-3 rounded-xl text-xs font-bold border transition-all flex flex-col items-center justify-center gap-1 cursor-pointer ${goalType === "habit" ? "bg-[#7BC98F] text-[#12151F] border-[#7BC98F] shadow-[0_0_10px_rgba(123,201,143,0.15)]" : "bg-[#1C2130] text-[#8B93A7] border-[#2E3650] hover:bg-[#2E3650]"}`}
                        >
                          <span className="text-sm">🔁</span>
                          <span>습관형</span>
                        </button>
                      </div>
                      <div className="text-[11px] text-[#8B93A7] mt-1.5 leading-relaxed">
                        {goalType === "auto" && "💡 가이드가 목표 이름과 기한 여부를 분석해 최적의 형태로 자동 설계합니다."}
                        {goalType === "milestone" && "📈 시험, 기획 등 순차적으로 전진하며 단계를 밟아가야 하는 목표에 추천합니다."}
                        {goalType === "habit" && "🔁 운동, 공부 등 무리 없이 매일 일정한 템포로 지속해야 하는 일과에 추천합니다."}
                      </div>
                    </div>

                    <button onClick={addGoal} className="w-full py-3.5 rounded-xl text-sm font-bold bg-[#E8B44C] text-[#1A1408] hover:brightness-110 transition-all shadow-[0_0_15px_rgba(232,180,76,0.2)]">
                      목표 추가하기
                    </button>
                  </div>
                </div>

                {/* 기존 목표 리스트 */}
                <div className="rounded-2xl p-6 bg-[#12151F] border border-[#2E3650]">
                  <div className="text-sm font-bold text-[#E8B44C] uppercase tracking-widest mb-4">현재 활성화된 원정 목표 리스트</div>
                  {goals.filter(g => g.status !== "completed" && g.status !== "failed").length === 0 ? (
                    <div className="text-sm text-[#8B93A7] italic text-center p-6 bg-[#1C2130] rounded-xl border border-[#2E3650]">
                      수립된 활성 목표가 없습니다. 위의 폼에서 새 목표를 만들어주십시오.
                    </div>
                  ) : (
                    <div className="flex flex-col gap-4">
                      {goals.filter(g => g.status !== "completed" && g.status !== "failed").map((g) => {
                        const d = dday(g.deadline);
                        const isDeadlinePassed = g.deadline && d !== null && d <= 0;
                        
                        if (editingGoalId === g.id) {
                          return (
                            <div key={g.id} className="rounded-xl p-4 bg-[#141824] border border-[#E8B44C] flex flex-col gap-3 shadow-[0_0_15px_rgba(232,180,76,0.1)]">
                              <div className="flex gap-2">
                                <input value={editGoalName} onChange={(e) => setEditGoalName(e.target.value)}
                                  className="flex-1 px-3 py-2 rounded-lg text-sm bg-[#0C0F16] text-[#EDEAE0] border border-[#2E3650]" placeholder="목표 이름" />
                                <div className="flex items-center bg-[#0C0F16] border border-[#2E3650] rounded-lg px-2 py-1 gap-1">
                                  {[1, 2, 3].map((star) => (
                                    <button key={star} onClick={() => setEditGoalStars(editGoalStars === star ? 0 : star)} className={`text-sm transition-colors ${editGoalStars >= star ? "text-[#E8B44C]" : "text-[#2E3650]"}`}>
                                      ★
                                    </button>
                                  ))}
                                </div>
                              </div>
                              <div className="flex gap-2">
                                <input type="date" value={editGoalDeadline} onChange={(e) => setEditGoalDeadline(e.target.value)}
                                  className="w-1/3 px-3 py-2 rounded-lg text-xs mono bg-[#0C0F16] text-[#EDEAE0] border border-[#2E3650]" style={{ colorScheme: "dark" }} />
                                <input value={editGoalNote} onChange={(e) => setEditGoalNote(e.target.value)}
                                  className="flex-1 px-3 py-2 rounded-lg text-xs bg-[#0C0F16] text-[#EDEAE0] border border-[#2E3650]" placeholder="현재 상태 메모" />
                              </div>
                              <div>
                                <textarea value={editGoalGuideRequest} onChange={(e) => setEditGoalGuideRequest(e.target.value)}
                                  placeholder="가이드에게 전하는 상세 요청사항"
                                  rows={2}
                                  className="w-full px-3 py-2 rounded-lg text-xs bg-[#0C0F16] text-[#EDEAE0] border border-[#2E3650] focus:border-[#E8B44C] focus:outline-none transition-colors resize-none" />
                              </div>
                              <div>
                                <label className="block text-[10px] font-bold text-[#8B93A7] uppercase tracking-wider mb-1">목표 타입 (수련 패턴)</label>
                                <div className="grid grid-cols-3 gap-1.5">
                                  <button 
                                    onClick={() => setEditGoalType("auto")} 
                                    className={`py-1.5 rounded-lg text-[11px] font-bold border transition-all cursor-pointer ${editGoalType === "auto" ? "bg-[#E8B44C] text-[#1A1408] border-[#E8B44C]" : "bg-[#0C0F16] text-[#8B93A7] border-[#2E3650] hover:bg-[#2E3650]"}`}
                                  >
                                    🪄 자동
                                  </button>
                                  <button 
                                    onClick={() => setEditGoalType("milestone")} 
                                    className={`py-1.5 rounded-lg text-[11px] font-bold border transition-all cursor-pointer ${editGoalType === "milestone" ? "bg-[#6FA8DC] text-[#12151F] border-[#6FA8DC]" : "bg-[#0C0F16] text-[#8B93A7] border-[#2E3650] hover:bg-[#2E3650]"}`}
                                  >
                                    📈 마일스톤
                                  </button>
                                  <button 
                                    onClick={() => setEditGoalType("habit")} 
                                    className={`py-1.5 rounded-lg text-[11px] font-bold border transition-all cursor-pointer ${editGoalType === "habit" ? "bg-[#7BC98F] text-[#12151F] border-[#7BC98F]" : "bg-[#0C0F16] text-[#8B93A7] border-[#2E3650] hover:bg-[#2E3650]"}`}
                                  >
                                    🔁 습관형
                                  </button>
                                </div>
                              </div>
                              <div className="flex gap-2 mt-1">
                                <button onClick={() => saveEditGoal(g.id)} className="flex-1 py-2 rounded-lg text-xs font-bold bg-[#E8B44C] text-[#1A1408] hover:brightness-110">
                                  저장
                                </button>
                                <button onClick={() => setEditingGoalId(null)} className="px-4 py-2 rounded-lg text-xs text-[#8B93A7] border border-[#2E3650] hover:bg-[#2E3650] transition-colors">
                                  취소
                                </button>
                              </div>
                            </div>
                          );
                        }
                        
                        return (
                          <div key={g.id} className={`rounded-xl p-4 flex flex-col gap-3 bg-[#1C2130] border transition-all hover:-translate-y-0.5 ${isDeadlinePassed ? "border-[#E07A6B] shadow-[0_0_15px_rgba(224,122,107,0.1)] animate-[pulse_3s_infinite]" : "border-[#2E3650]"}`}>
                            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                              <div className="flex items-center gap-3">
                                <div className="w-3.5 h-3.5 rounded-full shrink-0" style={{ background: g.color }} />
                                <div>
                                  <div className="font-bold text-sm text-[#EDEAE0] flex items-center flex-wrap gap-1.5">
                                    <span>{g.name}</span>
                                    {g.stars && g.stars > 0 ? <span className="text-[#E8B44C] text-xs">{"★".repeat(g.stars)}</span> : null}
                                    {g.type === "milestone" && <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-[#6FA8DC]/15 text-[#6FA8DC] border border-[#6FA8DC]/20">📈 마일스톤형</span>}
                                    {g.type === "habit" && <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-[#7BC98F]/15 text-[#7BC98F] border border-[#7BC98F]/20">🔁 습관형</span>}
                                    {(g.type === "auto" || !g.type) && <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-[#E8B44C]/15 text-[#E8B44C] border border-[#E8B44C]/20">🪄 자동감지</span>}
                                  </div>
                                  <div className="mono text-xs text-[#8B93A7] mt-1">
                                    {g.deadline ? `${g.deadline} (D-${d})` : "기한 없음"}{g.note ? ` · ${g.note}` : ""}
                                  </div>
                                </div>
                              </div>
                              
                              <div className="flex flex-wrap gap-2 self-stretch sm:self-auto justify-end">
                                <div className="flex gap-1.5">
                                  <button onClick={() => completeGoal(g.id, true)} className="text-xs px-2.5 py-1.5 rounded-lg font-bold bg-[#7BC98F]/15 hover:bg-[#7BC98F] text-[#7BC98F] hover:text-[#12151F] border border-[#7BC98F]/30 transition-all cursor-pointer flex items-center gap-1" title="목표 성공 완료 및 명예 아카이빙">
                                    <span>🏆 성공</span>
                                  </button>
                                  <button onClick={() => completeGoal(g.id, false)} className="text-xs px-2.5 py-1.5 rounded-lg font-bold bg-[#E07A6B]/15 hover:bg-[#E07A6B] text-[#E07A6B] hover:text-[#EDEAE0] border border-[#E07A6B]/30 transition-all cursor-pointer flex items-center gap-1" title="목표 종결 처리">
                                    <span>💀 종결</span>
                                  </button>
                                </div>
                                <div className="flex gap-1.5">
                                  <button onClick={() => {
                                    setEditingGoalId(g.id);
                                    setEditGoalName(g.name);
                                    setEditGoalDeadline(g.deadline || "");
                                    setEditGoalNote(g.note || "");
                                    setEditGoalStars(g.stars || 0);
                                    setEditGoalGuideRequest(g.guideRequest || "");
                                    setEditGoalType(g.type || "auto");
                                  }} className="text-xs px-2.5 py-1.5 rounded-lg text-[#6FA8DC] hover:bg-[#6FA8DC]/15 border border-[#6FA8DC]/30 transition-colors bg-transparent cursor-pointer">
                                    수정
                                  </button>
                                  <button onClick={() => removeGoal(g.id)} className="text-xs px-2.5 py-1.5 rounded-lg text-[#E07A6B] hover:bg-[#E07A6B]/15 border border-[#E07A6B]/30 transition-colors bg-transparent cursor-pointer">
                                    삭제
                                  </button>
                                </div>
                              </div>
                            </div>
                            
                            {g.guideRequest && (
                              <div className="text-xs text-[#E8B44C] bg-[#1C2130]/50 border border-[#E8B44C]/10 rounded-lg px-3 py-1.5 flex items-start gap-1.5">
                                <span className="shrink-0">✉️</span>
                                <span>{g.guideRequest}</span>
                              </div>
                            )}

                            {isDeadlinePassed && (
                              <div className="p-3 rounded-lg bg-[#E07A6B]/10 border border-[#E07A6B]/20 flex flex-col sm:flex-row items-center justify-between gap-3">
                                <div className="flex items-center gap-2">
                                  <span className="text-sm">⚠️</span>
                                  <div className="text-xs">
                                    <p className="font-bold text-[#E07A6B]">목표의 기한이 도래했습니다!</p>
                                    <p className="text-[#8B93A7] text-[10px] mt-0.5">원정의 달성 결과를 결정하여 아카이브로 보내주십시오.</p>
                                  </div>
                                </div>
                                <div className="flex gap-2 shrink-0">
                                  <button onClick={() => completeGoal(g.id, true)} className="text-[11px] font-bold px-3 py-1.5 rounded bg-[#7BC98F] text-[#12151F] hover:brightness-110 transition-all cursor-pointer">
                                    🏆 성공 완료
                                  </button>
                                  <button onClick={() => completeGoal(g.id, false)} className="text-[11px] font-bold px-3 py-1.5 rounded bg-[#E07A6B] text-[#EDEAE0] hover:brightness-110 transition-all cursor-pointer">
                                    💀 종결 처리
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* 🏆 성취 보드 & 목표 아카이브 */}
                <div className="rounded-2xl p-6 bg-[#12151F] border border-[#2E3650]">
                  <div className="disp text-lg mb-2 text-[#E8B44C] tracking-wide uppercase font-bold italic">🏆 성취 보드 & 목표 아카이브</div>
                  <p className="text-xs text-[#8B93A7] mb-4">
                    완료되거나 종결된 원정 목표들의 명예로운 기록실입니다. 용사님이 쏟으신 시간과 노력이 이곳에 보존됩니다.
                  </p>

                  {goals.filter(g => g.status === "completed" || g.status === "failed").length === 0 ? (
                    <div className="text-sm text-[#8B93A7] italic text-center p-6 bg-[#1C2130] rounded-xl border border-[#2E3650]">
                      아직 아카이브된 목표가 없습니다. 활성화된 목표를 달성해 보드를 가득 채워보십시오! 🛡️
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {goals.filter(g => g.status === "completed" || g.status === "failed").map((g) => {
                        const totalMin = totalMinutesOf(g.id);
                        const isCompleted = g.status === "completed";
                        
                        return (
                          <div key={g.id} className={`rounded-xl p-4 border flex flex-col justify-between gap-3 transition-all ${
                            isCompleted 
                              ? "bg-[#181D26] border-[#7BC98F]/40 shadow-[0_0_15px_rgba(123,201,143,0.05)]" 
                              : "bg-[#151922] border-[#8B93A7]/10 opacity-75"
                          }`}>
                            <div>
                              <div className="flex items-center justify-between gap-2">
                                <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                  isCompleted ? "bg-[#7BC98F]/20 text-[#7BC98F]" : "bg-[#8B93A7]/20 text-[#8B93A7]"
                                }`}>
                                  {isCompleted ? "🏆 성공 달성" : "💀 종결됨"}
                                </span>
                                <div className="flex gap-1.5">
                                  <button onClick={() => reactivateGoal(g.id)} className="text-[10px] px-2 py-1 rounded bg-[#6FA8DC]/10 hover:bg-[#6FA8DC] text-[#6FA8DC] hover:text-[#12151F] transition-all cursor-pointer font-bold">
                                    재활성화
                                  </button>
                                  <button onClick={() => removeGoal(g.id)} className="text-[10px] px-2 py-1 rounded bg-[#E07A6B]/10 hover:bg-[#E07A6B] text-[#E07A6B] hover:text-[#EDEAE0] transition-all cursor-pointer font-bold">
                                    영구삭제
                                  </button>
                                </div>
                              </div>
                              
                              <div className="mt-2">
                                <div className="font-bold text-sm text-[#EDEAE0] flex items-center gap-1.5">
                                  <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: g.color }} />
                                  <span>{g.name}</span>
                                </div>
                                {g.note && <div className="text-xs text-[#8B93A7] mt-1 italic">“{g.note}”</div>}
                              </div>
                            </div>

                            <div className="pt-2.5 border-t border-[#2E3650] flex items-center justify-between text-xs">
                              <span className="text-[#8B93A7]">누적 단련 시간</span>
                              <span className="font-bold text-[#E8B44C] mono">⏱️ {totalMin}분</span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
                {/* 수련 가능 시간 설정 */}
                <div className="rounded-2xl p-6 bg-[#12151F] border border-[#2E3650]">
                  <div className="text-sm font-bold text-[#E8B44C] uppercase tracking-widest mb-4">하루 수련 시간 설정 (전체 목표 시간 상한)</div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="flex items-center gap-4 bg-[#1C2130] p-4 rounded-xl border border-[#2E3650]">
                      <span className="text-sm text-[#8B93A7] flex-1">평일 (월~금)</span>
                      <input 
                        type="text" 
                        pattern="\d*"
                        inputMode="numeric"
                        value={weekdayMin}
                        onChange={(e) => {
                          const val = e.target.value.replace(/[^0-9]/g, '');
                          setWeekdayMin(val);
                        }}
                        className="w-20 px-3 py-2 rounded-lg text-sm mono text-center bg-[#0C0F16] text-[#EDEAE0] border border-[#2E3650]" 
                      />
                      <span className="text-sm text-[#8B93A7]">분</span>
                    </div>
                    <div className="flex items-center gap-4 bg-[#1C2130] p-4 rounded-xl border border-[#2E3650]">
                      <span className="text-sm text-[#8B93A7] flex-1">주말 (토~일)</span>
                      <input 
                        type="text" 
                        pattern="\d*"
                        inputMode="numeric"
                        value={weekendMin}
                        onChange={(e) => {
                          const val = e.target.value.replace(/[^0-9]/g, '');
                          setWeekendMin(val);
                        }}
                        className="w-20 px-3 py-2 rounded-lg text-sm mono text-center bg-[#0C0F16] text-[#EDEAE0] border border-[#2E3650]" 
                      />
                      <span className="text-sm text-[#8B93A7]">분</span>
                    </div>
                  </div>
                  <p className="text-[11px] text-[#8B93A7] mt-4">
                    ⚠️ 미완료 퀘스트는 다음 날 1개당 -{PENALTY.PER_QUEST}P 차감 (하루 최대 -{PENALTY.DAILY_CAP}P) · 목표 및 수련 시간 설정 변경은 다음 WOD 설계부터 반영됩니다.
                  </p>
                </div>

                {/* 처음부터 다시 시작하기 (Zero-base Reset) */}
                <div className="rounded-2xl p-6 bg-[#12151F] border border-[#E07A6B]/20 flex flex-col md:flex-row md:items-center justify-between gap-4 mt-2">
                  <div>
                    <div className="text-sm font-bold text-[#E07A6B] uppercase tracking-widest mb-1">⚠️ 초기화 및 모험 리셋</div>
                    <p className="text-xs text-[#8B93A7] leading-relaxed">
                      모든 원정 목표, 캐릭터 레벨, 퀘스트 기록, 보유 포인트 및 전리품(도감)을 포함한 <strong className="text-[#EDEAE0]">모든 데이터를 영구 삭제</strong>하고 처음부터 다시 시작합니다. 이 작업은 되돌릴 수 없습니다.
                    </p>
                  </div>
                  <button 
                    onClick={() => { setShowResetConfirmModal(true); play("click"); }} 
                    className="shrink-0 px-4 py-2.5 rounded-xl text-xs font-bold text-[#E07A6B] hover:text-[#EDEAE0] bg-[#E07A6B]/10 hover:bg-[#E07A6B] border border-[#E07A6B]/30 hover:border-[#E07A6B] transition-all cursor-pointer"
                  >
                    처음부터 다시 시작하기
                  </button>
                </div>

              </div>
            )}

            {/* 영웅의 전당 (heroes tab) */}
            {tab === "heroes" && (
              <div className="w-full flex flex-col gap-6">
                <div className="rounded-2xl p-6 bg-[#12151F] border border-[#2E3650]">
                  <div className="flex items-center justify-between mb-4">
                    <h2 className="text-xl font-bold tracking-tight text-[#E8B44C]">명예의 전당</h2>
                    {info.level >= 20 && (
                      <button onClick={reincarnateHero} className="px-4 py-2 bg-[#E8B44C] text-[#1A1408] rounded-xl font-bold hover:brightness-110 transition-all shadow-[0_0_15px_rgba(232,180,76,0.3)]">
                        기록하고 환생하기
                      </button>
                    )}
                  </div>
                  <p className="text-sm text-[#8B93A7] mb-6">
                    최고 레벨(20)에 도달한 영웅들을 이곳에 기록하고, 새로운 클래스로 전생하여 끝없는 모험을 이어가십시오. 
                    {heroes.length > 0 && ` 현재 ${heroes.length}명의 영웅이 전당에 기록되어 있습니다.`}
                  </p>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {heroes.length === 0 ? (
                      <div className="col-span-1 md:col-span-2 text-center p-8 text-[#8B93A7] bg-[#1C2130] rounded-xl border border-[#2E3650] italic">
                        아직 명예의 전당에 등록된 영웅이 없습니다. 20레벨을 달성하고 영웅을 기록해보세요!
                      </div>
                    ) : (
                      heroes.map((h, i) => (
                        <div key={h.id} className="bg-[#1C2130] rounded-xl p-5 flex items-center gap-4 border border-[#2E3650] relative overflow-hidden transition-transform hover:-translate-y-1">
                          <div className="absolute -top-6 -right-6 text-[100px] opacity-5 select-none">{h.avatar}</div>
                          <div className="w-16 h-16 shrink-0 bg-[#0C0F16] rounded-xl border-2 border-[#E8B44C] flex items-center justify-center p-1 shadow-[0_0_10px_rgba(232,180,76,0.2)] z-10">
                            <PixelHero tier={5} gender={h.gender || "M"} className="w-full h-full drop-shadow-md" />
                          </div>
                          <div className="flex flex-col z-10">
                            <div className="text-xs text-[#E8B44C] font-bold tracking-widest mb-1">{i + 1}대 영웅</div>
                            <div className="text-lg font-bold text-[#EDEAE0]">{h.title}</div>
                            <div className="text-xs text-[#8B93A7] mt-1">📍 {h.town}</div>
                            <div className="text-[10px] text-[#8B93A7] opacity-60 mt-2 mono">{new Date(h.reincarnatedAt).toLocaleDateString()}</div>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            )}

          </section>

          {/* Right Column: Inventory Loot & Stats Preview (Today tab only) */}
          {tab === "today" && (
            <aside className="w-full lg:w-80 bg-[#12151F] border border-[#2E3650] rounded-2xl p-6 flex flex-col gap-6 shrink-0 shadow-lg">
              {/* Cumulative Battle Stats (전적) */}
              <div>
                <div className="text-xs uppercase text-[#8B93A7] tracking-widest font-bold mb-3 px-1">전적</div>
                <div className="space-y-3 bg-[#1C2130] p-4 rounded-xl border border-[#2E3650]">
                  <div className="flex justify-between items-center text-sm">
                    <span className="text-[#8B93A7]">🔥 WOD Complete!!</span>
                    <span className="font-bold text-[#7BC98F] mono">{allTimeWodCompletes}일</span>
                  </div>
                  <div className="flex justify-between items-center text-sm">
                    <span className="text-[#8B93A7]">⚔️ 완료한 퀘스트</span>
                    <span className="font-bold text-[#6FA8DC] mono">{allTimeCompletedQuests}개</span>
                  </div>
                  <div className="flex justify-between items-center text-sm">
                    <span className="text-[#8B93A7]">🎯 퀘스트 성공률</span>
                    <span className="font-bold text-[#E8B44C] mono">
                      {allTimeSuccessRate}% <span className="text-xs text-[#8B93A7] font-normal">({allTimeCompletedQuests}/{allTimeTotalQuests})</span>
                    </span>
                  </div>
                </div>
              </div>

              {/* Inventory Preview Grid */}
              <div>
                <div className="text-[10px] uppercase text-[#8B93A7] tracking-widest font-bold mb-4 px-1">최근 획득 전리품</div>
                <div className="grid grid-cols-4 gap-2">
                  {(() => {
                    const itemsList = ITEMS.filter(it => (items[it.id] || 0) > 0);
                    return Array.from({ length: 8 }).map((_, idx) => {
                      const it = itemsList[idx];
                      if (it) {
                        const count = items[it.id];
                        return (
                          <div key={it.id} className="aspect-square rounded-lg bg-[#1C2130] border border-[#2E3650] flex items-center justify-center text-2xl shadow-inner relative"
                            title={`${it.name} (${count}개)`}
                            style={{ borderColor: RARITY[it.rarity].color }}>
                            {it.emoji}
                            {count > 1 && (
                              <span className="absolute bottom-1 right-1.5 text-[9px] font-bold text-[#E8B44C] mono">x{count}</span>
                            )}
                          </div>
                        );
                      }
                      return (
                        <div key={idx} className="aspect-square rounded-lg bg-[#12151F] border border-dashed border-[#2E3650] flex items-center justify-center text-sm text-[#8B93A7] opacity-25">
                          ?
                        </div>
                      );
                    });
                  })()}
                </div>
              </div>
            </aside>
          )}

        </div>
      </div>

      {/* ── 휴식 타이머 프롬프트 ── */}
      {breakPromptFor && !breakRunning && (
        <div className="fixed inset-0 bg-[#0C0F16]/90 backdrop-blur-md z-[100] flex items-center justify-center p-4">
          <div className="bg-[#141824] rounded-3xl p-6 md:p-8 w-full max-w-sm relative border border-[#2E3650] shadow-2xl text-center">
            <div className="text-4xl mb-4">⛺</div>
            <div className="text-xl font-bold text-[#E8B44C] mb-2 uppercase tracking-tight">수련 완료! 휴식이 필요하신가요?</div>
            <div className="text-sm text-[#8B93A7] mb-6">체력 회복을 위해 잠시 휴식 타이머를 설정할 수 있습니다.</div>
            
            <div className="grid grid-cols-3 gap-2 mb-6">
              {[5, 10, 15, 30, 45, 60].map((m) => (
                <button key={m} onClick={() => {
                  if (Notification.permission === "default") {
                    Notification.requestPermission();
                  }
                  setBreakRemaining(m * 60);
                  setBreakRunning(true);
                  setBreakPromptFor(null);
                }} className="px-2 py-2 bg-[#1C2130] text-[#EDEAE0] font-bold rounded-xl border border-[#2E3650] hover:bg-[#2E3650] transition-colors text-sm">
                  {m}분
                </button>
              ))}
            </div>
            
            <button onClick={() => setBreakPromptFor(null)} className="text-[#8B93A7] text-sm hover:text-[#EDEAE0] transition-colors">
              건너뛰기
            </button>
          </div>
        </div>
      )}

      {/* ── 휴식 타이머 플로팅 ── */}
      {breakRunning && (
        <div className="fixed bottom-24 right-4 z-[90] bg-[#1C2130] rounded-2xl p-4 shadow-xl border border-[#7BC98F] flex items-center gap-4 cursor-pointer hover:brightness-110 transition-all"
          onClick={() => {
            if (window.confirm("휴식 타이머를 취소하시겠습니까?")) {
              setBreakRunning(false);
              setBreakRemaining(0);
            }
          }}>
          <div className="text-2xl animate-pulse">⛺</div>
          <div>
            <div className="text-xs text-[#7BC98F] font-bold tracking-wider">휴식 중</div>
            <div className="text-lg text-[#EDEAE0] font-mono font-bold mt-1">
              {Math.floor(breakRemaining / 60).toString().padStart(2, "0")}:
              {(breakRemaining % 60).toString().padStart(2, "0")}
            </div>
          </div>
        </div>
      )}

      {shareModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm" onClick={() => setShareModal(false)}>
          <div className="relative w-full max-w-sm flex flex-col items-center gap-6" onClick={(e) => e.stopPropagation()}>
            <div ref={shareRef} className="w-full bg-[#0C0F16] rounded-3xl p-8 border border-[#2E3650] flex flex-col items-center justify-center text-center shadow-[0_0_40px_rgba(232,180,76,0.15)] relative overflow-hidden">
              <div className="absolute inset-0 bg-gradient-to-br from-[#E8B44C]11 to-transparent opacity-30"></div>
              
              <div className="w-24 h-24 rounded-2xl border-2 border-[#E8B44C] bg-[#1C2130] flex items-center justify-center p-2 shadow-[0_0_20px_rgba(232,180,76,0.3)] relative z-10 mb-6">
                <PixelHero tier={getHeroTier(info.level)} gender={gender} className="w-full h-full drop-shadow-lg" />
              </div>

              <div className="relative z-10 w-full">
                <div className="text-[#E8B44C] font-bold text-lg tracking-tight uppercase mb-1">Lv.{info.level} {info.title} <span className="text-[#7BC98F]">(환생 {heroes.length}회차)</span></div>
                <div className="text-sm font-bold text-[#7BC98F] mb-4">📍 {getTown(heroes.length)}</div>
                
                <div className="text-sm text-[#EDEAE0] leading-relaxed px-4 py-3 bg-[#1C2130] rounded-xl border border-[#2E3650] italic min-h-[4rem] flex items-center justify-center">
                  {isShareLoading ? (
                    <div className="flex items-center justify-center gap-2">
                      <div className="w-4 h-4 rounded-full border-2 border-[#E8B44C] border-t-transparent animate-spin"></div>
                      <span className="text-[#8B93A7] text-xs">운명의 예언을 듣는 중...</span>
                    </div>
                  ) : (
                    `"${shareQuote}"`
                  )}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 w-full">
              <button onClick={handleShareImage} className="py-4 rounded-2xl bg-[#2E3650] text-[#EDEAE0] font-bold text-[15px] hover:bg-[#3d4766] transition-all">
                📸 기기에 저장
              </button>
              <button onClick={handleNativeShare} className="py-4 rounded-2xl bg-[#E8B44C] text-[#1A1408] font-bold text-[15px] hover:bg-[#F2C76E] transition-all shadow-[0_0_20px_rgba(232,180,76,0.3)]">
                🚀 이미지로 공유
              </button>
            </div>
          </div>
        </div>
      )}

      {showGenderModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm" onClick={() => setShowGenderModal(false)}>
          <div className="relative w-full max-w-sm bg-[#0C0F16] rounded-3xl p-6 md:p-8 border border-[#2E3650] flex flex-col items-center text-center shadow-[0_0_40px_rgba(232,180,76,0.15)] overflow-hidden" onClick={(e) => e.stopPropagation()}>
            <div className="absolute inset-0 bg-gradient-to-br from-[#E8B44C]05 to-transparent opacity-20 pointer-events-none"></div>
            
            <h3 className="text-lg font-bold text-[#E8B44C] flex items-center gap-1.5 mb-2 relative z-10">
              ⚔️ 용사 성별 변경
            </h3>
            <p className="text-xs text-[#8B93A7] mb-6 relative z-10 leading-relaxed">
              모험에 나설 용사의 성별을 선택해 주세요.<br />언제든 원하실 때 변경하실 수 있습니다.
            </p>

            {/* Preview of current tier based on chosen gender */}
            <div className="w-24 h-24 rounded-2xl border-2 border-[#E8B44C] bg-[#1C2130] flex items-center justify-center p-2 shadow-[0_0_20px_rgba(232,180,76,0.2)] mb-6 relative z-10 transition-all">
              <PixelHero tier={getHeroTier(info.level)} gender={selectedGender} className="w-full h-full drop-shadow-md" />
            </div>

            {/* Selection buttons: FEMALE first, then MALE */}
            <div className="grid grid-cols-2 gap-3 w-full mb-6 relative z-10">
              <button
                type="button"
                onClick={() => { setSelectedGender("F"); play("click"); }}
                className={`p-4 rounded-2xl border-2 transition-all flex flex-col items-center gap-2 bg-[#1C2130] hover:bg-[#232A3D] select-none cursor-pointer ${
                  selectedGender === "F"
                    ? "border-[#E8B44C] bg-[#E8B44C]/5 shadow-[0_0_15px_rgba(232,180,76,0.15)]"
                    : "border-[#2E3650]"
                }`}
              >
                <span className="text-3xl select-none">👧</span>
                <span className="text-xs font-bold text-[#EDEAE0]">여성 용사</span>
              </button>
              <button
                type="button"
                onClick={() => { setSelectedGender("M"); play("click"); }}
                className={`p-4 rounded-2xl border-2 transition-all flex flex-col items-center gap-2 bg-[#1C2130] hover:bg-[#232A3D] select-none cursor-pointer ${
                  selectedGender === "M"
                    ? "border-[#E8B44C] bg-[#E8B44C]/5 shadow-[0_0_15px_rgba(232,180,76,0.15)]"
                    : "border-[#2E3650]"
                }`}
              >
                <span className="text-3xl select-none">🧒</span>
                <span className="text-xs font-bold text-[#EDEAE0]">남성 용사</span>
              </button>
            </div>

            {/* Action controls */}
            <div className="flex gap-3 w-full relative z-10">
              <button
                onClick={() => { setShowGenderModal(false); play("click"); }}
                className="flex-1 py-3 bg-[#1C2130] hover:bg-[#232A3D] border border-[#2E3650] text-[#8B93A7] hover:text-[#EDEAE0] font-bold rounded-xl transition-all text-xs cursor-pointer"
              >
                취소
              </button>
              <button
                onClick={() => {
                  setGender(selectedGender);
                  setShowGenderModal(false);
                  play("levelup");
                  showToast(`용사의 성별이 ${selectedGender === "F" ? "여성 👧" : "남성 🧒"}으로 변경·저장되었습니다! 🌟`);
                }}
                className="flex-1 py-3 bg-[#E8B44C] hover:bg-[#F2C15E] text-[#1A1408] font-bold rounded-xl transition-all shadow-[0_0_15px_rgba(232,180,76,0.3)] text-xs cursor-pointer"
              >
                저장하기
              </button>
            </div>
          </div>
        </div>
      )}

      {showQuestTransitionModal && pendingStartQuest && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-sm" onClick={() => { setShowQuestTransitionModal(false); setPendingStartQuest(null); }}>
          <div className="relative w-full max-w-md bg-[#0C0F16] rounded-3xl p-6 md:p-8 border border-[#E8B44C]/30 flex flex-col items-center text-center shadow-[0_0_40px_rgba(232,180,76,0.15)] overflow-hidden" onClick={(e) => e.stopPropagation()}>
            <div className="absolute inset-0 bg-gradient-to-br from-[#E8B44C]05 to-transparent opacity-20 pointer-events-none"></div>
            
            <div className="w-16 h-16 rounded-full bg-[#E8B44C]/10 border border-[#E8B44C]/30 flex items-center justify-center text-3xl mb-4 text-[#E8B44C]">
              ⏱️
            </div>

            <h3 className="text-lg font-bold text-[#EDEAE0] flex items-center gap-1.5 mb-3 relative z-10">
              진행 중인 퀘스트가 있습니다.
            </h3>
            
            <p className="text-sm text-[#8B93A7] mb-6 relative z-10 leading-relaxed">
              진행도를 저장하고 새 퀘스트를 시작하시겠습니까?
            </p>

            {/* Summary */}
            <div className="w-full bg-[#1C2130] rounded-2xl p-4 border border-[#2E3650] mb-6 text-left space-y-2.5 text-xs">
              <div>
                <span className="text-[#8B93A7] block mb-0.5">현재 진행 중인 수련</span>
                <span className="text-[#E07A6B] font-bold text-sm">
                  {(() => {
                    const activeQ = todayQuests.find(x => x.id === activeQuest);
                    return activeQ ? activeQ.name : "진행 중 퀘스트";
                  })()}
                </span>
                <span className="text-[#8B93A7] block mt-1">
                  남은 시간: <span className="text-[#E8B44C] font-bold mono">{fmt(remaining)}</span> ({Math.max(1, Math.ceil(remaining / 60))}분 상당)
                </span>
              </div>
              <div className="border-t border-[#2E3650] pt-2.5">
                <span className="text-[#8B93A7] block mb-0.5">새로 시작할 수련</span>
                <span className="text-[#7BC98F] font-bold text-sm">
                  {pendingStartQuest.name}
                </span>
                <span className="text-[#8B93A7] block mt-1">
                  설정 시간: <span className="text-[#6FA8DC] font-bold mono">{pendingStartQuest.minutes}분</span>
                </span>
              </div>
            </div>

            {/* Options */}
            <div className="flex flex-col gap-2.5 w-full relative z-10">
              <button
                onClick={handleTransitionWithSave}
                className="w-full py-3 bg-[#E8B44C] hover:bg-[#F2C15E] text-[#1A1408] font-bold rounded-xl transition-all shadow-[0_0_15px_rgba(232,180,76,0.3)] text-xs cursor-pointer"
              >
                💾 진행도 저장하고 시작 ({Math.max(1, Math.ceil(remaining / 60))}분으로 변경 저장)
              </button>
              <button
                onClick={handleTransitionWithoutSave}
                className="w-full py-3 bg-[#1C2130] hover:bg-[#232A3D] border border-[#2E3650] text-[#EDEAE0] font-bold rounded-xl transition-all text-xs cursor-pointer"
              >
                ⏳ 진행도 저장 없이 시작 (원래 {pendingStartQuest.minutes}분 상태 보존)
              </button>
              <button
                onClick={() => { setShowQuestTransitionModal(false); setPendingStartQuest(null); play("click"); }}
                className="w-full py-3 bg-transparent hover:bg-white/5 border border-[#2E3650] text-[#8B93A7] hover:text-[#EDEAE0] font-bold rounded-xl transition-all text-xs cursor-pointer"
              >
                ✕ 취소 (현재 수련 계속 진행)
              </button>
            </div>
          </div>
        </div>
      )}

      {showResetConfirmModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-sm" onClick={() => setShowResetConfirmModal(false)}>
          <div className="relative w-full max-w-sm bg-[#0C0F16] rounded-3xl p-6 md:p-8 border border-[#E07A6B]/30 flex flex-col items-center text-center shadow-[0_0_40px_rgba(224,122,107,0.15)] overflow-hidden" onClick={(e) => e.stopPropagation()}>
            <div className="absolute inset-0 bg-gradient-to-br from-[#E07A6B]05 to-transparent opacity-20 pointer-events-none"></div>
            
            <div className="w-16 h-16 rounded-full bg-[#E07A6B]/10 border border-[#E07A6B]/30 flex items-center justify-center text-3xl mb-4 text-[#E07A6B]">
              ⚠️
            </div>

            <h3 className="text-lg font-bold text-[#E07A6B] flex items-center gap-1.5 mb-2 relative z-10">
              정말 처음부터 다시 시작하시겠습니까?
            </h3>
            
            <p className="text-xs text-[#8B93A7] mb-6 relative z-10 leading-relaxed">
              모든 원정 목표, 캐릭터 성장 데이터, 포인트, 획득한 아이템 도감 및 수련 기록이 <span className="text-[#E07A6B] font-bold">영구적으로 삭제</span>되며, 복구할 수 없습니다. 
              <br /><br />
              처음 이 서비스를 사용하는 것처럼 완전히 깨끗한 상태(zero-base)에서 새로 모험을 시작하시겠습니까?
            </p>

            {/* Action controls */}
            <div className="flex gap-3 w-full relative z-10">
              <button
                onClick={() => { setShowResetConfirmModal(false); play("click"); }}
                className="flex-1 py-3 bg-[#1C2130] hover:bg-[#232A3D] border border-[#2E3650] text-[#8B93A7] hover:text-[#EDEAE0] font-bold rounded-xl transition-all text-xs cursor-pointer"
              >
                취소 (모험 계속하기)
              </button>
              <button
                onClick={() => {
                  setShowResetConfirmModal(false);
                  play("penalty");
                  resetAllData();
                }}
                className="flex-1 py-3 bg-[#E07A6B] hover:bg-[#E28577] text-white font-bold rounded-xl transition-all shadow-[0_0_15px_rgba(224,122,107,0.3)] text-xs cursor-pointer"
              >
                네, 삭제 후 리셋
              </button>
            </div>
          </div>
        </div>
      )}

      {showPointHistory && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm" onClick={() => setShowPointHistory(false)}>
          <div className="relative w-full max-w-md bg-[#0C0F16] rounded-3xl p-6 md:p-8 border border-[#2E3650] flex flex-col shadow-[0_0_40px_rgba(111,168,220,0.15)] overflow-hidden max-h-[80vh]" onClick={(e) => e.stopPropagation()}>
            <div className="flex justify-between items-center mb-6 pb-4 border-b border-[#2E3650]">
              <h3 className="text-xl font-bold text-[#6FA8DC] flex items-center gap-2">
                <span>💠</span> 포인트 사용 및 획득 내역
              </h3>
              <button 
                onClick={() => setShowPointHistory(false)} 
                className="text-[#8B93A7] hover:text-[#EDEAE0] text-xl font-bold w-8 h-8 flex items-center justify-center rounded-lg hover:bg-[#1C2130] transition-colors"
              >
                ✕
              </button>
            </div>

            <div className="overflow-y-auto flex-1 pr-1 space-y-3 custom-scrollbar min-h-[250px] max-h-[50vh]">
              {pointLogs.length === 0 ? (
                <div className="text-center py-12 text-[#8B93A7] text-sm">
                  <div className="text-3xl mb-3">📭</div>
                  기록된 포인트 내역이 없습니다.<br />
                  퀘스트 완료 및 모험을 진행하여 포인트를 쌓아보세요!
                </div>
              ) : (
                pointLogs.map((log) => {
                  const isEarn = log.amount > 0;
                  return (
                    <div 
                      key={log.id} 
                      className="flex items-center justify-between p-3.5 rounded-2xl bg-[#12151F] border border-[#1C2130] hover:border-[#2E3650] transition-all"
                    >
                      <div className="flex-1 min-w-0 pr-3">
                        <div className="text-sm font-semibold text-[#EDEAE0] truncate">
                          {log.description}
                        </div>
                        <div className="text-[10px] text-[#8B93A7] mono mt-1">
                          {log.timestamp}
                        </div>
                      </div>
                      <div className={`text-sm md:text-base font-bold mono shrink-0 ${isEarn ? 'text-[#7BC98F]' : 'text-[#E07A6B]'}`}>
                        {isEarn ? `+${log.amount}` : log.amount}P
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <div className="mt-6 pt-4 border-t border-[#2E3650] flex justify-between items-center">
              <div className="text-xs text-[#8B93A7]">
                현재 보유 포인트: <span className="text-[#6FA8DC] font-bold mono">{points}P</span>
              </div>
              <button 
                onClick={() => setShowPointHistory(false)} 
                className="px-5 py-2.5 bg-[#1C2130] border border-[#2E3650] rounded-xl text-sm font-bold text-[#EDEAE0] hover:bg-[#232A3D] transition-all"
              >
                닫기
              </button>
            </div>
          </div>
        </div>
      )}



      {showHootyModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm" onClick={() => setShowHootyModal(false)}>
          <div className="relative w-full max-w-md bg-[#0C0F16] rounded-3xl p-6 border-2 border-[#2E3650] flex flex-col shadow-[0_0_50px_rgba(232,180,76,0.15)] overflow-hidden" onClick={(e) => e.stopPropagation()}>
            {/* Retro Ribbon Header */}
            <div className="flex justify-between items-center mb-5 pb-3 border-b border-[#2E3650]">
              <h3 className="text-sm font-bold text-[#E8B44C] tracking-wider uppercase flex items-center gap-2">
                <span>🦉</span> 전령 올빼미 '호티(Hooty)'의 편지 배달
              </h3>
              <button 
                onClick={() => setShowHootyModal(false)} 
                className="text-[#8B93A7] hover:text-[#EDEAE0] text-lg font-bold w-7 h-7 flex items-center justify-center rounded-lg hover:bg-[#1C2130] transition-colors"
              >
                ✕
              </button>
            </div>

            {/* RPG Dialogue Box style */}
            <div className="flex flex-col gap-4">
              <div className="bg-[#12151F] border border-[#2E3650] rounded-2xl p-4 flex gap-4 items-start relative">
                {/* Pixel/ASCII Owl portrait with glowing effect */}
                <div className="w-16 h-16 rounded-2xl bg-[#0C0F16] border-2 border-[#E8B44C] flex flex-col items-center justify-center font-mono text-3xl relative select-none shrink-0 shadow-[0_0_15px_rgba(232,180,76,0.15)]">
                  <span>🦉</span>
                  <span className="absolute -bottom-2 bg-[#E8B44C] text-[#1A1408] text-[9px] font-black px-1.5 py-0.5 rounded leading-none border border-[#1C2130]">
                    HOOTY
                  </span>
                </div>

                {/* Speech Bubble */}
                <div className="flex-1 min-w-0 flex flex-col">
                  <div className="text-[10px] font-bold text-[#8B93A7] uppercase tracking-wider mb-1">Guild Messenger</div>
                  <div className="text-[13px] text-[#EDEAE0] leading-relaxed font-medium">
                    {tempNotifyEnabled ? (
                      <span>"구구! 매일 <span className="text-[#E8B44C] font-bold underline underline-offset-2">{tempNotifyTime}</span> 정각에 오늘 성장을 시작하는 퀘스트 편지(WOD)를 물고 가겠다구구! 📜✨"</span>
                    ) : (
                      <span>"꾸우-! 용사님, 오늘의 수련 퀘스트 편지(WOD)를 매일 몇 시에 물어다 드릴까요? 편지 배달 마법(알림 권한)을 허용해 주시면 제 비행 속도가 더 빨라집니다구구!"</span>
                    )}
                  </div>
                </div>
              </div>

              {/* Setting details */}
              <div className="bg-[#1C2130]/50 border border-[#1C2130] rounded-2xl p-4 flex flex-col gap-4">
                {/* Activation state */}
                <div className="flex items-center justify-between">
                  <span className="text-xs text-[#EDEAE0] font-bold flex items-center gap-1.5">
                    📬 배달 마법 활성화
                  </span>
                  <button
                    onClick={() => {
                      if (!tempNotifyEnabled) {
                        if (!("Notification" in window)) {
                          setTempNotifyEnabled(true);
                          showToast("이 브라우저는 알림을 지원하지 않지만, 배달 마법을 켰습니다! 🦉");
                          play("clear");
                          return;
                        }

                        if (Notification.permission === "granted") {
                          setTempNotifyEnabled(true);
                          showToast("🦉 올빼미 호티가 날개를 펼치며 배달 준비를 마쳤습니다!");
                          play("clear");
                          return;
                        }

                        try {
                          Notification.requestPermission().then((permission) => {
                            setTempNotifyEnabled(true); // Always toggle true to avoid getting stuck
                            if (permission === "granted") {
                              showToast("🦉 올빼미 호티가 날개를 펼치며 배달 준비를 마쳤습니다!");
                              play("clear");
                            } else {
                              showToast("⚠️ 알림 권한이 거부되어 실제 알림은 오지 않을 수 있지만 마법은 활성화됩니다! (새 창에서 열어보세요!)");
                              play("clear");
                            }
                          }).catch((err) => {
                            console.warn("Iframe blocked notification request:", err);
                            setTempNotifyEnabled(true);
                            showToast("🦉 미리보기 화면이라 권한 요청이 제한되어 임시로 배달 마법을 켰습니다! (실제 알림은 새 창에서 가능)");
                            play("clear");
                          });
                        } catch (err) {
                          console.warn("Permission request threw exception:", err);
                          setTempNotifyEnabled(true);
                          showToast("🦉 미리보기 화면 제한으로 배달 마법을 임시 활성화했습니다! (실제 알림은 새 창에서 가능)");
                          play("clear");
                        }
                      } else {
                        setTempNotifyEnabled(false);
                        showToast("호티 배달을 준비 상태에서 제외했습니다.");
                        play("cancel");
                      }
                    }}
                    className={`w-12 h-6 rounded-full p-0.5 transition-colors duration-200 focus:outline-none relative border ${
                      tempNotifyEnabled ? "bg-[#7BC98F] border-[#7BC98F]" : "bg-[#2E3650] border-[#2E3650]"
                    }`}
                  >
                    <div
                      className={`w-4.5 h-4.5 rounded-full bg-[#12151F] shadow-md transform transition-transform duration-200 ${
                        tempNotifyEnabled ? "translate-x-6" : "translate-x-0"
                      }`}
                    />
                  </button>
                </div>

                {tempNotifyEnabled && (
                  <div className="space-y-3 pt-2 border-t border-[#2E3650]/50">
                    <div className="text-[10px] text-[#8B93A7] uppercase tracking-wider font-bold">배달 예정 시간 설정</div>
                    
                    {/* Retro Presets */}
                    <div className="grid grid-cols-2 gap-2">
                      <button 
                        onClick={() => {
                          setTempNotifyTime("08:00");
                          showToast("🌅 배달 시각을 아침 08:00으로 설정했습니다! (저장을 눌러 반영)");
                          play("click");
                        }}
                        className={`py-2 px-3 rounded-xl border text-[11px] font-bold transition-all text-center flex flex-col items-center justify-center ${
                          tempNotifyTime === "08:00" 
                            ? "bg-[#6FA8DC]/10 border-[#6FA8DC] text-[#6FA8DC]" 
                            : "bg-[#0C0F16] border-[#2E3650] text-[#8B93A7] hover:border-[#6FA8DC]/50 hover:text-[#EDEAE0]"
                        }`}
                      >
                        <span>🌅 아침 08:00</span>
                        <span className="text-[8px] font-normal opacity-70 mt-0.5">하루를 활기차게 시작!</span>
                      </button>

                      <button 
                        onClick={() => {
                          setTempNotifyTime("20:00");
                          showToast("🌆 배달 시각을 저녁 20:00으로 설정했습니다! (저장을 눌러 반영)");
                          play("click");
                        }}
                        className={`py-2 px-3 rounded-xl border text-[11px] font-bold transition-all text-center flex flex-col items-center justify-center ${
                          tempNotifyTime === "20:00" 
                            ? "bg-[#E07A6B]/10 border-[#E07A6B] text-[#E07A6B]" 
                            : "bg-[#0C0F16] border-[#2E3650] text-[#8B93A7] hover:border-[#E07A6B]/50 hover:text-[#EDEAE0]"
                        }`}
                      >
                        <span>🌆 저녁 20:00</span>
                        <span className="text-[8px] font-normal opacity-70 mt-0.5">야간 기습 수련!</span>
                      </button>
                    </div>

                    {/* Custom Input */}
                    {(() => {
                      const isCustomTime = tempNotifyTime !== "08:00" && tempNotifyTime !== "20:00";
                      return (
                        <div className={`flex items-center justify-between bg-[#0C0F16] border rounded-xl px-3 py-2.5 mt-2 transition-all duration-200 ${
                          isCustomTime 
                            ? "border-[#E8B44C] bg-[#E8B44C]/5 text-[#E8B44C] shadow-[0_0_12px_rgba(232,180,76,0.15)]" 
                            : "border-[#2E3650] text-[#8B93A7]"
                        }`}>
                          <span className="text-xs font-medium flex items-center gap-1">
                            ⏱️ 배달 시각 직접 지정
                          </span>
                          <input
                            type="time"
                            value={tempNotifyTime}
                            onChange={(e) => {
                              setTempNotifyTime(e.target.value);
                              play("click");
                            }}
                            className="bg-[#1C2130] border border-[#2E3650] text-[#EDEAE0] rounded-lg px-2.5 py-1 text-center font-bold text-xs focus:outline-none focus:border-[#E8B44C] transition-colors cursor-pointer"
                          />
                        </div>
                      );
                    })()}
                  </div>
                )}
              </div>

              {/* Collapsible Mobile Troubleshooting Guide */}
              <div className="border border-[#2E3650] rounded-2xl overflow-hidden bg-[#12151F]">
                <button
                  type="button"
                  onClick={() => {
                    setShowHootyGuide(!showHootyGuide);
                    play("click");
                  }}
                  className="w-full flex items-center justify-between p-3.5 text-xs font-bold text-[#E8B44C] hover:bg-[#1C2130] transition-colors"
                >
                  <span className="flex items-center gap-1.5">
                    📜 올빼미 우편이 안 오나요? (해결 가이드)
                  </span>
                  <span className="text-[10px] text-[#8B93A7] font-mono">
                    {showHootyGuide ? "▲ CLOSE" : "▼ VIEW"}
                  </span>
                </button>
                
                {showHootyGuide && (
                  <div className="p-4 border-t border-[#2E3650] space-y-3.5 text-xs text-[#EDEAE0] bg-[#0C0F16]/50 max-h-60 overflow-y-auto">
                    <div className="flex gap-2.5 items-start">
                      <span className="text-base shrink-0">📱</span>
                      <div className="space-y-1">
                        <p className="font-bold text-[#7BC98F]">1. 반드시 일반 브라우저로 열기</p>
                        <p className="text-[11px] text-[#8B93A7] leading-relaxed">
                          카카오톡, 인스타그램 등 <strong>인앱 브라우저</strong>나 개발용 <strong>미리보기 화면</strong> 안에서는 스마트폰 보안으로 알림이 자동 차단됩니다. 우측 상단 메뉴에서 <strong>[다른 브라우저로 열기]</strong> 혹은 <strong>[새 창으로 열기]</strong>를 눌러 <strong>Chrome(크롬)</strong>이나 <strong>삼성 인터넷</strong>으로 열어주세요!
                        </p>
                      </div>
                    </div>
                    
                    <div className="flex gap-2.5 items-start border-t border-[#2E3650]/50 pt-3">
                      <span className="text-base shrink-0">🏠</span>
                      <div className="space-y-1">
                        <p className="font-bold text-[#6FA8DC]">2. 홈 화면에 추가(앱 설치)하기 (강력 추천!)</p>
                        <p className="text-[11px] text-[#8B93A7] leading-relaxed">
                          크롬이나 삼성 인터넷 우측 상단 메뉴(점 3개)에서 <strong>[홈 화면에 추가]</strong> 또는 <strong>[앱 설치]</strong>를 클릭하세요! 진짜 폰 앱처럼 등록되어 알림이 정상적으로 수신됩니다.
                        </p>
                      </div>
                    </div>

                    <div className="flex gap-2.5 items-start border-t border-[#2E3650]/50 pt-3">
                      <span className="text-base shrink-0">🔒</span>
                      <div className="space-y-1">
                        <p className="font-bold text-[#E07A6B]">3. 브라우저 알림 권한 허용하기</p>
                        <p className="text-[11px] text-[#8B93A7] leading-relaxed">
                          주소창 왼쪽의 자물쇠(🔒) 또는 설정(⚙️) 아이콘을 클릭한 뒤, <strong>[알림]</strong> 권한이 '허용' 상태인지 한 번만 더 확인해 주세요!
                        </p>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Actions Footer */}
            <div className="mt-6 pt-4 border-t border-[#2E3650] flex gap-2">
              <button
                onClick={() => {
                  handleTestNotification();
                  play("clear");
                }}
                className="flex-1 py-3 bg-[#1C2130] border border-[#2E3650] hover:border-[#6FA8DC] hover:text-[#6FA8DC] text-xs font-bold text-[#8B93A7] rounded-xl transition-all active:scale-95 flex items-center justify-center gap-1.5"
              >
                <span>📜 지금 즉시 배달 테스트</span>
              </button>
              
              <button
                onClick={() => {
                  setNotifyEnabled(tempNotifyEnabled);
                  setNotifyTime(tempNotifyTime);
                  setShowHootyModal(false);
                  
                  if (tempNotifyEnabled && "Notification" in window && Notification.permission === "default") {
                    Notification.requestPermission().then((permission) => {
                      if (permission === "granted") {
                        showToast("올빼미 우편 알림 권한이 허용되었습니다! 📬");
                      } else {
                        showToast("알림 권한이 설정되지 않았습니다. 😿 우편 수신을 위해 권한을 꼭 허용해주세요!");
                      }
                    }).catch(() => {
                      showToast("올빼미 호티의 수련 편지 배달 설정이 저장되었습니다! 🦉");
                    });
                  } else {
                    showToast("올빼미 호티의 수련 편지 배달 설정이 저장되었습니다! 🦉");
                  }
                  play("clear");
                }}
                className="px-8 py-3 bg-[#E8B44C] hover:bg-[#F2C76E] text-[#1A1408] text-xs font-bold rounded-xl transition-all active:scale-95 text-center shrink-0"
              >
                저장
              </button>
            </div>
          </div>
        </div>
      )}

      {generating && (
        <div className="fixed inset-0 z-[100] flex flex-col items-center justify-center p-6 bg-black/85 backdrop-blur-md" onClick={(e) => e.stopPropagation()}>
          <div className="max-w-md w-full bg-[#12151F] border border-[#2E3650] rounded-2xl p-8 text-center shadow-[0_0_50px_rgba(232,180,76,0.15)] flex flex-col items-center justify-center">
            <div className="relative mb-6">
              <div className="w-16 h-16 rounded-full border-4 border-[#2E3650] border-t-[#E8B44C] animate-spin" />
              <span className="absolute inset-0 flex items-center justify-center text-2xl">🧙‍♂️</span>
            </div>
            <h3 className="disp text-lg text-[#E8B44C] font-bold mb-3 leading-relaxed">
              길드 가이드가 새로운 수련(WOD)을 정밀 설계하고 있습니다... 📜
            </h3>
            <p className="text-xs text-[#8B93A7] leading-relaxed">
              목표 기한, 중요도, 가이드 요청사항 및 최근 7일간의 수련 이력을 종합 분석하여 최적의 퀘스트를 구상 중입니다. 잠시만 기다려 주십시오!
            </p>
          </div>
        </div>
      )}

      {quotaExceededModalOpen && (
        <div className="fixed inset-0 z-[110] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm" onClick={() => setQuotaExceededModalOpen(false)}>
          <div className="max-w-md w-full bg-[#12151F] border-2 border-[#E07A6B] rounded-2xl p-6 shadow-[0_0_30px_rgba(224,122,107,0.25)] flex flex-col relative" onClick={(e) => e.stopPropagation()}>
            <button
              onClick={() => { setQuotaExceededModalOpen(false); play("clear"); }}
              className="absolute top-4 right-4 text-[#8B93A7] hover:text-[#EDEAE0] transition-colors"
            >
              ✕
            </button>
            <div className="text-center space-y-4">
              <div className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-[#E07A6B]/10 text-4xl text-[#E07A6B] border border-[#E07A6B]/30 animate-pulse">
                🔋
              </div>
              <h3 className="disp text-xl text-[#E07A6B] font-bold leading-relaxed">
                AI 가이드의 수련 에너지가 고갈되었습니다! 🔋
              </h3>
              <div className="text-left text-xs space-y-2.5 text-[#EDEAE0] bg-[#1C2130]/50 p-4 rounded-xl border border-[#2E3650]/50 leading-relaxed">
                <p>
                  오늘 길드 가이드가 너무 많은 용사들의 모험을 안내하느라 <strong>수련 마나(API 할당량)</strong>를 모두 소진하고 깊은 잠에 빠졌소! 😴
                </p>
                <p className="text-[#8B93A7]">
                  가이드가 마력을 회복할 때까지는 AI 조언이나 신규 WOD 설계 요청이 불가능하다네. 
                </p>
                <div className="p-3 bg-[#E07A6B]/10 rounded-lg border border-[#E07A6B]/20 text-[#E07A6B] font-semibold text-center">
                  💡 대신 용사를 위해 임시 WOD(수련 보드)를 배분해 드렸으니, 수련을 쉬지 말고 이어가시게!
                </div>
              </div>
            </div>
            
            <div className="mt-5 pt-4 border-t border-[#2E3650] flex gap-2">
              <button
                onClick={() => { setQuotaExceededModalOpen(false); play("clear"); }}
                className="flex-1 py-3 bg-[#E07A6B] hover:bg-[#F28B7D] text-[#1A1414] text-xs font-bold rounded-xl transition-all active:scale-95 text-center"
              >
                확인 (수련 이어가기)
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

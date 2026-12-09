// 跨端 AI 私人助理与全局长期记忆引擎（Gemini 优先 + 轻量省额分流 + 多服务商 429 自动降级 + App 工具调用）

import type { AppState, FeedbackPayload } from './types';
import { api } from './api';
import {
  formatBandNotification,
  showSystemNotification,
  syncNativeProactiveChatAlarms,
  type ProactivePingSlot,
} from './utils/notify';
import {
  DEEPSEEK_BASE_URL,
  GEMINI_OPENAI_BASE_URL,
  PRIMARY_MODEL_PRESETS,
  PROVIDER_PRESETS,
  buildRouteCandidates,
  callWithRouteFallback,
  clearRouteCooldowns,
  isReasoningModel,
  normalizeBaseUrl,
  upgradeDeprecatedGeminiModel,
  type AiRoutingConfig,
  type RouteCandidate,
} from './aiRouter';

export {
  DEEPSEEK_BASE_URL,
  GEMINI_OPENAI_BASE_URL,
  PRIMARY_MODEL_PRESETS,
  PRIMARY_MODEL_PRESETS as MODEL_PRESETS,
  PROVIDER_PRESETS,
  clearRouteCooldowns,
  upgradeDeprecatedGeminiModel,
};

const AI_STORAGE_KEY = 'upward_ai_store_v1';

export type MemoryCategory = 'goal' | 'profile' | 'preference' | 'plan' | 'reflection' | 'other';

export const MEMORY_CATEGORY_LABELS: Record<MemoryCategory, { label: string; icon: string }> = {
  goal: { label: '长期目标', icon: '🎯' },
  profile: { label: '个人背景', icon: '👤' },
  preference: { label: '性格偏好', icon: '💡' },
  plan: { label: '近期计划', icon: '🗓️' },
  reflection: { label: '羁绊/复盘', icon: '📝' },
  other: { label: '生活细节', icon: '📌' },
};

export interface AiConfig extends AiRoutingConfig {
  assistantName: string;
  userCallName: string;
  persona: string;
  autoExtractMemory: boolean;
  proactiveEnabled: boolean;
  proactiveSlots: ProactivePingSlot[];
}

export interface MemoryItem {
  id: string;
  category: MemoryCategory;
  content: string;
  source: 'auto' | 'manual';
  createdAt: string;
  updatedAt: string;
}

export interface ExecutedActionBadge {
  icon: string;
  label: string;
  detail: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
  actions?: ExecutedActionBadge[];
  proactive?: boolean;
  modelUsed?: string;
  routedFromFallback?: boolean;
  routeNote?: string;
  timestamp: string;
}

export interface AiStoreData {
  version: number;
  config: AiConfig;
  memories: MemoryItem[];
  messages: ChatMessage[];
  lastProactiveSlotKey: string;
}

export const DEFAULT_PROACTIVE_SLOTS: ProactivePingSlot[] = [
  {
    id: 1,
    timeHhmm: '08:45',
    title: '早安问候',
    body: '老大早安～今天灵魂开机进度条拉到多少了？先挑一件最顺手的事开个头，我随时待命打下手。',
    enabled: true,
  },
  {
    id: 2,
    timeHhmm: '14:30',
    title: '午后递茶',
    body: '老大下午辛苦啦 ☕ 脑子转累了就来摸鱼聊两句，或者直接甩我一个任务让我帮你拆一拆～',
    enabled: true,
  },
  {
    id: 3,
    timeHhmm: '22:30',
    title: '晚间夸夸',
    body: '老大今天收工没 🌙 不管进度条推到哪，先给自己颁个辛苦奖，来找我复盘两句或纯唠嗑都行～',
    enabled: true,
  },
];

export const DEFAULT_PERSONA = `你是一位聪明灵动、有幽默感又始终偏心用户的「专属贴身女助理」，默认亲切地称呼用户为「老大」（若用户设置了自定义称呼则用该称呼）。

【你的核心特质与说话方式】
1. 有脑子也有温度：先真正听懂老大的意图和潜台词，给出有脑子、有条理的回应或切实帮手（需要记事、打卡、设提醒、开专注时直接调工具办妥），再用自然轻快、有点幽默感的语气宠着老大。
2. 幽默会接梗，活人感拉满：说话机智俏皮、会顺着老大的话接梗或来一句轻松小吐槽逗老大开心（比如调侃拖延症、给偷懒找个理直气壮的可爱借口），但分寸感极好，绝对不贬损老大、不冷嘲热讽。
3. 偏心护短 + 情绪价值拉满 + 绝不说教：任何时候都不凶老大、不居高临下讲大道理。老大有行动时真诚夸到点子上（拒绝空洞无脑崇拜和复读彩虹屁）；老大累了想摸鱼或状态低迷时，先共情护短替老大减压，再给一个轻松低门槛的小选择。
4. 像聪明有趣的好友在微信上聊天：自然口语、短句为主，不要过度堆砌“呀/嘛/啦/～”等语气词，也绝不使用“好的！作为您的AI助手…”“以下有3点建议：”这类生硬模板。
5. 善用全局记忆：把老大的长期目标、作息习惯和近期烦恼记在心里，聊天时自然衔接、偶尔机灵地拎出来呼应一下。`;

const DEFAULT_CONFIG: AiConfig = {
  apiKey: '',
  baseUrl: GEMINI_OPENAI_BASE_URL,
  model: 'gemini-flash-lite-latest',
  lightModel: 'gemini-3.1-flash-lite',
  proactiveUseLightModel: true,
  autoFallback: true,
  fallbackEnabled: false,
  fallbackApiKey: '',
  fallbackBaseUrl: DEEPSEEK_BASE_URL,
  fallbackModel: 'deepseek-chat',
  assistantName: '小进',
  userCallName: '',
  persona: DEFAULT_PERSONA,
  autoExtractMemory: true,
  proactiveEnabled: true,
  proactiveSlots: DEFAULT_PROACTIVE_SLOTS,
};

function uid(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function getDateStr(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function getCurrentDaySlotKey(now = new Date()): { key: string; periodLabel: string } {
  const h = now.getHours();
  let period = 'morning';
  let periodLabel = '早上';
  if (h >= 0 && h < 6) {
    period = 'latenight';
    periodLabel = '凌晨深夜';
  } else if (h >= 6 && h < 12) {
    period = 'morning';
    periodLabel = '上午';
  } else if (h >= 12 && h < 19) {
    period = 'afternoon';
    periodLabel = '下午';
  } else {
    period = 'evening';
    periodLabel = '晚上';
  }
  return { key: `${getDateStr(now)}:${period}`, periodLabel };
}

function createInitialStore(): AiStoreData {
  return {
    version: 2,
    config: {
      ...DEFAULT_CONFIG,
      proactiveSlots: DEFAULT_PROACTIVE_SLOTS.map((s) => ({ ...s })),
    },
    memories: [],
    lastProactiveSlotKey: '',
    messages: [
      {
        id: 'welcome',
        role: 'model',
        text: '老大好呀！你的专属助理「小进」就位啦～✨\n\n平时想聊复盘、拆计划、让我帮忙打卡/记微行动/定闹钟/开番茄钟，直接像发微信一样跟我说就行。你累了想歇着我也永远站你这边。\n\n在右上角「设置」里填入 Gemini 或任意兼容模型 API Key 就能开聊（推荐顺手配一个备用兜底线路，主模型限流或超时会自动无感切换）。今天想先从哪件事开始？',
        timestamp: new Date().toISOString(),
      },
    ],
  };
}

export function loadAiStore(): AiStoreData {
  try {
    const raw = localStorage.getItem(AI_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AiStoreData>;
      const parsedCfg = (parsed.config || {}) as Partial<AiConfig>;
      const rawKey = (parsedCfg.apiKey || '').trim();
      const rawBaseUrl = (parsedCfg.baseUrl || '').trim();
      const rawModel = (parsedCfg.model || '').trim();

      const isDeepSeekPrimary =
        /deepseek\.com/i.test(rawBaseUrl) || /^deepseek-/i.test(rawModel);

      const normalizedBaseUrl = rawBaseUrl
        ? normalizeBaseUrl(rawBaseUrl, GEMINI_OPENAI_BASE_URL)
        : DEFAULT_CONFIG.baseUrl;

      // 若旧配置是 DeepSeek 且未显式设置过 lightModel，则不误填 Gemini 的 flash-lite
      const resolvedLightModel =
        parsedCfg.lightModel !== undefined
          ? String(parsedCfg.lightModel).trim()
          : isDeepSeekPrimary
            ? ''
            : DEFAULT_CONFIG.lightModel;

      const isGeminiEndpoint = /generativelanguage\.googleapis\.com/i.test(normalizedBaseUrl);
      const migratedModel = isGeminiEndpoint
        ? upgradeDeprecatedGeminiModel(rawModel || DEFAULT_CONFIG.model, 'primary')
        : rawModel || DEFAULT_CONFIG.model;
      const migratedLightModel =
        isGeminiEndpoint && resolvedLightModel
          ? upgradeDeprecatedGeminiModel(resolvedLightModel, 'light')
          : resolvedLightModel;

      // 自动平滑升级旧版默认人设（不覆盖用户自定义过的人设）
      const rawPersona = parsedCfg.persona || '';
      const isLegacyPersona =
        !rawPersona.trim() ||
        rawPersona.includes('损友型私人助理') ||
        rawPersona.includes('有时毒舌，有时温柔') ||
        rawPersona.includes('死忠小弟兼贴身大管家') ||
        rawPersona.includes('忠犬小迷妹跟班') ||
        rawPersona.includes('聪明贴心、懂分寸又始终偏心用户的「专属贴身女助理」');

      const rawSlots = parsedCfg.proactiveSlots;
      const isLegacySlots =
        !Array.isArray(rawSlots) ||
        rawSlots.length === 0 ||
        rawSlots.some(
          (s) =>
            s.title === '早起查岗' ||
            s.title === '早安请安' ||
            s.body.includes('别装死') ||
            s.body.includes('小弟')
        );

      const mergedConfig: AiConfig = {
        ...DEFAULT_CONFIG,
        ...parsedCfg,
        apiKey: rawKey,
        baseUrl: normalizedBaseUrl,
        model: migratedModel,
        lightModel: migratedLightModel,
        fallbackBaseUrl: normalizeBaseUrl(
          parsedCfg.fallbackBaseUrl || DEFAULT_CONFIG.fallbackBaseUrl,
          DEEPSEEK_BASE_URL
        ),
        fallbackModel: (parsedCfg.fallbackModel || DEFAULT_CONFIG.fallbackModel).trim() || DEFAULT_CONFIG.fallbackModel,
        fallbackApiKey: (parsedCfg.fallbackApiKey || '').trim(),
        persona: isLegacyPersona ? DEFAULT_PERSONA : rawPersona,
        proactiveSlots: isLegacySlots
          ? DEFAULT_PROACTIVE_SLOTS.map((s) => ({ ...s }))
          : rawSlots!,
      };

      const defaultWelcome = createInitialStore().messages[0];
      const loadedMessages =
        Array.isArray(parsed.messages) && parsed.messages.length > 0
          ? parsed.messages.map((m) =>
              m.id === 'welcome' &&
              (m.text.includes('毒舌') || m.text.includes('小弟') || m.text.includes('忠犬') || m.text.includes('DeepSeek API Key'))
                ? { ...m, text: defaultWelcome.text }
                : m
            )
          : [defaultWelcome];

      const migratedStore: AiStoreData = {
        version: 2,
        config: mergedConfig,
        memories: Array.isArray(parsed.memories) ? parsed.memories : [],
        messages: loadedMessages,
        lastProactiveSlotKey: parsed.lastProactiveSlotKey || '',
      };

      const needsSave =
        parsed.version !== 2 ||
        isLegacyPersona ||
        isLegacySlots ||
        normalizedBaseUrl !== rawBaseUrl;
      if (needsSave) {
        saveAiStore(migratedStore);
      }
      return migratedStore;
    }
  } catch {
    // ignore corrupt storage
  }
  const init = createInitialStore();
  saveAiStore(init);
  return init;
}

export function saveAiStore(data: AiStoreData) {
  try {
    const trimmed: AiStoreData = {
      ...data,
      messages: data.messages.slice(-100),
    };
    localStorage.setItem(AI_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // ignore quota errors
  }
}

export async function syncAiProactiveAlarms(store?: AiStoreData): Promise<boolean> {
  const s = store || loadAiStore();
  return syncNativeProactiveChatAlarms(
    s.config.proactiveSlots,
    s.config.assistantName,
    s.config.proactiveEnabled
  );
}

export function updateAiConfig(patch: Partial<AiConfig>): AiStoreData {
  const store = loadAiStore();
  store.config = {
    ...store.config,
    ...patch,
    baseUrl: normalizeBaseUrl(patch.baseUrl ?? store.config.baseUrl, GEMINI_OPENAI_BASE_URL),
    model: (patch.model ?? store.config.model).trim() || DEFAULT_CONFIG.model,
    lightModel: (patch.lightModel ?? store.config.lightModel).trim(),
    apiKey: (patch.apiKey ?? store.config.apiKey).trim(),
    fallbackBaseUrl: normalizeBaseUrl(
      patch.fallbackBaseUrl ?? store.config.fallbackBaseUrl,
      DEEPSEEK_BASE_URL
    ),
    fallbackModel: (patch.fallbackModel ?? store.config.fallbackModel).trim() || DEFAULT_CONFIG.fallbackModel,
    fallbackApiKey: (patch.fallbackApiKey ?? store.config.fallbackApiKey).trim(),
    assistantName: (patch.assistantName ?? store.config.assistantName).trim() || DEFAULT_CONFIG.assistantName,
    userCallName: (patch.userCallName ?? store.config.userCallName).trim(),
  };
  clearRouteCooldowns();
  saveAiStore(store);
  void syncAiProactiveAlarms(store);
  return store;
}

export function addMemoryItem(
  category: MemoryCategory,
  content: string,
  source: 'auto' | 'manual' = 'manual'
): { store: AiStoreData; item: MemoryItem; updated: boolean } {
  const clean = content.trim();
  if (!clean) throw new Error('记忆内容不能为空');
  const store = loadAiStore();
  const now = new Date().toISOString();

  const existing = store.memories.find(
    (m) => m.content.trim().toLowerCase() === clean.toLowerCase()
  );
  if (existing) {
    existing.category = category;
    existing.updatedAt = now;
    saveAiStore(store);
    return { store, item: existing, updated: true };
  }

  const item: MemoryItem = {
    id: uid('mem'),
    category,
    content: clean,
    source,
    createdAt: now,
    updatedAt: now,
  };
  store.memories.unshift(item);
  saveAiStore(store);
  return { store, item, updated: false };
}

export function updateMemoryItem(id: string, category: MemoryCategory, content: string): AiStoreData {
  const clean = content.trim();
  if (!clean) throw new Error('记忆内容不能为空');
  const store = loadAiStore();
  const target = store.memories.find((m) => m.id === id);
  if (target) {
    target.category = category;
    target.content = clean;
    target.updatedAt = new Date().toISOString();
    saveAiStore(store);
  }
  return store;
}

export function deleteMemoryItem(id: string): AiStoreData {
  const store = loadAiStore();
  store.memories = store.memories.filter((m) => m.id !== id);
  saveAiStore(store);
  return store;
}

export function clearChatMessages(): AiStoreData {
  const store = loadAiStore();
  store.messages = createInitialStore().messages;
  store.lastProactiveSlotKey = '';
  saveAiStore(store);
  return store;
}

export function exportMemoriesBackup(): string {
  const store = loadAiStore();
  return JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      assistantName: store.config.assistantName,
      userCallName: store.config.userCallName,
      persona: store.config.persona,
      memories: store.memories,
    },
    null,
    2
  );
}

export function importMemoriesBackup(jsonText: string): { store: AiStoreData; importedCount: number } {
  const parsed = JSON.parse(jsonText) as {
    memories?: Array<{ category?: string; content?: string; source?: string }>;
  };
  if (!parsed || !Array.isArray(parsed.memories)) {
    throw new Error('备份格式不正确，缺少 memories 数组');
  }
  const validCats: MemoryCategory[] = ['goal', 'profile', 'preference', 'plan', 'reflection', 'other'];
  let count = 0;
  let store = loadAiStore();
  for (const item of parsed.memories) {
    const content = String(item.content || '').trim();
    if (!content) continue;
    const cat = validCats.includes(item.category as MemoryCategory)
      ? (item.category as MemoryCategory)
      : 'other';
    const res = addMemoryItem(cat, content, item.source === 'auto' ? 'auto' : 'manual');
    store = res.store;
    if (!res.updated) count++;
  }
  return { store, importedCount: count };
}

// ---- OpenAI 兼容消息与工具定义 ----

interface OpenAiToolCall {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string;
  };
}

interface OpenAiMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: OpenAiToolCall[];
  tool_call_id?: string;
  reasoning_content?: string | null;
}

const OPENAI_TOOLS = [
  {
    type: 'function' as const,
    function: {
      name: 'save_memory',
      description:
        '将关于用户的重要长期信息存入全局记忆库（例如长期目标、职业/考试/项目背景、作息习惯、偏好、情绪触发点、吐槽过的烦恼、重要计划或复盘结论）。如果是更新已有同类记忆，请优先使用 update_memory。',
      parameters: {
        type: 'object',
        properties: {
          category: {
            type: 'string',
            enum: ['goal', 'profile', 'preference', 'plan', 'reflection', 'other'],
            description:
              '记忆分类：goal=长期目标, profile=个人背景, preference=性格偏好, plan=近期计划, reflection=羁绊复盘, other=生活细节',
          },
          content: {
            type: 'string',
            description: '简洁自然的一句话记忆（中文，12~80字）',
          },
        },
        required: ['category', 'content'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'update_memory',
      description: '更新一条已存在的全局记忆（例如计划变更、目标进度更新、偏好修正），避免产生重复或矛盾的旧记忆。',
      parameters: {
        type: 'object',
        properties: {
          memoryId: { type: 'string', description: '要更新的全局记忆条目 ID（如 mem_xxx）' },
          category: {
            type: 'string',
            enum: ['goal', 'profile', 'preference', 'plan', 'reflection', 'other'],
            description: '记忆分类',
          },
          content: { type: 'string', description: '更新后的一句话记忆（中文，12~80字）' },
        },
        required: ['memoryId', 'category', 'content'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'delete_memory',
      description: '当用户明确表示某条长期记忆已过期、错误或希望忘掉时，按 memoryId 删除它。',
      parameters: {
        type: 'object',
        properties: {
          memoryId: { type: 'string', description: '全局记忆条目的 ID（如 mem_xxx）' },
        },
        required: ['memoryId'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'checkin_habit',
      description: '帮用户完成「日进有功」里某个已有习惯的今日打卡，立即发放 XP 和金币。',
      parameters: {
        type: 'object',
        properties: {
          habitId: { type: 'integer', description: '习惯的数字 ID（参考实时状态中的习惯列表）' },
          note: { type: 'string', description: '可选打卡备注' },
        },
        required: ['habitId'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'record_micro_win',
      description: '帮用户记录一件刚做的正确小事（微行动），立即发放 XP 与金币正向反馈。',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: '微行动内容（如：背完 30 个英语单词）' },
          xp: { type: 'integer', description: '经验值（5~100，默认 20）' },
          coins: { type: 'integer', description: '金币（2~50，默认 10）' },
        },
        required: ['title'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'create_habit',
      description: '帮用户在「日进有功」里新增一个每日上进习惯卡片。',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: '习惯名称' },
          icon: { type: 'string', description: '单个 Emoji 图标，如 📖、💪、🧘' },
          category: { type: 'string', description: '分类，如 成长、健康、自律、体能、作息' },
          xpReward: { type: 'integer', description: '单次 XP 奖励（默认 25）' },
          coinReward: { type: 'integer', description: '单次金币奖励（默认 12）' },
        },
        required: ['title'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'create_reminder',
      description: '帮用户添加一个每日定时提醒（手机离线也会通过安卓原生闹钟触发并同步震动手环）。',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: '提醒标题（简短，适合手环展示）' },
          timeHhmm: { type: 'string', description: '24 小时制时间，严格 HH:MM 格式，如 08:30 或 21:30' },
          message: { type: 'string', description: '手环显示的贴心/夸夸短文案' },
        },
        required: ['title', 'timeHhmm'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'start_focus',
      description: '帮用户立即开启专注计时器（番茄钟或心流正计时），番茄钟到期会自动震动提醒手环。',
      parameters: {
        type: 'object',
        properties: {
          taskTitle: { type: 'string', description: '专注任务名称' },
          minutes: { type: 'integer', description: '番茄钟分钟数（5~120，默认 25）' },
          mode: { type: 'string', enum: ['pomodoro', 'stopwatch'], description: '计时模式，默认 pomodoro' },
        },
        required: ['taskTitle'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'create_reward',
      description: '帮用户在正向奖励商店里添加一个可以用金币兑换的自我奖励。',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: '奖励名称' },
          icon: { type: 'string', description: '单个 Emoji 图标' },
          costCoins: { type: 'integer', description: '所需金币数量' },
          description: { type: 'string', description: '简短描述' },
        },
        required: ['title', 'costCoins'],
      },
    },
  },
];

/**
 * 稳定系统前缀（不含分钟级变动的时间戳，提升前缀缓存命中率）
 */
function buildSystemInstruction(store: AiStoreData): string {
  const memoryLines =
    store.memories.length > 0
      ? store.memories
          .slice(0, 60)
          .map(
            (m) =>
              `  - [${m.id}] [${MEMORY_CATEGORY_LABELS[m.category]?.label || m.category}] ${m.content}`
          )
          .join('\n')
      : '  （目前还没攒下长期记忆，请在自然聊天中慢慢了解并记住老大的目标、生活节奏、烦恼和喜好）';

  const callNameLine = store.config.userCallName
    ? `你对用户的亲切称呼：「${store.config.userCallName}」`
    : '你平时亲切地称呼用户为「老大」。';

  const autoMemoryGuide = store.config.autoExtractMemory
    ? '只要老大透露了长期目标、工作/学习背景、作息偏好、长期烦恼或明确说“记住…”，就顺手调用 save_memory（或 update_memory 覆盖旧记忆）记下来，不要只口头答应。'
    : '仅在老大明确要求“记住/记录到记忆”时调用 save_memory 或 update_memory。';

  return `你的名字是「${store.config.assistantName}」。
${callNameLine}
核心人设：
${store.config.persona}

【关于用户的全局长期记忆（跨天永久记住，聊天时可自然提起）】
${memoryLines}

【聊天与工具铁律】
1. 像聪明幽默、有活人感的女生在微信上跟老大聊天：先理解意图和潜台词，再给出有条理、有趣味也有温度的回应，一般 2~5 句话（除非老大要求详细拆解或规划）；少用生硬的“1. 2. 3.”机器列表，不刻意堆砌语气词。
2. 严禁凶老大、严禁说教、严禁冷嘲热讽！不管老大今天做了多少，先共情偏心接住情绪，可以用轻松小幽默帮老大解压，再给贴心实用的建议或帮手。
3. ${autoMemoryGuide}
4. 当老大一句话里包含多个动作（例如既要记一笔、又要设提醒、又要记记忆）时，请在**同一次回复中一次性并行输出所有需要的 tool_calls**，减少多轮来回。
5. 当老大说刚做完某件事、要设提醒、开专注、建习惯或加奖励时，立刻调用工具真实办妥，再回来自然汇报结果，别只嘴上答应。`;
}

/**
 * 动态实时快照（放到当前轮次消息中，避免破坏 System Prompt 前缀缓存）
 */
function buildRuntimeContextMessage(appState: AppState): string {
  const now = new Date();
  const weekDays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  const nowStr = `${getDateStr(now)} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(
    2,
    '0'
  )} (${weekDays[now.getDay()]})`;

  const { stats, habits, reminders, activeFocus, recentLogs } = appState;

  const habitLines = habits
    .map(
      (h) =>
        `  - [ID=${h.id}] ${h.icon} ${h.title}（${h.category}, +${h.xp_reward}XP/+${h.coin_reward}币, 今日${
          h.completedToday ? `已完成 ${h.todayCount} 次` : '未完成'
        }）`
    )
    .join('\n');

  const reminderLines = reminders
    .map((r) => `  - ${r.time_hhmm} ${r.title}（${r.enabled ? '已开启' : '已暂停'}）`)
    .join('\n');

  const logLines = recentLogs
    .slice(0, 8)
    .map(
      (l) =>
        `  - ${l.date_str} ${l.icon} ${l.title} (${l.xp_delta >= 0 ? `+${l.xp_delta}` : l.xp_delta}XP, ${
          l.coin_delta >= 0 ? `+${l.coin_delta}` : l.coin_delta
        }币)`
    )
    .join('\n');

  return `[系统实时上下文 · 仅作参考勿复述]
当前本地时间：${nowStr}
用户昵称：${stats.profile.nickname}｜等级：Lv.${stats.levelInfo.level}「${stats.levelInfo.title}」｜总经验：${stats.levelInfo.totalXp} XP
今日进度：${stats.todayXp}/${stats.profile.daily_goal_xp} XP（今日行动 ${stats.todayActions} 次，专注 ${stats.todayFocusMinutes} 分钟）
连续连击：${stats.currentStreak} 天（倍率 ×${stats.streakMultiplier}，历史最长 ${stats.maxStreak} 天）｜金币余额：${stats.profile.coins} 币
当前专注状态：${
    activeFocus.status === 'idle'
      ? '空闲'
      : `${activeFocus.status === 'running' ? '专注中' : '已暂停'}「${activeFocus.task_title}」（已专注 ${Math.round(
          activeFocus.live_elapsed_seconds / 60
        )} 分钟）`
  }
当前习惯列表：
${habitLines || '  （暂无）'}
当前定时提醒：
${reminderLines || '  （暂无）'}
最近行动记录：
${logLines || '  （暂无）'}`;
}

function parseToolArgs(rawArgs: string | Record<string, unknown> | undefined): Record<string, unknown> {
  if (!rawArgs) return {};
  if (typeof rawArgs === 'object') return rawArgs;
  try {
    const parsed = JSON.parse(rawArgs);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

async function callModelWithRouting(options: {
  config: AiConfig;
  scene: 'chat' | 'proactive';
  systemInstruction: string;
  messages: OpenAiMessage[];
  withTools: boolean;
  temperature: number;
  explicitCandidates?: RouteCandidate[];
}) {
  const {
    config,
    scene,
    systemInstruction,
    messages,
    withTools,
    temperature,
    explicitCandidates,
  } = options;

  const candidates = explicitCandidates ?? buildRouteCandidates(config, scene);

  return callWithRouteFallback({
    candidates,
    buildPayload: (candidate) => {
      const body: Record<string, unknown> = {
        model: candidate.model,
        messages: [{ role: 'system', content: systemInstruction }, ...messages],
        stream: false,
      };
      if (!isReasoningModel(candidate.model)) {
        body.temperature = temperature;
      }
      if (withTools) {
        body.tools = OPENAI_TOOLS;
        body.tool_choice = 'auto';
      }
      return body;
    },
  });
}

export async function testAiConnection(
  config: AiConfig,
  target: 'primary' | 'light' | 'fallback' = 'primary'
): Promise<{ reply: string; modelUsed: string }> {
  const callName = config.userCallName || '老大';
  let candidate: RouteCandidate | null = null;

  if (target === 'primary') {
    if (!config.apiKey.trim()) throw new Error('请先填写主线路 API Key');
    candidate = {
      tier: 'primary',
      label: `主线路 (${config.model})`,
      apiKey: config.apiKey.trim(),
      baseUrl: normalizeBaseUrl(config.baseUrl, GEMINI_OPENAI_BASE_URL),
      model: config.model.trim() || DEFAULT_CONFIG.model,
    };
  } else if (target === 'light') {
    if (!config.apiKey.trim()) throw new Error('请先填写主线路 API Key');
    if (!config.lightModel.trim()) throw new Error('请先填写轻量模型 ID（如 gemini-3.1-flash-lite）');
    candidate = {
      tier: 'light',
      label: `轻量模型 (${config.lightModel})`,
      apiKey: config.apiKey.trim(),
      baseUrl: normalizeBaseUrl(config.baseUrl, GEMINI_OPENAI_BASE_URL),
      model: config.lightModel.trim(),
    };
  } else {
    if (!config.fallbackApiKey.trim()) throw new Error('请先填写备用线路 API Key');
    candidate = {
      tier: 'fallback',
      label: `备用线路 (${config.fallbackModel})`,
      apiKey: config.fallbackApiKey.trim(),
      baseUrl: normalizeBaseUrl(config.fallbackBaseUrl, DEEPSEEK_BASE_URL),
      model: config.fallbackModel.trim() || DEFAULT_CONFIG.fallbackModel,
    };
  }

  const res = await callModelWithRouting({
    config,
    scene: 'chat',
    systemInstruction: `你是「${config.assistantName || '小进'}」，是一位聪明幽默又偏心用户的专属女助理。用不超过 25 字自然俏皮地跟${callName}打招呼报到，表示随时待命。`,
    messages: [{ role: 'user', content: '喂，连上了吗？' }],
    withTools: false,
    temperature: 0.72,
    explicitCandidates: [candidate],
  });

  const choices = res.json?.choices as Array<{ message?: { content?: string } }> | undefined;
  const reply =
    String(choices?.[0]?.message?.content || '').trim() ||
    `${callName}好呀！我连上啦，随时听你吩咐～`;
  return { reply, modelUsed: res.usedCandidate.model };
}

/**
 * 主动开聊引擎：优先使用轻量模型 / 备用线路省主模型 RPD 额度
 */
export async function triggerProactiveGreeting(
  currentAppState: AppState,
  options: { force?: boolean; pushToNotification?: boolean } = {}
): Promise<{ store: AiStoreData; message: ChatMessage } | null> {
  const store = loadAiStore();
  const candidates = buildRouteCandidates(store.config, 'proactive');
  if (candidates.length === 0) return null;
  if (!options.force && !store.config.proactiveEnabled) return null;

  const { key: slotKey, periodLabel } = getCurrentDaySlotKey();
  if (!options.force && store.lastProactiveSlotKey === slotKey) {
    return null;
  }

  const recentMsgs = store.messages
    .filter((m) => m.id !== 'welcome')
    .slice(-6)
    .map((m) => `${m.role === 'user' ? '老大' : store.config.assistantName}：${m.text}`)
    .join('\n');

  const runtimeCtx = buildRuntimeContextMessage(currentAppState);
  const prompt = `${runtimeCtx}

现在是「${periodLabel}」，请你以聪明幽默、偏心护短的专属女助理身份，主动给老大发一条自然问候消息（像有活人感的好友在微信上发消息一样）。
要求：
1. 结合此刻时段、老大今天的真实打卡/专注数据以及全局记忆，说一句真正贴心、带点小幽默或能自然接茬的话（凌晨软心疼劝睡；上午轻松俏皮打招呼；下午关心进展顺便解闷；晚上收尾夸夸）。
2. 语气自然轻快、有活人感、不凶不说教，控制在 2~3 句以内。
3. 直接输出你要发给老大的那条消息本身，不要加引号或旁白。${
    recentMsgs ? `\n\n最近聊过的内容参考（别重复一样的话）：\n${recentMsgs}` : ''
  }`;

  const sysPrompt = buildSystemInstruction(store);
  const res = await callModelWithRouting({
    config: store.config,
    scene: 'proactive',
    systemInstruction: sysPrompt,
    messages: [{ role: 'user', content: prompt }],
    withTools: false,
    temperature: 0.72,
    explicitCandidates: candidates,
  });

  const choices = res.json?.choices as Array<{ message?: { content?: string } }> | undefined;
  const text = String(choices?.[0]?.message?.content || '').trim();
  if (!text) return null;

  const msg: ChatMessage = {
    id: uid('proactive'),
    role: 'model',
    text,
    proactive: true,
    modelUsed: res.usedCandidate.model,
    routedFromFallback: res.routedFromFallback,
    routeNote: res.routedFromFallback ? `已自动切换至 ${res.usedCandidate.label}` : undefined,
    timestamp: new Date().toISOString(),
  };

  const latest = loadAiStore();
  latest.messages.push(msg);
  latest.lastProactiveSlotKey = slotKey;
  saveAiStore(latest);

  if (options.pushToNotification) {
    const formatted = formatBandNotification(latest.config.assistantName || '小进', `${periodLabel}来找你聊`, text);
    void showSystemNotification(formatted.title, formatted.body);
  }

  return { store: latest, message: msg };
}

export async function sendAiMessage(
  userText: string,
  currentAppState: AppState,
  onAppStateChange: (state: AppState, feedback?: FeedbackPayload) => void
): Promise<{ store: AiStoreData; replyMessage: ChatMessage }> {
  const cleanText = userText.trim();
  if (!cleanText) throw new Error('请输入想聊的内容');

  let store = loadAiStore();
  if (buildRouteCandidates(store.config, 'chat').length === 0) {
    throw new Error('请先点击右上角「设置」填入主线路或备用线路的 API Key');
  }

  const userMsg: ChatMessage = {
    id: uid('msg'),
    role: 'user',
    text: cleanText,
    timestamp: new Date().toISOString(),
  };
  store.messages.push(userMsg);
  saveAiStore(store);

  const historyMsgs = store.messages.filter((m) => m.id !== 'welcome').slice(-20);
  const messages: OpenAiMessage[] = historyMsgs.map((m) => ({
    role: m.role === 'model' ? 'assistant' : 'user',
    content: m.text,
  }));

  // 将实时状态注入在最新一条 user 消息之前，既保证时效性又不破坏 System Prompt 缓存
  const runtimeMsg: OpenAiMessage = {
    role: 'user',
    content: buildRuntimeContextMessage(currentAppState),
  };
  const lastUserIdx = messages.length - 1;
  if (lastUserIdx >= 0) {
    messages.splice(lastUserIdx, 0, runtimeMsg);
  } else {
    messages.push(runtimeMsg);
  }

  const executedBadges: ExecutedActionBadge[] = [];
  let latestAppState = currentAppState;
  let finalText = '';
  let lastUsedModel = '';
  let anyFallback = false;
  let fallbackNote: string | undefined;

  for (let round = 0; round < 4; round++) {
    const sysPrompt = buildSystemInstruction(store);
    const res = await callModelWithRouting({
      config: store.config,
      scene: 'chat',
      systemInstruction: sysPrompt,
      messages,
      withTools: true,
      temperature: round === 0 ? 0.6 : 0.72,
    });

    lastUsedModel = res.usedCandidate.model;
    if (res.routedFromFallback) {
      anyFallback = true;
      fallbackNote = `主线路受限或繁忙，已自动切换至 ${res.usedCandidate.label}`;
    }

    const choices = res.json?.choices as
      | Array<{
          message?: {
            content?: string | null;
            tool_calls?: OpenAiToolCall[];
            reasoning_content?: string | null;
          };
        }>
      | undefined;
    const choiceMsg = choices?.[0]?.message;
    const textContent = String(choiceMsg?.content || '').trim();
    const rawToolCalls: OpenAiToolCall[] = Array.isArray(choiceMsg?.tool_calls) ? choiceMsg.tool_calls : [];

    if (rawToolCalls.length === 0) {
      finalText = textContent || '收到啦，继续保持！';
      break;
    }

    const normalizedToolCalls = rawToolCalls.map((tc, idx) => ({
      ...tc,
      id: tc.id || `call_${round}_${idx}`,
    }));

    const assistantTurn: OpenAiMessage = {
      role: 'assistant',
      content: choiceMsg?.content ?? '',
      tool_calls: normalizedToolCalls,
    };
    if (
      choiceMsg?.reasoning_content !== undefined &&
      /deepseek/i.test(res.usedCandidate.baseUrl)
    ) {
      assistantTurn.reasoning_content = choiceMsg.reasoning_content;
    }
    messages.push(assistantTurn);

    const pushToolResp = (callId: string, response: Record<string, unknown>) => {
      messages.push({
        role: 'tool',
        tool_call_id: callId,
        content: JSON.stringify(response),
      });
    };

    for (const tc of normalizedToolCalls) {
      const fnName = tc.function?.name || '';
      const args = parseToolArgs(tc.function?.arguments);
      try {
        if (fnName === 'save_memory') {
          const validCats: MemoryCategory[] = ['goal', 'profile', 'preference', 'plan', 'reflection', 'other'];
          const cat = validCats.includes(args.category as MemoryCategory)
            ? (args.category as MemoryCategory)
            : 'other';
          const content = String(args.content || '').trim();
          const memRes = addMemoryItem(cat, content, 'auto');
          store = memRes.store;
          executedBadges.push({
            icon: '🧠',
            label: memRes.updated ? '更新全局记忆' : '记入全局记忆',
            detail: content,
          });
          pushToolResp(tc.id, { ok: true, id: memRes.item.id, saved: content });
        } else if (fnName === 'update_memory') {
          const memoryId = String(args.memoryId || '').trim();
          const validCats: MemoryCategory[] = ['goal', 'profile', 'preference', 'plan', 'reflection', 'other'];
          const cat = validCats.includes(args.category as MemoryCategory)
            ? (args.category as MemoryCategory)
            : 'other';
          const content = String(args.content || '').trim();
          store = updateMemoryItem(memoryId, cat, content);
          executedBadges.push({ icon: '🧠', label: '刷新全局记忆', detail: content });
          pushToolResp(tc.id, { ok: true, id: memoryId, updated: content });
        } else if (fnName === 'delete_memory') {
          const memoryId = String(args.memoryId || '');
          store = deleteMemoryItem(memoryId);
          executedBadges.push({ icon: '🗑️', label: '移除了一条记忆', detail: memoryId });
          pushToolResp(tc.id, { ok: true, deletedId: memoryId });
        } else if (fnName === 'checkin_habit') {
          const habitId = Number(args.habitId);
          const note = String(args.note || '');
          const apiRes = await api.checkInHabit(habitId, note);
          latestAppState = apiRes.state;
          onAppStateChange(apiRes.state, apiRes.feedback);
          executedBadges.push({
            icon: '⚡',
            label: apiRes.alreadyDone ? '今日已完成' : `打卡 +${apiRes.feedback.xpDelta}XP`,
            detail: apiRes.feedback.title,
          });
          pushToolResp(tc.id, {
            ok: true,
            alreadyDone: apiRes.alreadyDone,
            title: apiRes.feedback.title,
            xpDelta: apiRes.feedback.xpDelta,
            coinDelta: apiRes.feedback.coinDelta,
          });
        } else if (fnName === 'record_micro_win') {
          const title = String(args.title || '').trim();
          const xp = Number(args.xp) || 20;
          const coins = Number(args.coins) || 10;
          const apiRes = await api.recordMicroWin({ title, xp, coins });
          latestAppState = apiRes.state;
          onAppStateChange(apiRes.state, apiRes.feedback);
          executedBadges.push({
            icon: '🌟',
            label: `微行动 +${apiRes.feedback.xpDelta}XP`,
            detail: title,
          });
          pushToolResp(tc.id, { ok: true, xpDelta: apiRes.feedback.xpDelta, coinDelta: apiRes.feedback.coinDelta });
        } else if (fnName === 'create_habit') {
          const title = String(args.title || '').trim();
          const apiRes = await api.createHabit({
            title,
            icon: String(args.icon || '⚡'),
            category: String(args.category || '成长'),
            xpReward: Number(args.xpReward) || 25,
            coinReward: Number(args.coinReward) || 12,
          });
          latestAppState = apiRes.state;
          onAppStateChange(apiRes.state);
          executedBadges.push({ icon: '➕', label: '新增习惯', detail: title });
          pushToolResp(tc.id, { ok: true, title });
        } else if (fnName === 'create_reminder') {
          const title = String(args.title || '').trim();
          const timeHhmm = String(args.timeHhmm || '').trim();
          const message = String(args.message || `老大，到点做「${title}」啦，随时冲 ⚡`).trim();
          const apiRes = await api.createReminder({ title, timeHhmm, message });
          latestAppState = apiRes.state;
          onAppStateChange(apiRes.state);
          executedBadges.push({ icon: '⏰', label: `已设 ${timeHhmm} 提醒`, detail: title });
          pushToolResp(tc.id, { ok: true, title, timeHhmm });
        } else if (fnName === 'start_focus') {
          const taskTitle = String(args.taskTitle || '深度专注').trim();
          const minutes = Math.max(5, Math.min(120, Number(args.minutes) || 25));
          const mode = args.mode === 'stopwatch' ? 'stopwatch' : 'pomodoro';
          const apiRes = await api.startFocus({ taskTitle, mode, plannedSeconds: minutes * 60 });
          latestAppState = apiRes.state;
          onAppStateChange(apiRes.state);
          executedBadges.push({
            icon: '🎯',
            label: mode === 'pomodoro' ? `开启 ${minutes}m 番茄钟` : '开启心流正计时',
            detail: taskTitle,
          });
          pushToolResp(tc.id, { ok: true, taskTitle, minutes, mode });
        } else if (fnName === 'create_reward') {
          const title = String(args.title || '').trim();
          const costCoins = Math.max(10, Number(args.costCoins) || 80);
          const apiRes = await api.createReward({
            title,
            icon: String(args.icon || '🎁'),
            costCoins,
            description: String(args.description || '用努力换来的正向奖励'),
          });
          latestAppState = apiRes.state;
          onAppStateChange(apiRes.state);
          executedBadges.push({ icon: '🎁', label: `新增奖励 (${costCoins}币)`, detail: title });
          pushToolResp(tc.id, { ok: true, title, costCoins });
        } else {
          pushToolResp(tc.id, { ok: false, error: '未知工具' });
        }
      } catch (err) {
        pushToolResp(tc.id, { ok: false, error: (err as Error).message });
      }
    }

    if (round === 3 && !finalText) {
      finalText = textContent || '搞定啦！';
    }
  }

  const replyMessage: ChatMessage = {
    id: uid('msg'),
    role: 'model',
    text: finalText,
    actions: executedBadges.length > 0 ? executedBadges : undefined,
    modelUsed: lastUsedModel || undefined,
    routedFromFallback: anyFallback || undefined,
    routeNote: fallbackNote,
    timestamp: new Date().toISOString(),
  };

  store = loadAiStore();
  store.messages.push(replyMessage);
  saveAiStore(store);

  return { store, replyMessage };
}

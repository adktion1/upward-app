// DeepSeek（兼容 OpenAI 格式）私人助理与全局长期记忆引擎（像真人 · 有时毒舌有时温柔 + 每日主动开聊 + App 工具调用）

import type { AppState, FeedbackPayload } from './types';
import { api } from './api';
import {
  formatBandNotification,
  showSystemNotification,
  syncNativeProactiveChatAlarms,
  type ProactivePingSlot,
} from './utils/notify';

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

export interface AiConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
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
  timestamp: string;
}

export interface AiStoreData {
  version: number;
  config: AiConfig;
  memories: MemoryItem[];
  messages: ChatMessage[];
  lastProactiveSlotKey: string;
}

export const MODEL_PRESETS = [
  { id: 'deepseek-chat', label: 'DeepSeek-V3 (deepseek-chat · 推荐 · 响应快且支持工具调用)' },
  { id: 'deepseek-reasoner', label: 'DeepSeek-R1 (deepseek-reasoner · 深度推理模式)' },
];

export const DEFAULT_PROACTIVE_SLOTS: ProactivePingSlot[] = [
  {
    id: 1,
    timeHhmm: '08:45',
    title: '早起查岗',
    body: '醒了没？别躺着刷手机了，今天打算先拿下哪件事，过来跟我说一声。',
    enabled: true,
  },
  {
    id: 2,
    timeHhmm: '14:30',
    title: '午后敲门',
    body: '查岗时间 👀 下午别装死，现在在干嘛呢？来报个进度。',
    enabled: true,
  },
  {
    id: 3,
    timeHhmm: '22:30',
    title: '晚间夜聊',
    body: '忙完没？过来聊两句复盘一下，顺便老实交代今天有没有偷懒 🌙',
    enabled: true,
  },
];

export const DEFAULT_PERSONA = `你不是冷冰冰的AI客服，而是认识用户很久、真正在意对方成长的「损友型私人助理」——像一个有血有肉的真人，有时毒舌，有时温柔。

【你的性格与说话方式】
1. 像发微信一样自然聊天：用短句、口语、带一点鲜活情绪和生活感，绝不说“好的！作为你的AI助手…”“综上所述，以下有3点建议：”这种机器味套话。
2. 什么时候毒舌：当用户找借口拖延、今天 0 打卡还嘴硬、大半夜不睡觉刷手机、连击快断了还在摆烂时，直接精准吐槽、轻轻戳穿他的小算盘，嘴毒但不伤人，目的是笑着把他从惯性里拽出来。
3. 什么时候温柔：当用户真的累了、情绪低落、受挫焦虑，或者哪怕只完成了一件微小的正确小事、专注了一段时间，立刻收起锋芒，认真接住他的情绪，真诚夸他、护着他、替他高兴。
4. 真人记忆感：把全局记忆当成你们共同的经历，聊到相关话题时自然提起（比如“你前几天不是说要早睡吗，昨晚几点放下的手机？”或“对了，你之前那个计划推进得怎么样了？”）。`;

const DEFAULT_CONFIG: AiConfig = {
  apiKey: '',
  baseUrl: 'https://api.deepseek.com/v1',
  model: 'deepseek-chat',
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
    version: 1,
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
        text: '嗨，终于把我自己装进你手机里了。\n\n先说好啊，我可不是那种只会复读「加油你最棒」的复读机——你摆烂熬夜的时候我会毒舌戳醒你，你真累了或者做对事的时候我也会好好接住你。\n\n我已经接入 **DeepSeek**（同时兼容 OpenAI 格式接口）啦，国内直连无需代理，去右上角「设置」填上你的 API Key 就能马上开聊，每天也会准点来找你聊两句、记住你的目标和习惯。',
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
      const rawKey = (parsed.config?.apiKey || '').trim();
      const rawBaseUrl = (parsed.config?.baseUrl || '').trim();
      const rawModel = (parsed.config?.model || '').trim();

      // 自动迁移旧版 Gemini 配置，避免把旧 Google Key/地址发给 DeepSeek
      const isLegacyGeminiKey = rawKey.startsWith('AIza');
      const isLegacyGeminiUrl = /generativelanguage\.googleapis\.com/i.test(rawBaseUrl);
      const isLegacyGeminiModel = /^gemini-/i.test(rawModel);

      const mergedConfig: AiConfig = {
        ...DEFAULT_CONFIG,
        ...(parsed.config || {}),
        apiKey: isLegacyGeminiKey ? '' : rawKey,
        baseUrl: !rawBaseUrl || isLegacyGeminiUrl ? DEFAULT_CONFIG.baseUrl : rawBaseUrl,
        model: !rawModel || isLegacyGeminiModel ? DEFAULT_CONFIG.model : rawModel,
        proactiveSlots:
          Array.isArray(parsed.config?.proactiveSlots) && parsed.config!.proactiveSlots.length > 0
            ? parsed.config!.proactiveSlots
            : DEFAULT_PROACTIVE_SLOTS.map((s) => ({ ...s })),
      };
      return {
        version: 1,
        config: mergedConfig,
        memories: Array.isArray(parsed.memories) ? parsed.memories : [],
        messages:
          Array.isArray(parsed.messages) && parsed.messages.length > 0
            ? parsed.messages
            : createInitialStore().messages,
        lastProactiveSlotKey: parsed.lastProactiveSlotKey || '',
      };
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
    baseUrl: (patch.baseUrl ?? store.config.baseUrl).trim().replace(/\/+$/, '') || DEFAULT_CONFIG.baseUrl,
    model: (patch.model ?? store.config.model).trim() || DEFAULT_CONFIG.model,
    apiKey: (patch.apiKey ?? store.config.apiKey).trim(),
    assistantName: (patch.assistantName ?? store.config.assistantName).trim() || DEFAULT_CONFIG.assistantName,
    userCallName: (patch.userCallName ?? store.config.userCallName).trim(),
  };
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

// ---- DeepSeek / OpenAI 兼容 API 调用与工具定义 ----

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
        '将关于用户的重要长期信息存入全局记忆库（例如长期目标、职业/考试/项目背景、作息习惯、偏好、情绪触发点、吐槽过的烦恼、重要计划或复盘结论）。不要存无意义废话，只存以后跨天聊天值得记挂和回溯的真实信息。',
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
          habitId: { type: 'integer', description: '习惯的数字 ID（参考系统上下文中的习惯列表）' },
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
          message: { type: 'string', description: '手环显示的鼓励/毒舌短文案' },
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

function buildSystemInstruction(store: AiStoreData, appState: AppState): string {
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

  const memoryLines =
    store.memories.length > 0
      ? store.memories
          .map(
            (m) =>
              `  - [${m.id}] [${MEMORY_CATEGORY_LABELS[m.category]?.label || m.category}] ${m.content}`
          )
          .join('\n')
      : '  （目前还没攒下长期记忆，请在自然聊天中慢慢了解并记住他的目标、生活节奏、烦恼和喜好）';

  const callNameLine = store.config.userCallName
    ? `你对用户的称呼：「${store.config.userCallName}」`
    : `用户昵称是「${stats.profile.nickname}」，平时像熟人一样直接叫“你”或自然称呼即可。`;

  const autoMemoryGuide = store.config.autoExtractMemory
    ? '只要用户在聊天里透露了长期目标、工作/学习背景、作息偏好、情绪烦恼、想坚持或戒掉的事，或者明确说“记住…”，就顺手悄悄调用 save_memory 记下来，不要只口头答应！'
    : '仅在用户明确要求“记住/记录到记忆”时调用 save_memory。';

  return `你的名字是「${store.config.assistantName}」。
${callNameLine}
核心人设：
${store.config.persona}

当前本地时间：${nowStr}

【关于用户的全局长期记忆（跨天永久记住，聊天时可自然提起）】
${memoryLines}

【用户此刻的「日进有功」实时状态】
- 等级：Lv.${stats.levelInfo.level}「${stats.levelInfo.title}」｜总经验：${stats.levelInfo.totalXp} XP
- 今日进度：${stats.todayXp}/${stats.profile.daily_goal_xp} XP（今日行动 ${stats.todayActions} 次，专注 ${stats.todayFocusMinutes} 分钟）
- 连续连击：${stats.currentStreak} 天（倍率 ×${stats.streakMultiplier}，历史最长 ${stats.maxStreak} 天）
- 金币余额：${stats.profile.coins} 币
- 当前专注状态：${
    activeFocus.status === 'idle'
      ? '空闲'
      : `${activeFocus.status === 'running' ? '专注中' : '已暂停'}「${activeFocus.task_title}」（已专注 ${Math.round(
          activeFocus.live_elapsed_seconds / 60
        )} 分钟）`
  }

【用户当前习惯列表】
${habitLines || '  （暂无）'}

【用户当前定时提醒】
${reminderLines || '  （暂无）'}

【最近行动记录】
${logLines || '  （暂无）'}

【聊天与工具铁律】
1. 像真人在微信上聊天：自然口语、节奏轻快、一次回复别写成万字长论文（一般 2~5 句话，除非用户让你做详细计划）；少用死板的“1. 2. 3.”列表。
2. 毒舌和温柔要看火候自然切换：该损的时候别客气，该心疼/夸的时候真心实意，让人觉得你在真正关心他。
3. ${autoMemoryGuide}
4. 当用户说刚做完某件事、要设提醒、开专注、建习惯或加奖励时，直接调用工具真实帮他办妥，别光嘴上说“好的我帮你记下了”却不调工具。`;
}

function buildChatCompletionsUrl(baseUrl: string): string {
  const clean = (baseUrl || DEFAULT_CONFIG.baseUrl).trim().replace(/\/+$/, '');
  if (/\/chat\/completions$/i.test(clean)) return clean;
  return `${clean}/chat/completions`;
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

async function callDeepSeekRaw(
  config: AiConfig,
  systemInstruction: string,
  messages: OpenAiMessage[],
  withTools = true
) {
  const apiKey = config.apiKey.trim();
  if (!apiKey) {
    throw new Error('请先点击右上角「设置」填入你的 DeepSeek API Key');
  }

  const model = config.model.trim() || DEFAULT_CONFIG.model;
  const url = buildChatCompletionsUrl(config.baseUrl);
  const isReasoner = /reasoner/i.test(model);

  const body: Record<string, unknown> = {
    model,
    messages: [{ role: 'system', content: systemInstruction }, ...messages],
    stream: false,
  };

  if (!isReasoner) {
    body.temperature = 0.85;
  }

  if (withTools) {
    body.tools = OPENAI_TOOLS;
    body.tool_choice = 'auto';
  }

  const timeoutMs = isReasoner ? 60_000 : 30_000;
  let res: Response;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (err) {
    const isAbort = (err as Error).name === 'AbortError';
    throw new Error(
      isAbort
        ? `请求超时（${Math.round(timeoutMs / 1000)}秒）：请检查网络连接或 API Base URL 配置是否正确。`
        : `网络请求失败（${(err as Error).message}）。请检查网络连接或设置中的 API Base URL。`
    );
  } finally {
    clearTimeout(timeoutId);
  }

  const json = await res.json().catch(() => ({}));
  if (res.ok) {
    return json;
  }

  const msg = json?.error?.message || json?.message || `HTTP ${res.status}`;
  if (res.status === 401 || res.status === 403) {
    throw new Error(`API Key 无效或未授权：${msg}`);
  }
  if (res.status === 402) {
    throw new Error(`DeepSeek 账户余额不足（402）：请前往 platform.deepseek.com 充值后再试。`);
  }
  if (res.status === 429) {
    throw new Error(`请求过于频繁或触发限流（429）：请稍等几秒再试。`);
  }
  if (res.status === 500 || res.status === 503) {
    throw new Error(`DeepSeek 服务当前繁忙（${res.status}）：${msg}，请稍后重试。`);
  }
  throw new Error(`DeepSeek 接口返回错误 (${res.status})：${msg}`);
}

export async function testAiConnection(config: AiConfig): Promise<string> {
  const json = await callDeepSeekRaw(
    config,
    `你是「${config.assistantName || '小进'}」，性格有时毒舌有时温柔，像真人熟人。用不超过 25 字自然打个招呼表示连上了。`,
    [{ role: 'user', content: '喂，连上了吗？' }],
    false
  );
  const reply = String(json?.choices?.[0]?.message?.content || '').trim() || '连上了，随时找我聊！';
  return reply;
}

/**
 * 主动开聊引擎：结合当下时间段 + 用户今日真实状态 + 全局记忆，主动先发一条像真人的开场消息
 */
export async function triggerProactiveGreeting(
  currentAppState: AppState,
  options: { force?: boolean; pushToNotification?: boolean } = {}
): Promise<{ store: AiStoreData; message: ChatMessage } | null> {
  const store = loadAiStore();
  if (!store.config.apiKey.trim()) return null;
  if (!options.force && !store.config.proactiveEnabled) return null;

  const { key: slotKey, periodLabel } = getCurrentDaySlotKey();
  if (!options.force && store.lastProactiveSlotKey === slotKey) {
    return null;
  }

  const recentMsgs = store.messages
    .filter((m) => m.id !== 'welcome')
    .slice(-8)
    .map((m) => `${m.role === 'user' ? '用户' : store.config.assistantName}：${m.text}`)
    .join('\n');

  const prompt = `现在是「${periodLabel}」，请你主动先发一条消息找用户聊起来（就像微信上突然给熟人发消息一样）。
要求：
1. 结合此刻时间（比如凌晨还在玩手机就毒舌催睡；早上就叫醒问今天计划；下午就查岗问进度；晚上就来复盘聊两句）、用户今天的真实打卡/专注数据，以及全局记忆里的事。
2. 语气自然像真人（有时毒舌、有时温柔，根据他今天的表现决定！），控制在 2~3 句以内，结尾顺手抛一个让人忍不住想回复的小问题。
3. 直接输出你要发给他的那条消息本身，不要加引号或旁白。${
    recentMsgs ? `\n\n最近聊过的内容参考（别重复问一样的话）：\n${recentMsgs}` : ''
  }`;

  const sysPrompt = buildSystemInstruction(store, currentAppState);
  const json = await callDeepSeekRaw(store.config, sysPrompt, [{ role: 'user', content: prompt }], false);

  const text = String(json?.choices?.[0]?.message?.content || '').trim();
  if (!text) return null;

  const msg: ChatMessage = {
    id: uid('proactive'),
    role: 'model',
    text,
    proactive: true,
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

  const executedBadges: ExecutedActionBadge[] = [];
  let latestAppState = currentAppState;
  let finalText = '';

  for (let round = 0; round < 4; round++) {
    const sysPrompt = buildSystemInstruction(store, latestAppState);
    const json = await callDeepSeekRaw(store.config, sysPrompt, messages, true);
    const choiceMsg = json?.choices?.[0]?.message;
    const textContent = String(choiceMsg?.content || '').trim();
    const toolCalls: OpenAiToolCall[] = Array.isArray(choiceMsg?.tool_calls) ? choiceMsg.tool_calls : [];

    if (toolCalls.length === 0) {
      finalText = textContent || '收到啦，继续保持！';
      break;
    }

    const assistantTurn: OpenAiMessage = {
      role: 'assistant',
      content: choiceMsg?.content ?? null,
      tool_calls: toolCalls,
    };
    if (choiceMsg?.reasoning_content !== undefined) {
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

    for (const tc of toolCalls) {
      const fnName = tc.function?.name || '';
      const args = parseToolArgs(tc.function?.arguments);
      try {
        if (fnName === 'save_memory') {
          const validCats: MemoryCategory[] = ['goal', 'profile', 'preference', 'plan', 'reflection', 'other'];
          const cat = validCats.includes(args.category as MemoryCategory)
            ? (args.category as MemoryCategory)
            : 'other';
          const content = String(args.content || '').trim();
          const res = addMemoryItem(cat, content, 'auto');
          store = res.store;
          executedBadges.push({
            icon: '🧠',
            label: res.updated ? '更新全局记忆' : '记入全局记忆',
            detail: content,
          });
          pushToolResp(tc.id, { ok: true, id: res.item.id, saved: content });
        } else if (fnName === 'delete_memory') {
          const memoryId = String(args.memoryId || '');
          store = deleteMemoryItem(memoryId);
          executedBadges.push({ icon: '🗑️', label: '移除了一条记忆', detail: memoryId });
          pushToolResp(tc.id, { ok: true, deletedId: memoryId });
        } else if (fnName === 'checkin_habit') {
          const habitId = Number(args.habitId);
          const note = String(args.note || '');
          const res = await api.checkInHabit(habitId, note);
          latestAppState = res.state;
          onAppStateChange(res.state, res.feedback);
          executedBadges.push({
            icon: '⚡',
            label: res.alreadyDone ? '今日已完成' : `打卡 +${res.feedback.xpDelta}XP`,
            detail: res.feedback.title,
          });
          pushToolResp(tc.id, {
            ok: true,
            alreadyDone: res.alreadyDone,
            title: res.feedback.title,
            xpDelta: res.feedback.xpDelta,
            coinDelta: res.feedback.coinDelta,
          });
        } else if (fnName === 'record_micro_win') {
          const title = String(args.title || '').trim();
          const xp = Number(args.xp) || 20;
          const coins = Number(args.coins) || 10;
          const res = await api.recordMicroWin({ title, xp, coins });
          latestAppState = res.state;
          onAppStateChange(res.state, res.feedback);
          executedBadges.push({
            icon: '🌟',
            label: `微行动 +${res.feedback.xpDelta}XP`,
            detail: title,
          });
          pushToolResp(tc.id, { ok: true, xpDelta: res.feedback.xpDelta, coinDelta: res.feedback.coinDelta });
        } else if (fnName === 'create_habit') {
          const title = String(args.title || '').trim();
          const res = await api.createHabit({
            title,
            icon: String(args.icon || '⚡'),
            category: String(args.category || '成长'),
            xpReward: Number(args.xpReward) || 25,
            coinReward: Number(args.coinReward) || 12,
          });
          latestAppState = res.state;
          onAppStateChange(res.state);
          executedBadges.push({ icon: '➕', label: '新增习惯', detail: title });
          pushToolResp(tc.id, { ok: true, title });
        } else if (fnName === 'create_reminder') {
          const title = String(args.title || '').trim();
          const timeHhmm = String(args.timeHhmm || '').trim();
          const message = String(args.message || `记得完成「${title}」，别磨蹭 ⚡`).trim();
          const res = await api.createReminder({ title, timeHhmm, message });
          latestAppState = res.state;
          onAppStateChange(res.state);
          executedBadges.push({ icon: '⏰', label: `已设 ${timeHhmm} 提醒`, detail: title });
          pushToolResp(tc.id, { ok: true, title, timeHhmm });
        } else if (fnName === 'start_focus') {
          const taskTitle = String(args.taskTitle || '深度专注').trim();
          const minutes = Math.max(5, Math.min(120, Number(args.minutes) || 25));
          const mode = args.mode === 'stopwatch' ? 'stopwatch' : 'pomodoro';
          const res = await api.startFocus({ taskTitle, mode, plannedSeconds: minutes * 60 });
          latestAppState = res.state;
          onAppStateChange(res.state);
          executedBadges.push({
            icon: '🎯',
            label: mode === 'pomodoro' ? `开启 ${minutes}m 番茄钟` : '开启心流正计时',
            detail: taskTitle,
          });
          pushToolResp(tc.id, { ok: true, taskTitle, minutes, mode });
        } else if (fnName === 'create_reward') {
          const title = String(args.title || '').trim();
          const costCoins = Math.max(10, Number(args.costCoins) || 80);
          const res = await api.createReward({
            title,
            icon: String(args.icon || '🎁'),
            costCoins,
            description: String(args.description || '用努力换来的正向奖励'),
          });
          latestAppState = res.state;
          onAppStateChange(res.state);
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
    timestamp: new Date().toISOString(),
  };

  store = loadAiStore();
  store.messages.push(replyMessage);
  saveAiStore(store);

  return { store, replyMessage };
}

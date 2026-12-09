// 多模型路由、场景分流（主动问候走轻量省额）与 429/异常自动降级模块（无外部依赖，兼容 Node 原生测试）

export interface ProviderPreset {
  id: string;
  name: string;
  shortName: string;
  baseUrl: string;
  defaultModel: string;
  defaultLightModel: string;
  hint: string;
}

export const GEMINI_OPENAI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/openai';
export const DEEPSEEK_BASE_URL = 'https://api.deepseek.com/v1';

export const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: 'gemini',
    name: 'Gemini 官方 (OpenAI 兼容)',
    shortName: 'Gemini',
    baseUrl: GEMINI_OPENAI_BASE_URL,
    defaultModel: 'gemini-flash-lite-latest',
    defaultLightModel: 'gemini-3.1-flash-lite',
    hint: '需可访问 Google 网络；配额按模型独立计算，flash-lite 可承接主动问候与一级降级',
  },
  {
    id: 'deepseek',
    name: 'DeepSeek 官方',
    shortName: 'DeepSeek',
    baseUrl: DEEPSEEK_BASE_URL,
    defaultModel: 'deepseek-chat',
    defaultLightModel: '',
    hint: '国内直连无需代理，适合做兜底备用线路',
  },
  {
    id: 'zhipu',
    name: '智谱 BigModel (GLM-4-Flash 免费)',
    shortName: '智谱免费',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    defaultModel: 'glm-4-flash',
    defaultLightModel: '',
    hint: '国内直连，glm-4-flash 免费，适合做零成本兜底或主动问候',
  },
  {
    id: 'doubao',
    name: '豆包 / 火山方舟',
    shortName: '豆包',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    defaultModel: 'doubao-seed-1-6-flash-250615',
    defaultLightModel: '',
    hint: '中文口语自然、情商高，国内直连',
  },
  {
    id: 'qwen',
    name: '通义千问 (阿里云百炼)',
    shortName: '千问',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    defaultModel: 'qwen-plus',
    defaultLightModel: 'qwen-turbo',
    hint: '国内直连，工具调用稳定',
  },
  {
    id: 'kimi',
    name: 'Kimi (Moonshot)',
    shortName: 'Kimi',
    baseUrl: 'https://api.moonshot.cn/v1',
    defaultModel: 'moonshot-v1-8k',
    defaultLightModel: '',
    hint: '国内直连，长上下文记忆表现好',
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    shortName: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'google/gemini-2.5-flash',
    defaultLightModel: 'google/gemini-2.5-flash-lite',
    hint: '聚合全球模型，支持按量付费或免费模型池',
  },
];

export const PRIMARY_MODEL_PRESETS = [
  { id: 'gemini-flash-lite-latest', label: 'Gemini Flash-Lite Latest (gemini-flash-lite-latest · 推荐主力 · 秒回稳且永不下线)' },
  { id: 'gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash-Lite (gemini-3.1-flash-lite · 高速稳定轻量)' },
  { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite (gemini-3.5-flash-lite · 备选轻量)' },
  { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen (gemini-4-hydrogen · 预览版，高峰期可能 503)' },
  { id: 'deepseek-chat', label: 'DeepSeek-V3 (deepseek-chat · 国内直连)' },
  { id: 'deepseek-reasoner', label: 'DeepSeek-R1 (deepseek-reasoner · 深度推理)' },
  { id: 'glm-4-flash', label: '智谱 GLM-4-Flash (glm-4-flash · 免费)' },
  { id: 'qwen-plus', label: '通义千问 Plus (qwen-plus · 国内直连)' },
  { id: 'google/gemini-2.5-flash', label: 'OpenRouter Gemini 2.5 Flash (google/gemini-2.5-flash)' },
];

export interface AiRoutingConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
  lightModel: string;
  proactiveUseLightModel: boolean;
  autoFallback: boolean;
  fallbackEnabled: boolean;
  fallbackApiKey: string;
  fallbackBaseUrl: string;
  fallbackModel: string;
}

export type RouteTier = 'primary' | 'light' | 'fallback';
export type RouteScene = 'chat' | 'proactive';

export interface RouteCandidate {
  tier: RouteTier;
  label: string;
  apiKey: string;
  baseUrl: string;
  model: string;
}

export interface RouteCallResult {
  json: Record<string, unknown>;
  usedCandidate: RouteCandidate;
  routedFromFallback: boolean;
  fallbackReasons: string[];
}

interface CooldownEntry {
  untilMs: number;
  reason: string;
}

const routeCooldowns = new Map<string, CooldownEntry>();

export function normalizeBaseUrl(raw: string, fallbackDefault: string): string {
  const clean = (raw || '').trim().replace(/\/+$/, '');
  if (!clean) {
    return fallbackDefault.trim().replace(/\/+$/, '');
  }
  if (/^https:\/\/generativelanguage\.googleapis\.com\/v1beta$/i.test(clean)) {
    return GEMINI_OPENAI_BASE_URL;
  }
  return clean;
}

export function upgradeDeprecatedGeminiModel(model: string, role: 'primary' | 'light'): string {
  const clean = (model || '').trim();
  if (!clean) return '';
  if (/^gemini-2\.5-flash-lite$/i.test(clean) || (role === 'light' && /^gemini-3\.5-flash-lite$/i.test(clean))) {
    return 'gemini-3.1-flash-lite';
  }
  if (/^gemini-2\.5-(flash|pro)$/i.test(clean) || /^gemini-4-hydrogen$/i.test(clean)) {
    return role === 'light' ? 'gemini-3.1-flash-lite' : 'gemini-flash-lite-latest';
  }
  return clean;
}

export function buildChatCompletionsUrl(baseUrl: string, fallbackDefault = GEMINI_OPENAI_BASE_URL): string {
  const clean = normalizeBaseUrl(baseUrl, fallbackDefault);
  if (/\/chat\/completions$/i.test(clean)) return clean;
  return `${clean}/chat/completions`;
}

function getCandidateKey(candidate: Pick<RouteCandidate, 'baseUrl' | 'model'>): string {
  return `${normalizeBaseUrl(candidate.baseUrl, '')}::${candidate.model.trim()}`;
}

export function markRouteCooldown(
  candidate: Pick<RouteCandidate, 'baseUrl' | 'model'>,
  reason: string,
  durationMs: number,
  now = Date.now()
): void {
  if (durationMs <= 0) return;
  routeCooldowns.set(getCandidateKey(candidate), {
    untilMs: now + durationMs,
    reason,
  });
}

export function clearRouteCooldowns(): void {
  routeCooldowns.clear();
}

export function getRouteCooldownInfo(
  candidate: Pick<RouteCandidate, 'baseUrl' | 'model'>,
  now = Date.now()
): CooldownEntry | null {
  const key = getCandidateKey(candidate);
  const entry = routeCooldowns.get(key);
  if (!entry) return null;
  if (entry.untilMs <= now) {
    routeCooldowns.delete(key);
    return null;
  }
  return entry;
}

export function orderCandidatesByCooldown(
  candidates: RouteCandidate[],
  now = Date.now()
): RouteCandidate[] {
  const ready: RouteCandidate[] = [];
  const cooling: Array<{ candidate: RouteCandidate; untilMs: number }> = [];

  for (const candidate of candidates) {
    const entry = getRouteCooldownInfo(candidate, now);
    if (entry) {
      cooling.push({ candidate, untilMs: entry.untilMs });
    } else {
      ready.push(candidate);
    }
  }

  cooling.sort((a, b) => a.untilMs - b.untilMs);
  return [...ready, ...cooling.map((item) => item.candidate)];
}

export function buildRouteCandidates(config: AiRoutingConfig, scene: RouteScene): RouteCandidate[] {
  const primaryKey = (config.apiKey || '').trim();
  const primaryBase = normalizeBaseUrl(config.baseUrl, GEMINI_OPENAI_BASE_URL);
  const primaryModel = (config.model || '').trim();
  const lightModel = (config.lightModel || '').trim();

  const fallbackKey = (config.fallbackApiKey || '').trim();
  const fallbackBase = normalizeBaseUrl(config.fallbackBaseUrl, DEEPSEEK_BASE_URL);
  const fallbackModel = (config.fallbackModel || '').trim();

  const hasPrimary = Boolean(primaryKey && primaryModel);
  const hasLight = Boolean(primaryKey && lightModel);
  const hasFallback = Boolean(config.fallbackEnabled && fallbackKey && fallbackModel);

  const primaryCandidate: RouteCandidate | null = hasPrimary
    ? {
        tier: 'primary',
        label: `主线路 (${primaryModel})`,
        apiKey: primaryKey,
        baseUrl: primaryBase,
        model: primaryModel,
      }
    : null;

  const lightCandidate: RouteCandidate | null =
    hasLight && lightModel !== primaryModel
      ? {
          tier: 'light',
          label: `轻量省额 (${lightModel})`,
          apiKey: primaryKey,
          baseUrl: primaryBase,
          model: lightModel,
        }
      : null;

  const fallbackCandidate: RouteCandidate | null = hasFallback
    ? {
        tier: 'fallback',
        label: `备用兜底 (${fallbackModel})`,
        apiKey: fallbackKey,
        baseUrl: fallbackBase,
        model: fallbackModel,
      }
    : null;

  const ordered: RouteCandidate[] = [];

  if (scene === 'proactive' && config.proactiveUseLightModel) {
    if (lightCandidate) ordered.push(lightCandidate);
    if (fallbackCandidate) ordered.push(fallbackCandidate);
    if (primaryCandidate && (ordered.length === 0 || config.autoFallback)) {
      ordered.push(primaryCandidate);
    }
  } else {
    if (primaryCandidate) ordered.push(primaryCandidate);
    if (lightCandidate && config.autoFallback) ordered.push(lightCandidate);
    if (fallbackCandidate && (config.autoFallback || !primaryCandidate)) {
      ordered.push(fallbackCandidate);
    }
  }

  const seen = new Set<string>();
  const deduped: RouteCandidate[] = [];
  for (const candidate of ordered) {
    const key = getCandidateKey(candidate);
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(candidate);
  }
  return deduped;
}

export function classifyHttpError(
  status: number,
  message: string,
  candidateLabel: string
): { userMessage: string; retryable: boolean; cooldownMs: number } {
  const detail = (message || `HTTP ${status}`).trim();

  if (status === 429) {
    return {
      userMessage: `${candidateLabel} 触发限流或额度用尽 (429)：${detail}`,
      retryable: true,
      cooldownMs: 180_000,
    };
  }
  if (status === 402) {
    return {
      userMessage: `${candidateLabel} 账户余额不足 (402)：${detail}`,
      retryable: true,
      cooldownMs: 600_000,
    };
  }
  if (status === 500 || status === 502 || status === 503 || status === 504) {
    return {
      userMessage: `${candidateLabel} 服务暂时繁忙 (${status})：${detail}`,
      retryable: true,
      cooldownMs: 90_000,
    };
  }
  if (status === 401 || status === 403) {
    return {
      userMessage: `${candidateLabel} API Key 无效或无权限 (${status})：${detail}`,
      retryable: true,
      cooldownMs: 300_000,
    };
  }
  if (status === 400 || status === 404) {
    return {
      userMessage: `${candidateLabel} 模型或请求参数不可用 (${status})：${detail}`,
      retryable: true,
      cooldownMs: 120_000,
    };
  }
  return {
    userMessage: `${candidateLabel} 接口返回错误 (${status})：${detail}`,
    retryable: status >= 500,
    cooldownMs: status >= 500 ? 90_000 : 0,
  };
}

export function isReasoningModel(model: string): boolean {
  return /reasoner|\bo1\b|\bo3\b/i.test(model);
}

export async function callWithRouteFallback(options: {
  candidates: RouteCandidate[];
  buildPayload: (candidate: RouteCandidate) => Record<string, unknown>;
  fetchImpl?: typeof fetch;
  now?: number;
}): Promise<RouteCallResult> {
  const { candidates, buildPayload, fetchImpl = globalThis.fetch, now = Date.now() } = options;

  if (candidates.length === 0) {
    throw new Error('请先在「设置」中填入至少一个有效的 API Key（主线路或备用线路）');
  }

  const ordered = orderCandidatesByCooldown(candidates, now);
  const fallbackReasons: string[] = [];

  for (let i = 0; i < ordered.length; i++) {
    const candidate = ordered[i];
    const hasMore = i < ordered.length - 1;
    const url = buildChatCompletionsUrl(candidate.baseUrl);
    const payload = buildPayload(candidate);
    const timeoutMs = isReasoningModel(candidate.model) ? 60_000 : hasMore ? 18_000 : 30_000;

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    let res: Response;

    try {
      res = await fetchImpl(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${candidate.apiKey}`,
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
    } catch (err) {
      clearTimeout(timeoutId);
      const isAbort = (err as Error)?.name === 'AbortError';
      const reason = isAbort
        ? `${candidate.label} 请求超时（${Math.round(timeoutMs / 1000)}秒）`
        : `${candidate.label} 网络连接失败（${(err as Error)?.message || '未知网络错误'}）`;
      markRouteCooldown(candidate, reason, 120_000, now);
      fallbackReasons.push(reason);
      if (hasMore) continue;
      throw new Error(
        fallbackReasons.length > 1
          ? `所有可用线路均调用失败：\n- ${fallbackReasons.join('\n- ')}`
          : reason
      );
    } finally {
      clearTimeout(timeoutId);
    }

    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (res.ok) {
      return {
        json,
        usedCandidate: candidate,
        routedFromFallback: fallbackReasons.length > 0,
        fallbackReasons,
      };
    }

    const errContainer = (Array.isArray(json) ? json[0] : json) as Record<string, unknown> | undefined;
    const errObj = (errContainer?.error as Record<string, unknown> | undefined) || {};
    const rawMsg = String(errObj.message || errContainer?.message || `HTTP ${res.status}`);
    const classified = classifyHttpError(res.status, rawMsg, candidate.label);

    if (classified.cooldownMs > 0) {
      markRouteCooldown(candidate, classified.userMessage, classified.cooldownMs, now);
    }
    fallbackReasons.push(classified.userMessage);

    if (classified.retryable && hasMore) {
      continue;
    }

    throw new Error(
      fallbackReasons.length > 1
        ? `所有可用线路均调用失败：\n- ${fallbackReasons.join('\n- ')}`
        : classified.userMessage
    );
  }

  throw new Error(`所有可用线路均调用失败：\n- ${fallbackReasons.join('\n- ')}`);
}

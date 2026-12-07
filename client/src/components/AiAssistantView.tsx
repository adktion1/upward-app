import React, { useEffect, useRef, useState } from 'react';
import {
  Sparkles,
  Brain,
  Settings,
  Send,
  Trash2,
  Plus,
  RefreshCw,
  CheckCircle2,
  Eye,
  EyeOff,
  Download,
  Upload,
  MessageCircleHeart,
} from 'lucide-react';
import type { AppState, FeedbackPayload } from '../types';
import {
  DEFAULT_PERSONA,
  MEMORY_CATEGORY_LABELS,
  MODEL_PRESETS,
  addMemoryItem,
  clearChatMessages,
  deleteMemoryItem,
  exportMemoriesBackup,
  importMemoriesBackup,
  loadAiStore,
  sendAiMessage,
  testAiConnection,
  triggerProactiveGreeting,
  updateAiConfig,
  type AiStoreData,
  type MemoryCategory,
} from '../aiAssistant';

interface Props {
  appState: AppState;
  onAppStateChange: (state: AppState, feedback?: FeedbackPayload) => void;
}

type SubTab = 'chat' | 'memory' | 'settings';

const QUICK_PROMPTS = [
  '快来夸夸老大今天表现怎么样呀',
  '老大有点累了想摸鱼，快哄哄我',
  '帮老大规划一下接下来 1 小时干嘛',
  '帮老大复盘今天，顺便记下我的目标',
];

function formatClock(iso: string): string {
  try {
    const d = new Date(iso);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  } catch {
    return '';
  }
}

export const AiAssistantView: React.FC<Props> = ({ appState, onAppStateChange }) => {
  const [store, setStore] = useState<AiStoreData>(() => loadAiStore());
  const [subTab, setSubTab] = useState<SubTab>('chat');

  // 聊天状态
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [chatErr, setChatErr] = useState('');
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const proactiveTriedRef = useRef(false);

  // 记忆管理状态
  const [memCatFilter, setMemCatFilter] = useState<MemoryCategory | 'all'>('all');
  const [newMemCat, setNewMemCat] = useState<MemoryCategory>('goal');
  const [newMemContent, setNewMemContent] = useState('');
  const [backupText, setBackupText] = useState('');
  const [showBackupBox, setShowBackupBox] = useState(false);
  const [memNotice, setMemNotice] = useState('');

  // 设置表单状态
  const [cfg, setCfg] = useState(store.config);
  const [showKey, setShowKey] = useState(false);
  const [cfgNotice, setCfgNotice] = useState('');
  const [testingApi, setTestingApi] = useState(false);

  const hasApiKey = Boolean(store.config.apiKey.trim());

  // 滚动到最新消息
  useEffect(() => {
    if (subTab === 'chat') {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [store.messages.length, sending, subTab]);

  // 每次进入聊天页时：若当前时段还没主动搭话过，自动触发一次 AI 主动开场
  useEffect(() => {
    if (subTab !== 'chat' || !hasApiKey || !store.config.proactiveEnabled || proactiveTriedRef.current) {
      return;
    }
    proactiveTriedRef.current = true;
    setSending(true);
    triggerProactiveGreeting(appState, { force: false, pushToNotification: false })
      .then((res) => {
        if (res) setStore(res.store);
      })
      .catch(() => {
        // 静默忽略自动开场失败，避免打扰用户
      })
      .finally(() => setSending(false));
  }, [subTab, hasApiKey, store.config.proactiveEnabled, appState]);

  async function handleSend(customText?: string) {
    const text = (customText ?? input).trim();
    if (!text || sending) return;
    if (!hasApiKey) {
      setChatErr('还没配置 DeepSeek API Key，点击右上角「设置」填入后就能立刻开聊！');
      return;
    }
    setChatErr('');
    if (!customText) setInput('');
    setSending(true);
    try {
      const res = await sendAiMessage(text, appState, onAppStateChange);
      setStore(res.store);
    } catch (err) {
      setChatErr((err as Error).message);
      setStore(loadAiStore());
    } finally {
      setSending(false);
    }
  }

  async function handleManualProactive() {
    if (sending) return;
    if (!hasApiKey) {
      setChatErr('请先去「设置」填入 DeepSeek API Key 再让 TA 主动来找你聊~');
      return;
    }
    setChatErr('');
    setSending(true);
    try {
      const res = await triggerProactiveGreeting(appState, { force: true, pushToNotification: false });
      if (res) setStore(res.store);
    } catch (err) {
      setChatErr((err as Error).message);
    } finally {
      setSending(false);
    }
  }

  function handleClearChat() {
    const next = clearChatMessages();
    setStore(next);
    proactiveTriedRef.current = false;
  }

  function handleAddMemory(e: React.FormEvent) {
    e.preventDefault();
    if (!newMemContent.trim()) return;
    try {
      const res = addMemoryItem(newMemCat, newMemContent, 'manual');
      setStore(res.store);
      setNewMemContent('');
      setMemNotice(res.updated ? '已更新这条全局记忆！' : '已存入全局长期记忆，以后聊天会自动记住！');
    } catch (err) {
      setMemNotice((err as Error).message);
    }
  }

  function handleDeleteMemory(id: string) {
    const next = deleteMemoryItem(id);
    setStore(next);
  }

  function handleExportMemories() {
    const json = exportMemoriesBackup();
    setBackupText(json);
    setShowBackupBox(true);
    navigator.clipboard?.writeText(json).catch(() => {});
    setMemNotice('已生成全局记忆 JSON 备份（已尝试复制到剪贴板）。');
  }

  function handleImportMemories() {
    if (!backupText.trim()) return;
    try {
      const res = importMemoriesBackup(backupText);
      setStore(res.store);
      setMemNotice(`✅ 成功导入 ${res.importedCount} 条全局记忆！`);
      setShowBackupBox(false);
    } catch (err) {
      setMemNotice(`导入失败：${(err as Error).message}`);
    }
  }

  function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    const next = updateAiConfig(cfg);
    setStore(next);
    setCfg(next.config);
    setCfgNotice('✅ 设置已保存！主动开聊定时提醒已同步至手机原生闹钟。');
  }

  async function handleTestApi() {
    const saved = updateAiConfig(cfg);
    setStore(saved);
    setTestingApi(true);
    setCfgNotice('正在呼叫 DeepSeek 测试连通性...');
    try {
      const reply = await testAiConnection(saved.config);
      setCfgNotice(`✅ 连接成功！${saved.config.assistantName} 回复：「${reply}」`);
    } catch (err) {
      setCfgNotice(`❌ ${(err as Error).message}`);
    } finally {
      setTestingApi(false);
    }
  }

  const filteredMemories =
    memCatFilter === 'all'
      ? store.memories
      : store.memories.filter((m) => m.category === memCatFilter);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* 顶部模式切换栏 */}
      <div className="card" style={{ padding: '14px 16px' }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div
              style={{
                width: 38,
                height: 38,
                borderRadius: 12,
                background: 'linear-gradient(135deg, #34d399, #fbbf24)',
                display: 'grid',
                placeItems: 'center',
                color: '#022c22',
                fontWeight: 800,
                flexShrink: 0,
              }}
            >
              <Sparkles size={20} />
            </div>
            <div>
              <div style={{ fontWeight: 800, fontSize: 16 }}>
                {store.config.assistantName} · DeepSeek 私人助理
              </div>
              <div style={{ fontSize: 12, color: '#94a3b8' }}>
                全局记忆 {store.memories.length} 条 · {store.config.proactiveEnabled ? '每日主动开聊已开启' : '主动开聊已暂停'}
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button
              className={`btn btn-sm ${subTab === 'chat' ? 'btn-primary' : ''}`}
              onClick={() => setSubTab('chat')}
            >
              <MessageCircleHeart size={14} /> 聊天
            </button>
            <button
              className={`btn btn-sm ${subTab === 'memory' ? 'btn-primary' : ''}`}
              onClick={() => setSubTab('memory')}
            >
              <Brain size={14} /> 记忆 ({store.memories.length})
            </button>
            <button
              className={`btn btn-sm ${subTab === 'settings' ? 'btn-amber' : ''}`}
              onClick={() => setSubTab('settings')}
            >
              <Settings size={14} /> 设置
            </button>
          </div>
        </div>
      </div>

      {/* 子视图 1：聊天对话 */}
      {subTab === 'chat' && (
        <div className="card" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
          {!hasApiKey && (
            <div
              style={{
                padding: '12px 14px',
                borderRadius: 12,
                background: 'rgba(251, 191, 36, 0.12)',
                border: '1px solid rgba(251, 191, 36, 0.35)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                flexWrap: 'wrap',
              }}
            >
              <div style={{ fontSize: 12, color: '#fde68a', lineHeight: 1.5 }}>
                还没配置 DeepSeek API Key。前往 platform.deepseek.com 创建 Key 并填入设置，即可激活真人聊天、工具调用与全局记忆（国内直连，无需代理）！
              </div>
              <button className="btn btn-sm btn-amber" onClick={() => setSubTab('settings')}>
                去填 API Key
              </button>
            </div>
          )}

          {/* 快捷动作头 */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
            <button
              className="btn btn-sm"
              style={{ borderColor: 'rgba(52, 211, 153, 0.4)', color: '#34d399' }}
              disabled={sending}
              onClick={handleManualProactive}
            >
              <RefreshCw size={13} /> 让 {store.config.assistantName} 主动来找我聊
            </button>
            <button className="btn btn-sm" onClick={handleClearChat} title="清空聊天记录，但保留所有全局长期记忆">
              <Trash2 size={13} /> 新对话（保留记忆）
            </button>
          </div>

          {/* 聊天消息列表 */}
          <div className="ai-chat-list">
            {store.messages.map((m) => (
              <div key={m.id} className={`ai-msg-row ${m.role}`}>
                <div className={`ai-bubble ${m.role}`}>
                  {m.proactive && (
                    <div className="ai-proactive-tag">✨ {store.config.assistantName} 主动来找你</div>
                  )}
                  <div style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', lineHeight: 1.65 }}>
                    {m.text}
                  </div>
                  {m.actions && m.actions.length > 0 && (
                    <div className="ai-action-badges">
                      {m.actions.map((act, idx) => (
                        <span key={idx} className="ai-action-chip">
                          {act.icon} <b>{act.label}</b> · {act.detail}
                        </span>
                      ))}
                    </div>
                  )}
                  <div className="ai-msg-time">{formatClock(m.timestamp)}</div>
                </div>
              </div>
            ))}
            {sending && (
              <div className="ai-msg-row model">
                <div className="ai-bubble model" style={{ color: '#94a3b8' }}>
                  {store.config.assistantName} 正在打字...
                </div>
              </div>
            )}
            <div ref={chatEndRef} />
          </div>

          {chatErr && (
            <div
              style={{
                padding: '9px 12px',
                borderRadius: 10,
                background: 'rgba(251, 113, 133, 0.14)',
                border: '1px solid rgba(251, 113, 133, 0.35)',
                color: '#fda4af',
                fontSize: 12,
              }}
            >
              {chatErr}
            </div>
          )}

          {/* 快捷话题芯片 */}
          <div style={{ display: 'flex', gap: 6, overflowX: 'auto', paddingBottom: 2 }}>
            {QUICK_PROMPTS.map((q) => (
              <button
                key={q}
                type="button"
                className="btn btn-sm"
                style={{ fontSize: 11, padding: '5px 10px', opacity: 0.9 }}
                disabled={sending}
                onClick={() => handleSend(q)}
              >
                {q}
              </button>
            ))}
          </div>

          {/* 输入框 */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSend();
            }}
            style={{ display: 'flex', gap: 8 }}
          >
            <input
              className="input"
              value={input}
              disabled={sending}
              onChange={(e) => setInput(e.target.value)}
              placeholder={`跟 ${store.config.assistantName} 聊两句，或直接说“帮我打卡/记一笔/设提醒”...`}
            />
            <button className="btn btn-primary" type="submit" disabled={sending || !input.trim()}>
              <Send size={15} /> 发送
            </button>
          </form>
        </div>
      )}

      {/* 子视图 2：全局长期记忆库 */}
      {subTab === 'memory' && (
        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="card-head" style={{ marginBottom: 0 }}>
            <h2 className="card-title">
              <Brain size={19} color="#34d399" /> 全局长期记忆库
            </h2>
            <div style={{ display: 'flex', gap: 6 }}>
              <button className="btn btn-sm" onClick={handleExportMemories}>
                <Download size={13} /> 导出备份
              </button>
              <button className="btn btn-sm" onClick={() => setShowBackupBox((v) => !v)}>
                <Upload size={13} /> 导入恢复
              </button>
            </div>
          </div>

          <p style={{ margin: 0, fontSize: 12, color: '#94a3b8', lineHeight: 1.6 }}>
            这里的每一条记忆都会在每次对话时自动注入给 {store.config.assistantName}，跨天永久生效。平时聊天中透露的目标、作息和喜好会自动写入，你也可以随时手动增删。
          </p>

          {memNotice && (
            <div
              style={{
                padding: '9px 12px',
                borderRadius: 10,
                background: 'rgba(16, 185, 129, 0.14)',
                border: '1px solid rgba(16, 185, 129, 0.35)',
                color: '#d1fae5',
                fontSize: 12,
              }}
            >
              {memNotice}
            </div>
          )}

          {showBackupBox && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <textarea
                className="input"
                rows={5}
                value={backupText}
                onChange={(e) => setBackupText(e.target.value)}
                placeholder="粘贴之前导出的全局记忆 JSON..."
                style={{ fontFamily: 'ui-monospace, monospace', fontSize: 12 }}
              />
              <div style={{ display: 'flex', gap: 8 }}>
                <button className="btn btn-sm btn-primary" onClick={handleImportMemories}>
                  确认导入记忆
                </button>
                <button className="btn btn-sm" onClick={() => setShowBackupBox(false)}>
                  收起
                </button>
              </div>
            </div>
          )}

          {/* 手动添加一条记忆 */}
          <form onSubmit={handleAddMemory} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <select
                className="select"
                style={{ width: 130, flexShrink: 0 }}
                value={newMemCat}
                onChange={(e) => setNewMemCat(e.target.value as MemoryCategory)}
              >
                {(Object.keys(MEMORY_CATEGORY_LABELS) as MemoryCategory[]).map((k) => (
                  <option key={k} value={k}>
                    {MEMORY_CATEGORY_LABELS[k].icon} {MEMORY_CATEGORY_LABELS[k].label}
                  </option>
                ))}
              </select>
              <input
                className="input"
                style={{ flex: 1, minWidth: 180 }}
                value={newMemContent}
                onChange={(e) => setNewMemContent(e.target.value)}
                placeholder="手动写一条想让 TA 永远记住的事（如：我容易晚上熬夜刷视频，请狠狠催我睡）"
              />
              <button className="btn btn-primary" type="submit">
                <Plus size={15} /> 记住
              </button>
            </div>
          </form>

          {/* 分类筛选 */}
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button
              className={`btn btn-sm ${memCatFilter === 'all' ? 'btn-primary' : ''}`}
              onClick={() => setMemCatFilter('all')}
            >
              全部 ({store.memories.length})
            </button>
            {(Object.keys(MEMORY_CATEGORY_LABELS) as MemoryCategory[]).map((k) => (
              <button
                key={k}
                className={`btn btn-sm ${memCatFilter === k ? 'btn-primary' : ''}`}
                onClick={() => setMemCatFilter(k)}
              >
                {MEMORY_CATEGORY_LABELS[k].icon} {MEMORY_CATEGORY_LABELS[k].label}
              </button>
            ))}
          </div>

          {/* 记忆列表 */}
          {filteredMemories.length === 0 ? (
            <div
              style={{
                padding: 20,
                textAlign: 'center',
                borderRadius: 14,
                background: 'rgba(15, 23, 42, 0.7)',
                color: '#94a3b8',
                fontSize: 13,
              }}
            >
              还没有保存的记忆。你可以直接在上面手动添加，或者去聊天页告诉 {store.config.assistantName} 你的近况与目标！
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {filteredMemories.map((m) => {
                const catInfo = MEMORY_CATEGORY_LABELS[m.category] || MEMORY_CATEGORY_LABELS.other;
                return (
                  <div
                    key={m.id}
                    style={{
                      display: 'flex',
                      alignItems: 'flex-start',
                      justifyContent: 'space-between',
                      gap: 10,
                      padding: '11px 13px',
                      borderRadius: 13,
                      background: 'rgba(15, 23, 42, 0.8)',
                      border: '1px solid rgba(148, 163, 184, 0.16)',
                    }}
                  >
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <span className="pill" style={{ fontSize: 11 }}>
                          {catInfo.icon} {catInfo.label}
                        </span>
                        <span style={{ fontSize: 11, color: '#64748b' }}>
                          {m.source === 'auto' ? 'AI 自动记住' : '手动添加'} · {m.updatedAt.slice(0, 10)}
                        </span>
                      </div>
                      <div style={{ fontSize: 13, lineHeight: 1.55 }}>{m.content}</div>
                    </div>
                    <button className="btn btn-sm btn-danger" onClick={() => handleDeleteMemory(m.id)}>
                      <Trash2 size={13} />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* 子视图 3：人设、主动开聊与 DeepSeek API 设置 */}
      {subTab === 'settings' && (
        <form className="card" onSubmit={handleSaveSettings} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="card-head" style={{ marginBottom: 0 }}>
            <h2 className="card-title">
              <Settings size={19} color="#fbbf24" /> DeepSeek API 与私人助理人设
            </h2>
          </div>

          {cfgNotice && (
            <div
              style={{
                padding: '10px 12px',
                borderRadius: 10,
                background: cfgNotice.startsWith('❌')
                  ? 'rgba(251, 113, 133, 0.14)'
                  : 'rgba(16, 185, 129, 0.14)',
                border: cfgNotice.startsWith('❌')
                  ? '1px solid rgba(251, 113, 133, 0.35)'
                  : '1px solid rgba(16, 185, 129, 0.35)',
                color: cfgNotice.startsWith('❌') ? '#fda4af' : '#d1fae5',
                fontSize: 12,
                lineHeight: 1.5,
              }}
            >
              {cfgNotice}
            </div>
          )}

          {/* API 区域 */}
          <div
            style={{
              padding: 13,
              borderRadius: 14,
              background: 'rgba(15, 23, 42, 0.78)',
              border: '1px solid rgba(148, 163, 184, 0.16)',
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
            }}
          >
            <div style={{ fontWeight: 700, fontSize: 14, color: '#34d399' }}>1. DeepSeek / OpenAI 兼容 API 配置</div>
            <div style={{ fontSize: 12, color: '#94a3b8', lineHeight: 1.55 }}>
              打开 <code>platform.deepseek.com/api_keys</code> 获取 API Key（国内直连无需代理，按量付费超低成本；也兼容任意 OpenAI 格式中转或模型）。Key 仅保存在你的设备本地。
            </div>

            <label style={{ fontSize: 12, color: '#94a3b8' }}>
              DeepSeek API Key
              <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
                <input
                  className="input"
                  type={showKey ? 'text' : 'password'}
                  value={cfg.apiKey}
                  onChange={(e) => setCfg({ ...cfg, apiKey: e.target.value })}
                  placeholder="sk-..."
                />
                <button type="button" className="btn btn-sm" onClick={() => setShowKey((v) => !v)}>
                  {showKey ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </div>
            </label>

            <label style={{ fontSize: 12, color: '#94a3b8' }}>
              选择 DeepSeek 模型
              <select
                className="select"
                style={{ marginTop: 4 }}
                value={MODEL_PRESETS.some((p) => p.id === cfg.model) ? cfg.model : '__custom__'}
                onChange={(e) => {
                  if (e.target.value !== '__custom__') {
                    setCfg({ ...cfg, model: e.target.value });
                  }
                }}
              >
                {MODEL_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
                <option value="__custom__">自定义模型名称（在下方输入，兼容 OpenAI 格式）</option>
              </select>
            </label>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 8 }}>
              <label style={{ fontSize: 12, color: '#94a3b8' }}>
                模型 ID（可直接手改）
                <input
                  className="input"
                  style={{ marginTop: 4 }}
                  value={cfg.model}
                  onChange={(e) => setCfg({ ...cfg, model: e.target.value })}
                  placeholder="deepseek-chat"
                />
              </label>
              <label style={{ fontSize: 12, color: '#94a3b8' }}>
                API Base URL（默认 DeepSeek 官方，可改兼容接口）
                <input
                  className="input"
                  style={{ marginTop: 4 }}
                  value={cfg.baseUrl}
                  onChange={(e) => setCfg({ ...cfg, baseUrl: e.target.value })}
                  placeholder="https://api.deepseek.com/v1"
                />
              </label>
            </div>

            <div>
              <button
                type="button"
                className="btn btn-sm btn-amber"
                disabled={testingApi}
                onClick={handleTestApi}
              >
                <CheckCircle2 size={14} /> {testingApi ? '测试中...' : '测试 API 连通性'}
              </button>
            </div>
          </div>

          {/* 真人人设区域 */}
          <div
            style={{
              padding: 13,
              borderRadius: 14,
              background: 'rgba(15, 23, 42, 0.78)',
              border: '1px solid rgba(148, 163, 184, 0.16)',
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <span style={{ fontWeight: 700, fontSize: 14, color: '#fbbf24' }}>2. 私人助理人设（甜美小跟班 × 满级夸夸）</span>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setCfg({ ...cfg, persona: DEFAULT_PERSONA })}
              >
                恢复默认人设
              </button>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <label style={{ fontSize: 12, color: '#94a3b8' }}>
                助理名字
                <input
                  className="input"
                  style={{ marginTop: 4 }}
                  value={cfg.assistantName}
                  onChange={(e) => setCfg({ ...cfg, assistantName: e.target.value })}
                  placeholder="小进"
                />
              </label>
              <label style={{ fontSize: 12, color: '#94a3b8' }}>
                怎么称呼你（可选）
                <input
                  className="input"
                  style={{ marginTop: 4 }}
                  value={cfg.userCallName}
                  onChange={(e) => setCfg({ ...cfg, userCallName: e.target.value })}
                  placeholder="留空则默认叫“老大”"
                />
              </label>
            </div>

            <label style={{ fontSize: 12, color: '#94a3b8' }}>
              性格与说话风格设定
              <textarea
                className="input"
                rows={6}
                style={{ marginTop: 4, lineHeight: 1.55 }}
                value={cfg.persona}
                onChange={(e) => setCfg({ ...cfg, persona: e.target.value })}
              />
            </label>

            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
              <input
                type="checkbox"
                checked={cfg.autoExtractMemory}
                onChange={(e) => setCfg({ ...cfg, autoExtractMemory: e.target.checked })}
              />
              聊天时自动记住我的目标、偏好与生活细节（写入全局记忆）
            </label>
          </div>

          {/* 每日主动开聊定时计划 */}
          <div
            style={{
              padding: 13,
              borderRadius: 14,
              background: 'rgba(15, 23, 42, 0.78)',
              border: '1px solid rgba(148, 163, 184, 0.16)',
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
            }}
          >
            <div style={{ fontWeight: 700, fontSize: 14, color: '#38bdf8' }}>
              3. 每天主动找我聊（手机 + 小米手环准点触发）
            </div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
              <input
                type="checkbox"
                checked={cfg.proactiveEnabled}
                onChange={(e) => setCfg({ ...cfg, proactiveEnabled: e.target.checked })}
              />
              开启每日主动开聊（到点手环震动叫你，进聊天页 AI 会主动先开口）
            </label>

            {cfg.proactiveSlots.map((slot, index) => (
              <div
                key={slot.id}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                  padding: 10,
                  borderRadius: 11,
                  background: 'rgba(10, 16, 30, 0.8)',
                  border: '1px solid rgba(148, 163, 184, 0.14)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <input
                    type="checkbox"
                    checked={slot.enabled}
                    onChange={(e) => {
                      const nextSlots = cfg.proactiveSlots.map((s, i) =>
                        i === index ? { ...s, enabled: e.target.checked } : s
                      );
                      setCfg({ ...cfg, proactiveSlots: nextSlots });
                    }}
                  />
                  <input
                    className="input"
                    type="time"
                    style={{ width: 108, padding: '6px 8px', fontSize: 12 }}
                    value={slot.timeHhmm}
                    onChange={(e) => {
                      const nextSlots = cfg.proactiveSlots.map((s, i) =>
                        i === index ? { ...s, timeHhmm: e.target.value } : s
                      );
                      setCfg({ ...cfg, proactiveSlots: nextSlots });
                    }}
                  />
                  <input
                    className="input"
                    style={{ padding: '6px 10px', fontSize: 12 }}
                    value={slot.title}
                    onChange={(e) => {
                      const nextSlots = cfg.proactiveSlots.map((s, i) =>
                        i === index ? { ...s, title: e.target.value } : s
                      );
                      setCfg({ ...cfg, proactiveSlots: nextSlots });
                    }}
                  />
                </div>
                <input
                  className="input"
                  style={{ padding: '6px 10px', fontSize: 12, color: '#cbd5e1' }}
                  value={slot.body}
                  onChange={(e) => {
                    const nextSlots = cfg.proactiveSlots.map((s, i) =>
                      i === index ? { ...s, body: e.target.value } : s
                    );
                    setCfg({ ...cfg, proactiveSlots: nextSlots });
                  }}
                />
              </div>
            ))}
          </div>

          <button className="btn btn-primary" type="submit">
            保存助理设置并同步手环闹钟
          </button>
        </form>
      )}
    </div>
  );
};

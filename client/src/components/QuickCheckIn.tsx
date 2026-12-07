import React, { useState } from 'react';
import { Zap, Sparkles, Plus, Check, Trash2, Keyboard } from 'lucide-react';
import type { AppState, FeedbackPayload, Habit } from '../types';
import { api } from '../api';

interface Props {
  habits: Habit[];
  onStateChange: (state: AppState, feedback?: FeedbackPayload) => void;
}

const MICRO_PRESETS = [
  { icon: '🛡️', title: '忍住没刷无效短视频', xp: 15, coins: 8 },
  { icon: '💧', title: '主动喝了一杯温水', xp: 10, coins: 5 },
  { icon: '🧹', title: '顺手整理了桌面/环境', xp: 15, coins: 8 },
  { icon: '📖', title: '多看了 5 页好书', xp: 20, coins: 10 },
  { icon: '🧘', title: '深呼吸调整回专注状态', xp: 15, coins: 8 },
];

export const QuickCheckIn: React.FC<Props> = ({ habits, onStateChange }) => {
  const [microText, setMicroText] = useState('');
  const [showAdd, setShowAdd] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newIcon, setNewIcon] = useState('⚡');
  const [newCategory, setNewCategory] = useState('成长');
  const [newXp, setNewXp] = useState(25);
  const [newCoin, setNewCoin] = useState(12);
  const [newHotkey, setNewHotkey] = useState('');
  const [allowMultiple, setAllowMultiple] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);

  async function handleCheckIn(habit: Habit) {
    if (busyId === habit.id) return;
    setBusyId(habit.id);
    try {
      const res = await api.checkInHabit(habit.id);
      onStateChange(res.state, res.feedback);
    } finally {
      setBusyId(null);
    }
  }

  async function handleMicroWin(title: string, icon = '🌟', xp = 18, coins = 9) {
    if (!title.trim()) return;
    const res = await api.recordMicroWin({ title: title.trim(), icon, xp, coins });
    setMicroText('');
    onStateChange(res.state, res.feedback);
  }

  async function handleCreateHabit(e: React.FormEvent) {
    e.preventDefault();
    if (!newTitle.trim()) return;
    const { state } = await api.createHabit({
      title: newTitle.trim(),
      icon: newIcon.trim() || '⚡',
      category: newCategory.trim() || '成长',
      xpReward: Number(newXp) || 20,
      coinReward: Number(newCoin) || 10,
      hotkey: newHotkey.trim(),
      allowMultiple,
    });
    setNewTitle('');
    setNewHotkey('');
    setShowAdd(false);
    onStateChange(state);
  }

  async function handleDeleteHabit(e: React.MouseEvent, id: number) {
    e.stopPropagation();
    const { state } = await api.deleteHabit(id);
    onStateChange(state);
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      {/* 极速一键打卡面板 */}
      <div className="card">
        <div className="card-head">
          <div>
            <h2 className="card-title">
              <Zap size={19} color="#fbbf24" /> 极速一键打卡
            </h2>
            <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 4, display: 'flex', alignItems: 'center', gap: 6 }}>
              <Keyboard size={13} /> 点击卡片或按键盘数字键 1-9，一秒完成打卡并立刻获得正向奖励
            </div>
          </div>
          <button className="btn btn-sm btn-primary" onClick={() => setShowAdd((v) => !v)}>
            <Plus size={14} /> {showAdd ? '收起' : '新增打卡项'}
          </button>
        </div>

        {showAdd && (
          <form onSubmit={handleCreateHabit} className="inline-form-habit">
            <input className="input" value={newIcon} onChange={(e) => setNewIcon(e.target.value)} title="图标" />
            <input
              className="input"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="输入习惯名称，如：背 20 个单词"
            />
            <input
              className="input full-span-mobile"
              type="number"
              min={5}
              value={newXp}
              onChange={(e) => setNewXp(Number(e.target.value))}
              title="经验值 XP"
              placeholder="XP"
            />
            <input
              className="input full-span-mobile"
              type="number"
              min={2}
              value={newCoin}
              onChange={(e) => setNewCoin(Number(e.target.value))}
              title="金币"
              placeholder="金币"
            />
            <input
              className="input full-span-mobile"
              maxLength={1}
              value={newHotkey}
              onChange={(e) => setNewHotkey(e.target.value)}
              placeholder="快捷键"
              title="数字快捷键 1-9"
            />
            <button className="btn btn-primary btn-sm full-span-mobile" type="submit">
              保存
            </button>
            <label
              className="full-span-mobile"
              style={{
                gridColumn: '1 / -1',
                fontSize: 12,
                color: '#94a3b8',
                display: 'flex',
                alignItems: 'center',
                gap: 6,
              }}
            >
              <input
                type="checkbox"
                checked={allowMultiple}
                onChange={(e) => setAllowMultiple(e.target.checked)}
              />
              允许一天内多次一键打卡（适合学习/抵制诱惑等可累积行动）
            </label>
          </form>
        )}

        <div className="habit-grid">
          {habits.map((h) => {
            const doneLocked = h.completedToday && !h.allow_multiple_per_day;
            return (
              <div
                key={h.id}
                role="button"
                tabIndex={0}
                className={`habit-tile ${h.completedToday ? 'done' : ''}`}
                onClick={() => handleCheckIn(h)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    handleCheckIn(h);
                  }
                }}
              >
                <div className="habit-top">
                  <span className="habit-icon">{h.icon}</span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    {h.hotkey && <span className="hotkey-badge">键 {h.hotkey}</span>}
                    {h.completedToday && (
                      <span className="pill" style={{ padding: '2px 8px' }}>
                        <Check size={12} /> {h.todayCount > 1 ? `×${h.todayCount}` : '已打卡'}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={(e) => handleDeleteHabit(e, h.id)}
                      style={{
                        background: 'transparent',
                        border: 'none',
                        color: '#64748b',
                        cursor: 'pointer',
                        padding: 2,
                      }}
                      title="删除此打卡项"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
                <div className="habit-title">{h.title}</div>
                <div className="habit-meta">
                  <span>
                    +{h.xp_reward} XP · +{h.coin_reward} 金币
                  </span>
                  <span style={{ color: doneLocked ? '#34d399' : '#fbbf24', fontWeight: 600 }}>
                    {doneLocked ? '今日已完成' : h.allow_multiple_per_day ? '可再记一次 →' : '一键打卡 →'}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* 只要做一件正确的事，就能立刻收获正向反馈 */}
      <div className="card">
        <div className="card-head">
          <h2 className="card-title">
            <Sparkles size={19} color="#34d399" /> 刚做了一件正确的事？立即领取正反馈！
          </h2>
          <span className="pill">即时多巴胺奖励</span>
        </div>

        <form
          className="micro-win-form"
          onSubmit={(e) => {
            e.preventDefault();
            handleMicroWin(microText);
          }}
        >
          <input
            className="input"
            value={microText}
            onChange={(e) => setMicroText(e.target.value)}
            placeholder="写下你刚做对的任何一件小事（例如：立刻回复了重要邮件 / 拒绝了垃圾食品）..."
          />
          <button className="btn btn-primary" type="submit" style={{ flexShrink: 0 }}>
            记录并领奖
          </button>
        </form>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {MICRO_PRESETS.map((p) => (
            <button
              key={p.title}
              type="button"
              className="btn btn-sm"
              onClick={() => handleMicroWin(p.title, p.icon, p.xp, p.coins)}
            >
              {p.icon} {p.title} <span style={{ color: '#34d399' }}>+{p.xp}XP</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};

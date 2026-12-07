import React, { useState } from 'react';
import { Gift, Plus, Trash2, Coins } from 'lucide-react';
import type { AppState, FeedbackPayload, RewardItem } from '../types';
import { api } from '../api';

interface Props {
  coins: number;
  rewards: RewardItem[];
  onStateChange: (state: AppState, feedback?: FeedbackPayload) => void;
}

export const RewardShop: React.FC<Props> = ({ coins, rewards, onStateChange }) => {
  const [title, setTitle] = useState('');
  const [icon, setIcon] = useState('🎁');
  const [cost, setCost] = useState(80);
  const [description, setDescription] = useState('');
  const [error, setError] = useState('');

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    setError('');
    try {
      const { state } = await api.createReward({
        title: title.trim(),
        icon: icon.trim() || '🎁',
        costCoins: Number(cost) || 60,
        description: description.trim(),
      });
      setTitle('');
      setDescription('');
      onStateChange(state);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleRedeem(reward: RewardItem) {
    setError('');
    try {
      const res = await api.redeemReward(reward.id);
      onStateChange(res.state, res.feedback);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleDelete(id: number) {
    const { state } = await api.deleteReward(id);
    onStateChange(state);
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div className="card">
        <div className="card-head">
          <h2 className="card-title">
            <Gift size={19} color="#fbbf24" /> 正向奖励商店
          </h2>
          <span className="pill amber">
            <Coins size={13} /> 当前可用：{coins} 金币
          </span>
        </div>
        <p style={{ marginTop: 0, color: '#94a3b8', fontSize: 13 }}>
          把自律和快乐打通：只要做正确的事就赚金币，用金币光明正大兑换你喜欢的娱乐与奖励！
        </p>

        {error && (
          <div style={{ marginBottom: 12, color: '#fda4af', fontSize: 13 }}>{error}</div>
        )}

        <div className="habit-grid">
          {rewards.map((r) => {
            const affordable = coins >= r.cost_coins;
            return (
              <div key={r.id} className="habit-tile" style={{ cursor: 'default' }}>
                <div className="habit-top">
                  <span className="habit-icon">{r.icon}</span>
                  <button
                    className="btn btn-sm"
                    style={{ padding: '4px 7px' }}
                    onClick={() => handleDelete(r.id)}
                    title="删除奖励"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
                <div className="habit-title">{r.title}</div>
                <div style={{ fontSize: 12, color: '#94a3b8', minHeight: 32 }}>
                  {r.description || '给自己一个值得期待的正向奖励'}
                </div>
                <div className="habit-meta">
                  <span className="pill amber">{r.cost_coins} 金币</span>
                  <span>已兑换 {r.redeem_count} 次</span>
                </div>
                <button
                  className={`btn btn-sm ${affordable ? 'btn-amber' : ''}`}
                  disabled={!affordable}
                  onClick={() => handleRedeem(r)}
                >
                  {affordable ? '立即兑换奖励' : `还差 ${r.cost_coins - coins} 金币`}
                </button>
              </div>
            );
          })}
        </div>
      </div>

      <form className="card" onSubmit={handleAdd}>
        <h3 className="card-title" style={{ marginBottom: 14 }}>
          <Plus size={18} color="#34d399" /> 自定义新奖励
        </h3>
        <div className="inline-form-reward">
          <input
            className="input"
            value={icon}
            onChange={(e) => setIcon(e.target.value)}
            placeholder="图标"
            title="Emoji 图标"
          />
          <input
            className="input"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="例如：周末看一场电影 / 买一本新书"
          />
          <input
            className="input full-span-mobile"
            type="number"
            min={5}
            value={cost}
            onChange={(e) => setCost(Number(e.target.value))}
            placeholder="所需金币"
          />
          <input
            className="input full-span-mobile"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="一句话描述（可选）"
          />
          <button className="btn btn-primary full-span-mobile" type="submit">
            添加
          </button>
        </div>
      </form>
    </div>
  );
};

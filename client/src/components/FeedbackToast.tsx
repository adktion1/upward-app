import React from 'react';
import { X, Trophy, Sparkles } from 'lucide-react';
import type { FeedbackPayload } from '../types';

interface Props {
  feedback: FeedbackPayload | null;
  onClose: () => void;
}

export const FeedbackToast: React.FC<Props> = ({ feedback, onClose }) => {
  if (!feedback) return null;

  return (
    <div className="feedback-toast" role="status" aria-live="polite">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
        <div>
          <div style={{ fontSize: 16, fontWeight: 800, color: '#ecfdf5' }}>{feedback.title}</div>
          <p style={{ margin: '6px 0 10px', fontSize: 13, lineHeight: 1.5, color: '#cbd5e1' }}>
            {feedback.message}
          </p>
        </div>
        <button
          onClick={onClose}
          style={{
            background: 'transparent',
            border: 'none',
            color: '#94a3b8',
            cursor: 'pointer',
            padding: 2,
          }}
          aria-label="关闭提示"
        >
          <X size={18} />
        </button>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        {feedback.xpDelta > 0 && <span className="pill">+{feedback.xpDelta} XP</span>}
        {feedback.coinDelta > 0 && <span className="pill amber">+{feedback.coinDelta} 金币</span>}
        {feedback.coinDelta < 0 && <span className="pill sky">{feedback.coinDelta} 金币</span>}
        {feedback.multiplier && feedback.multiplier > 1 && (
          <span className="pill sky">连击加成 ×{feedback.multiplier.toFixed(1)}</span>
        )}
      </div>

      {feedback.leveledUp && (
        <div
          style={{
            marginTop: 12,
            padding: '10px 12px',
            borderRadius: 12,
            background: 'rgba(251, 191, 36, 0.16)',
            border: '1px solid rgba(251, 191, 36, 0.45)',
            color: '#fef08a',
            fontSize: 13,
            fontWeight: 700,
            display: 'flex',
            alignItems: 'center',
            gap: 8,
          }}
        >
          <Sparkles size={16} /> 升级啦！晋升 Lv.{feedback.newLevel} · {feedback.newTitle}
        </div>
      )}

      {feedback.newAchievements && feedback.newAchievements.length > 0 && (
        <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
          {feedback.newAchievements.map((ach) => (
            <div
              key={ach.id}
              style={{
                padding: '8px 10px',
                borderRadius: 10,
                background: 'rgba(56, 189, 248, 0.15)',
                border: '1px solid rgba(56, 189, 248, 0.35)',
                fontSize: 12,
                color: '#e0f2fe',
                display: 'flex',
                alignItems: 'center',
                gap: 6,
              }}
            >
              <Trophy size={14} color="#38bdf8" />
              <span>
                解锁成就 {ach.icon} <b>{ach.name}</b>（奖励 +{ach.rewardCoins} 金币）
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

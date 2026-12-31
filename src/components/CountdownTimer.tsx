import React, { useEffect, useState } from 'react';
import { Clock } from 'lucide-react';

function getRemainingParts() {
  const now = new Date();
  const endOfDay = new Date(now);
  endOfDay.setHours(23, 59, 59, 999);
  const diff = Math.max(0, Math.floor((endOfDay.getTime() - now.getTime()) / 1000));
  const h = String(Math.floor(diff / 3600)).padStart(2, '0');
  const m = String(Math.floor((diff % 3600) / 60)).padStart(2, '0');
  const s = String(diff % 60).padStart(2, '0');
  return { h, m, s };
}

export const CountdownTimer: React.FC<{ variant: 'banner' | 'pdp' }> = ({ variant }) => {
  const [parts, setParts] = useState(getRemainingParts);

  useEffect(() => {
    const id = setInterval(() => {
      setParts(getRemainingParts());
    }, 1000);
    return () => clearInterval(id);
  }, []);

  if (variant === 'banner') {
    return (
      <div className="kz-offer-clock" role="region" aria-label="Today's offer timer">
        <div className="page-width kz-offer-top">
          <span className="kz-offer-top__label">
            <Clock size={14} aria-hidden="true" />
            Today&apos;s offer — Buy 3 Get 1 Free ends in
          </span>
          <span className="kz-offer-timer" role="timer">
            <b>{parts.h}</b>:<b>{parts.m}</b>:<b>{parts.s}</b>
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className="kz-countdown" role="timer" aria-label="Sale ending soon">
      <span className="kz-countdown-label">Offer ends in</span>
      <span className="kz-countdown-time">
        <b>{parts.h}</b>
        <i>h</i>
        <b>{parts.m}</b>
        <i>m</i>
        <b>{parts.s}</b>
        <i>s</i>
      </span>
    </div>
  );
};

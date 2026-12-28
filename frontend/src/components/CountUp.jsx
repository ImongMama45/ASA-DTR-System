import { useEffect, useRef, useState } from 'react';
import { motionOff } from '../hooks/useExitGhost';

const plain = v => v.toLocaleString();

/** A number that rolls to its new value. Jumps straight there when motion is off. */
export default function CountUp({ value, format = plain, ms = 650 }) {
  const target = Number(value) || 0;
  const now = useRef(motionOff() ? target : 0);
  const [shown, setShown] = useState(now.current);

  useEffect(() => {
    const set = v => { now.current = v; setShown(v); };
    const from = now.current;
    if (from === target) return;
    if (motionOff() || document.hidden) { set(target); return; }
    let frame;
    let start;
    const step = t => {
      start ??= t;
      const p = Math.min(1, (t - start) / ms);
      const v = from + (target - from) * (1 - (1 - p) ** 3);
      set(p === 1 ? target : Number.isInteger(target) ? Math.round(v) : v);
      if (p < 1) frame = window.requestAnimationFrame(step);
    };
    frame = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(frame);
  }, [target, ms]);

  return format(shown);
}

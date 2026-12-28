import { useLayoutEffect, useRef } from 'react';

export const motionOff = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Lets a dialog or message fade out. React removes it at once, so a lifeless
 * copy is left on screen for a moment; it cannot be clicked, focused or read out.
 */
export function useExitGhost() {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const node = ref.current;
    const born = Date.now();
    return () => {
      // The age check skips React's development-only double mount.
      if (!node || motionOff() || document.hidden || Date.now() - born < 100) return;
      const ghost = node.cloneNode(true);
      [ghost, ...ghost.querySelectorAll('*')].forEach(el => {
        ['id', 'role', 'name', 'data-pg-dialog', 'aria-modal', 'tabindex'].forEach(a => el.removeAttribute(a));
      });
      const holder = document.createElement('div');
      holder.className = `ghost-out no-print${node.closest('.pg') ? ' pg' : ''}`;
      holder.setAttribute('aria-hidden', 'true');
      holder.inert = true;
      holder.appendChild(ghost);
      document.body.appendChild(holder);
      window.setTimeout(() => holder.remove(), 170);
    };
  }, []);
  return ref;
}

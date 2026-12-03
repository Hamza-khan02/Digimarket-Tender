/** Client-side idle timeout: warns before the server-side idle limit, then signs out. */
import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../app/providers/AuthProvider.jsx';
import { Button, Modal } from '../shared/ui/index.js';

const IDLE_MINUTES = Number(import.meta.env.VITE_SESSION_IDLE_MINUTES ?? 30);
const WARNING_SECONDS = 60;

export function IdleGuard() {
  const { logout } = useAuth();
  const [warning, setWarning] = useState(false);
  const [seconds, setSeconds] = useState(WARNING_SECONDS);
  const lastActivity = useRef(Date.now());

  useEffect(() => {
    const mark = () => { if (!warning) lastActivity.current = Date.now(); };
    const events = ['pointerdown', 'keydown', 'scroll', 'touchstart', 'wheel'];
    events.forEach((e) => window.addEventListener(e, mark, { passive: true }));
    const id = setInterval(() => {
      const idle = (Date.now() - lastActivity.current) / 1000;
      const limit = IDLE_MINUTES * 60;
      if (idle >= limit) logout('You were signed out after a period of inactivity.');
      else if (idle >= limit - WARNING_SECONDS) { setWarning(true); setSeconds(Math.max(0, Math.round(limit - idle))); }
    }, 1000);
    return () => { events.forEach((e) => window.removeEventListener(e, mark)); clearInterval(id); };
  }, [warning, logout]);

  const stay = () => { lastActivity.current = Date.now(); setWarning(false); };
  return (
    <Modal open={warning} onClose={stay} title="Are you still there?" size="sm"
      footer={<><Button variant="secondary" onClick={() => logout()}>Sign out</Button><Button onClick={stay}>Stay signed in</Button></>}>
      <p className="text-sm text-fg-2">For your security you will be signed out in <span className="font-semibold text-fg tabular">{seconds}</span> seconds.</p>
    </Modal>
  );
}

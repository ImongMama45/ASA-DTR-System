import React, { useState, useEffect } from 'react';
import { GraduationCap, Eye, EyeOff, AlertTriangle, XCircle, Loader2 } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import './Login.css';

const API_BASE = (import.meta.env.VITE_API_URL || '/api').replace(/\/$/, '');
const TZ = 'Asia/Manila';

// The four time columns of CS Form 48, in order of the day.
const DTR_COLUMNS = ['AM In', 'AM Out', 'PM In', 'PM Out'];

/** Which DTR column someone would be filling in at this hour (PHT). */
function currentColumn(hour) {
  if (hour < 11) return 0;
  if (hour < 13) return 1;
  if (hour < 15) return 2;
  return 3;
}

function usePhilippineClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit', hour12: true, hourCycle: 'h12' })
      .formatToParts(now).map(p => [p.type, p.value])
  );
  const hour24 = Number(new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', hourCycle: 'h23' }).format(now));
  const date = new Intl.DateTimeFormat('en-PH', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(now);
  return { time: `${parts.hour}:${parts.minute}`, ampm: parts.dayPeriod, date, hour24 };
}

export default function Login() {
  const { login } = useAuth();
  const clock = usePhilippineClock();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [warning, setWarning] = useState('');
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  // null = checking, true = reachable, false = unreachable
  const [backendStatus, setBackendStatus] = useState(null);

  useEffect(() => {
    let cancelled = false;
    // Liveness ping on the backend root (no auth needed). Only gateway errors
    // or a network failure mean the server is down.
    const PING_URL = API_BASE.replace(/\/api$/, '/');
    async function checkBackend() {
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 4000);
        const res = await fetch(PING_URL, { signal: controller.signal, cache: 'no-store' });
        clearTimeout(timeout);
        if (!cancelled) setBackendStatus(![502, 503, 504].includes(res.status));
      } catch {
        if (!cancelled) setBackendStatus(false);
      }
    }
    checkBackend();
    const interval = setInterval(checkBackend, 10000);
    return () => { cancelled = true; clearInterval(interval); };
  }, []);

  useEffect(() => {
    const reason = sessionStorage.getItem('logout_reason');
    if (reason) { setWarning(reason); sessionStorage.removeItem('logout_reason'); }
  }, []);

  async function handleSubmit(e) {
    e.preventDefault();
    setError(''); setWarning('');
    if (!username.trim() || !password) {
      setError('Enter your username and password.');
      return;
    }
    setLoading(true);
    try { await login(username.trim(), password); }
    catch (err) { setError(err.message); }
    finally { setLoading(false); }
  }

  const nowCol = currentColumn(clock.hour24);

  return (
    <div className="signin">
      <section className="signin-time" aria-label="Current Philippine time">
        <div className="signin-brand">
          <div className="signin-mark"><GraduationCap size={22} color="#fff" aria-hidden="true" /></div>
          <div>
            <div className="signin-brand-name">ASA DTR System</div>
            <div className="signin-brand-org">Alliance of Student Assistants</div>
          </div>
        </div>

        <div className="signin-clock">
          <div className="signin-clock-time" aria-live="off">
            {clock.time}<span className="signin-clock-ampm">{clock.ampm}</span>
          </div>
          <div className="signin-clock-date">{clock.date}</div>
          <div className="signin-clock-zone">Philippine Standard Time</div>

          <div className="signin-dtr" role="list" aria-label="Daily time record columns">
            {DTR_COLUMNS.map((c, i) => (
              <div key={c} role="listitem" className={`signin-dtr-col${i === nowCol ? ' is-now' : ''}`}
                aria-current={i === nowCol ? 'time' : undefined}>
                {c}
              </div>
            ))}
          </div>
          <div className="signin-dtr-caption">
            Highlighted: the column you would fill in on your DTR right now.
          </div>
        </div>
      </section>

      <main className="signin-main">
        <div className="signin-form-wrap">
          <h1 className="signin-title">Sign in</h1>
          <p className="signin-lede">Use the account your ASA officer set up for you.</p>

          <div aria-live="polite">
            {backendStatus === false && (
              <div className="signin-alert is-warning">
                <AlertTriangle size={16} aria-hidden="true" />
                <span>Can't reach the server. Check your internet connection, then try again.</span>
              </div>
            )}
            {warning && (
              <div className="signin-alert is-warning">
                <AlertTriangle size={16} aria-hidden="true" />
                <span>{warning}</span>
              </div>
            )}
            {error && (
              <div className="signin-alert is-error" role="alert">
                <XCircle size={16} aria-hidden="true" />
                <span>{error}</span>
              </div>
            )}
          </div>

          <form onSubmit={handleSubmit} noValidate>
            <div className="signin-field">
              <label className="signin-label" htmlFor="login-username">Username</label>
              <input
                id="login-username"
                type="text"
                value={username}
                onChange={e => setUsername(e.target.value)}
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                autoFocus
                disabled={loading}
                className="signin-input"
              />
            </div>

            <div className="signin-field">
              <label className="signin-label" htmlFor="login-password">Password</label>
              <div className="signin-input-row">
                <input
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  autoComplete="current-password"
                  disabled={loading}
                  className="signin-input has-toggle"
                />
                <button
                  type="button"
                  className="signin-toggle"
                  onClick={() => setShowPassword(v => !v)}
                  aria-pressed={showPassword}
                  aria-controls="login-password"
                >
                  {showPassword ? <EyeOff size={15} aria-hidden="true" /> : <Eye size={15} aria-hidden="true" />}
                  {showPassword ? 'Hide' : 'Show'}
                </button>
              </div>
            </div>

            <button id="login-submit-btn" type="submit" disabled={loading} className="signin-submit">
              {loading ? <><Loader2 size={18} className="signin-spin" aria-hidden="true" /> Signing in…</> : 'Sign in'}
            </button>
          </form>

          <p className="signin-help">
            No account yet? Ask an ASA officer to make one.
          </p>
        </div>
      </main>
    </div>
  );
}

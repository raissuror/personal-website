import { useEffect, useRef } from 'react';
import { TURNSTILE_SITE_KEY } from './api';

interface TurnstileApi {
  render: (el: HTMLElement, opts: Record<string, unknown>) => string;
  reset: (id: string) => void;
  remove: (id: string) => void;
}
declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
let loading: Promise<TurnstileApi> | null = null;

function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  loading ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = SCRIPT_URL;
    script.async = true;
    script.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error('Turnstile failed to load')));
    script.onerror = () => {
      loading = null;
      reject(new Error('Turnstile failed to load'));
    };
    document.head.appendChild(script);
  });
  return loading;
}

interface TurnstileProps {
  onToken: (token: string | null) => void;
  /** Change to get a fresh challenge (tokens are single use). */
  resetKey: number;
}

/** The "are you human" check. Only loaded when the write form opens. */
export function Turnstile({ onToken, resetKey }: TurnstileProps) {
  const box = useRef<HTMLDivElement>(null);
  const onTokenRef = useRef(onToken);
  onTokenRef.current = onToken;

  useEffect(() => {
    let widget: string | null = null;
    let cancelled = false;
    onTokenRef.current(null);
    loadTurnstile()
      .then((ts) => {
        if (cancelled || !box.current) return;
        widget = ts.render(box.current, {
          sitekey: TURNSTILE_SITE_KEY,
          action: 'guestbook',
          theme: 'light',
          callback: (token: string) => onTokenRef.current(token),
          'expired-callback': () => onTokenRef.current(null),
          'error-callback': () => onTokenRef.current(null),
        });
      })
      .catch(() => onTokenRef.current(null));
    return () => {
      cancelled = true;
      if (widget && window.turnstile) window.turnstile.remove(widget);
    };
  }, [resetKey]);

  return <div ref={box} className="guestbook-captcha" />;
}

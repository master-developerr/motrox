import { useEffect, useState } from 'react';

// A browser tab that stays open keeps running the admin code it loaded, even after a newer version has been put online.
// That is how an old button can keep doing what it did before an update. This watches for it and tells the person to reload.

const BUNDLE = /\/assets\/index-[\w-]+\.js/;

/** The address of the main script in a page's HTML, or null (for example the development server, which has no numbered file). */
export function bundleOf(html: string): string | null {
  const m = BUNDLE.exec(html);
  return m ? m[0] : null;
}

/** True when the page online now uses a different main script from the one this tab is running. Never true when either is unknown. */
export function isNewer(running: string | null, online: string | null): boolean {
  return Boolean(running && online && running !== online);
}

function runningBundle(): string | null {
  const el = document.querySelector('script[type="module"][src*="/assets/index-"]');
  return el ? bundleOf(el.getAttribute('src') ?? '') : null;
}

/** True once a newer admin version is online. Checks when the tab comes back into view, and every 10 minutes. */
export function useNewVersion(): boolean {
  const [newer, setNewer] = useState(false);
  useEffect(() => {
    const running = runningBundle();
    if (!running) return; // development server
    let stop = false;
    async function check() {
      try {
        const res = await fetch('/', { cache: 'no-store', credentials: 'omit' });
        if (!res.ok || stop) return;
        if (isNewer(running, bundleOf(await res.text()))) setNewer(true);
      } catch {
        /* offline: try again later */
      }
    }
    const onVisible = () => { if (document.visibilityState === 'visible') void check(); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    const timer = window.setInterval(onVisible, 10 * 60 * 1000);
    void check();
    return () => {
      stop = true;
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
      window.clearInterval(timer);
    };
  }, []);
  return newer;
}

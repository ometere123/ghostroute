/// <reference types="vite-plugin-pwa/react" />
// Service worker update banner (task 30, Requirement 8.5), connected to vite-plugin-pwa.
//
// vite.config.ts uses registerType 'prompt', so a new service worker waits until the traveler agrees.
// `useRegisterSW` registers the worker and reports `needRefresh` when a new one is waiting. The page is
// never reloaded automatically, so a journey in progress is never interrupted. Press Reload to switch
// to the new version (sends SKIP_WAITING to the worker in src/service-worker/sw.ts), or Not now to keep going (the banner returns on the next visit).
import { useRegisterSW } from 'virtual:pwa-register/react';
import { VersionUpdateBannerView } from './VersionUpdateBannerView';

export function VersionUpdateBanner() {
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW();
  if (!needRefresh) return null;
  return (
    <VersionUpdateBannerView
      onReload={() => void updateServiceWorker(true)}
      onDismiss={() => setNeedRefresh(false)}
    />
  );
}

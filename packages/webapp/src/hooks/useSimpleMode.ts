import { useCallback, useEffect, useState } from 'react';

const STORAGE_KEY = 'bigcapital.simple_mode';
const SIMPLE_MODE_EVENT = 'bigcapital:simple-mode-change';

function readSimpleMode(): boolean {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === null) return true;
    return raw === 'true';
  } catch {
    return true;
  }
}

export function setSimpleModePreference(enabled: boolean): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, String(enabled));
  } catch {
    // Ignore storage errors in restricted environments.
  }
  window.dispatchEvent(
    new CustomEvent<boolean>(SIMPLE_MODE_EVENT, { detail: enabled }),
  );
}

/**
 * Tracks whether the user is in Simple Mode (tailored plain-English view)
 * or Full Menu mode (complete accounting interface). Defaults to true.
 */
export function useSimpleMode() {
  const [simpleMode, setSimpleModeState] = useState<boolean>(readSimpleMode);

  useEffect(() => {
    const handleCustomEvent = (event: Event) => {
      const customEvent = event as CustomEvent<boolean>;
      if (typeof customEvent.detail === 'boolean') {
        setSimpleModeState(customEvent.detail);
      } else {
        setSimpleModeState(readSimpleMode());
      }
    };
    const handleStorage = (event: StorageEvent) => {
      if (event.key === STORAGE_KEY) {
        setSimpleModeState(readSimpleMode());
      }
    };

    window.addEventListener(SIMPLE_MODE_EVENT, handleCustomEvent);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener(SIMPLE_MODE_EVENT, handleCustomEvent);
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  const setSimpleMode = useCallback((enabled: boolean) => {
    setSimpleModePreference(enabled);
  }, []);

  const toggleSimpleMode = useCallback(() => {
    setSimpleModePreference(!readSimpleMode());
  }, []);

  return {
    simpleMode,
    setSimpleMode,
    toggleSimpleMode,
  };
}

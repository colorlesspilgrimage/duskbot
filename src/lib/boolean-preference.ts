export function createBooleanPreference(key: string) {
  let sessionChoice: boolean | undefined;
  const listeners = new Set<() => void>();

  function storage(): Storage | undefined {
    try {
      return globalThis.localStorage;
    } catch {
      return undefined;
    }
  }

  function read(): boolean {
    if (sessionChoice !== undefined) return sessionChoice;
    try {
      return storage()?.getItem(key) !== "0";
    } catch {
      return true;
    }
  }

  function notify() {
    for (const listener of listeners) listener();
  }

  function onStorage(event: StorageEvent) {
    if (event.key !== key && event.key !== null) return;
    if (event.storageArea && event.storageArea !== storage()) return;
    sessionChoice = undefined;
    notify();
  }

  function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    if (listeners.size === 1 && typeof window !== "undefined") {
      window.addEventListener("storage", onStorage);
    }
    return () => {
      listeners.delete(listener);
      if (listeners.size === 0 && typeof window !== "undefined") {
        window.removeEventListener("storage", onStorage);
      }
    };
  }

  function set(enabled: boolean): void {
    sessionChoice = enabled;
    try {
      storage()?.setItem(key, enabled ? "1" : "0");
    } catch {
    }
    notify();
  }

  return { read, subscribe, set };
}

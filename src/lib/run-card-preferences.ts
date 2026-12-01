import { useSyncExternalStore } from "react";

import { createBooleanPreference } from "./boolean-preference";

export const RUN_CARD_KEY = "dusk-show-run-card";

const { read, subscribe, set } = createBooleanPreference(RUN_CARD_KEY);

export const setShowRunCard = set;

export function useShowRunCard(): boolean {
  return useSyncExternalStore(subscribe, read, () => true);
}

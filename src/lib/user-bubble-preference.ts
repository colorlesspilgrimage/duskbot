import { useSyncExternalStore } from "react";

import { createBooleanPreference } from "./boolean-preference";

export const USER_BUBBLE_COLOR_KEY = "dusk-color-user-bubbles";

const { read, subscribe, set } = createBooleanPreference(USER_BUBBLE_COLOR_KEY);

export const readColorUserBubbles = read;
export const setColorUserBubbles = set;

export function useColorUserBubbles(): boolean {
  return useSyncExternalStore(subscribe, read, readColorUserBubbles);
}

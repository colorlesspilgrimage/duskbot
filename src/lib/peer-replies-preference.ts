import { useSyncExternalStore } from "react";

import { createBooleanPreference } from "./boolean-preference";

export const SHOW_PEER_REPLIES_KEY = "dusk-show-peer-replies";

const { read, subscribe, set } = createBooleanPreference(SHOW_PEER_REPLIES_KEY);

export const readShowPeerReplies = read;
export const setShowPeerReplies = set;

export function useShowPeerReplies(): boolean {
  return useSyncExternalStore(subscribe, read, () => true);
}

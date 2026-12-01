import { useEffect, useRef, useState } from "react";
import { accountDashboardUrl } from "@/lib/account-dashboard";
import { t } from "@/lib/i18n";
import { pausedLine, type PausedKind } from "@/lib/paused-cloud";
import type { MobileConnectionRecord } from "../../../shared/mobile-link";
import { useMobileAccount } from "../account/AccountGate";
import type { MobileCloud } from "../account/account-client";
import { HEADLINE, LINE, PRIMARY, QUIET, Screen, TONAL } from "../onboarding/parts";
import { usePlatform } from "../platform";
import { recordOrigins } from "./places";

export type PausedPlaceCloud = { kind: PausedKind; deleteAt: number | null };

/** What a saved place's own account says of it when it is a paused cloud of theirs: ended, unpaid or its trial over. */
export function pausedOf(record: Pick<MobileConnectionRecord, "origin" | "via">, clouds: readonly MobileCloud[]): PausedPlaceCloud | null {
  const origins = recordOrigins(record);
  const cloud = clouds.find((entry) => entry.origin && origins.includes(entry.origin) && (entry.status === "ended" || entry.status === "payment_problem"));
  if (!cloud) return null;
  if (cloud.status === "ended") return { kind: "ended", deleteAt: cloud.deleteAfter ?? null };
  return { kind: cloud.payment?.trial ? "trial" : "payment", deleteAt: cloud.payment?.fixBy ?? null };
}

/** The place that didn't answer, when the account in use says it is a paused cloud of theirs; null otherwise. */
export function usePausedPlace(record: MobileConnectionRecord | null): PausedPlaceCloud | null {
  const account = useMobileAccount();
  const accountId = account?.account?.id ?? null;
  const [found, setFound] = useState<PausedPlaceCloud | null>(null);
  const latest = useRef({ record, account });
  latest.current = { record, account };
  const key = record && accountId ? `${record.id}:${accountId}` : null;
  useEffect(() => {
    setFound(null);
    const { record: place, account: client } = latest.current;
    if (!key || !place || !client) return;
    let live = true;
    void client.places().then((places) => { if (live) setFound(places ? pausedOf(place, places.clouds) : null); }, () => {});
    return () => { live = false; };
  }, [key]);
  return found;
}

/**
 * A saved dusk cloud that is paused, in place of "can't reach" and its endless retries: paused, and until when its bots and
 * chats are kept. The store apps never link to where plans are paid (App Store 3.1.1, Play payments policy), so only the web
 * app has the buy-back button, and the store apps say only how long it is kept. It looks again when the phone comes back to
 * the front, so a cloud paid for meanwhile opens.
 */
export function PausedPlace({ paused, onRetry, onRemove, onAddPlace }: { paused: PausedPlaceCloud; onRetry(): void; onRemove?(): void; onAddPlace?(): void }) {
  const platform = usePlatform();
  useEffect(() => platform.onResume?.(onRetry), [platform, onRetry]);
  const buy = platform.native ? null : () => void accountDashboardUrl().then((url) => platform.openExternal(url));
  const label = paused.kind === "payment" ? t("cloudAccount.updateCard") : paused.kind === "trial" ? t("cloudHome.upgrade") : t("pausedCloud.buyBack");
  return (
    <main data-paused-place={paused.kind} className="dusk-mobile relative flex size-full flex-col overflow-hidden bg-app text-ink">
      <Screen actions={<>
        {buy && <button type="button" data-paused-buy className={PRIMARY} onClick={buy}>{label}</button>}
        {onAddPlace && <button type="button" className={TONAL} onClick={onAddPlace}>{t("mobile.unreachable.otherPlace")}</button>}
        {onRemove && <button type="button" className={QUIET} onClick={onRemove}>{t("mobile.gone.remove")}</button>}
      </>}>
        <h1 className={HEADLINE}>{t("pausedCloud.title")}</h1>
        <p className={LINE}>{pausedLine(paused.kind, paused.deleteAt, { plain: platform.native })}</p>
      </Screen>
    </main>
  );
}

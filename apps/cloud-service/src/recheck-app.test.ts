// an independent review of billing and account paths through the whole dashboard app
import { expect, it } from "vitest";
import { DAY_MS } from "./retention.ts";
import { dashboardBillingFixture } from "./testing/dashboard-billing.ts";

async function deliver(f: Awaited<ReturnType<typeof dashboardBillingFixture>>, deliveries: Array<{ headers: Record<string, string>; body: Buffer | Uint8Array }>) {
  for (const d of deliveries) await fetch(`${f.origin}/v1/billing/webhooks/dodo`, { method: "POST", headers: { "content-type": "application/json", ...d.headers }, body: new Uint8Array(d.body) });
}
type Fx = Awaited<ReturnType<typeof dashboardBillingFixture>>;
/** advances day by day, failing on any DELETE before `until` */
async function noDeleteUntil(f: Fx, until: number) { while (f.now() + DAY_MS < until) { f.advance(DAY_MS); await f.settle(1); expect(f.api.deletes()).toHaveLength(0); } }

for (const destroyNow of [false, true]) {
  // since 4c4bf4ad3 a deleted account's clouds go at once, whatever destroyDesktopsNow says
  it(`account closed with a paid plan (destroyDesktopsNow=${destroyNow}): its cloud is deleted at once and stays deleted`, async () => {
    const f = await dashboardBillingFixture();
    const owner = await f.login("owner@example.test");
    const { cloud, subscriptionId } = await f.buy(owner);
    expect((await f.page("/v1/account/delete", { email: "owner@example.test", cancelBilling: true, destroyDesktopsNow: destroyNow }, owner)).status).toBe(200);
    await f.settle(6);
    expect(cloud.status).toBe("destroyed");
    // Dodo's late expiry for a closed account changes nothing
    await deliver(f, f.billing.fake!.expire(subscriptionId)); await f.settle(4);
    f.advance(31 * DAY_MS); await f.settle(6);
    expect(cloud.status).toBe("destroyed");
  });
}

it("cancel at period end with Dodo silent afterwards: stopped at the period end, a stable deletion date under replayed and late events", async () => {
  const f = await dashboardBillingFixture();
  const owner = await f.login("owner@example.test");
  const { cloud, subscriptionId } = await f.buy(owner);
  const renewal = f.billing.fake!.renew(subscriptionId); await deliver(f, renewal); await f.settle(2);
  const sub = f.billing.service.subscriptions(cloud.accountId)[0]!;
  expect((await f.page(`/v1/billing/subscriptions/${sub.id}/cancel`, {}, owner)).status).toBe(200);
  const periodEnd = f.billing.service.subscriptions(cloud.accountId)[0]!.currentPeriodEnd!;
  f.advance(periodEnd - f.now() + 60_000); await f.settle(6);
  expect(cloud.status).toBe("stopped");
  const first = f.billing.clouds.view(cloud).destroyAt!;
  const st = f.billing.service.subscriptions(cloud.accountId)[0]!;
  console.info(`[debug] periodEnd=${periodEnd} subNow=${JSON.stringify({ status: st.status, cpe: st.currentPeriodEnd, cancel: st.cancelAtPeriodEnd })} cloud=${JSON.stringify({ ended: cloud.ended, endedAt: cloud.endedAt, endsAt: cloud.endsAt, destroyAt: cloud.destroyAt, bEnded: cloud.managed!.endedAt })} destroyAt=${f.billing.clouds.view(cloud).destroyAt} first-periodEnd(d)=${(first - periodEnd) / DAY_MS}`);
  expect(first).toBe(periodEnd + 30 * DAY_MS);
  // replays and a late expiry days later
  f.advance(3 * DAY_MS);
  await deliver(f, renewal); await deliver(f, f.billing.fake!.expire(subscriptionId)); await deliver(f, f.billing.fake!.expire(subscriptionId));
  await f.settle(4);
  const after = f.billing.clouds.view(cloud).destroyAt!;
  console.info(`[recheck] late expiry moved the deletion date by ${(after - first) / DAY_MS} days`);
  expect(after).toBe(first);
  await noDeleteUntil(f, after);
});

it("the deletion routes: confirm needs a fresh sign-in, Cancel works during the 7 days, and nothing is deleted", async () => {
  const f = await dashboardBillingFixture();
  const owner = await f.login("owner@example.test");
  const { cloud, subscriptionId } = await f.buy(owner);
  await deliver(f, f.billing.fake!.expire(subscriptionId)); await f.settle(8);
  expect((await f.page(`/v1/clouds/${cloud.id}/delete-data`, {}, owner)).status).toBe(202);
  const token = f.mailer.outbox.findLast(m => /confirm deleting/i.test(m.subject))!.text.match(/#([A-Za-z0-9_-]{43})/)![1]!;
  expect(f.mailer.outbox.findLast(m => /confirm deleting/i.test(m.subject))!.text).toContain(`/clouds/${cloud.id}/delete#`);
  f.advance(11 * 60_000);
  const stale = await f.page(`/v1/clouds/${cloud.id}/delete-data/confirm`, { token }, owner);
  expect(stale.status).toBe(403); expect(((await stale.json()) as { code?: string }).code).toBe("reauth_required");
  const fresh = await f.login("owner@example.test");
  expect((await f.page(`/v1/clouds/${cloud.id}/delete-data/confirm`, { token }, fresh)).status).toBe(200);
  for (let day = 1; day <= 6; day++) { f.advance(DAY_MS); await f.settle(1); }
  // cancel from a session that is not fresh still works (undo should be easy)
  expect((await f.page(`/v1/clouds/${cloud.id}/delete-data/cancel`, {}, fresh)).status).toBe(200);
  f.advance(3 * DAY_MS); await f.settle(4);
  expect(f.api.deletes()).toHaveLength(0);
  expect(cloud.status).toBe("stopped");
});

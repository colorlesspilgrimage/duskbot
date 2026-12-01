// an independent review of billing and account paths through the whole dashboard app
import { expect, it } from "vitest";
import { DAY_MS } from "./retention.ts";
import { dashboardBillingFixture } from "./testing/dashboard-billing.ts";

async function deliver(f: Awaited<ReturnType<typeof dashboardBillingFixture>>, deliveries: Array<{ headers: Record<string, string>; body: Buffer | Uint8Array }>) {
  const codes: number[] = [];
  for (const d of deliveries) codes.push((await fetch(`${f.origin}/v1/billing/webhooks/dodo`, { method: "POST", headers: { "content-type": "application/json", ...d.headers }, body: new Uint8Array(d.body) })).status);
  return codes;
}

// since 4c4bf4ad3 deleting an account deletes its clouds at once, past any paid period (privacy and terms say so)
it("deleting the account with a paid plan deletes the managed cloud at once, and Dodo's later expiry brings nothing back", async () => {
  const f = await dashboardBillingFixture();
  const owner = await f.login("owner@example.test");
  const { cloud, subscriptionId } = await f.buy(owner);
  const res = await f.page("/v1/account/delete", { email: "owner@example.test", cancelBilling: true, destroyDesktopsNow: false }, owner);
  expect(res.status).toBe(200);
  await f.settle(6);
  console.info(`[review] after account deletion: cloud=${cloud.status} deletes=${f.api.deletes().length}`);
  expect(cloud.status, "the deleted account's cloud is gone right away").toBe("destroyed");
  expect(f.api.deletes().length, "its machine is deleted at the provider").toBeGreaterThanOrEqual(1);
  // Dodo ends the cancelled subscription later; that changes nothing for a deleted account
  console.info(`[review] expiry webhook after account deletion answered ${JSON.stringify(await deliver(f, f.billing.fake!.expire(subscriptionId)))}`);
  await f.settle(6);
  expect(cloud.status).toBe("destroyed");
});

it("signed but late, replayed or out-of-order billing events never bring retention forward", async () => {
  const f = await dashboardBillingFixture();
  const owner = await f.login("owner@example.test");
  const { cloud, subscriptionId } = await f.buy(owner);
  const renewal = f.billing.fake!.renew(subscriptionId);
  expect(await deliver(f, renewal)).toEqual([200, 200]);
  const expiry = f.billing.fake!.expire(subscriptionId);
  await deliver(f, expiry); await f.settle(8);
  expect(cloud.status).toBe("stopped");
  const deleteAt = f.billing.clouds.view(cloud).destroyAt!;
  // the same expiry replayed, the earlier renewal replayed, and a freshly signed out-of-order "active"
  await deliver(f, expiry); await deliver(f, renewal);
  await deliver(f, f.billing.fake!.renew(subscriptionId));
  await f.settle(4);
  expect(f.billing.clouds.view(cloud).destroyAt!).toBeGreaterThanOrEqual(deleteAt);
  while (f.now() + DAY_MS < deleteAt) { f.advance(DAY_MS); await f.settle(1); }
  expect(f.api.deletes()).toHaveLength(0);
});

it("cancel then keep through the billing routes never stops or deletes the cloud", async () => {
  const f = await dashboardBillingFixture();
  const owner = await f.login("owner@example.test");
  const { cloud, subscriptionId } = await f.buy(owner);
  const sub = f.billing.service.subscriptions(cloud.accountId)[0]!;
  expect((await f.page(`/v1/billing/subscriptions/${sub.id}/cancel`, {}, owner)).status).toBe(200);
  await f.settle(2);
  expect((await f.page(`/v1/billing/subscriptions/${sub.id}/keep`, {}, owner)).status).toBe(200);
  for (let month = 0; month < 3; month++) { f.advance(31 * DAY_MS); await deliver(f, f.billing.fake!.renew(subscriptionId)); await f.settle(2); }
  expect(cloud.status).toBe("running");
  expect(f.api.deletes()).toHaveLength(0);
});

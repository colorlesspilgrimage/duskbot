import { ARTIFACT_ROUTES as R } from "../../../../shared/artifacts.ts";
import { SHARE_GATE_ACCOUNT_AGE_MS } from "../artifacts/service.ts";
import type { Ctx, Deps } from "../context.ts";
import { fail, redirect, route, send, type Route } from "../http.ts";
import { checkCallback, clearStateCookie, startHandoff } from "./handoff.ts";
import { appendCookie } from "./session.ts";

export function authRoutes(deps: Deps): Route<Ctx>[] {
  const { config, sessions } = deps;
  const secure = config.publicUrl.startsWith("https:");
  return [
    route<Ctx>("GET", R.me, async ctx => {
      const found = await ctx.signedIn();
      if (!found) return send(ctx.res, 200, { account: null });
      const { account, session } = found;
      const createdAt = account.createdAt?.getTime() ?? null;
      send(ctx.res, 200, {
        account: { id: account._id, name: account.name, email: account.email, ...(account.avatarUrl ? { avatarUrl: account.avatarUrl } : {}), plan: account.plan },
        csrf: sessions.csrfFor(session),
        // null once link and public sharing are open; until is null when the account's age is unknown
        shareGate: createdAt !== null && Date.now() - createdAt >= SHARE_GATE_ACCOUNT_AGE_MS ? null : { until: createdAt === null ? null : createdAt + SHARE_GATE_ACCOUNT_AGE_MS },
        admin: config.adminEmails.includes(account.email),
      });
    }),
    route<Ctx>("GET", "/auth/sign-in", ctx => {
      if (!config.accountUrl) fail(503, "unavailable", "Sign-in is not set up on this server.");
      if (!deps.limiter.hit("signIns", ctx.ipHash)) fail(429, "rate_limited", "Too many sign-in attempts. Try again in a little while.");
      const { location, cookie } = startHandoff({ next: ctx.url.searchParams.get("next"), accountUrl: config.accountUrl!, stateCookie: sessions.names.state, secure });
      appendCookie(ctx.res, cookie);
      redirect(ctx.res, location);
    }),
    route<Ctx>("GET", "/auth/callback", async ctx => {
      appendCookie(ctx.res, clearStateCookie(sessions.names.state, secure));
      const check = checkCallback(ctx.req, ctx.url.searchParams, sessions.names.state);
      if (!check.ok) { deps.log(`auth: callback refused (${check.reason})`); return redirect(ctx.res, "/?signin=failed"); }
      if (!deps.accounts) return redirect(ctx.res, "/?signin=failed");
      let profile;
      try { profile = await deps.accounts.redeem(check.code); } catch (error) {
        deps.log(`auth: redeem failed (${(error as Error).message})`);
        return redirect(ctx.res, "/?signin=unavailable");
      }
      if (!profile) return redirect(ctx.res, "/?signin=failed");
      await sessions.create(ctx.res, profile);
      redirect(ctx.res, check.next);
    }),
    route<Ctx>("POST", "/auth/sign-out", async ctx => {
      const { signedIn } = await ctx.mutation();
      await sessions.end(ctx.res, signedIn.session);
      send(ctx.res, 200, { ok: true });
    }),
    // loopback development only (config refuses it elsewhere): a session without the account service
    ...(config.devSignIn ? [route<Ctx>("POST", "/auth/dev-sign-in", async ctx => {
      const body = await ctx.body();
      const id = typeof body.id === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(body.id) ? body.id : fail(400, "invalid", "id");
      const email = typeof body.email === "string" && body.email.includes("@") ? body.email.toLowerCase() : `${id}@qa.dusk.test`;
      const createdAt = typeof body.createdAt === "number" ? body.createdAt : Date.now() - 7 * 86_400_000;
      const { csrf } = await sessions.create(ctx.res, { id, email, name: typeof body.name === "string" ? body.name : id, createdAt, plan: body.plan === "paid" ? "paid" : "free" });
      send(ctx.res, 200, { csrf });
    })] : []),
  ];
}

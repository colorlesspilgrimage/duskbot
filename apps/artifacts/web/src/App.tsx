import { useEffect, useState } from "react";

import { Notice } from "./components/Notice";
import { Button, buttonClass } from "./components/ui";
import { api } from "./lib/client";
import { navigate, signInUrl, usePage } from "./lib/router";
import { SessionContext, type Session } from "./lib/session";
import { useTheme } from "./lib/theme";
import { Toasts } from "./lib/toast";
import { ArtifactPage } from "./routes/Editor";
import { List } from "./routes/List";
import { PublicView } from "./routes/PublicView";
import { SignedOut } from "./routes/SignedOut";

const AUTH_REASONS: Record<string, string> = {
  expired: "The sign-in link was used or ran out. Start again and it takes a few seconds.",
  state: "The sign-in started in another tab or browser. Start again from here.",
};

export function App() {
  useTheme();
  const page = usePage();
  const [session, setSession] = useState<Session>({ state: "loading" });
  const loadSession = () => {
    setSession({ state: "loading" });
    api.me().then((me) => setSession({ state: "ready", ...me })).catch(() => setSession({ state: "failed" }));
  };
  useEffect(loadSession, []);

  let body;
  if (page.name === "auth") {
    body = (
      <Notice
        title="Sign-in didn't finish"
        body={AUTH_REASONS[page.reason ?? ""] ?? "Something interrupted the sign-in. Start again and it takes a few seconds."}
        action={<a href={signInUrl("/")} className={buttonClass("primary")}>Sign in again</a>}
      />
    );
  } else if (page.name === "missing") {
    body = <Notice title="There's nothing here" body="This address doesn't lead to an artifact." action={<Button tone="primary" onClick={() => navigate("/")}>Go to your artifacts</Button>} />;
  } else if (session.state === "failed") {
    body = <Notice title="Artifacts didn't load" body="dusk bot couldn't reach its server. Check your connection and try again." action={<Button tone="primary" onClick={loadSession}>Try again</Button>} />;
  } else if (session.state === "loading") {
    body = null;
  } else if (page.name === "list") {
    body = session.account ? <List /> : <SignedOut />;
  } else if (page.name === "bare") {
    body = <PublicView id={page.id} bare />;
  } else {
    body = <ArtifactPage id={page.id} />;
  }

  return (
    <SessionContext.Provider value={session}>
      {body}
      <Toasts />
    </SessionContext.Provider>
  );
}

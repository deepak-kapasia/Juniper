import { useEffect, useState } from "react";

type WebSession = {
  id: string;
  status: string;
  user: { firstName: string | null };
  getToken: () => Promise<string | null>;
};

type ClerkWeb = {
  session?: WebSession | null;
  load: (options: {
    ui: { ClerkUI: unknown };
    signInFallbackRedirectUrl: string;
    signUpFallbackRedirectUrl: string;
    afterSignOutUrl: string;
  }) => Promise<void>;
  addListener: (callback: () => void) => () => void;
  openSignIn: () => void;
  signOut: (options: { redirectUrl: string }) => Promise<void>;
};

const publicKey = process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY;
const basePath = process.env.EXPO_PUBLIC_PAGES_PATH;
const enabled = !!(publicKey && basePath && process.env.EXPO_PUBLIC_CATALOG_URL);
const home = () => window.location.origin + basePath + "/";
let loading: Promise<ClerkWeb> | undefined;

// Load Clerk's browser SDK independently of the native Expo SDK and its React version.
function script(src: string, key?: string) {
  return new Promise<void>((resolve, reject) => {
    const element = document.createElement("script");
    element.src = src;
    element.crossOrigin = "anonymous";
    if (key) element.dataset.clerkPublishableKey = key;
    element.onload = () => resolve();
    element.onerror = () => reject(new Error("Could not load Clerk"));
    document.head.appendChild(element);
  });
}

async function loadClerk(key: string) {
  const domain = atob(key.split("_")[2]).replace(/\$$/, "");
  if (!/^[a-z0-9.-]+$/i.test(domain)) throw new Error("Invalid Clerk domain");
  const cdn = "https://" + domain + "/npm/@clerk/";
  await Promise.all([
    script(cdn + "ui@1/dist/ui.browser.js"),
    script(cdn + "clerk-js@6/dist/clerk.browser.js", key),
  ]);
  const { Clerk, __internal_ClerkUICtor } = window as unknown as {
    Clerk: ClerkWeb;
    __internal_ClerkUICtor: unknown;
  };
  await Clerk.load({
    ui: { ClerkUI: __internal_ClerkUICtor },
    signInFallbackRedirectUrl: home(),
    signUpFallbackRedirectUrl: home(),
    afterSignOutUrl: home(),
  });
  return Clerk;
}

export function useStorefrontAuth() {
  const [clerk, setClerk] = useState<ClerkWeb>();
  const [session, setSession] = useState<WebSession>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!enabled || !publicKey) return;
    let disposed = false;
    let unsubscribe: (() => void) | undefined;
    loading ??= loadClerk(publicKey);
    loading
      .then((client) => {
        if (disposed) return;
        const sync = () => {
          const active = client.session?.status === "active" ? client.session : undefined;
          setSession((prev) => (prev?.id === active?.id ? prev : active));
        };
        sync();
        setClerk(client);
        unsubscribe = client.addListener(sync);
      })
      .catch(() => {
        if (!disposed) setFailed(true);
      });
    return () => {
      disposed = true;
      unsubscribe?.();
    };
  }, []);
  if (!enabled) return undefined;
  return {
    session,
    failed,
    loaded: !!clerk,
    signIn: () => clerk?.openSignIn(),
    signOut: () => void clerk?.signOut({ redirectUrl: home() }),
  };
}

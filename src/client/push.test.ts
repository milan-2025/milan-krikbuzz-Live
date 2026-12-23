import { afterEach, describe, expect, it, vi } from "vitest";
import {
  alertState,
  isIos,
  keyBytes,
  madeWithKey,
  PUSH_MATCH_KEY,
  pushSupport,
  turnOnAlerts,
  type DeviceInfo,
} from "./push";

const chrome: DeviceInfo = {
  hasServiceWorker: true,
  hasPushManager: true,
  hasNotification: true,
  userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0 Safari/537.36",
  platform: "Win32",
  maxTouchPoints: 0,
  standalone: false,
  production: true,
  publicKey: "BI8Hmc52",
};
const iphone: DeviceInfo = {
  ...chrome,
  userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1",
  platform: "iPhone",
  maxTouchPoints: 5,
  hasPushManager: false,
};

describe("pushSupport", () => {
  it("is ready in a browser with web push", () => {
    expect(pushSupport(chrome)).toBe("ready");
  });

  it("tells iPhone users to add the app to the home screen first (§13.11 Extra 1)", () => {
    expect(pushSupport(iphone)).toBe("ios_install");
    expect(pushSupport({ ...iphone, standalone: true, hasPushManager: true })).toBe("ready");
    // iPadOS says "Macintosh" but has a touch screen.
    const ipad = { ...chrome, userAgent: "Mozilla/5.0 (Macintosh)", platform: "MacIntel" };
    expect(isIos({ ...ipad, maxTouchPoints: 5 })).toBe(true);
    expect(isIos({ ...ipad, maxTouchPoints: 0 })).toBe(false);
  });

  it("says why alerts can't be offered", () => {
    expect(pushSupport({ ...chrome, hasPushManager: false })).toBe("unsupported");
    expect(pushSupport({ ...chrome, hasNotification: false })).toBe("unsupported");
    expect(pushSupport({ ...chrome, production: false })).toBe("dev");
    expect(pushSupport({ ...chrome, publicKey: "" })).toBe("no_key");
  });
});

describe("keyBytes", () => {
  it("turns a base64url VAPID key into bytes", () => {
    expect([...keyBytes("AQID_-8")]).toEqual([1, 2, 3, 255, 239]);
    expect(
      keyBytes(
        "BI8Hmc52KSGCk4VAv6kJbNPppxjfjieBX14_G3-sou0e6tdlHKzB6KMNMryv9541E0kVg85gIn3ADsa83cvh-RE",
      ),
    ).toHaveLength(65);
  });
});

describe("a subscription made with an earlier server key", () => {
  const OLD = "AQID";
  const NEW = "BAUG";
  const subscription = (key: string, endpoint: string) => ({
    endpoint,
    expirationTime: null,
    options: { applicationServerKey: keyBytes(key).buffer },
    unsubscribe: vi.fn(async () => true),
    toJSON: () => ({ keys: { p256dh: "p", auth: "a" } }),
  });

  /** A browser that allows notifications and already holds this subscription. */
  function browserWith(existing: ReturnType<typeof subscription>) {
    const subscribe = vi.fn(async () => subscription(NEW, "https://push.example/new"));
    const pushManager = { getSubscription: async () => existing, subscribe };
    const fetchMock = vi.fn<typeof fetch>(async () => Response.json({ ok: true }));
    vi.stubGlobal("navigator", { serviceWorker: { ready: Promise.resolve({ pushManager }) } });
    vi.stubGlobal("Notification", {
      permission: "granted",
      requestPermission: async () => "granted",
    });
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => (key === PUSH_MATCH_KEY ? "demo" : null),
      setItem: () => {},
      removeItem: () => {},
    });
    vi.stubGlobal("fetch", fetchMock);
    return { subscribe, sent: () => JSON.stringify(fetchMock.mock.calls) };
  }

  afterEach(() => vi.unstubAllGlobals());

  it("is told apart by its key; a browser that hides the key gets the benefit of the doubt", () => {
    expect(madeWithKey(subscription(OLD, "x"), OLD)).toBe(true);
    expect(madeWithKey(subscription(OLD, "x"), NEW)).toBe(false);
    expect(madeWithKey({ options: { applicationServerKey: null } }, NEW)).toBe(true);
  });

  it("shows alerts as off, so the fan can turn them on again", async () => {
    browserWith(subscription(OLD, "https://push.example/old"));
    expect(await alertState("demo", NEW)).toBe("off");
    expect(await alertState("demo", OLD)).toBe("on");
  });

  it("is replaced by a new one when the fan turns alerts on", async () => {
    const old = subscription(OLD, "https://push.example/old");
    const browser = browserWith(old);
    await turnOnAlerts("demo", NEW);
    expect(old.unsubscribe).toHaveBeenCalledOnce();
    expect(browser.subscribe).toHaveBeenCalledOnce();
    expect(browser.sent()).toContain("https://push.example/new");
  });

  it("is kept when the key is still the same", async () => {
    const current = subscription(NEW, "https://push.example/same");
    const browser = browserWith(current);
    await turnOnAlerts("demo", NEW);
    expect(current.unsubscribe).not.toHaveBeenCalled();
    expect(browser.subscribe).not.toHaveBeenCalled();
    expect(browser.sent()).toContain("https://push.example/same");
  });
});

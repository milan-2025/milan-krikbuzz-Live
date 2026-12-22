import { describe, expect, it } from "vitest";
import { isIos, keyBytes, pushSupport, type DeviceInfo } from "./push";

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

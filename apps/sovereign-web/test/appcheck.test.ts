import { describe, expect, it } from "vitest";
import { appCheckMode } from "../src/adapters/firebase";

describe("App Check mode", () => {
  it("uses the debug token only on localhost with the debug flag", () => {
    expect(appCheckMode("localhost", { VITE_APPCHECK_DEBUG: "true" })).toBe("debug");
    expect(appCheckMode("127.0.0.1", { VITE_APPCHECK_DEBUG: "true", VITE_RECAPTCHA_ENTERPRISE_SITE_KEY: "k" })).toBe("debug");
  });
  it("never enables the debug token on a hosted origin", () => {
    expect(appCheckMode("sovereign-demo.web.app", { VITE_APPCHECK_DEBUG: "true", VITE_RECAPTCHA_ENTERPRISE_SITE_KEY: "k" })).toBe("recaptcha");
    expect(appCheckMode("sovereign-demo.web.app", { VITE_APPCHECK_DEBUG: "true" })).toBe("none");
  });
  it("uses reCAPTCHA Enterprise when a site key is configured", () => {
    expect(appCheckMode("localhost", { VITE_RECAPTCHA_ENTERPRISE_SITE_KEY: "k" })).toBe("recaptcha");
  });
});

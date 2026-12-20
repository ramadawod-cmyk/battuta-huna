import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { pickLanguage, signInLink, verifySignature } from "./send-email";
import { signInEmail } from "./_shared/emails";

const secretBytes = Buffer.from("battuta-test-secret-0123456789ab");
const secret = `v1,whsec_${secretBytes.toString("base64")}`;
const now = 1_800_000_000_000;

function sign(id: string, timestamp: string, body: string) {
  return "v1," + createHmac("sha256", secretBytes).update(`${id}.${timestamp}.${body}`).digest("base64");
}

describe("verifySignature", () => {
  const body = '{"user":{}}';
  const timestamp = String(now / 1000);

  it("accepts a correctly signed, fresh request", () => {
    expect(verifySignature(secret, { id: "msg_1", timestamp, signature: sign("msg_1", timestamp, body), body }, now)).toBe(true);
  });

  it("accepts the right signature among several", () => {
    const signature = `v1,AAAA ${sign("msg_1", timestamp, body)}`;
    expect(verifySignature(secret, { id: "msg_1", timestamp, signature, body }, now)).toBe(true);
  });

  it("refuses a changed body, a wrong secret, an old request or no signature", () => {
    const signature = sign("msg_1", timestamp, body);
    expect(verifySignature(secret, { id: "msg_1", timestamp, signature, body: body + " " }, now)).toBe(false);
    expect(verifySignature("v1,whsec_" + Buffer.from("other").toString("base64"), { id: "msg_1", timestamp, signature, body }, now)).toBe(false);
    expect(verifySignature(secret, { id: "msg_1", timestamp, signature, body }, now + 10 * 60_000)).toBe(false);
    expect(verifySignature(secret, { id: "msg_1", timestamp, signature: "", body }, now)).toBe(false);
    expect(verifySignature("", { id: "msg_1", timestamp, signature, body }, now)).toBe(false);
  });
});

describe("pickLanguage", () => {
  it("prefers the profile, then the account, then English", () => {
    expect(pickLanguage("ar", "en")).toBe("ar");
    expect(pickLanguage(null, "ar")).toBe("ar");
    expect(pickLanguage(undefined, undefined)).toBe("en");
    expect(pickLanguage("fr", "de")).toBe("en");
  });
});

describe("signInLink", () => {
  it("points at Supabase's verify endpoint with the redirect", () => {
    const link = signInLink("https://abc.supabase.co/", {
      token: "123456", token_hash: "hash123", redirect_to: "https://battutahuna.com/auth", email_action_type: "magiclink",
    });
    expect(link).toBe("https://abc.supabase.co/auth/v1/verify?token=hash123&type=magiclink&redirect_to=https%3A%2F%2Fbattutahuna.com%2Fauth");
  });
});

describe("signInEmail", () => {
  const sample = { code: "482913", link: "https://abc.supabase.co/auth/v1/verify?token=hash&type=magiclink&redirect_to=https%3A%2F%2Fbattutahuna.com" };

  for (const language of ["en", "ar"] as const) {
    it(`renders the ${language} email with no leftover placeholders`, async () => {
      const email = signInEmail({ ...sample, language });
      expect(email.subject).toContain("482913");
      expect(email.html).toContain("482913");
      expect(email.html).toContain("&amp;type=magiclink");
      expect(email.html).not.toMatch(/\{\w+\}/);
      expect(email.text).toContain(sample.link);
      await expect(email.html).toMatchFileSnapshot(`../../docs/email/sign-in-${language}.html`);
    });
  }

  it("is right-to-left in Arabic only", () => {
    expect(signInEmail({ ...sample, language: "ar" }).html).toContain('<html lang="ar" dir="rtl"');
    expect(signInEmail({ ...sample, language: "en" }).html).toContain('<html lang="en" dir="ltr"');
  });
});

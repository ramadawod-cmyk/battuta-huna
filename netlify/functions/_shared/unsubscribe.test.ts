import { describe, expect, it } from "vitest";
import { readUnsubscribeToken, unsubscribeToken, unsubscribeUrl } from "./unsubscribe";
import { emailLayout, signInEmail, textFooter, waitlistEmail } from "./emails";

const secret = "test-secret";

describe("unsubscribe tokens", () => {
  it("names the address and list it was made for", () => {
    const token = unsubscribeToken(" Someone@Example.com ", "trips", secret);
    expect(readUnsubscribeToken(token, secret)).toEqual({ email: "someone@example.com", list: "trips" });
  });

  it("refuses a token signed with another secret, edited, or malformed", () => {
    const token = unsubscribeToken("someone@example.com", "offers", secret);
    expect(readUnsubscribeToken(token, "other-secret")).toBeNull();
    const [payload, signature] = token.split(".");
    const otherPayload = Buffer.from(JSON.stringify({ e: "victim@example.com", l: "offers" })).toString("base64url");
    expect(readUnsubscribeToken(`${otherPayload}.${signature}`, secret)).toBeNull();
    expect(readUnsubscribeToken(payload, secret)).toBeNull();
    expect(readUnsubscribeToken("", secret)).toBeNull();
    expect(readUnsubscribeToken(`${token}.extra`, secret)).toBeNull();
  });

  it("builds the footer link on the sending site", () => {
    const url = new URL(unsubscribeUrl("https://staging.battutahuna.com/", "a@b.co", "updates", "ar", secret));
    expect(url.origin + url.pathname).toBe("https://staging.battutahuna.com/unsubscribe");
    expect(url.searchParams.get("lang")).toBe("ar");
    expect(readUnsubscribeToken(url.searchParams.get("t")!, secret)).toEqual({ email: "a@b.co", list: "updates" });
  });
});

describe("shared email layout", () => {
  const parts = { title: "T", preheader: "P <b>", heroTitle: "Hello & welcome", heroIntro: "Intro", rows: "  <tr><td>ROW</td></tr>\n" };

  it("puts an unsubscribe link in the footer of list emails, in both languages", () => {
    for (const language of ["en", "ar"] as const) {
      const html = emailLayout({ language, unsubscribeUrl: "https://x.test/unsubscribe?t=a&lang=en" }, parts);
      expect(html).toContain('href="https://x.test/unsubscribe?t=a&amp;lang=en"');
      expect(html).toContain("ROW");
      expect(html).toContain("Hello &amp; welcome");
      expect(html).toContain("P &lt;b&gt;");
      expect(html).toContain(`dir="${language === "ar" ? "rtl" : "ltr"}"`);
      expect(textFooter({ language, unsubscribeUrl: "https://x.test/u" }).join("\n")).toContain("https://x.test/u");
    }
  });

  it("keeps sign-in emails free of an unsubscribe link", () => {
    const { html, text } = signInEmail({ code: "123456", link: "https://x.test/verify", language: "en" });
    expect(html).not.toContain("unsubscribe");
    expect(text).not.toContain("unsubscribe");
  });
});

describe("waitlist email", () => {
  for (const language of ["en", "ar"] as const) {
    it(`reads well in ${language} and carries the unsubscribe link`, async () => {
      const email = waitlistEmail({ language, unsubscribeUrl: "https://battutahuna.com/unsubscribe?t=sample&lang=" + language });
      expect(email.html).toContain(`dir="${language === "ar" ? "rtl" : "ltr"}"`);
      expect(email.html).toContain("unsubscribe?t=sample&amp;lang=" + language);
      expect(email.text).toContain("https://battutahuna.com/unsubscribe?t=sample&lang=" + language);
      expect(email.subject.length).toBeGreaterThan(5);
      expect(email.html).not.toMatch(/\{\w+\}|undefined/);
      await expect(email.html).toMatchFileSnapshot(`../../../docs/email/waitlist-${language}.html`);
    });
  }
});

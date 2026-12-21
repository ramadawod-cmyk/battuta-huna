import en from "../../../src/lib/i18n/en";
import ar from "../../../src/lib/i18n/ar";

/*
 * The emails Battuta Huna sends, in the traveller's site language. The words come from the app's
 * dictionaries (email.* keys), so they are in the copy reference and go through the same review.
 * Email apps need old-fashioned HTML: tables, inline styles, absolute image URLs (the images are
 * public/email/, served from the live site) and VML for Outlook on Windows.
 * Rendered samples: docs/email/ (kept current by send-email.test.ts).
 */

export type EmailLanguage = "en" | "ar";
export type Email = { subject: string; html: string; text: string };

export const SUPPORT_EMAIL = "support@battutahuna.com";
// The images in public/email/. Each site sends its own (staging gets new images before production).
export const DEFAULT_ASSETS = "https://battutahuna.com/email";

type Key = keyof typeof en;

function translate(language: EmailLanguage, key: Key, values: Record<string, string> = {}): string {
  const dictionary = language === "ar" ? ar : en;
  return dictionary[key].replace(/\{(\w+)\}/g, (match, name: string) => values[name] ?? match);
}

const escape = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** What every email shares: the language, where its images are, and its unsubscribe link (none for sign-in). */
export type EmailFrame = { language: EmailLanguage; assets?: string; unsubscribeUrl?: string; why?: Key };

/** The parts of the shared layout one email fills in. Plain text, escaped here. */
type LayoutParts = { title: string; preheader: string; heroTitle: string; heroIntro: string; rows: string };

/** Tools an email's own rows use: translation (escaped), fonts and direction for its language. */
export function emailKit(language: EmailLanguage, assets = DEFAULT_ASSETS) {
  const rtl = language === "ar";
  return {
    ASSETS: assets.replace(/\/$/, ""),
    t: (key: Key, values?: Record<string, string>) => escape(translate(language, key, values)),
    plain: (key: Key, values?: Record<string, string>) => translate(language, key, values),
    escape,
    rtl,
    dir: rtl ? "rtl" : "ltr",
    align: rtl ? "right" : "left",
    font: rtl ? "Tahoma,'Segoe UI',Arial,sans-serif" : "'Rubik',Arial,Helvetica,sans-serif",
    headingFont: rtl ? "Tahoma,'Segoe UI',Arial,sans-serif" : "'Poppins',Arial,Helvetica,sans-serif",
  };
}

/**
 * The shared email: header picture with the logo and a title, the email's own rows, then the footer.
 * Arabic reads right to left. Emails other than sign-in carry an unsubscribe link in the footer.
 */
export function emailLayout({ language, assets, unsubscribeUrl, why = "email.footer.why" }: EmailFrame, { title, preheader, heroTitle, heroIntro, rows }: LayoutParts): string {
  const { ASSETS, t, rtl, dir, font, headingFont } = emailKit(language, assets);
  return `<!DOCTYPE html>
<html lang="${language}" dir="${dir}" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${escape(title)}</title>
<!--[if mso]><noscript><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml></noscript><![endif]-->
${rtl ? "" : `<link href="https://fonts.googleapis.com/css2?family=Poppins:wght@600;700&family=Rubik:wght@400;500&display=swap" rel="stylesheet">\n`}<style>
  body { margin:0; padding:0; background:#F3F1FB; }
  a { color:#6155CC; }
  @media (max-width:620px) {
    .container { width:100% !important; }
    .pad { padding-left:22px !important; padding-right:22px !important; }
    .hero-title { font-size:32px !important; line-height:40px !important; }
    .code { font-size:34px !important; letter-spacing:8px !important; }
    .card-cell { padding:0 4px !important; }
    .next-title { font-size:17px !important; }
  }
</style>
</head>
<body dir="${dir}" style="margin:0;padding:0;background:#F3F1FB;">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;">${escape(preheader)} &#8199;&#65279;&#847; &#8199;&#65279;&#847; &#8199;&#65279;&#847; &#8199;&#65279;&#847;</div>

<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#F3F1FB;">
<tr><td align="center" style="padding:28px 12px;">

<table role="presentation" class="container" width="600" cellpadding="0" cellspacing="0" border="0" dir="${dir}" style="width:600px;max-width:600px;background:#FFFFFF;border-radius:22px;overflow:hidden;">

  <tr>
    <td background="${ASSETS}/hero.jpg" bgcolor="#3A2F8A" valign="middle" align="center"
        style="background:#3A2F8A url('${ASSETS}/hero.jpg') center / cover no-repeat;height:340px;">
      <!--[if gte mso 9]>
      <v:rect xmlns:v="urn:schemas-microsoft-com:vml" fill="true" stroke="false" style="width:600px;height:340px;">
      <v:fill type="frame" src="${ASSETS}/hero.jpg" color="#3A2F8A" />
      <v:textbox inset="0,0,0,0"><![endif]-->
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
        <tr><td align="center" class="pad" style="padding:44px 40px 40px;">
          <img src="${ASSETS}/logo-circle.png" width="64" height="64" alt="Battuta Huna" style="display:block;border:0;margin:0 auto 12px;">
          <div style="font-family:${font};font-size:15px;font-weight:500;letter-spacing:${rtl ? 0 : 1}px;color:#FFFFFF;margin-bottom:10px;">${rtl ? "بطوطة هنا" : "Battuta Huna"}</div>
          <h1 class="hero-title" style="margin:0;font-family:${headingFont};font-weight:700;font-size:42px;line-height:52px;color:#FFFFFF;">${escape(heroTitle)}</h1>
          <p style="margin:14px auto 0;max-width:380px;font-family:${font};font-size:15px;line-height:22px;color:#FFFFFF;">${escape(heroIntro)}</p>
        </td></tr>
      </table>
      <!--[if gte mso 9]></v:textbox></v:rect><![endif]-->
    </td>
  </tr>

${rows}  <tr>
    <td class="pad" align="center" style="padding:34px 48px 36px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td style="border-top:1px solid #EEEEEE;font-size:0;line-height:0;">&nbsp;</td></tr></table>
      <img src="${ASSETS}/logo.png" width="32" height="32" alt="" style="display:block;border:0;margin:22px auto 10px;">
      <p style="margin:0;font-family:${font};font-size:12px;line-height:19px;color:#8A8A8A;">
        ${unsubscribeUrl ? `${t(why)}<br>\n        <a href="${escape(unsubscribeUrl)}" style="color:#6155CC;">${t("email.footer.unsubscribe")}</a><br>\n` : `${t("email.footer.ignore")}<br>\n`}        ${t("email.footer.questions", { email: "\u0000" }).replace("\u0000", `<a href="mailto:${SUPPORT_EMAIL}" dir="ltr" style="color:#6155CC;text-decoration:none;">${SUPPORT_EMAIL}</a>`)}
      </p>
    </td>
  </tr>

</table>

</td></tr>
</table>
</body>
</html>
`;
}

/** The plain-text footer that matches the HTML one. */
export function textFooter({ language, unsubscribeUrl, why = "email.footer.why" }: EmailFrame): string[] {
  return unsubscribeUrl
    ? [translate(language, why), `${translate(language, "email.footer.unsubscribe")}: ${unsubscribeUrl}`, translate(language, "email.footer.questions", { email: SUPPORT_EMAIL })]
    : [translate(language, "email.footer.ignore"), translate(language, "email.footer.questions", { email: SUPPORT_EMAIL })];
}

/** The sign-in email: the 6-digit code first, the link as a backup. */
export function signInEmail({ code, link, language, assets = DEFAULT_ASSETS }: { code: string; link: string; language: EmailLanguage; assets?: string }): Email {
  const { ASSETS, t, plain, dir, align, font, headingFont } = emailKit(language, assets);
  const href = escape(link);
  const safeCode = escape(code);

  const city = (image: string, key: Key) => `
          <td class="card-cell" width="33%" valign="top" style="padding:0 6px;">
            <img src="${ASSETS}/${image}.jpg" width="164" alt="${t(key)}" style="display:block;width:100%;max-width:164px;height:auto;border:0;border-radius:14px;">
            <div style="font-family:${font};font-size:14px;font-weight:500;color:#313131;padding-top:8px;text-align:${align};">${t(key)}</div>
          </td>`;
  // In a right-to-left email the first card sits on the right, so the row reads the same way.
  const cities = [city("highlands", "email.city.scotland"), city("kyoto", "email.city.kyoto"), city("maldives", "email.city.maldives")];
  const rtl = language === "ar";

  const html = emailLayout({ language, assets }, {
    title: plain("email.signIn.codeLabel"),
    preheader: plain("email.signIn.preheader", { code }),
    heroTitle: plain("email.signIn.title"),
    heroIntro: plain("email.signIn.intro"),
    rows: `  <tr>
    <td class="pad" align="center" style="padding:36px 48px 8px;">
      <div style="font-family:${font};font-size:${rtl ? 14 : 12}px;font-weight:500;letter-spacing:${rtl ? 0 : 2}px;text-transform:uppercase;color:#6155CC;">${t("email.signIn.codeLabel")}</div>
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:14px auto 0;">
        <tr><td align="center" bgcolor="#EFEDFB" style="background:#EFEDFB;border-radius:16px;padding:18px 30px;">
          <div class="code" dir="ltr" style="font-family:'Poppins',Arial,Helvetica,sans-serif;font-weight:700;font-size:40px;line-height:46px;letter-spacing:12px;color:#3A2F8A;">${safeCode}</div>
        </td></tr>
      </table>
      <p style="margin:14px 0 0;font-family:${font};font-size:14px;line-height:22px;color:#636363;">${t("email.signIn.codeHelp")}</p>
    </td>
  </tr>

  <tr>
    <td align="center" class="pad" style="padding:22px 48px 6px;">
      <!--[if mso]>
      <v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" href="${href}" style="height:48px;v-text-anchor:middle;width:260px;" arcsize="50%" stroke="f" fillcolor="#FE9C5E">
      <center style="color:#FFFFFF;font-family:Arial,sans-serif;font-size:16px;font-weight:bold;">${t("email.signIn.button")}</center>
      </v:roundrect>
      <![endif]-->
      <!--[if !mso]><!-->
      <a href="${href}" style="display:inline-block;background:#FE9C5E;color:#FFFFFF;font-family:${headingFont};font-weight:600;font-size:16px;line-height:48px;padding:0 34px;border-radius:24px;text-decoration:none;">${t("email.signIn.button")}</a>
      <!--<![endif]-->
      <p style="margin:12px 0 0;font-family:${font};font-size:12px;line-height:18px;color:#8A8A8A;">${t("email.signIn.homeScreen")}</p>
    </td>
  </tr>

  <tr>
    <td class="pad" style="padding:34px 40px 8px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
        <tr><td class="next-title" style="font-family:${headingFont};font-weight:700;font-size:20px;color:#313131;padding:0 6px 14px;text-align:${align};">${t("email.signIn.nextTitle")}</td></tr>
      </table>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" dir="${dir}">
        <tr>${cities.join("")}
        </tr>
      </table>
    </td>
  </tr>

`,
  });

  const text = [
    plain("email.signIn.title"),
    "",
    `${plain("email.signIn.codeLabel")}: ${code}`,
    plain("email.signIn.codeHelp"),
    "",
    `${plain("email.signIn.button")}: ${link}`,
    "",
    ...textFooter({ language }),
  ].join("\n");

  return { subject: plain("email.signIn.subject", { code }), html, text };
}

/**
 * "You're on the list" (M9): sent once, when someone joins the waitlist on the coming-soon page.
 * On the updates list, so beta invites stop too if they unsubscribe.
 */
export function waitlistEmail({ language, assets = DEFAULT_ASSETS, unsubscribeUrl }: { language: EmailLanguage; assets?: string; unsubscribeUrl: string }): Email {
  const { t, plain, align, font, headingFont } = emailKit(language, assets);
  const frame: EmailFrame = { language, assets, unsubscribeUrl, why: "email.footer.whyWaitlist" };
  const points = (["email.waitlist.point1", "email.waitlist.point2", "email.waitlist.point3"] as const).map(
    (key) => `
          <tr><td valign="top" width="28" style="font-family:${font};font-size:16px;line-height:24px;color:#FE9C5E;padding:0 0 12px;">&#10003;</td>
              <td style="font-family:${font};font-size:15px;line-height:24px;color:#313131;padding:0 0 12px;text-align:${align};">${t(key)}</td></tr>`,
  );

  const html = emailLayout(frame, {
    title: plain("email.waitlist.title"),
    preheader: plain("email.waitlist.preheader"),
    heroTitle: plain("email.waitlist.title"),
    heroIntro: plain("email.waitlist.intro"),
    rows: `  <tr>
    <td class="pad" style="padding:36px 48px 8px;">
      <p style="margin:0 0 18px;font-family:${font};font-size:15px;line-height:24px;color:#636363;text-align:${align};">${t("email.waitlist.next")}</p>
      <div class="next-title" style="font-family:${headingFont};font-weight:700;font-size:20px;color:#313131;padding:0 0 14px;text-align:${align};">${t("email.waitlist.whatTitle")}</div>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${points.join("")}
      </table>
    </td>
  </tr>

`,
  });

  const text = [
    plain("email.waitlist.title"),
    "",
    plain("email.waitlist.intro"),
    plain("email.waitlist.next"),
    "",
    plain("email.waitlist.whatTitle"),
    ...(["email.waitlist.point1", "email.waitlist.point2", "email.waitlist.point3"] as const).map((key) => `- ${plain(key)}`),
    "",
    ...textFooter(frame),
  ].join("\n");

  return { subject: plain("email.waitlist.subject"), html, text };
}

// The visitor's country as Netlify sees it from their connection. Netlify adds an `x-nf-geo` header
// (base64 JSON: { country: { code, name }, city, ... }) to every request it passes to a function,
// and `x-country` on some. More reliable than the browser's language (an English browser says "US"
// for most Gulf visitors). Undefined when neither is there, such as on a local dev server.
export function visitorCountry(headers: Record<string, string | undefined> | undefined): string | undefined {
  if (!headers) return undefined;
  const get = (name: string) => headers[name] ?? headers[name.toLowerCase()] ?? Object.entries(headers).find(([k]) => k.toLowerCase() === name)?.[1];
  const valid = (code: unknown) => (typeof code === "string" && /^[A-Za-z]{2}$/.test(code) ? code.toUpperCase() : undefined);

  const geo = get("x-nf-geo");
  if (geo) {
    try {
      const parsed = JSON.parse(Buffer.from(geo, "base64").toString("utf8"));
      const code = valid(parsed?.country?.code);
      if (code) return code;
    } catch {
      // Not base64 JSON: fall through to the plain header.
    }
  }
  return valid(get("x-country"));
}

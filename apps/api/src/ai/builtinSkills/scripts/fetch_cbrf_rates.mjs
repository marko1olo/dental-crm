export default async function run(args, dente) {
  const targetUrl = typeof args.endpointUrl === "string" && args.endpointUrl.length > 0
    ? args.endpointUrl
    : "https://www.cbr-xml-daily.ru/daily_json.js";
  const res = await dente.fetch(targetUrl, { method: "GET" });
  return {
    ok: res.ok,
    status: res.status,
    sourceUrl: targetUrl,
    rates: res.json ?? res.text,
  };
}
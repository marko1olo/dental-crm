export default async function run(args, dente) {
  const inn = String(args.inn ?? "").trim();
  if (!/^\d{10,12}$/.test(inn)) {
    return { ok: false, error: "Требуется ИНН из 10 или 12 цифр" };
  }
  const targetUrl = typeof args.endpointUrl === "string" && args.endpointUrl.length > 0
    ? args.endpointUrl
    : "https://suggestions.dadata.ru/suggestions/api/4_1/rs/findById/party";
  const secretKey = typeof args.secretKey === "string" && args.secretKey.length > 0
    ? args.secretKey
    : "lookup.dadataApiKey";
  const res = await dente.fetch(targetUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": "Token ${vault:" + secretKey + "}",
    },
    body: JSON.stringify({ query: inn }),
  });
  return {
    ok: res.ok,
    status: res.status,
    inn,
    payload: res.json ?? res.text,
  };
}
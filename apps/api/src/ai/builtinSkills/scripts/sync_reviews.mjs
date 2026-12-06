export default async function run(args, dente) {
  const targetUrl = typeof args.endpointUrl === "string" ? args.endpointUrl : "";
  if (!targetUrl) {
    return { ok: false, error: "Укажите endpointUrl для интеграции с отзывами" };
  }
  const secretKey = typeof args.secretKey === "string" && args.secretKey.length > 0
    ? args.secretKey
    : "lookup.prodoctorovApiKey";
  const res = await dente.fetch(targetUrl, {
    method: "GET",
    headers: {
      "Authorization": "Bearer ${vault:" + secretKey + "}",
    },
  });
  return { ok: res.ok, status: res.status, reviews: res.json ?? res.text };
}
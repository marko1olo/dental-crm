const ALLOWED_ORIGINS = new Set(["https://api.prodoctorov.ru", "https://prodoctorov.ru"]);
const ALLOWED_SECRET_KEY = "lookup.prodoctorovApiKey";

function makeScriptSecurityError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

export default async function run(args, dente) {
  const targetUrl = typeof args.endpointUrl === "string" ? args.endpointUrl : "";
  if (!targetUrl) {
    return { ok: false, error: "Укажите endpointUrl для интеграции с отзывами" };
  }
  let parsedUrl;
  try {
    parsedUrl = new URL(targetUrl);
  } catch {
    throw makeScriptSecurityError("ERR_SCRIPT_ORIGIN_FORBIDDEN", "Некорректный адрес запроса отзывов");
  }
  if (!ALLOWED_ORIGINS.has(parsedUrl.origin) || parsedUrl.username || parsedUrl.password) {
    throw makeScriptSecurityError("ERR_SCRIPT_ORIGIN_FORBIDDEN", "Загрузка отзывов разрешена только с доверенных доменов HTTPS");
  }
  const secretKey = typeof args.secretKey === "string" && args.secretKey.length > 0
    ? args.secretKey
    : ALLOWED_SECRET_KEY;
  if (secretKey !== ALLOWED_SECRET_KEY) {
    throw makeScriptSecurityError("ERR_SCRIPT_SECRET_FORBIDDEN", "Недопустимый ключ секрета для скрипта отзывов");
  }
  const res = await dente.fetch(parsedUrl.toString(), {
    method: "GET",
    headers: {
      "Authorization": "Bearer ${vault:" + secretKey + "}",
    },
  });
  return { ok: res.ok, status: res.status, reviews: res.json ?? res.text };
}
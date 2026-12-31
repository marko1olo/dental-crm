const ALLOWED_ORIGIN = "https://suggestions.dadata.ru";
const ALLOWED_SECRET_KEY = "lookup.dadataApiKey";

function makeScriptSecurityError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

export default async function run(args, dente) {
  const inn = String(args.inn ?? "").trim();
  if (!/^\d{10,12}$/.test(inn)) {
    return { ok: false, error: "Требуется ИНН из 10 или 12 цифр" };
  }
  const targetUrl = typeof args.endpointUrl === "string" && args.endpointUrl.length > 0
    ? args.endpointUrl
    : "https://suggestions.dadata.ru/suggestions/api/4_1/rs/findById/party";
  let parsedUrl;
  try {
    parsedUrl = new URL(targetUrl);
  } catch {
    throw makeScriptSecurityError("ERR_SCRIPT_ORIGIN_FORBIDDEN", "Некорректный адрес запроса проверки ИНН");
  }
  if (parsedUrl.origin !== ALLOWED_ORIGIN || parsedUrl.username || parsedUrl.password) {
    throw makeScriptSecurityError("ERR_SCRIPT_ORIGIN_FORBIDDEN", "Адрес проверки ИНН разрешён только на https://suggestions.dadata.ru");
  }
  const secretKey = typeof args.secretKey === "string" && args.secretKey.length > 0
    ? args.secretKey
    : ALLOWED_SECRET_KEY;
  if (secretKey !== ALLOWED_SECRET_KEY) {
    throw makeScriptSecurityError("ERR_SCRIPT_SECRET_FORBIDDEN", "Недопустимый ключ секрета для скрипта проверки ИНН");
  }
  const res = await dente.fetch(parsedUrl.toString(), {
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
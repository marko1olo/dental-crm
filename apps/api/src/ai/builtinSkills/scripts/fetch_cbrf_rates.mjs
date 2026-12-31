function decodeXmlEntities(raw) {
  return raw
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function parseStrictRuDecimal(raw) {
  if (typeof raw !== "string") return null;
  const normalized = raw.trim().replace(/\s+/g, "").replace(",", ".");
  if (!/^\d+(?:\.\d+)?$/.test(normalized)) return null;
  const value = Number(normalized);
  return Number.isFinite(value) ? value : null;
}

function extractXmlTag(block, tagName) {
  const match = new RegExp(`<${tagName}>([\\s\\S]*?)</${tagName}>`, "i").exec(block);
  return match && typeof match[1] === "string" ? decodeXmlEntities(match[1].trim()) : null;
}

export function parseCbrfXmlDaily(xmlText) {
  if (typeof xmlText !== "string" || !/<ValCurs\b/i.test(xmlText)) {
    throw new Error("Некорректный ответ ЦБ РФ: ожидался XML с корневым элементом ValCurs");
  }
  const dateMatch = /<ValCurs\b[^>]*\bDate=["']([^"']+)["']/i.exec(xmlText);
  const date = dateMatch && dateMatch[1] ? dateMatch[1].trim() : null;
  const currencies = {};
  const valuteRe = /<Valute\b[^>]*>([\s\S]*?)<\/Valute>/gi;
  let count = 0;
  for (const match of xmlText.matchAll(valuteRe)) {
    const block = match[1] ?? "";
    const charCode = extractXmlTag(block, "CharCode");
    const numCode = extractXmlTag(block, "NumCode");
    const name = extractXmlTag(block, "Name");
    const nominal = parseStrictRuDecimal(extractXmlTag(block, "Nominal"));
    const value = parseStrictRuDecimal(extractXmlTag(block, "Value"));
    const vunitRateRaw = extractXmlTag(block, "VunitRate");
    const parsedVunitRate = vunitRateRaw !== null ? parseStrictRuDecimal(vunitRateRaw) : null;
    if (!charCode || nominal === null || nominal <= 0 || value === null) {
      throw new Error(`Повреждённая запись валюты в XML ЦБ РФ (${charCode ?? "unknown"})`);
    }
    const unitRate = parsedVunitRate !== null ? parsedVunitRate : value / nominal;
    currencies[charCode] = {
      charCode,
      numCode,
      name,
      nominal,
      value,
      unitRate,
    };
    count += 1;
  }
  if (count === 0) {
    throw new Error("Ответ ЦБ РФ не содержит записей Valute");
  }
  return { date, count, currencies };
}

const ALLOWED_ORIGIN = "https://www.cbr.ru";

export default async function run(args, dente) {
  const targetUrl = typeof args.endpointUrl === "string" && args.endpointUrl.length > 0
    ? args.endpointUrl
    : "https://www.cbr.ru/scripts/XML_daily.asp";
  let parsedUrl;
  try {
    parsedUrl = new URL(targetUrl);
  } catch {
    const err = new Error("Некорректный адрес запроса курсов ЦБ РФ");
    err.code = "ERR_SCRIPT_ORIGIN_FORBIDDEN";
    throw err;
  }
  if (parsedUrl.origin !== ALLOWED_ORIGIN || parsedUrl.username || parsedUrl.password) {
    const err = new Error("Курсы ЦБ РФ разрешено запрашивать только с https://www.cbr.ru");
    err.code = "ERR_SCRIPT_ORIGIN_FORBIDDEN";
    throw err;
  }
  const res = await dente.fetch(parsedUrl.toString(), { method: "GET" });
  if (!res.ok) {
    throw new Error(`ЦБ РФ вернул ошибку HTTP ${res.status} (${parsedUrl.toString()})`);
  }
  const xmlText = typeof res.text === "string" ? res.text : "";
  const parsed = parseCbrfXmlDaily(xmlText);
  return {
    ok: true,
    status: res.status,
    sourceUrl: parsedUrl.toString(),
    charset: typeof res.charset === "string" ? res.charset : "windows-1251",
    date: parsed.date,
    count: parsed.count,
    rates: parsed.currencies,
  };
}
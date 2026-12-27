/**
 * ═══════════════════════════════════════════════════════════════════════════
 * VISUAL DIGITAL SIGNATURE STAMP GENERATOR (ГОСТ Р 7.0.97-2016 РАЗД. 5.23)
 * Renders official dynamic blue electronic signature stamps for clinical and
 * financial documents (043/u, informed consents, treatment plans, acts).
 * ═══════════════════════════════════════════════════════════════════════════
 */

import { z } from "zod";
import { formatDateRu } from "../datetime/index.js";
import { DEFAULT_CLINIC_TIMEZONE, resolveClinicTimeZone } from "../time/clinicTime.js";

const dateLikeSchema = z
	.union([z.string(), z.date()])
	.transform((val) => (val instanceof Date ? val.toISOString() : val.trim()));

const optionalDateLikeSchema = z
	.union([z.string(), z.date()])
	.optional()
	.transform((val) =>
		val instanceof Date
			? val.toISOString()
			: typeof val === "string" && val.trim().length > 0
				? val.trim()
				: undefined,
	);

export const visualSignatureStampParamsSchema = z.object({
	certificateSerialNumber: z.string().trim().optional(),
	certificateSubject: z.string().trim().min(1, "Владелец сертификата обязателен"),
	certificateIssuer: z.string().trim().optional(),
	validFrom: optionalDateLikeSchema,
	validTo: optionalDateLikeSchema,
	signedAt: optionalDateLikeSchema,
	signatureType: z.enum(["ukep", "unep", "simple", "draft"]).default("ukep"),
	organizationName: z.string().trim().optional(),
	documentId: z.string().trim().optional(),
	timeZone: z.string().trim().optional(),
}).strict();
export type VisualSignatureStampParams = z.input<typeof visualSignatureStampParamsSchema>;
export type VisualSignatureStampOutput = z.infer<typeof visualSignatureStampParamsSchema>;

function escapeXml(value: string): string {
	return value
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;")
		.replaceAll("'", "&#039;");
}

function formatStampDateRu(isoString: string, timeZone?: string | undefined): string {
	const formatted = formatDateRu(isoString, timeZone);
	return formatted === "—" ? isoString : formatted;
}

const SHORT_TZ_LABELS_RU: Readonly<Record<string, string>> = {
	"Europe/Kaliningrad": "КЛГ",
	"Europe/Moscow": "МСК",
	"Europe/Samara": "САМ",
	"Asia/Yekaterinburg": "ЕКТ",
	"Asia/Omsk": "ОМС",
	"Asia/Krasnoyarsk": "КРС",
	"Asia/Irkutsk": "ИРК",
	"Asia/Yakutsk": "ЯКТ",
	"Asia/Vladivostok": "ВЛД",
	"Asia/Magadan": "МГД",
	"Asia/Kamchatka": "КАМ",
};

function formatDateTimeRu(isoString: string, timeZone?: string | undefined): string {
	const d = new Date(isoString);
	if (Number.isNaN(d.getTime())) return isoString;
	const resolvedTz = resolveClinicTimeZone(timeZone ?? DEFAULT_CLINIC_TIMEZONE);
	const formatter = new Intl.DateTimeFormat("ru-RU", {
		timeZone: resolvedTz,
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
		hour: "2-digit",
		minute: "2-digit",
		second: "2-digit",
		hour12: false,
	});
	const parts = formatter.formatToParts(d);
	const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
	const hour = map.hour === "24" ? "00" : map.hour;
	const tzSuffix = SHORT_TZ_LABELS_RU[resolvedTz] ?? resolvedTz;
	return `${map.day}.${map.month}.${map.year} ${hour}:${map.minute}:${map.second} (${tzSuffix})`;
}

/**
 * Генерирует HTML официального визуального синего штампа электронной подписи
 * строго по ГОСТ Р 7.0.97-2016 (раздел 5.23 "Отметка об электронной подписи"),
 * методическим рекомендациям Минцифры России, а также штампов ПЭП врача и ЧЕРНОВИК (Мандат 8e).
 */
export function renderDigitalSignatureStampHtml(params: VisualSignatureStampParams): string {
	const parsed = visualSignatureStampParamsSchema.parse(params);

	const validFromRu = parsed.validFrom ? formatStampDateRu(parsed.validFrom, parsed.timeZone) : null;
	const validToRu = parsed.validTo ? formatStampDateRu(parsed.validTo, parsed.timeZone) : null;
	const signedAtRu = parsed.signedAt ? formatDateTimeRu(parsed.signedAt, parsed.timeZone) : null;

	if (parsed.signatureType === "draft") {
		return `<!-- BEGIN_GOST_SIGNATURE_STAMP -->
<div class="gost-digital-stamp gost-stamp-draft" style="
  box-sizing: border-box;
  display: inline-block;
  border: 2px dashed #64748b;
  border-radius: 4px;
  padding: 8px 12px;
  background-color: #f8fafc;
  color: #334155;
  font-family: 'PT Astra Sans', Arial, Helvetica, sans-serif;
  font-size: 8pt;
  line-height: 1.3;
  width: 100%;
  max-width: 380px;
  margin: 10px 0;
  text-align: left;
  page-break-inside: avoid;
">
  <div style="
    display: flex;
    align-items: center;
    gap: 8px;
    border-bottom: 1px dashed #64748b;
    padding-bottom: 4px;
    margin-bottom: 6px;
  ">
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" style="flex-shrink: 0;" aria-label="Черновик">
      <path d="M14 2H6C4.89543 2 4 2.89543 4 4V20C4 21.1046 4.89543 22 6 22H18C19.1046 22 20 21.1046 20 20V8L14 2Z" stroke="#475569" stroke-width="1.6" stroke-linejoin="round"/>
      <path d="M14 2V8H20" stroke="#475569" stroke-width="1.6" stroke-linejoin="round"/>
      <path d="M16 13H8" stroke="#475569" stroke-width="1.6" stroke-linecap="round"/>
      <path d="M16 17H8" stroke="#475569" stroke-width="1.6" stroke-linecap="round"/>
      <path d="M10 9H8" stroke="#475569" stroke-width="1.6" stroke-linecap="round"/>
    </svg>
    <div style="flex: 1;">
      <div style="font-size: 8.5pt; font-weight: 800; text-transform: uppercase; letter-spacing: 0.3px; line-height: 1.15; color: #334155;">
        ПРЕДВАРИТЕЛЬНЫЙ ПРОСМОТР / ЧЕРНОВИК
      </div>
      <div style="font-size: 6.5pt; font-weight: 600; color: #64748b; text-transform: uppercase; margin-top: 1px;">
        ПРИЁМ НЕ ЗАКРЫТ &bull; ДОКУМЕНТ НЕ ИМЕЕТ ЮРИДИЧЕСКОЙ СИЛЫ
      </div>
    </div>
  </div>

  <div style="font-size: 7.5pt; color: #475569;">
    <div style="margin-bottom: 2px;">
      <strong>Врач:</strong> ${escapeXml(parsed.certificateSubject)}
    </div>
    ${
			signedAtRu
				? `<div style="margin-bottom: 2px;">
      <strong>Сформирован:</strong> ${escapeXml(signedAtRu)}
    </div>`
				: ""
		}
    <div style="margin-top: 3px; padding-top: 2px; border-top: 1px dotted rgba(100,116,139,0.3); font-size: 7pt; color: #64748b;">
      Для придания юридической силы приём должен быть закрыт и подписан врачом.
    </div>
  </div>
</div>
<!-- END_GOST_SIGNATURE_STAMP -->`;
	}

	if (parsed.signatureType === "simple") {
		return `<!-- BEGIN_GOST_SIGNATURE_STAMP -->
<div class="gost-digital-stamp gost-stamp-simple" style="
  box-sizing: border-box;
  display: inline-block;
  border: 2px solid #0d9488;
  border-radius: 4px;
  padding: 8px 12px;
  background-color: #f0fdfa;
  color: #0f766e;
  font-family: 'PT Astra Sans', Arial, Helvetica, sans-serif;
  font-size: 8pt;
  line-height: 1.3;
  width: 100%;
  max-width: 380px;
  margin: 10px 0;
  text-align: left;
  page-break-inside: avoid;
">
  <div style="
    display: flex;
    align-items: center;
    gap: 8px;
    border-bottom: 1px solid #0d9488;
    padding-bottom: 4px;
    margin-bottom: 6px;
  ">
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" style="flex-shrink: 0;" aria-label="ПЭП врача">
      <path d="M12 2L4 5V11C4 16.52 7.41 21.61 12 22.88C16.59 21.61 20 16.52 20 11V5L12 2Z" fill="#0d9488" fill-opacity="0.12" stroke="#0d9488" stroke-width="1.6" stroke-linejoin="round"/>
      <path d="M9 12L11 14L15 10" stroke="#0d9488" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
    <div style="flex: 1;">
      <div style="font-size: 8.5pt; font-weight: 800; text-transform: uppercase; letter-spacing: 0.3px; line-height: 1.15; color: #0f766e;">
        ДОКУМЕНТ ПОДПИСАН ВРАЧОМ
      </div>
      <div style="font-size: 6.5pt; font-weight: 600; color: #115e59; text-transform: uppercase; margin-top: 1px;">
        ПРОСТАЯ ЭЛЕКТРОННАЯ ПОДПИСЬ (ПЭП) &bull; ПОДТВЕРЖДЕНО ВРАЧОМ
      </div>
    </div>
  </div>

  <div style="font-size: 7.5pt; color: #134e4a;">
    <div style="margin-bottom: 2px;">
      <strong>Лечащий врач:</strong> ${escapeXml(parsed.certificateSubject)}
    </div>
    ${
			parsed.certificateSerialNumber
				? `<div style="margin-bottom: 2px; word-break: break-all;">
      <strong>Идентификатор:</strong> ${escapeXml(parsed.certificateSerialNumber)}
    </div>`
				: ""
		}
    ${
			signedAtRu
				? `<div style="margin-top: 3px; padding-top: 2px; border-top: 1px dashed rgba(13,148,136,0.3); font-size: 7pt;">
      <strong>Подписано:</strong> ${escapeXml(signedAtRu)}
    </div>`
				: ""
		}
    <div style="margin-top: 2px; font-size: 6.5pt; color: #115e59;">
      Подтверждено учетной записью врача в медицинской информационной системе
    </div>
  </div>
</div>
<!-- END_GOST_SIGNATURE_STAMP -->`;
	}

	const signatureTypeLabel =
		parsed.signatureType === "ukep"
			? "Усиленная квалифицированная электронная подпись (УКЭП)"
			: "Усиленная неквалифицированная электронная подпись (УНЭП)";

	// Традиционный синий цвет штампа Госуслуг и Минздрава: #003399
	return `<!-- BEGIN_GOST_SIGNATURE_STAMP -->
<div class="gost-digital-stamp" style="
  box-sizing: border-box;
  display: inline-block;
  border: 2px solid #003399;
  border-radius: 4px;
  padding: 8px 12px;
  background-color: #f4f8ff;
  color: #003399;
  font-family: 'PT Astra Sans', Arial, Helvetica, sans-serif;
  font-size: 8pt;
  line-height: 1.3;
  width: 100%;
  max-width: 380px;
  margin: 10px 0;
  text-align: left;
  page-break-inside: avoid;
">
  <div style="
    display: flex;
    align-items: center;
    gap: 8px;
    border-bottom: 1px solid #003399;
    padding-bottom: 4px;
    margin-bottom: 6px;
  ">
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" style="flex-shrink: 0;" aria-label="Герб / ЭЦП">
      <path d="M12 2L4 5V11C4 16.52 7.41 21.61 12 22.88C16.59 21.61 20 16.52 20 11V5L12 2Z" fill="#003399" fill-opacity="0.12" stroke="#003399" stroke-width="1.6" stroke-linejoin="round"/>
      <path d="M9 12L11 14L15 10" stroke="#003399" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
    <div style="flex: 1;">
      <div style="font-size: 8.5pt; font-weight: 800; text-transform: uppercase; letter-spacing: 0.3px; line-height: 1.15; color: #003399;">
        ДОКУМЕНТ ПОДПИСАН ЭЛЕКТРОННОЙ ПОДПИСЬЮ
      </div>
      <div style="font-size: 6.5pt; font-weight: 600; color: #002266; text-transform: uppercase; margin-top: 1px;">
        ${escapeXml(signatureTypeLabel)}
      </div>
    </div>
  </div>

  <div style="font-size: 7.5pt; color: #002266;">
    <div style="margin-bottom: 2px; word-break: break-all;">
      <strong>Сертификат:</strong> ${escapeXml(parsed.certificateSerialNumber || "НЕДОСТУПЕН")}
    </div>
    <div style="margin-bottom: 2px; word-break: break-word;">
      <strong>Владелец:</strong> ${escapeXml(parsed.certificateSubject)}
    </div>
    ${
			parsed.certificateIssuer
				? `<div style="margin-bottom: 2px; word-break: break-word;">
      <strong>Кем выдан:</strong> ${escapeXml(parsed.certificateIssuer)}
    </div>`
				: ""
		}
    ${
			validFromRu && validToRu
				? `<div style="margin-bottom: 2px;">
      <strong>Действителен:</strong> с ${escapeXml(validFromRu)} по ${escapeXml(validToRu)}
    </div>`
				: ""
		}
    ${
			signedAtRu
				? `<div style="margin-top: 3px; padding-top: 2px; border-top: 1px dashed rgba(0,51,153,0.3); font-size: 7pt;">
      <strong>Подписано:</strong> ${escapeXml(signedAtRu)}
    </div>`
				: ""
		}
  </div>
</div>
<!-- END_GOST_SIGNATURE_STAMP -->`;
}

/**
 * Инжектирует визуальный синий штамп электронной подписи в HTML документа.
 * Находит место подписи врача/клиники (signature-right / signatures) и замещает
 * бумажные прочерки «Подпись: _________ / _________ /» официальным штампом.
 */
export function injectVisualSignatureStampIntoHtml(
	html: string,
	stampHtml: string,
): string {
	if (!html || !stampHtml) return html;

	// Если в документе уже есть предварительный штамп (черновик или ПЭП), а поступает финальный штамп УКЭП/УНЭП — заменяем его на месте
	const existingStampBlockRegex =
		/<!-- BEGIN_GOST_SIGNATURE_STAMP -->[\s\S]*?<!-- END_GOST_SIGNATURE_STAMP -->/;
	if (existingStampBlockRegex.test(html)) {
		const hasPreliminaryStamp =
			html.includes("gost-stamp-draft") || html.includes("gost-stamp-simple");
		const incomingIsPreliminary =
			stampHtml.includes("gost-stamp-draft") ||
			stampHtml.includes("gost-stamp-simple");
		if (hasPreliminaryStamp && !incomingIsPreliminary) {
			return html.replace(existingStampBlockRegex, stampHtml);
		}
		return html;
	}

	// Если штамп уже внедрен — не дублируем
	if (
		html.includes("BEGIN_GOST_SIGNATURE_STAMP") ||
		html.includes('<div class="gost-digital-stamp"')
	) {
		return html;
	}

	// 1a. Специальный случай: если в левой колонке Врач / Клиника, а в правой Лаборатория или Пациент (наряд ЗТЛ / расписки)
	const signatureLeftDoctorRegex = /(<section class="signature-column signature-left">[\s\S]*?(?:Врач|Администратор|Исполнитель)[\s\S]*?)(<\/section>[\s\S]*?<section class="signature-column signature-right">[\s\S]*?(?:Лаборатория|Пациент|Заказчик)[\s\S]*?<\/section>)/i;
	if (signatureLeftDoctorRegex.test(html)) {
		return html.replace(signatureLeftDoctorRegex, (_match, leftContent, rest) => {
			const cleanedLeft = leftContent
				.replace(/<p class="signature-line">[\s\S]*?<\/p>/gi, "")
				.replace(/<p class="signature-subtext">[\s\S]*?<\/p>/gi, "")
				.replace(/<p class="signature-stamps">[\s\S]*?<\/p>/gi, "");
			return `${cleanedLeft}\n${stampHtml}\n${rest}`;
		});
	}

	// 1b. Стандартный случай: подпись врача / представителя клиники находится в signature-right (планы лечения, ИДС, выписки)
	const signatureRightRegex = /(<section class="signature-column signature-right">[\s\S]*?)(<\/section>)/i;
	if (signatureRightRegex.test(html)) {
		return html.replace(signatureRightRegex, (_match, before, closing) => {
			// Убираем пустые линии для ручной подписи и М.П.
			const cleanedBefore = before
				.replace(/<p class="signature-line">[\s\S]*?<\/p>/gi, "")
				.replace(/<p class="signature-subtext">[\s\S]*?<\/p>/gi, "")
				.replace(/<p class="signature-stamps">[\s\S]*?<\/p>/gi, "");
			return `${cleanedBefore}\n${stampHtml}\n${closing}`;
		});
	}

	// 2. Поиск колонок подписи в справках КНД 1151156 (блок .signatures с .sign-col)
	const signColRegex = /(<div class="signatures">[\s\S]*?<div class="sign-col">[\s\S]*?<\/div>\s*)(<div class="sign-col">[\s\S]*?)(<\/div>\s*<\/div>)/i;
	if (signColRegex.test(html)) {
		return html.replace(signColRegex, (_match, leftCol, rightCol, closing) => {
			const cleanedRight = rightCol
				.replace(/<div class="sign-line"><\/div>/gi, "")
				.replace(/<div style="text-align:\s*right;">М\.П\.[^<]*<\/div>/gi, "");
			return `${leftCol}<div class="sign-col">\n${stampHtml}\n${cleanedRight}${closing}`;
		});
	}

	// 3. Поиск блока подписи Исполнителя в таблице реквизитов договора и акта выполненных работ (ПП РФ № 736 / Номенклатура № 804н)
	const contractExecutorRegex = /(<td[^>]*>[\s\S]*?<strong>\s*(?:УСЛУГИ СДАЛ \()?ИСПОЛНИТЕЛЬ:?\)?\s*<\/strong>[\s\S]*?)(_{5,}[^\n<]*(?:<span class="stamp-seal">М\.П\.<\/span>)?|___________________[^\n<]*)/i;
	if (contractExecutorRegex.test(html)) {
		return html.replace(contractExecutorRegex, (_match, before) => {
			return `${before}\n<div style="margin-top: 8px;">${stampHtml}</div>`;
		});
	}

	// 4. Поиск целевого блока врача/руководителя (.sig-box / .sign-box) в клинических формах (Форма 043/у, ИДС 1051н, 043-1/у, 037/у, 003-В/у, первичный пакет)
	const doctorSigBoxRegex = /(<div class="sig(?:n)?-box"[^>]*>(?:(?!<div class="sig(?:n)?-box")[\s\S])*?(?:Лечащий врач|Врач-стоматолог|Врач-ортодонт|Врач-рентгенолог|Главный врач|Заведующий|Руководитель|Врач, проводивший|Врач|ИСПОЛНИТЕЛЬ)[\s\S]*?)(<\/div>)/i;
	if (doctorSigBoxRegex.test(html)) {
		return html.replace(doctorSigBoxRegex, (_match, before, closing) => {
			const cleaned = before
				.replace(/<div class="sig(?:n)?-line"><\/div>/gi, "")
				.replace(/<div class="sign-hint">[^<]*<\/div>/gi, "")
				.replace(/<span class="stamp-seal">М\.П\.<\/span>/gi, "");
			return `${cleaned}\n<div style="margin-top: 8px;">${stampHtml}</div>\n${closing}`;
		});
	}

	// 5. Поиск блока signature-row / signatures-row / sig-box в клинических формах Минздрава
	const signatureRowRegex = /(<div class="signature(?:s)?-row"[\s\S]*?<div class="sig(?:n)?-box">[\s\S]*?)(<\/div>\s*<\/div>)/i;
	if (signatureRowRegex.test(html)) {
		return html.replace(signatureRowRegex, (_match, before, closing) => {
			const cleaned = before
				.replace(/<div class="sig(?:n)?-line"><\/div>/gi, "")
				.replace(/<div class="sign-hint">[^<]*<\/div>/gi, "")
				.replace(/<span class="stamp-seal">М\.П\.<\/span>/gi, "");
			return `${cleaned}\n<div style="margin-top: 8px;">${stampHtml}</div>\n${closing}`;
		});
	}

	// 6. Поиск секции ИДС sign-block врача
	const signBlockRegex = /(<div class="sign-block">[\s\S]*?Врач[\s\S]*?)(<\/div>)/i;
	if (signBlockRegex.test(html)) {
		return html.replace(signBlockRegex, (_match, before, closing) => {
			const cleaned = before
				.replace(/<div class="sig-line"><\/div>/gi, "")
				.replace(/<div style="font-size:7\.5pt;[^>]*>\(подпись[^<]*<\/div>/gi, "");
			return `${cleaned}\n${stampHtml}\n${closing}`;
		});
	}

	// 7. Поиск стандартного блока signatures
	const signaturesRegex = /(<div class="signatures">[\s\S]*?)(<\/div>)/i;
	if (signaturesRegex.test(html)) {
		return html.replace(signaturesRegex, (_match, content, closing) => {
			return `${content}\n<div style="margin-top: 12px; text-align: right;">${stampHtml}</div>\n${closing}`;
		});
	}

	// 8. Поиск окончания тела документа перед </body>
	if (html.includes("</body>")) {
		return html.replace("</body>", `<div style="margin: 20px 0; text-align: right;">${stampHtml}</div>\n</body>`);
	}

	// 9. Fallback: просто дописать в конец
	return `${html}\n${stampHtml}`;
}

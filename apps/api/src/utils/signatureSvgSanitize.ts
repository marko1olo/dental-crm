/**
 * SSOT-санитайзер клиентской SVG-подписи перед сохранением в БД (P0 XSS defense).
 *
 * Построен на строгом XML-парсере `sax` (strict mode) + allowlist тегов и атрибутов,
 * а не на regex-blacklist:
 * - отклоняет DTD/ENTITY/PI/CDATA (защита от XXE и entity expansion);
 * - отклоняет `<script>`, `<foreignObject>`, `<iframe>`, `<object>`, `<embed>`,
 *   `<animate>`, `<set>`, `<use>`, `<filter>`, `<style>`, `<a>`, `<img>` и любые теги вне allowlist;
 * - отклоняет `style`, `on*`-обработчики и опасные схемы (`javascript:`, `vbscript:`, `data:`, `expression(`, `url(`);
 * - `href`/`xlink:href` разрешены строго на `<image>` (если `allowImageTag !== false`) и строго для растровых
 *   `data:image/(png|jpeg|jpg|webp|gif);base64,...` (запрещены `data:image/svg+xml`, `http(s)://`, `//`, `#`);
 * - жёсткий лимит размера против DoS;
 * - валидный `<svg>…</svg>` возвращается байт-в-байт без пересериализации.
 */
import sax from "sax";

export const DEFAULT_MAX_SIGNATURE_SVG_LENGTH = 128 * 1024;
export const DEFAULT_MAX_RASTER_SIGNATURE_LENGTH = 512 * 1024;

export type SanitizeSignatureSvgOptions = {
	readonly allowRasterDataUri?: boolean | undefined;
	readonly allowImageTag?: boolean | undefined;
	readonly maxLength?: number | undefined;
	readonly maxRasterLength?: number | undefined;
};

export type SanitizeSignatureSvgResult =
	| { readonly ok: true; readonly value: string | undefined }
	| { readonly ok: false; readonly message: string };

const BASE_ALLOWED_TAGS = new Set([
	"svg",
	"g",
	"path",
	"rect",
	"circle",
	"ellipse",
	"line",
	"polyline",
	"polygon",
	"text",
	"tspan",
	"title",
	"desc",
]);

const ALLOWED_ATTRS = new Set([
	"id",
	"class",
	"xmlns",
	"xmlns:xlink",
	"href",
	"xlink:href",
	"viewbox",
	"version",
	"x",
	"y",
	"width",
	"height",
	"cx",
	"cy",
	"r",
	"rx",
	"ry",
	"x1",
	"x2",
	"y1",
	"y2",
	"d",
	"points",
	"fill",
	"fill-opacity",
	"fill-rule",
	"stroke",
	"stroke-width",
	"stroke-linecap",
	"stroke-linejoin",
	"stroke-dasharray",
	"stroke-dashoffset",
	"stroke-miterlimit",
	"stroke-opacity",
	"opacity",
	"transform",
	"preserveaspectratio",
	"text-anchor",
	"font-family",
	"font-size",
	"font-weight",
	"font-style",
	"dominant-baseline",
	"letter-spacing",
	"word-spacing",
	"role",
	"aria-label",
	"aria-hidden",
]);

const RASTER_DATA_URI_RE =
	/^data:image\/(png|jpe?g|webp|gif);base64,([A-Za-z0-9+/=\r\n\s]+)$/i;

const DANGEROUS_ATTR_VALUE_RE =
	/(?:javascript:|vbscript:|data:|expression\(|url\()/i;

function normalizeForProtocolCheck(value: string): string {
	// Strip ASCII whitespace and control chars (catches `java\tscript:`, `j\navascript:`).
	let out = "";
	for (let i = 0; i < value.length; i += 1) {
		const code = value.charCodeAt(i);
		if (code > 32 && code !== 127) {
			out += value[i];
		}
	}
	return out.toLowerCase();
}

function readSaxAttrValue(rawAttr: string | sax.QualifiedAttribute): string {
	if (typeof rawAttr === "string") return rawAttr;
	return rawAttr.value;
}

export function sanitizeConsentSignatureSvg(
	rawSvg?: string | null,
	options: SanitizeSignatureSvgOptions = {},
): SanitizeSignatureSvgResult {
	if (!rawSvg) {
		return { ok: true, value: undefined };
	}
	const trimmed = rawSvg.trim();
	if (!trimmed) {
		return { ok: true, value: undefined };
	}

	const allowRasterDataUri = options.allowRasterDataUri ?? true;
	const allowImageTag = options.allowImageTag ?? true;
	const maxLength = options.maxLength ?? DEFAULT_MAX_SIGNATURE_SVG_LENGTH;
	const maxRasterLength =
		options.maxRasterLength ?? DEFAULT_MAX_RASTER_SIGNATURE_LENGTH;

	if (trimmed.toLowerCase().startsWith("data:")) {
		if (!allowRasterDataUri) {
			return {
				ok: false,
				message:
					"Растровые data:-ссылки не допускаются в этом поле SVG-подписи.",
			};
		}
		if (trimmed.length > maxRasterLength) {
			return {
				ok: false,
				message:
					"Размер изображения подписи превышает допустимый предел.",
			};
		}
		const base64Match = RASTER_DATA_URI_RE.exec(trimmed);
		if (!base64Match) {
			return {
				ok: false,
				message:
					"Недопустимый формат data:image подписи (разрешены только PNG/JPEG/WEBP/GIF base64).",
			};
		}
		const subtype = (base64Match[1] ?? "png").toLowerCase();
		const base64Body = (base64Match[2] ?? "").replace(/\s+/g, "");
		if (!base64Body) {
			return { ok: false, message: "Пустое изображение подписи." };
		}
		if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64Body)) {
			return {
				ok: false,
				message: "Некорректные base64-данные изображения подписи.",
			};
		}
		const safeDataUri = `data:image/${subtype};base64,${base64Body}`;
		return {
			ok: true,
			value: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 155" width="360" height="155"><image href="${safeDataUri}" width="360" height="155"/></svg>`,
		};
	}

	if (trimmed.length > maxLength) {
		return {
			ok: false,
			message: "Размер векторной подписи превышает допустимый предел.",
		};
	}

	if (!/^<svg(?:\s|>)/i.test(trimmed) || !/<\/svg>\s*$/i.test(trimmed)) {
		return {
			ok: false,
			message: "Некорректная структура SVG-подписи: ожидается корневой элемент <svg>…</svg>.",
		};
	}

	if (
		trimmed.includes("<!") ||
		trimmed.includes("<?") ||
		trimmed.includes("]]>")
	) {
		return {
			ok: false,
			message:
				"Недопустимые XML-директивы, комментарии или секции в SVG-подписи.",
		};
	}

	const parser = sax.parser(true, {});
	let rootCount = 0;
	let openDepth = 0;
	let failed: string | null = null;

	parser.ondoctype = () => {
		if (!failed) {
			failed = "Недопустимая директива DOCTYPE в SVG-подписи.";
		}
	};

	parser.onprocessinginstruction = () => {
		if (!failed) {
			failed = "Недопустимая инструкция обработки XML в SVG-подписи.";
		}
	};

	parser.onopentag = (node) => {
		if (failed) return;
		const fullTag = node.name.toLowerCase();
		const tagName = fullTag.includes(":")
			? (fullTag.split(":").pop() ?? fullTag)
			: fullTag;

		if (openDepth === 0) {
			rootCount += 1;
			if (rootCount > 1 || tagName !== "svg") {
				failed = "Корневым элементом подписи должен быть единственный <svg>.";
				return;
			}
		}

		const isAllowedTag =
			BASE_ALLOWED_TAGS.has(tagName) || (allowImageTag && tagName === "image");
		if (!isAllowedTag) {
			failed = `Недопустимый элемент <${node.name}> в SVG-подписи.`;
			return;
		}

		openDepth += 1;

		for (const [attrName, rawAttrValue] of Object.entries(node.attributes)) {
			const attr = attrName.toLowerCase();
			const value = readSaxAttrValue(rawAttrValue);

			if (attr.startsWith("on")) {
				failed = `Недопустимый обработчик события ${attrName} в SVG-подписи.`;
				return;
			}
			if (!ALLOWED_ATTRS.has(attr)) {
				failed = `Недопустимый атрибут ${attrName} в SVG-подписи.`;
				return;
			}
			if (attr === "href" || attr === "xlink:href") {
				if (!allowImageTag || tagName !== "image") {
					failed =
						"Атрибут href/xlink:href запрещён для этого элемента SVG-подписи.";
					return;
				}
				const compactHref = normalizeForProtocolCheck(value);
				const match = RASTER_DATA_URI_RE.exec(value.trim());
				if (!match || !compactHref.startsWith("data:image/")) {
					failed =
						"Недопустимая ссылка в SVG-подписи (разрешены только растровые data:image PNG/JPEG/WEBP/GIF base64).";
					return;
				}
				const body = (match[2] ?? "").replace(/\s+/g, "");
				if (!body || !/^[A-Za-z0-9+/]+={0,2}$/.test(body)) {
					failed = "Некорректные base64-данные внутри SVG-подписи.";
					return;
				}
				continue;
			}

			const compactVal = normalizeForProtocolCheck(value);
			if (DANGEROUS_ATTR_VALUE_RE.test(compactVal)) {
				failed = `Недопустимое значение атрибута ${attrName} в SVG-подписи.`;
				return;
			}
		}
	};

	parser.onclosetag = () => {
		if (openDepth > 0) openDepth -= 1;
	};

	parser.onerror = () => {
		if (!failed) {
			failed =
				"Некорректная структура SVG-подписи (XML-разбор не пройден).";
		}
	};

	try {
		parser.write(trimmed).close();
	} catch (err) {
		if (!failed) {
			const detail = err instanceof Error ? err.message : String(err);
			console.warn("[sanitizeConsentSignatureSvg] XML parse exception:", detail);
			return {
				ok: false,
				message: "Некорректная структура SVG-подписи (XML-разбор не пройден).",
			};
		}
		return { ok: false, message: failed };
	}

	if (failed) {
		return { ok: false, message: failed };
	}
	if (rootCount !== 1 || openDepth !== 0) {
		return { ok: false, message: "Некорректная структура SVG-подписи." };
	}

	return { ok: true, value: trimmed };
}

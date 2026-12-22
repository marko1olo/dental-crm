/**
 * SSOT-санитайзер клиентской SVG-подписи перед записью в БД.
 *
 * Валидация построена на XML-парсере (sax, строгий режим) + allowlist тегов и
 * атрибутов — не на самодельных regex-эвристиках: SAX-парсер проверяет
 * корректность структуры документа, allowlist гарантирует отсутствие
 * исполняемых элементов (<script>, <foreignObject>, <animate>, <set>,
 * <iframe>, <object>, <embed>, <filter>, <use>) и событий (on*-атрибутов).
 *
 * Контракт: легитимный <svg>…</svg> проходит байт-в-байт (возвращается
 * исходная строка, без пересериализации); растровые data:image PNG/JPEG/
 * WEBP/GIF оборачиваются в безопасный svg-конверт; всё прочее — отказ.
 */
import sax from "sax";

export type SanitizeSignatureSvgResult =
	| { ok: true; value: string | undefined }
	| { ok: false; message: string };

const ALLOWED_TAGS = new Set([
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
	"image",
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
	"aria-hidden",
]);

const SAFE_RASTER_HREF =
	/^data:image\/(?:png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=\r\n\s]+$/i;

export function sanitizeConsentSignatureSvg(
	rawSvg?: string | null,
): SanitizeSignatureSvgResult {
	if (!rawSvg) {
		return { ok: true, value: undefined };
	}
	const trimmed = rawSvg.trim();
	if (!trimmed) {
		return { ok: true, value: undefined };
	}

	if (trimmed.startsWith("data:image/")) {
		const base64Match = /^data:image\/(png|jpe?g|webp|gif);base64,([A-Za-z0-9+/=\r\n\s]+)$/i.exec(
			trimmed,
		);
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
		const safeDataUri = `data:image/${subtype};base64,${base64Body}`;
		return {
			ok: true,
			value: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 155" width="360" height="155"><image href="${safeDataUri}" width="360" height="155"/></svg>`,
		};
	}

	if (!/^<svg[\s>]/i.test(trimmed)) {
		return { ok: false, message: "Некорректная структура SVG-подписи." };
	}

	const parser = sax.parser(true, {});
	let sawRoot = false;
	let failed: string | null = null;

	parser.onopentag = (node) => {
		if (failed) return;
		const tagName = node.name.toLowerCase().replace(/^.*:/, "");
		if (!ALLOWED_TAGS.has(tagName)) {
			failed = `Недопустимый элемент <${node.name}> в SVG-подписи.`;
			return;
		}
		sawRoot = true;
		for (const [attrName, attrValue] of Object.entries(node.attributes)) {
			const attr = attrName.toLowerCase();
			const value = String(attrValue);
			if (attr.startsWith("on")) {
				failed = `Недопустимый обработчик события ${attrName} в SVG-подписи.`;
				return;
			}
			if (!ALLOWED_ATTRS.has(attr)) {
				failed = `Недопустимый атрибут ${attrName} в SVG-подписи.`;
				return;
			}
			if (attr === "href" || attr === "xlink:href") {
				const href = value.trim();
				if (!href.startsWith("#") && !SAFE_RASTER_HREF.test(href)) {
					failed =
						"Недопустимая ссылка в SVG-подписи (разрешены только якоря # и растровые data:image).";
					return;
				}
			}
		}
	};

	parser.onerror = () => {
		if (!failed) failed = "Некорректная структура SVG-подписи (XML-разбор не пройден).";
	};

	try {
		parser.write(trimmed).close();
	} catch {
		failed = "Некорректная структура SVG-подписи (XML-разбор не пройден).";
	}

	if (failed) {
		return { ok: false, message: failed };
	}
	if (!sawRoot) {
		return { ok: false, message: "Некорректная структура SVG-подписи." };
	}

	return { ok: true, value: trimmed };
}

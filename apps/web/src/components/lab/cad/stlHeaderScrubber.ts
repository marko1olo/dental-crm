/**
 * stlHeaderScrubber.ts — Клиентское обезличивание 3D-сканов (STL/PLY) перед отправкой в ЗТЛ.
 *
 * Удаляет ФИО пациента, название клиники и прочие метаданные из 80-байтового заголовка
 * бинарного STL или первой строки `solid ...` ASCII STL, не повреждая геометрию треугольников.
 */

export type ScrubbedCadFormat = "stl_binary" | "stl_ascii" | "ply" | "other";

export interface ScrubStlHeaderResult {
	readonly buffer: ArrayBuffer;
	readonly blob: Blob;
	readonly wasScrubbed: boolean;
	readonly format: ScrubbedCadFormat;
	readonly originalFileName: string;
}

const ANONYMIZED_HEADER_TAG = "DENTE-LAB-STL-ANONYMIZED";

function decodeAsciiSlice(bytes: Uint8Array, start: number, end: number): string {
	const clampedEnd = Math.min(bytes.length, end);
	let out = "";
	for (let i = start; i < clampedEnd; i += 1) {
		const code = bytes[i];
		if (code === undefined) break;
		out += String.fromCharCode(code);
	}
	return out;
}

function isLikelyAsciiStl(bytes: Uint8Array): boolean {
	if (bytes.length < 16) return false;
	const head = decodeAsciiSlice(bytes, 0, Math.min(bytes.length, 512))
		.trimStart()
		.toLowerCase();
	if (!head.startsWith("solid")) return false;
	const tailStart = Math.max(0, bytes.length - 512);
	const tail = decodeAsciiSlice(bytes, tailStart, bytes.length).toLowerCase();
	return head.includes("facet") || tail.includes("endsolid");
}

function isBinaryStl(bytes: Uint8Array): boolean {
	if (bytes.length < 84) return false;
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const triangleCount = view.getUint32(80, true);
	const expectedLength = 84 + triangleCount * 50;
	return expectedLength === bytes.length;
}

/**
 * Обезличивает заголовок 3D-модели (STL/PLY) перед загрузкой на сервер/в ЗТЛ.
 */
export function scrubStlHeader(
	input: ArrayBuffer | Uint8Array,
	fileName = "scan.stl",
): ScrubStlHeaderResult {
	const sourceBytes =
		input instanceof Uint8Array
			? new Uint8Array(input)
			: new Uint8Array(input.slice(0));
	const lowerName = fileName.toLowerCase();

	if (isLikelyAsciiStl(sourceBytes)) {
		const text = new TextDecoder("utf-8", { fatal: false }).decode(sourceBytes);
		const lines = text.split(/\r?\n/);
		if (lines.length > 0 && lines[0]?.trimStart().toLowerCase().startsWith("solid")) {
			lines[0] = `solid ${ANONYMIZED_HEADER_TAG}`;
		}
		for (let i = lines.length - 1; i >= 0; i -= 1) {
			const line = lines[i];
			if (line && line.trimStart().toLowerCase().startsWith("endsolid")) {
				lines[i] = `endsolid ${ANONYMIZED_HEADER_TAG}`;
				break;
			}
		}
		const scrubbedBytes = new TextEncoder().encode(lines.join("\n"));
		const arrayBuf = scrubbedBytes.buffer.slice(
			scrubbedBytes.byteOffset,
			scrubbedBytes.byteOffset + scrubbedBytes.byteLength,
		);
		return {
			buffer: arrayBuf,
			blob: new Blob([arrayBuf], { type: "model/stl" }),
			wasScrubbed: true,
			format: "stl_ascii",
			originalFileName: fileName,
		};
	}

	if (isBinaryStl(sourceBytes) || lowerName.endsWith(".stl")) {
		const copy = new Uint8Array(sourceBytes.length);
		copy.set(sourceBytes);
		const headerEnd = Math.min(80, copy.length);
		copy.fill(0, 0, headerEnd);
		for (let i = 0; i < ANONYMIZED_HEADER_TAG.length && i < headerEnd; i += 1) {
			copy[i] = ANONYMIZED_HEADER_TAG.charCodeAt(i);
		}
		const arrayBuf = copy.buffer;
		return {
			buffer: arrayBuf,
			blob: new Blob([arrayBuf], { type: "model/stl" }),
			wasScrubbed: headerEnd === 80,
			format: "stl_binary",
			originalFileName: fileName,
		};
	}

	if (lowerName.endsWith(".ply")) {
		const text = new TextDecoder("utf-8", { fatal: false }).decode(sourceBytes);
		const endHeaderIdx = text.indexOf("end_header");
		if (endHeaderIdx > 0) {
			const headerPart = text.slice(0, endHeaderIdx);
			const cleanedHeader = headerPart
				.split(/\r?\n/)
				.filter((line) => !line.trimStart().toLowerCase().startsWith("comment "))
				.join("\n");
			const headerBytes = new TextEncoder().encode(cleanedHeader);
			const rawHeaderByteLen = new TextEncoder().encode(headerPart).length;
			const tailBytes = sourceBytes.slice(rawHeaderByteLen);
			const combined = new Uint8Array(headerBytes.length + tailBytes.length);
			combined.set(headerBytes, 0);
			combined.set(tailBytes, headerBytes.length);
			return {
				buffer: combined.buffer,
				blob: new Blob([combined.buffer], { type: "model/ply" }),
				wasScrubbed: cleanedHeader !== headerPart,
				format: "ply",
				originalFileName: fileName,
			};
		}
	}

	const rawBuf = sourceBytes.buffer.slice(
		sourceBytes.byteOffset,
		sourceBytes.byteOffset + sourceBytes.byteLength,
	);
	return {
		buffer: rawBuf,
		blob: new Blob([rawBuf], { type: "application/octet-stream" }),
		wasScrubbed: false,
		format: "other",
		originalFileName: fileName,
	};
}

export async function scrubStlFile(file: File): Promise<ScrubStlHeaderResult> {
	const rawBuffer = await file.arrayBuffer();
	return scrubStlHeader(rawBuffer, file.name);
}

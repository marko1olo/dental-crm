/**
 * cyrillicPdfWriter.ts — Deterministic zero-Chromium %PDF-1.4 single-page writer
 * with CP1251 Adobe Glyph List /Differences + /ToUnicode CMap for crisp Russian text.
 */

const CP1251_EXTRA_GLYPHS: Readonly<Record<string, { code: number; agl: string; ucsHex: string }>> = {
	"Ё": { code: 0xa8, agl: "/afii10023", ucsHex: "0401" },
	"ё": { code: 0xb8, agl: "/afii10071", ucsHex: "0451" },
	"№": { code: 0xb9, agl: "/afii61352", ucsHex: "2116" },
	"—": { code: 0x97, agl: "/emdash", ucsHex: "2014" },
	"–": { code: 0x96, agl: "/endash", ucsHex: "2013" },
	"«": { code: 0xab, agl: "/guillemotleft", ucsHex: "00AB" },
	"»": { code: 0xbb, agl: "/guillemotright", ucsHex: "00BB" },
	"•": { code: 0x95, agl: "/bullet", ucsHex: "2022" },
};

const CYRILLIC_UPPER_AGL: readonly string[] = [
	"/afii10017", "/afii10018", "/afii10019", "/afii10020", "/afii10021", "/afii10022",
	"/afii10024", "/afii10025", "/afii10026", "/afii10027", "/afii10028", "/afii10029",
	"/afii10030", "/afii10031", "/afii10032", "/afii10033", "/afii10034", "/afii10035",
	"/afii10036", "/afii10037", "/afii10038", "/afii10039", "/afii10040", "/afii10041",
	"/afii10042", "/afii10043", "/afii10044", "/afii10045", "/afii10046", "/afii10047",
	"/afii10048", "/afii10049",
];

const CYRILLIC_LOWER_AGL: readonly string[] = [
	"/afii10065", "/afii10066", "/afii10067", "/afii10068", "/afii10069", "/afii10070",
	"/afii10072", "/afii10073", "/afii10074", "/afii10075", "/afii10076", "/afii10077",
	"/afii10078", "/afii10079", "/afii10080", "/afii10081", "/afii10082", "/afii10083",
	"/afii10084", "/afii10085", "/afii10086", "/afii10087", "/afii10088", "/afii10089",
	"/afii10090", "/afii10091", "/afii10092", "/afii10093", "/afii10094", "/afii10095",
	"/afii10096", "/afii10097",
];

function buildCyrillicEncodingDifferences(): string {
	return [
		"149 /bullet /endash /emdash",
		"168 /afii10023",
		"171 /guillemotleft",
		"184 /afii10071 /afii61352",
		"187 /guillemotright",
		`192 ${CYRILLIC_UPPER_AGL.join(" ")} ${CYRILLIC_LOWER_AGL.join(" ")}`,
	].join(" ");
}

function buildCyrillicToUnicodeCmap(): string {
	return [
		"/CIDInit /ProcSet findresource begin",
		"12 dict begin",
		"begincmap",
		"/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def",
		"/CMapName /Adobe-Identity-UCS def",
		"/CMapType 2 def",
		"1 begincodespacerange",
		"<00> <FF>",
		"endcodespacerange",
		"8 beginbfchar",
		"<95> <2022>",
		"<96> <2013>",
		"<97> <2014>",
		"<A8> <0401>",
		"<AB> <00AB>",
		"<B8> <0451>",
		"<B9> <2116>",
		"<BB> <00BB>",
		"endbfchar",
		"2 beginbfrange",
		"<20> <7E> <0020>",
		"<C0> <FF> <0410>",
		"endbfrange",
		"endcmap",
		"CMapName currentdict /CMap defineresource pop",
		"end",
		"end",
	].join("\n");
}

function normalizeTextForPdf(raw: string): string {
	return raw
		.replace(/₽/g, "руб.")
		.replace(/[\u00A0\u202F]/g, " ")
		.replace(/−/g, "-")
		.replace(/✓/g, "+")
		.replace(/✕/g, "x");
}

function encodeCp1251Literal(raw: string): Buffer {
	const text = normalizeTextForPdf(raw);
	const out: number[] = [];
	for (const ch of text) {
		const cp = ch.codePointAt(0);
		if (cp === undefined) continue;
		if (cp === 0x28 || cp === 0x29 || cp === 0x5c) {
			out.push(0x5c, cp);
			continue;
		}
		if (cp >= 0x20 && cp <= 0x7e) {
			out.push(cp);
			continue;
		}
		if (cp >= 0x0410 && cp <= 0x044f) {
			out.push(0xc0 + (cp - 0x0410));
			continue;
		}
		const mapped = CP1251_EXTRA_GLYPHS[ch];
		if (mapped) {
			out.push(mapped.code);
			continue;
		}
		out.push(0x3f);
	}
	return Buffer.from(out);
}

export type PdfFontAlias = "F1" | "F2";

export interface PdfDrawOperation {
	type: "rect" | "line" | "text";
	x: number;
	y: number;
	w?: number | undefined;
	h?: number | undefined;
	x2?: number | undefined;
	y2?: number | undefined;
	r?: number | undefined;
	g?: number | undefined;
	b?: number | undefined;
	lineWidth?: number | undefined;
	font?: PdfFontAlias | undefined;
	size?: number | undefined;
	text?: string | undefined;
}

export function truncatePdfText(text: string, maxChars: number): string {
	const clean = text.replace(/\s+/g, " ").trim();
	return clean.length > maxChars ? `${clean.slice(0, maxChars - 3)}...` : clean;
}

/**
 * Собирает детерминированный 1-страничный A4 PDF (%PDF-1.4) с кириллицей (CP1251 + ToUnicode).
 */
export function buildCyrillicSinglePagePdf(ops: readonly PdfDrawOperation[]): Buffer {
	const streamParts: Buffer[] = [];
	for (const op of ops) {
		if (op.type === "rect" && op.w !== undefined && op.h !== undefined) {
			const r = (op.r ?? 0.95).toFixed(3);
			const g = (op.g ?? 0.96).toFixed(3);
			const b = (op.b ?? 0.97).toFixed(3);
			streamParts.push(
				Buffer.from(
					`q ${r} ${g} ${b} rg ${op.x.toFixed(1)} ${op.y.toFixed(1)} ${op.w.toFixed(1)} ${op.h.toFixed(1)} re f Q\n`,
					"latin1",
				),
			);
		} else if (op.type === "line" && op.x2 !== undefined && op.y2 !== undefined) {
			const r = (op.r ?? 0.82).toFixed(3);
			const g = (op.g ?? 0.85).toFixed(3);
			const b = (op.b ?? 0.89).toFixed(3);
			const lw = (op.lineWidth ?? 0.75).toFixed(2);
			streamParts.push(
				Buffer.from(
					`q ${r} ${g} ${b} RG ${lw} w ${op.x.toFixed(1)} ${op.y.toFixed(1)} m ${op.x2.toFixed(1)} ${op.y2.toFixed(1)} l S Q\n`,
					"latin1",
				),
			);
		} else if (op.type === "text" && op.text !== undefined) {
			const font = op.font ?? "F1";
			const size = op.size ?? 10;
			const r = (op.r ?? 0.06).toFixed(3);
			const g = (op.g ?? 0.09).toFixed(3);
			const b = (op.b ?? 0.16).toFixed(3);
			streamParts.push(
				Buffer.from(
					`BT ${r} ${g} ${b} rg /${font} ${size} Tf ${op.x.toFixed(1)} ${op.y.toFixed(1)} Td (`,
					"latin1",
				),
			);
			streamParts.push(encodeCp1251Literal(op.text));
			streamParts.push(Buffer.from(") Tj ET\n", "latin1"));
		}
	}

	const contentStream = Buffer.concat(streamParts);
	const differences = buildCyrillicEncodingDifferences();
	const toUnicodeCmap = buildCyrillicToUnicodeCmap();

	const objects: Buffer[] = [
		Buffer.from("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n", "latin1"),
		Buffer.from("2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n", "latin1"),
		Buffer.from(
			"3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 8 0 R >>\nendobj\n",
			"latin1",
		),
		Buffer.from(
			"4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding 6 0 R /ToUnicode 7 0 R >>\nendobj\n",
			"latin1",
		),
		Buffer.from(
			"5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding 6 0 R /ToUnicode 7 0 R >>\nendobj\n",
			"latin1",
		),
		Buffer.from(
			`6 0 obj\n<< /Type /Encoding /BaseEncoding /WinAnsiEncoding /Differences [${differences}] >>\nendobj\n`,
			"latin1",
		),
		Buffer.from(
			`7 0 obj\n<< /Length ${Buffer.byteLength(toUnicodeCmap, "latin1")} >>\nstream\n${toUnicodeCmap}\nendstream\nendobj\n`,
			"latin1",
		),
		Buffer.concat([
			Buffer.from(`8 0 obj\n<< /Length ${contentStream.length} >>\nstream\n`, "latin1"),
			contentStream,
			Buffer.from("\nendstream\nendobj\n", "latin1"),
		]),
	];

	const header = Buffer.from("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n", "latin1");
	const parts: Buffer[] = [header];
	let offset = header.length;
	const offsets: number[] = [0];

	for (const obj of objects) {
		offsets.push(offset);
		parts.push(obj);
		offset += obj.length;
	}

	const xrefLines: string[] = [
		"xref",
		`0 ${objects.length + 1}`,
		"0000000000 65535 f ",
	];
	for (let i = 1; i < offsets.length; i += 1) {
		xrefLines.push(`${String(offsets[i]).padStart(10, "0")} 00000 n `);
	}
	xrefLines.push(
		"trailer",
		`<< /Size ${objects.length + 1} /Root 1 0 R >>`,
		"startxref",
		`${offset}`,
		"%%EOF",
		"",
	);
	parts.push(Buffer.from(xrefLines.join("\n"), "latin1"));
	return Buffer.concat(parts);
}

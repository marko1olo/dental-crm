/**
 * apps/api/src/migration/formats/rtfStripper.ts
 *
 * Lightweight streaming-safe RTF to UTF-8 text extractor for legacy dental DB BLOBs
 * (IDENT, Infodent, ArchiMed+, D4W). Handles \ansicpg1251 hex escapes (\'xx),
 * \uN Unicode escapes, \par/\line/\tab, and ignores font/color/stylesheet tables.
 */

const WIN1251_DECODER = new TextDecoder("windows-1251");

const SKIP_DESTINATIONS = new Set<string>([
	"fonttbl",
	"colortbl",
	"stylesheet",
	"info",
	"pict",
	"object",
	"header",
	"footer",
	"headerl",
	"headerr",
	"headerf",
	"footerl",
	"footerr",
	"footerf",
	"xmlnstbl",
	"listtable",
	"listoverridetable",
]);

/**
 * Checks whether a raw cell or BLOB text starts with an RTF header.
 */
export function isRtfText(raw: string | null | undefined): boolean {
	if (!raw) return false;
	return /^\s*\{\\rtf\d*/i.test(raw);
}

/**
 * Strips RTF formatting into clean UTF-8 plain text without external dependencies.
 * Preserves Cyrillic CP1251 (\'xx) sequences and Unicode (\uN) code points.
 */
export function stripRtfToText(raw: string | null | undefined): string {
	if (!raw) return "";
	if (!isRtfText(raw)) return raw.trim();

	const outputChunks: string[] = [];
	const hexByteBuffer: number[] = [];
	const groupSkipStack: boolean[] = [];
	let currentSkip = false;
	let unicodeSkipCount = 1;
	let skipCharsRemaining = 0;

	const flushHexBytes = () => {
		if (hexByteBuffer.length === 0) return;
		outputChunks.push(WIN1251_DECODER.decode(Uint8Array.from(hexByteBuffer)));
		hexByteBuffer.length = 0;
	};

	const len = raw.length;
	let i = 0;
	while (i < len) {
		const ch = raw.charAt(i);

		if (ch === "{") {
			flushHexBytes();
			groupSkipStack.push(currentSkip);
			i++;
			continue;
		}
		if (ch === "}") {
			flushHexBytes();
			currentSkip = groupSkipStack.pop() ?? false;
			i++;
			continue;
		}
		if (ch === "\r" || ch === "\n") {
			i++;
			continue;
		}

		if (ch === "\\") {
			const next = raw[i + 1];
			if (next === undefined) break;

			// Escaped literal characters
			if (next === "\\" || next === "{" || next === "}") {
				flushHexBytes();
				if (!currentSkip) {
					if (skipCharsRemaining > 0) skipCharsRemaining--;
					else outputChunks.push(next);
				}
				i += 2;
				continue;
			}
			if (next === "~") {
				flushHexBytes();
				if (!currentSkip) outputChunks.push(" ");
				i += 2;
				continue;
			}
			if (next === "_") {
				flushHexBytes();
				if (!currentSkip) outputChunks.push("-");
				i += 2;
				continue;
			}
			if (next === "*") {
				flushHexBytes();
				currentSkip = true;
				i += 2;
				continue;
			}
			// CP1251 hex escape \'xx
			if (next === "'") {
				const hex = raw.slice(i + 2, i + 4);
				if (/^[0-9a-fA-F]{2}$/.test(hex)) {
					if (!currentSkip) {
						if (skipCharsRemaining > 0) skipCharsRemaining--;
						else hexByteBuffer.push(Number.parseInt(hex, 16));
					}
					i += 4;
					continue;
				}
			}

			// Control word \word[N][ ]
			let wordEnd = i + 1;
			while (wordEnd < len && /[a-zA-Z]/.test(raw.charAt(wordEnd))) {
				wordEnd++;
			}
			const word = raw.slice(i + 1, wordEnd);

			let paramEnd = wordEnd;
			if (
				paramEnd < len &&
				(raw.charAt(paramEnd) === "-" || /\d/.test(raw.charAt(paramEnd)))
			) {
				if (raw.charAt(paramEnd) === "-") paramEnd++;
				while (paramEnd < len && /\d/.test(raw.charAt(paramEnd))) {
					paramEnd++;
				}
			}
			const paramStr = raw.slice(wordEnd, paramEnd);
			if (paramEnd < len && raw[paramEnd] === " ") {
				paramEnd++;
			}

			if (word.length === 0) {
				i += 2;
				continue;
			}

			if (word === "u" && paramStr.length > 0) {
				flushHexBytes();
				let codePoint = Number.parseInt(paramStr, 10);
				if (codePoint < 0) codePoint += 65536;
				if (!currentSkip && Number.isFinite(codePoint)) {
					outputChunks.push(String.fromCharCode(codePoint));
				}
				skipCharsRemaining = unicodeSkipCount;
				i = paramEnd;
				continue;
			}

			if (word === "uc" && paramStr.length > 0) {
				const ucVal = Number.parseInt(paramStr, 10);
				if (Number.isFinite(ucVal) && ucVal >= 0) unicodeSkipCount = ucVal;
				i = paramEnd;
				continue;
			}

			if (SKIP_DESTINATIONS.has(word)) {
				flushHexBytes();
				currentSkip = true;
				i = paramEnd;
				continue;
			}

			if (!currentSkip) {
				if (word === "par" || word === "line") {
					flushHexBytes();
					outputChunks.push("\n");
				} else if (word === "tab") {
					flushHexBytes();
					outputChunks.push("\t");
				}
			}

			i = paramEnd;
			continue;
		}

		flushHexBytes();
		if (!currentSkip) {
			if (skipCharsRemaining > 0) {
				skipCharsRemaining--;
			} else {
				outputChunks.push(ch);
			}
		}
		i++;
	}

	flushHexBytes();
	return outputChunks
		.join("")
		.replace(/[ \t]+\n/g, "\n")
		.replace(/\n{3,}/g, "\n\n")
		.trim();
}

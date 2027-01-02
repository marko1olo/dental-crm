/**
 * Standalone BIP-39 (12-word English + SHA-256 checksum) validator for RF-Prod preflight.
 * Zero TypeScript / workspace imports so `preflight-env-check.mjs` runs directly under `node` on servers.
 * Uses the exact 2048-word list in sibling `bip39-english.txt` (mirrors apps/api/src/services/cloudBackup/bip39AndKdf.ts).
 */
import crypto from "node:crypto";
import fs from "node:fs";

const WORDLIST_PATH = new URL("./bip39-english.txt", import.meta.url);
const BIP39_WORDLIST = fs
	.readFileSync(WORDLIST_PATH, "utf8")
	.split(/\r?\n/)
	.map((line) => line.trim())
	.filter(Boolean);

if (BIP39_WORDLIST.length !== 2048) {
	throw new Error(
		`BIP-39 wordlist ${WORDLIST_PATH.pathname} must contain exactly 2048 words (got ${BIP39_WORDLIST.length})`,
	);
}

const BIP39_INDEX_MAP = new Map(BIP39_WORDLIST.map((word, index) => [word, index]));

/**
 * Validates a 12-word BIP-39 English mnemonic including SHA-256 checksum bits.
 */
export function validateBip39Mnemonic(mnemonic) {
	if (typeof mnemonic !== "string") return false;
	const words = mnemonic.trim().toLowerCase().split(/\s+/).filter(Boolean);
	if (words.length !== 12) return false;

	let bitString = "";
	for (const word of words) {
		const index = BIP39_INDEX_MAP.get(word);
		if (index === undefined) return false;
		bitString += index.toString(2).padStart(11, "0");
	}
	const entropyBits = bitString.slice(0, 128);
	const checksumBits = bitString.slice(128);
	const entropy = Buffer.alloc(16);
	for (let i = 0; i < 16; i += 1) {
		entropy[i] = Number.parseInt(entropyBits.slice(i * 8, (i + 1) * 8), 2);
	}
	const hashByte = crypto.createHash("sha256").update(entropy).digest()[0] ?? 0;
	return checksumBits === hashByte.toString(2).padStart(8, "0").slice(0, 4);
}

/**
 * Pure PKZIP (STORE mode 0) archive builder and clinic bot export bundle.
 */

const CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
	let c = i;
	for (let j = 0; j < 8; j++) {
		c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
	}
	CRC32_TABLE[i] = c;
}

function calculateCrc32(bytes: Uint8Array): number {
	let crc = 0xffffffff;
	for (let i = 0; i < bytes.length; i++) {
		const byte = bytes[i] ?? 0;
		const tableVal = CRC32_TABLE[(crc ^ byte) & 0xff] ?? 0;
		crc = (crc >>> 8) ^ tableVal;
	}
	return (crc ^ 0xffffffff) >>> 0;
}

export interface BotZipFileEntry {
	readonly name: string;
	readonly content: string | Uint8Array;
}

export interface BotZipOptions {
	readonly channel: "telegram" | "vk" | "whatsapp" | "max";
	readonly clinicName: string;
	readonly clinicAddress?: string | undefined;
	readonly clinicPhone?: string | undefined;
	readonly botToken: string;
	readonly botUsername?: string | undefined;
	readonly welcomeText: string;
	readonly enabledPlugins: {
		readonly onlineBooking: boolean;
		readonly reminders: boolean;
		readonly reviews: boolean;
		readonly priceFaq: boolean;
		readonly adminEscalation: boolean;
	};
	readonly serverWebhookUrl?: string | undefined;
}

export function buildZipArchive(entries: readonly BotZipFileEntry[]): Uint8Array {
	const encoder = new TextEncoder();
	const localHeaders: Uint8Array[] = [];
	const centralHeaders: Uint8Array[] = [];
	let currentOffset = 0;

	for (const entry of entries) {
		const nameBytes = encoder.encode(entry.name);
		const dataBytes =
			typeof entry.content === "string"
				? encoder.encode(entry.content)
				: entry.content;
		const crc = calculateCrc32(dataBytes);
		const size = dataBytes.length;

		const localHeader = new Uint8Array(30 + nameBytes.length);
		const lv = new DataView(localHeader.buffer);
		lv.setUint32(0, 0x04034b50, true);
		lv.setUint16(4, 20, true);
		lv.setUint16(6, 0x0800, true);
		lv.setUint16(8, 0, true);
		lv.setUint16(10, 0, true);
		lv.setUint16(12, 0x5421, true);
		lv.setUint32(14, crc, true);
		lv.setUint32(18, size, true);
		lv.setUint32(22, size, true);
		lv.setUint16(26, nameBytes.length, true);
		lv.setUint16(28, 0, true);
		localHeader.set(nameBytes, 30);

		const localRecord = new Uint8Array(localHeader.length + dataBytes.length);
		localRecord.set(localHeader, 0);
		localRecord.set(dataBytes, localHeader.length);
		localHeaders.push(localRecord);

		const centralHeader = new Uint8Array(46 + nameBytes.length);
		const cv = new DataView(centralHeader.buffer);
		cv.setUint32(0, 0x02014b50, true);
		cv.setUint16(4, 20, true);
		cv.setUint16(6, 20, true);
		cv.setUint16(8, 0x0800, true);
		cv.setUint16(10, 0, true);
		cv.setUint16(12, 0, true);
		cv.setUint16(14, 0x5421, true);
		cv.setUint32(16, crc, true);
		cv.setUint32(20, size, true);
		cv.setUint32(24, size, true);
		cv.setUint16(28, nameBytes.length, true);
		cv.setUint16(30, 0, true);
		cv.setUint16(32, 0, true);
		cv.setUint16(34, 0, true);
		cv.setUint16(36, 0, true);
		cv.setUint32(38, 0, true);
		cv.setUint32(42, currentOffset, true);
		centralHeader.set(nameBytes, 46);
		centralHeaders.push(centralHeader);

		currentOffset += localRecord.length;
	}

	const centralOffset = currentOffset;
	let centralSize = 0;
	for (const ch of centralHeaders) {
		centralSize += ch.length;
	}

	const eocd = new Uint8Array(22);
	const ev = new DataView(eocd.buffer);
	ev.setUint32(0, 0x06054b50, true);
	ev.setUint16(4, 0, true);
	ev.setUint16(6, 0, true);
	ev.setUint16(8, entries.length, true);
	ev.setUint16(10, entries.length, true);
	ev.setUint32(12, centralSize, true);
	ev.setUint32(16, centralOffset, true);
	ev.setUint16(20, 0, true);

	const totalSize = centralOffset + centralSize + eocd.length;
	const out = new Uint8Array(totalSize);
	let pos = 0;
	for (const lh of localHeaders) {
		out.set(lh, pos);
		pos += lh.length;
	}
	for (const ch of centralHeaders) {
		out.set(ch, pos);
		pos += ch.length;
	}
	out.set(eocd, pos);
	return out;
}

export function generateBotSourceEntries(options: BotZipOptions): BotZipFileEntry[] {
	const safeName = options.clinicName.trim() || "Стоматологическая клиника";
	const safeWebhook = options.serverWebhookUrl || "https://clinic.example.com/api/webhooks/bot";

	const packageJson = JSON.stringify(
		{
			name: `dente-${options.channel}-bot`,
			version: "1.0.0",
			private: true,
			type: "module",
			scripts: {
				start: "node index.js",
			},
			engines: {
				node: ">=20.0.0",
			},
		},
		null,
		2,
	);

	const envExample = [
		`BOT_CHANNEL=${options.channel}`,
		`BOT_TOKEN=${options.botToken ? "***SET_IN_SECRET_VAULT***" : "REPLACE_WITH_TOKEN"}`,
		`DENTE_WEBHOOK_URL=${safeWebhook}`,
		`CLINIC_NAME=${safeName}`,
	].join("\n");

	const manifestJson = JSON.stringify(
		{
			channel: options.channel,
			clinicName: safeName,
			clinicAddress: options.clinicAddress ?? "",
			clinicPhone: options.clinicPhone ?? "",
			botUsername: options.botUsername ?? "",
			enabledPlugins: options.enabledPlugins,
			generatedAt: new Date().toISOString(),
		},
		null,
		2,
	);

	const readmeMd = [
		`# Бот клиники «${safeName}» (${options.channel})`,
		"",
		"## Быстрый запуск",
		"1. Скопируйте `.env.example` в `.env` и заполните `BOT_TOKEN`.",
		"2. Запустите `npm start` или соберите образ через `Dockerfile`.",
		`3. Адрес обратного уведомления: ${safeWebhook}`,
	].join("\n");

	const dockerfile = [
		"FROM node:22-alpine",
		"WORKDIR /app",
		"COPY package.json ./",
		"COPY . .",
		'CMD ["node", "index.js"]',
	].join("\n");

	const indexJs = [
		'import http from "node:http";',
		`const welcomeText = ${JSON.stringify(options.welcomeText)};`,
		`const channel = ${JSON.stringify(options.channel)};`,
		"const port = Number(process.env.PORT || 3090);",
		"const server = http.createServer((req, res) => {",
		'  if (req.url === "/health") {',
		'    res.writeHead(200, { "Content-Type": "application/json" });',
		'    res.end(JSON.stringify({ ok: true, channel, welcomeText }));',
		"    return;",
		"  }",
		'  res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });',
		"  res.end(welcomeText);",
		"});",
		"server.listen(port);",
	].join("\n");

	return [
		{ name: "package.json", content: packageJson },
		{ name: ".env.example", content: envExample },
		{ name: "README.md", content: readmeMd },
		{ name: "Dockerfile", content: dockerfile },
		{ name: "index.js", content: indexJs },
		{ name: "manifest.json", content: manifestJson },
	];
}

const OBJECT_URL_REVOKE_DELAY_MS = 10_000;

export function downloadBotZipBundle(options: BotZipOptions): void {
	const entries = generateBotSourceEntries(options);
	const zipBytes = buildZipArchive(entries);
	const copy = new Uint8Array(zipBytes.byteLength);
	copy.set(zipBytes);
	const blob = new Blob([copy], { type: "application/zip" });
	const url = URL.createObjectURL(blob);
	try {
		const link = document.createElement("a");
		link.href = url;
		link.download = `dente-${options.channel}-bot.zip`;
		document.body.appendChild(link);
		link.click();
		document.body.removeChild(link);
	} finally {
		window.setTimeout(() => URL.revokeObjectURL(url), OBJECT_URL_REVOKE_DELAY_MS);
	}
}

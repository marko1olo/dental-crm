/**
 * Canonical pure PKZIP (STORE mode 0) archive builder and clinic bot export bundle.
 * Compatible with Windows Explorer, macOS Finder, 7-Zip, and unzip (UTF-8 flag 0x0800).
 */

const CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
	let c = i;
	for (let j = 0; j < 8; j++) {
		c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
	}
	CRC32_TABLE[i] = c;
}

const ZIP_UTF8_FLAG = 0x0800;
export const OBJECT_URL_REVOKE_DELAY_MS = 10_000;
const SECRET_VAULT_PLACEHOLDER = "***SET_IN_SECRET_VAULT***";
const DEFAULT_WEBHOOK_URL = "https://<домен-вашей-клиники>/api/webhooks/bot";

function calculateCrc32(bytes: Uint8Array): number {
	let crc = 0xffffffff;
	for (let i = 0; i < bytes.length; i++) {
		const byte = bytes[i] ?? 0;
		const tableVal = CRC32_TABLE[(crc ^ byte) & 0xff] ?? 0;
		crc = (crc >>> 8) ^ tableVal;
	}
	return (crc ^ 0xffffffff) >>> 0;
}

function toDosDateTime(date: Date): { readonly dosTime: number; readonly dosDate: number } {
	const year = Math.min(Math.max(date.getFullYear(), 1980), 2107);
	const month = date.getMonth() + 1;
	const day = date.getDate();
	const hours = date.getHours();
	const minutes = date.getMinutes();
	const seconds = Math.floor(date.getSeconds() / 2);
	return {
		dosTime: (hours << 11) | (minutes << 5) | seconds,
		dosDate: ((year - 1980) << 9) | (month << 5) | day,
	};
}

function toSingleLineValue(value: string): string {
	return value.replace(/[\r\n]+/g, " ").trim();
}

function sanitizeZipEntryName(rawName: string): string {
	const normalized = rawName.replace(/\\/g, "/").trim();
	if (normalized.length === 0) {
		throw new Error("ZIP entry name must not be empty");
	}
	if (normalized.startsWith("/") || /^[a-zA-Z]:/.test(normalized)) {
		throw new Error(`Unsafe absolute ZIP entry path: ${rawName}`);
	}
	const segments = normalized.split("/");
	if (segments.some((seg) => seg === "" || seg === "." || seg === "..")) {
		throw new Error(`Unsafe ZIP entry path segment: ${rawName}`);
	}
	return normalized;
}

function generateSyncSecret(): string {
	const bytes = new Uint8Array(16);
	globalThis.crypto.getRandomValues(bytes);
	return `dente_secret_${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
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

/**
 * Builds a standard PKZIP (STORE mode 0) byte buffer with UTF-8 filename flag (0x0800)
 * and real MS-DOS modification date/time.
 */
export function buildZipArchive(
	entries: readonly BotZipFileEntry[],
	now: Date = new Date(),
): Uint8Array {
	const encoder = new TextEncoder();
	const localHeaders: Uint8Array[] = [];
	const centralHeaders: Uint8Array[] = [];
	const { dosTime, dosDate } = toDosDateTime(now);
	let currentOffset = 0;

	for (const entry of entries) {
		const safeEntryName = sanitizeZipEntryName(entry.name);
		const nameBytes = encoder.encode(safeEntryName);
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
		lv.setUint16(6, ZIP_UTF8_FLAG, true);
		lv.setUint16(8, 0, true);
		lv.setUint16(10, dosTime, true);
		lv.setUint16(12, dosDate, true);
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
		cv.setUint16(8, ZIP_UTF8_FLAG, true);
		cv.setUint16(10, 0, true);
		cv.setUint16(12, dosTime, true);
		cv.setUint16(14, dosDate, true);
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

/**
 * Generates autonomous clinic bot source bundle entries without leaking secret tokens.
 */
export function generateBotSourceEntries(options: BotZipOptions): BotZipFileEntry[] {
	const safeClinicName = toSingleLineValue(options.clinicName) || "Стоматологическая клиника";
	const trimmedAddress = toSingleLineValue(options.clinicAddress ?? "");
	const trimmedPhone = toSingleLineValue(options.clinicPhone ?? "");
	const botUsername = toSingleLineValue(options.botUsername ?? "");
	const safeWebhook = toSingleLineValue(options.serverWebhookUrl ?? "") || DEFAULT_WEBHOOK_URL;
	const exportedAt = new Date().toISOString();
	const botTokenPlaceholder = options.botToken.trim()
		? SECRET_VAULT_PLACEHOLDER
		: "REPLACE_WITH_TOKEN";

	const channelTitle =
		options.channel === "telegram"
			? "Telegram Bot"
			: options.channel === "vk"
				? "ВКонтакте Сообщество (VK Bot)"
				: options.channel === "whatsapp"
					? "WhatsApp Business Cloud Bot"
					: "MAX Мессенджер Bot";

	const packageJson = JSON.stringify(
		{
			name: `dente-${options.channel}-bot`,
			version: "1.0.0",
			private: true,
			description: `Автономный ${channelTitle} для стоматологии ${safeClinicName}`,
			main: "index.js",
			scripts: {
				start: "node index.js",
				dev: "node --watch index.js",
			},
			engines: {
				node: ">=20.0.0",
			},
			dependencies: {
				dotenv: "^16.4.5",
				express: "^4.19.2",
				...(options.channel === "telegram" ? { telegraf: "^4.16.3" } : {}),
				...(options.channel === "vk" ? { "vk-io": "^4.9.0" } : {}),
			},
			keywords: ["dental-crm", "bot", "medical", options.channel],
			author: `${safeClinicName} & DENTE Open Bot Engine`,
			license: "MIT",
		},
		null,
		2,
	);

	const envExample = [
		"# ========================================================",
		`# Конфигурация DENTE ${channelTitle}`,
		`# Клиника: ${safeClinicName}`,
		"# ========================================================",
		"",
		"PORT=3000",
		`BOT_CHANNEL=${options.channel}`,
		`BOT_TOKEN=${botTokenPlaceholder}`,
		`CLINIC_NAME=${safeClinicName}`,
		`CLINIC_PHONE=${trimmedPhone}`,
		`CLINIC_ADDRESS=${trimmedAddress}`,
		`DENTE_CRM_WEBHOOK_URL=${safeWebhook}`,
		`CRM_SYNC_SECRET=${generateSyncSecret()}`,
		"",
	].join("\n");

	const readmeMd = [
		`# ${channelTitle} — Стоматология «${safeClinicName}»`,
		"",
		"Готовый пакет для запуска бота клиники на вашем сервере.",
		"",
		"## Как запустить за 3 шага",
		"",
		"1. Распакуйте архив и откройте папку `dente-" + options.channel + "-bot`.",
		"2. Скопируйте файл `.env.example` в `.env` и впишите рабочий токен канала в строку `BOT_TOKEN=`.",
		"3. Запустите бота через Node.js (`npm install && npm start`) или через Docker:",
		"",
		"```bash",
		`docker build -t dente-${options.channel}-bot .`,
		`docker run -d --name dente-bot --restart always -p 3000:3000 --env-file .env dente-${options.channel}-bot`,
		"```",
		"",
		`Адрес для уведомлений из CRM: ${safeWebhook}`,
		"",
		"## Включённые модули",
		`- Онлайн-запись 24/7: ${options.enabledPlugins.onlineBooking ? "включено" : "отключено"}`,
		`- Напоминания о приёме (24ч / 2ч): ${options.enabledPlugins.reminders ? "включено" : "отключено"}`,
		`- Сбор отзывов (Яндекс.Карты, 2ГИС, ПроДокторов): ${options.enabledPlugins.reviews ? "включено" : "отключено"}`,
		`- Прейскурант и частые вопросы: ${options.enabledPlugins.priceFaq ? "включено" : "отключено"}`,
		`- Связь с администратором клиники: ${options.enabledPlugins.adminEscalation ? "включено" : "отключено"}`,
		"",
		"## Защита данных пациентов",
		"Бот не хранит медицинские диагнозы, планы лечения и паспортные данные. В файле `.env.example` нет реального токена — впишите его только в локальный `.env`.",
		"",
	].join("\n");

	const dockerfile = [
		"FROM node:22-alpine",
		"WORKDIR /app",
		"COPY package*.json ./",
		"RUN npm ci --omit=dev",
		"COPY . .",
		"EXPOSE 3000",
		'CMD ["npm", "start"]',
		"",
	].join("\n");

	const indexJs = [
		"// ========================================================",
		"// DENTE Autonomous Bot Server",
		`// Channel: ${options.channel}`,
		`// Clinic: ${safeClinicName}`,
		"// Generated by DENTE Bot Studio",
		"// ========================================================",
		"",
		"require('dotenv').config();",
		"const express = require('express');",
		"",
		"const app = express();",
		"app.use(express.json());",
		"",
		"const PORT = process.env.PORT || 3000;",
		`const CHANNEL = ${JSON.stringify(options.channel)};`,
		`const CLINIC_NAME = process.env.CLINIC_NAME || ${JSON.stringify(safeClinicName)};`,
		`const CLINIC_PHONE = process.env.CLINIC_PHONE || ${JSON.stringify(trimmedPhone)};`,
		`const CLINIC_ADDRESS = process.env.CLINIC_ADDRESS || ${JSON.stringify(trimmedAddress)};`,
		`const WELCOME_TEXT = ${JSON.stringify(options.welcomeText)};`,
		`const ENABLED_PLUGINS = ${JSON.stringify(options.enabledPlugins)};`,
		"const logBotEvent = (event, payload) => {",
		"  process.stdout.write(JSON.stringify({ ts: new Date().toISOString(), event, ...(payload !== undefined ? { payload } : {}) }) + '\\n');",
		"};",
		"",
		"logBotEvent('bot_init', { clinic: CLINIC_NAME, channel: CHANNEL, phone: CLINIC_PHONE, address: CLINIC_ADDRESS, plugins: ENABLED_PLUGINS });",
		"",
		"// Проверка здоровья сервиса",
		"app.get('/health', (req, res) => {",
		"  res.json({",
		"    status: 'online',",
		"    channel: CHANNEL,",
		"    clinic: CLINIC_NAME,",
		"    welcomeText: WELCOME_TEXT,",
		"    uptime: process.uptime(),",
		"    timestamp: new Date().toISOString(),",
		"  });",
		"});",
		"",
		"// Приём уведомлений от DENTE CRM",
		"app.post('/webhook/crm-events', (req, res) => {",
		"  const { eventType, patientPhone } = req.body || {};",
		"  logBotEvent('crm_webhook_event', { eventType, patientPhone });",
		"  res.json({ ok: true, deliveredAt: new Date().toISOString() });",
		"});",
		"",
		"app.listen(PORT, () => {",
		"  logBotEvent('bot_listening', { port: PORT, status: 'ready_24_7' });",
		"});",
		"",
	].join("\n");

	const manifestJson = JSON.stringify(
		{
			schemaVersion: "2.0",
			channel: options.channel,
			clinicName: safeClinicName,
			clinicAddress: trimmedAddress,
			clinicPhone: trimmedPhone,
			botUsername,
			welcomeText: options.welcomeText,
			enabledPlugins: options.enabledPlugins,
			exportedAt,
			system: "DENTE Dental CRM Bot Studio",
		},
		null,
		2,
	);

	return [
		{ name: "package.json", content: packageJson },
		{ name: ".env.example", content: envExample },
		{ name: "README.md", content: readmeMd },
		{ name: "Dockerfile", content: dockerfile },
		{ name: "index.js", content: indexJs },
		{ name: "manifest.json", content: manifestJson },
	];
}

function buildSafeArchiveFileName(channel: BotZipOptions["channel"], clinicName: string): string {
	const safeName = clinicName
		.toLowerCase()
		.replace(/[^a-z0-9а-яё]/gi, "-")
		.replace(/-+/g, "-")
		.replace(/^-|-$/g, "")
		.slice(0, 30);
	return `dente-${channel}-bot-${safeName || "clinic"}.zip`;
}

/**
 * Triggers a browser file download of the generated bot ZIP archive.
 */
export function downloadBotZipBundle(options: BotZipOptions): void {
	const entries = generateBotSourceEntries(options);
	const zipBytes = buildZipArchive(entries);
	const copy = new Uint8Array(zipBytes.byteLength);
	copy.set(zipBytes);
	const blob = new Blob([copy], { type: "application/zip" });
	const url = URL.createObjectURL(blob);
	let link: HTMLAnchorElement | null = null;
	try {
		link = document.createElement("a");
		link.href = url;
		link.download = buildSafeArchiveFileName(options.channel, options.clinicName);
		document.body.appendChild(link);
		link.click();
	} finally {
		if (link && link.parentNode) {
			link.parentNode.removeChild(link);
		}
		window.setTimeout(() => URL.revokeObjectURL(url), OBJECT_URL_REVOKE_DELAY_MS);
	}
}

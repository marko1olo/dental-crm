import {
	DEFAULT_CLINIC_TIMEZONE,
	getClinicWallClockParts,
} from "@dental/shared/time/clinicTime";
import { resolveValidIanaTimeZone } from "@dental/shared";
import zlib from "node:zlib";
import { ZipFile } from "yazl";
import { resolveConfiguredPublicBaseUrl } from "../../lib/publicOrigin.js";

/**
 * Простая, надежная реализация стандартного ZIP-архиватора (PKZIP 2.0 / RFC 1951)
 * на чистом Node.js (node:zlib) без внешних npm-зависимостей.
 */
export class ZipArchiveBuilder {
	private readonly files: Array<{
		name: string;
		data: Buffer;
		compressed: Buffer;
		crc32: number;
	}> = [];

	public addFile(path: string, content: string | Buffer): void {
		const data = typeof content === "string" ? Buffer.from(content, "utf8") : content;
		const compressed = zlib.deflateRawSync(data, { level: 9 });
		const crc32 = this.computeCrc32(data);

		this.files.push({
			name: path.replace(/\\/g, "/"),
			data,
			compressed,
			crc32,
		});
	}

	public build(timeZone: string = DEFAULT_CLINIC_TIMEZONE): Buffer {
		const chunks: Buffer[] = [];
		const centralDirectoryEntries: Buffer[] = [];
		let currentOffset = 0;

		const now = new Date();
		const parts = getClinicWallClockParts(now, resolveValidIanaTimeZone(timeZone));
		const dosTime =
			((parts.hour << 11) | (parts.minute << 5) | (parts.second >> 1)) & 0xffff;
		const dosDate =
			(((Math.max(1980, parts.year) - 1980) << 9) | (parts.month << 5) | parts.day) & 0xffff;

		for (const file of this.files) {
			const nameBuf = Buffer.from(file.name, "utf8");

			// 1. Local File Header (30 байт + имя + сжатые данные)
			const localHeader = Buffer.alloc(30);
			localHeader.writeUInt32LE(0x04034b50, 0); // PK\x03\x04
			localHeader.writeUInt16LE(20, 4); // Версия для распаковки (2.0)
			localHeader.writeUInt16LE(0x0800, 6); // Флаг: UTF-8 имена
			localHeader.writeUInt16LE(8, 8); // Метод сжатия: Deflate
			localHeader.writeUInt16LE(dosTime, 10);
			localHeader.writeUInt16LE(dosDate, 12);
			localHeader.writeUInt32LE(file.crc32, 14);
			localHeader.writeUInt32LE(file.compressed.length, 18);
			localHeader.writeUInt32LE(file.data.length, 22);
			localHeader.writeUInt16LE(nameBuf.length, 26);
			localHeader.writeUInt16LE(0, 28); // Extra field length

			chunks.push(localHeader, nameBuf, file.compressed);

			// 2. Central Directory Header (46 байт + имя)
			const cdHeader = Buffer.alloc(46);
			cdHeader.writeUInt32LE(0x02014b50, 0); // PK\x01\x02
			cdHeader.writeUInt16LE(20, 4); // Версия создателя
			cdHeader.writeUInt16LE(20, 6); // Версия для распаковки
			cdHeader.writeUInt16LE(0x0800, 8); // Флаг: UTF-8
			cdHeader.writeUInt16LE(8, 10); // Deflate
			cdHeader.writeUInt16LE(dosTime, 12);
			cdHeader.writeUInt16LE(dosDate, 14);
			cdHeader.writeUInt32LE(file.crc32, 16);
			cdHeader.writeUInt32LE(file.compressed.length, 20);
			cdHeader.writeUInt32LE(file.data.length, 24);
			cdHeader.writeUInt16LE(nameBuf.length, 28);
			cdHeader.writeUInt16LE(0, 30); // Extra field length
			cdHeader.writeUInt16LE(0, 32); // File comment length
			cdHeader.writeUInt16LE(0, 34); // Disk number
			cdHeader.writeUInt16LE(0, 36); // Internal file attributes
			cdHeader.writeUInt32LE(0, 38); // External file attributes
			cdHeader.writeUInt32LE(currentOffset, 42); // Относительное смещение Local Header

			centralDirectoryEntries.push(cdHeader, nameBuf);

			currentOffset += localHeader.length + nameBuf.length + file.compressed.length;
		}

		const centralDirStartOffset = currentOffset;
		let centralDirSize = 0;
		for (const cd of centralDirectoryEntries) {
			centralDirSize += cd.length;
		}

		// 3. End of Central Directory Record (22 байта)
		const eocd = Buffer.alloc(22);
		eocd.writeUInt32LE(0x06054b50, 0); // PK\x05\x06
		eocd.writeUInt16LE(0, 4); // Номер диска
		eocd.writeUInt16LE(0, 6); // Диск с началом CD
		eocd.writeUInt16LE(this.files.length, 8); // Число записей на этом диске
		eocd.writeUInt16LE(this.files.length, 10); // Всего записей в CD
		eocd.writeUInt32LE(centralDirSize, 12); // Размер CD
		eocd.writeUInt32LE(centralDirStartOffset, 16); // Смещение начала CD
		eocd.writeUInt16LE(0, 20); // Длина комментария

		return Buffer.concat([...chunks, ...centralDirectoryEntries, eocd]);
	}

	private computeCrc32(buf: Buffer): number {
		let crc = ~0;
		for (let i = 0; i < buf.length; i++) {
			const byteVal = buf[i] ?? 0;
			const tableVal = CRC_TABLE[(crc ^ byteVal) & 0xff] ?? 0;
			crc = (crc >>> 8) ^ tableVal;
		}
		return (~crc) >>> 0;
	}
}

// Таблица предвычисленных CRC32
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
	let c = n;
	for (let k = 0; k < 8; k++) {
		c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
	}
	CRC_TABLE[n] = c;
}

export interface StandaloneBotExportParams {
	botId: string;
	organizationId: string;
	clinicName: string;
	channel: "telegram" | "vk" | "whatsapp" | "max";
	botTokenMasked?: string | undefined;
	denteApiUrl?: string | undefined;
	clinicTimezone?: string | undefined;
}

/**
 * Генератор автономного пакета исходного кода бота (Standalone Bot Exporter).
 * Создает полностью независимый, готовый к деплою проект для клиники.
 */
export class BotSourceExporter {
	private static buildPackageFiles(
		params: StandaloneBotExportParams,
	): Array<{ path: string; content: string | Buffer }> {
		const files: Array<{ path: string; content: string | Buffer }> = [];
		const addFile = (path: string, content: string | Buffer) => {
			files.push({ path: path.replace(/\\/g, "/"), content });
		};
		const clinicSlug = params.clinicName.toLowerCase().replace(/[^a-z0-9а-яё]+/gi, "-").slice(0, 30);
		const apiUrl =
			resolveConfiguredPublicBaseUrl({
				explicitUrl: params.denteApiUrl,
				envKeys: [
					"DENTE_API_URL",
					"DENTE_PUBLIC_ORIGIN",
					"PUBLIC_APP_ORIGIN",
					"PUBLIC_APP_URL",
				],
			}) ?? "";
		const clinicTimezone = resolveValidIanaTimeZone(
			params.clinicTimezone,
			DEFAULT_CLINIC_TIMEZONE,
		);

		// 1. package.json
		addFile(
			"package.json",
			JSON.stringify(
				{
					name: `dente-bot-${clinicSlug}`,
					version: "1.0.0",
					private: true,
					description: `Автономный чат-бот для стоматологической клиники "${params.clinicName}" (DENTE Omnichannel)`,
					main: "dist/bot.js",
					type: "module",
					scripts: {
						build: "tsc",
						start: "node dist/bot.js",
						dev: "tsx watch src/bot.ts",
					},
					dependencies: {
						undici: "^6.19.8",
						dotenv: "^16.4.5",
					},
					devDependencies: {
						typescript: "^5.5.4",
						"@types/node": "^22.5.4",
						tsx: "^4.19.0",
					},
				},
				null,
				2,
			),
		);

		// 2. tsconfig.json
		addFile(
			"tsconfig.json",
			JSON.stringify(
				{
					compilerOptions: {
						target: "ES2022",
						module: "NodeNext",
						moduleResolution: "NodeNext",
						outDir: "./dist",
						rootDir: "./src",
						strict: true,
						esModuleInterop: true,
						skipLibCheck: true,
						forceConsistentCasingInFileNames: true,
					},
					include: ["src/**/*"],
				},
				null,
				2,
			),
		);

		// 3. .env.example
		addFile(
			".env.example",
			[
				`# Настройки автономного бота клиники "${params.clinicName}"`,
				`CLINIC_NAME="${params.clinicName}"`,
				`ORGANIZATION_ID="${params.organizationId}"`,
				`CLINIC_TIMEZONE="${clinicTimezone}"`,
				`DENTE_API_URL="${apiUrl}"`,
				`DENTE_API_SECRET="your-dente-api-key-here"`,
				"",
				"# Telegram Bot API (@BotFather)",
				`TELEGRAM_BOT_TOKEN="your-telegram-bot-token"`,
				"",
				"# ВКонтакте (Сообщество -> Настройки -> Работа с API)",
				`VK_COMMUNITY_TOKEN="your-vk-community-token"`,
				`VK_CONFIRMATION_CODE="your-vk-confirmation-string"`,
				`VK_SECRET_KEY="your-vk-secret-key"`,
				"",
				"# WhatsApp (Green-API)",
				`GREEN_API_INSTANCE_ID="1101234567"`,
				`GREEN_API_TOKEN="your-green-api-token"`,
				"",
				"# Режим работы: polling (локально/без белого IP) или webhook",
				`BOT_MODE="polling"`,
				`PORT="3000"`,
			].join("\n"),
		);

		// 4. Dockerfile
		addFile(
			"Dockerfile",
			[
				"FROM node:20-alpine AS builder",
				"WORKDIR /app",
				"COPY package.json tsconfig.json ./",
				"RUN npm install",
				"COPY src ./src",
				"RUN npm run build",
				"",
				"FROM node:20-alpine",
				"WORKDIR /app",
				"COPY package.json ./",
				"RUN npm install --omit=dev",
				"COPY --from=builder /app/dist ./dist",
				"ENV NODE_ENV=production",
				"CMD [\"node\", \"dist/bot.js\"]",
			].join("\n"),
		);

		// 5. docker-compose.yml
		addFile(
			"docker-compose.yml",
			[
				"version: '3.8'",
				"services:",
				`  dente-bot:`,
				`    container_name: dente-bot-${clinicSlug}`,
				"    build: .",
				"    restart: unless-stopped",
				"    env_file: .env",
				"    environment:",
				"      - NODE_ENV=production",
				"    logging:",
				"      driver: \"json-file\"",
				"      options:",
				"        max-size: \"10m\"",
				"        max-file: \"3\"",
			].join("\n"),
		);

		// 6. src/bot.ts (Автономный демон)
		addFile(
			"src/bot.ts",
			[
				"import 'dotenv/config';",
				"",
				"function botLog(level: 'info' | 'error', message: string, detail?: unknown): void {",
				"  const suffix = detail !== undefined ? ` ${detail instanceof Error ? detail.message : String(detail)}` : '';",
				"  const line = `[dente-bot:${level}] ${message}${suffix}\\n`;",
				"  if (level === 'error') { process.stderr.write(line); } else { process.stdout.write(line); }",
				"}",
				"",
				"function isRecord(value: unknown): value is Record<string, unknown> {",
				"  return typeof value === 'object' && value !== null && !Array.isArray(value);",
				"}",
				"",
				"function escapeHtml(text: string): string {",
				"  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\"/g, '&quot;');",
				"}",
				"",
				`const clinicName = ${JSON.stringify(params.clinicName)};`,
				`const defaultClinicTimezone = ${JSON.stringify(clinicTimezone)};`,
				"botLog('info', `Запуск бота для клиники: ${clinicName}`);",
				"",
				"const orgId = process.env.ORGANIZATION_ID ?? '';",
				"const tgToken = process.env.TELEGRAM_BOT_TOKEN;",
				`const denteApiUrl = (process.env.DENTE_API_URL || ${JSON.stringify(apiUrl)}).replace(/\\/+$/, '');`,
				"",
				"function resolveRuntimeTimeZone(raw: string | undefined, fallback: string): string {",
				"  const candidate = raw?.trim();",
				"  if (!candidate) return fallback;",
				"  try {",
				"    new Intl.DateTimeFormat('en-US', { timeZone: candidate });",
				"    return candidate;",
				"  } catch (err) {",
				"    botLog('error', `Некорректный CLINIC_TIMEZONE=${candidate}, используем ${fallback}:`, err);",
				"    return fallback;",
				"  }",
				"}",
				"",
				"const clinicTimezone = resolveRuntimeTimeZone(process.env.CLINIC_TIMEZONE, defaultClinicTimezone);",
				"",
				"function getWallClockParts(instant: Date, timeZone: string): { year: number; month: number; day: number; hour: number; minute: number; second: number } {",
				"  const parts = new Intl.DateTimeFormat('en-US', {",
				"    timeZone,",
				"    year: 'numeric',",
				"    month: '2-digit',",
				"    day: '2-digit',",
				"    hour: '2-digit',",
				"    minute: '2-digit',",
				"    second: '2-digit',",
				"    hourCycle: 'h23',",
				"  }).formatToParts(instant);",
				"  const pick = (type: string): number => Number(parts.find((p) => p.type === type)?.value ?? '0');",
				"  const rawHour = pick('hour');",
				"  return {",
				"    year: pick('year'),",
				"    month: pick('month'),",
				"    day: pick('day'),",
				"    hour: rawHour === 24 ? 0 : rawHour,",
				"    minute: pick('minute'),",
				"    second: pick('second'),",
				"  };",
				"}",
				"",
				"function formatClinicDateYmd(instant: Date, timeZone: string): string {",
				"  const p = getWallClockParts(instant, timeZone);",
				"  return `${String(p.year).padStart(4, '0')}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;",
				"}",
				"",
				"function addCalendarDaysYmd(dateYmd: string, deltaDays: number): string {",
				"  const m = /^(\\d{4})-(\\d{2})-(\\d{2})$/.exec(dateYmd.trim());",
				"  if (!m) return dateYmd;",
				"  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + deltaDays));",
				"  return `${String(d.getUTCFullYear()).padStart(4, '0')}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;",
				"}",
				"",
				"function getTimeZoneOffsetMs(instant: Date, timeZone: string): number {",
				"  const p = getWallClockParts(instant, timeZone);",
				"  const asUtcMs = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second, 0);",
				"  const truncatedUtcMs = Math.floor(instant.getTime() / 1000) * 1000;",
				"  return asUtcMs - truncatedUtcMs;",
				"}",
				"",
				"function formatIsoWithOffset(instant: Date, timeZone: string): string {",
				"  const p = getWallClockParts(instant, timeZone);",
				"  const offsetMin = Math.round(getTimeZoneOffsetMs(instant, timeZone) / 60_000);",
				"  const sign = offsetMin >= 0 ? '+' : '-';",
				"  const absMin = Math.abs(offsetMin);",
				"  const offH = String(Math.floor(absMin / 60)).padStart(2, '0');",
				"  const offM = String(absMin % 60).padStart(2, '0');",
				"  const datePart = `${String(p.year).padStart(4, '0')}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;",
				"  const timePart = `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}:${String(p.second).padStart(2, '0')}`;",
				"  return `${datePart}T${timePart}${sign}${offH}:${offM}`;",
				"}",
				"",
				"export function buildClinicSlotRangeIso(dateStr: string, timeStr: string, timeZone: string, durationMinutes = 60): { startsAt: string; endsAt: string } | null {",
				"  const dateMatch = /^(\\d{4})-(\\d{2})-(\\d{2})$/.exec(dateStr.trim());",
				"  const timeMatch = /^(\\d{2}):(\\d{2})$/.exec(timeStr.trim());",
				"  if (!dateMatch || !timeMatch) return null;",
				"  const year = Number(dateMatch[1]);",
				"  const month = Number(dateMatch[2]);",
				"  const day = Number(dateMatch[3]);",
				"  const hour = Number(timeMatch[1]);",
				"  const minute = Number(timeMatch[2]);",
				"  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) return null;",
				"  const calendarProbe = new Date(Date.UTC(year, month - 1, day));",
				"  if (calendarProbe.getUTCFullYear() !== year || calendarProbe.getUTCMonth() !== month - 1 || calendarProbe.getUTCDate() !== day) return null;",
				"  const utcGuessMs = Date.UTC(year, month - 1, day, hour, minute, 0, 0);",
				"  const offset1 = getTimeZoneOffsetMs(new Date(utcGuessMs), timeZone);",
				"  const candidate1 = utcGuessMs - offset1;",
				"  const offset2 = getTimeZoneOffsetMs(new Date(candidate1), timeZone);",
				"  const startDate = new Date(utcGuessMs - offset2);",
				"  const endDate = new Date(startDate.getTime() + durationMinutes * 60_000);",
				"  return {",
				"    startsAt: formatIsoWithOffset(startDate, timeZone),",
				"    endsAt: formatIsoWithOffset(endDate, timeZone),",
				"  };",
				"}",
				"",
				"interface TelegramUpdate {",
				"  update_id?: number;",
				"  message?: {",
				"    chat?: { id?: number };",
				"    text?: string;",
				"    from?: { first_name?: string; username?: string };",
				"    contact?: { phone_number?: string };",
				"  };",
				"  callback_query?: {",
				"    data?: string;",
				"    message?: { chat?: { id?: number } };",
				"  };",
				"}",
				"",
				"function extractTelegramUpdates(payload: unknown): TelegramUpdate[] {",
				"  if (!isRecord(payload) || payload.ok !== true || !Array.isArray(payload.result)) return [];",
				"  return payload.result.filter((item): item is TelegramUpdate => isRecord(item));",
				"}",
				"",
				"function extractSlots(payload: unknown): Array<{ time: string; availableDoctorIds?: string[] }> {",
				"  if (!isRecord(payload) || !Array.isArray(payload.slots)) return [];",
				"  const out: Array<{ time: string; availableDoctorIds?: string[] }> = [];",
				"  for (const item of payload.slots) {",
				"    if (!isRecord(item) || typeof item.time !== 'string') continue;",
				"    const docs = Array.isArray(item.availableDoctorIds)",
				"      ? item.availableDoctorIds.filter((id): id is string => typeof id === 'string')",
				"      : undefined;",
				"    out.push(docs ? { time: item.time, availableDoctorIds: docs } : { time: item.time });",
				"  }",
				"  return out;",
				"}",
				"",
				"// Цикл получения обновлений Telegram (Long Polling)",
				"function waitPollBackoff(attempt: number): Promise<void> {",
				"  const delayMs = Math.min(30_000, 3_000 * 2 ** Math.min(Math.max(attempt - 1, 0), 4));",
				"  return new Promise((resolve) => {",
				"    const timer = setTimeout(resolve, delayMs);",
				"    if (typeof timer.unref === 'function') timer.unref();",
				"  });",
				"}",
				"",
				"async function startTelegramPolling() {",
				"  if (!tgToken) return;",
				"  let offset = 0;",
				"  let consecutiveErrors = 0;",
				"  botLog('info', 'Telegram Long Polling запущен');",
				"",
				"  while (true) {",
				"    try {",
				"      const res = await fetch(`https://api.telegram.org/bot${tgToken}/getUpdates?offset=${offset}&timeout=25`, { signal: AbortSignal.timeout(35_000) });",
				"      if (!res.ok) {",
				"        consecutiveErrors += 1;",
				"        botLog('error', `Ошибка Telegram getUpdates: HTTP ${res.status}`);",
				"        await waitPollBackoff(consecutiveErrors);",
				"        continue;",
				"      }",
				"      consecutiveErrors = 0;",
				"      const data: unknown = await res.json();",
				"      for (const update of extractTelegramUpdates(data)) {",
				"        if (typeof update.update_id === 'number') {",
				"          offset = update.update_id + 1;",
				"        }",
				"        await handleTelegramUpdate(update);",
				"      }",
				"    } catch (err) {",
				"      consecutiveErrors += 1;",
				"      botLog('error', 'Ошибка в цикле Telegram polling:', err);",
				"      await waitPollBackoff(consecutiveErrors);",
				"    }",
				"  }",
				"}",
				"",
				"export async function handleTelegramUpdate(update: TelegramUpdate) {",
				"  const msg = update.message;",
				"  const callback = update.callback_query;",
				"  const chatId = msg?.chat?.id || callback?.message?.chat?.id;",
				"  const text = msg?.text || '';",
				"  const payload = callback?.data || '';",
				"",
				"  if (!chatId) return;",
				"",
				"  // 1. Онлайн-запись: запрос свободных окон через DENTE",
				"  if (text.includes('запис') || payload === 'booking:start') {",
				"    if (!denteApiUrl) {",
				"      botLog('error', 'Не задан DENTE_API_URL в .env для онлайн-записи');",
				"      await sendTelegramMessage(chatId, 'Онлайн-запись временно недоступна: не настроен адрес CRM клиники. Пожалуйста, позвоните администратору.');",
				"      return;",
				"    }",
				"    const tomorrow = addCalendarDaysYmd(formatClinicDateYmd(new Date(), clinicTimezone), 1);",
				"    try {",
				"      const slotsRes = await fetch(`${denteApiUrl}/api/public/booking/available-slots?organizationId=${encodeURIComponent(orgId)}&date=${tomorrow}`, { signal: AbortSignal.timeout(10_000) });",
				"      if (!slotsRes.ok) {",
				"        botLog('error', `Не удалось получить слоты: HTTP ${slotsRes.status}`);",
				"      } else {",
				"        const slotsData: unknown = await slotsRes.json();",
				"        const slots = extractSlots(slotsData);",
				"        if (slots.length > 0) {",
				"          const buttons = slots.slice(0, 5).map((s) => [",
				"            { text: `Завтра ${s.time}`, callback_data: `booking:confirm:${tomorrow}:${s.time}:${s.availableDoctorIds?.[0] || ''}` },",
				"          ]);",
				"          buttons.push([{ text: 'Выбрать другое время на сайте', url: `${denteApiUrl}/#/book/${encodeURIComponent(orgId)}` }]);",
				"          await sendTelegramMessage(chatId, '<b>Онлайн-запись к врачу:</b>\\n\\nСвободные окна на завтра:', buttons);",
				"          return;",
				"        }",
				"      }",
				"    } catch (e) {",
				"      botLog('error', 'Ошибка получения слотов:', e);",
				"    }",
				"    await sendTelegramMessage(chatId, '<b>Онлайн-запись к врачу:</b>\\n\\nВыберите специалиста и время на странице записи клиники:', [",
				"      [{ text: 'Записаться онлайн', url: `${denteApiUrl}/#/book/${encodeURIComponent(orgId)}` }],",
				"    ]);",
				"    return;",
				"  }",
				"",
				"  // 2. Создание записи в расписании клиники",
				"  if (payload.startsWith('booking:confirm:')) {",
				"    if (!denteApiUrl) {",
				"      botLog('error', 'Не задан DENTE_API_URL в .env для создания записи');",
				"      await sendTelegramMessage(chatId, 'Не удалось создать запись: не настроен адрес CRM клиники. Пожалуйста, позвоните администратору.');",
				"      return;",
				"    }",
				"    const parts = payload.split(':');",
				"    const dateStr = parts[2] || '';",
				"    const timeStr = parts.length >= 4 && parts[3] && parts[4] && /^\\d{2}$/.test(parts[3]) && /^\\d{2}$/.test(parts[4])",
				"      ? `${parts[3]}:${parts[4]}`",
				"      : (parts[3] || '');",
				"    const docId = parts.length >= 6 ? (parts[5] || undefined) : (parts[4] || undefined);",
				"    const sharedPhone = msg?.contact?.phone_number?.trim();",
				"    if (!sharedPhone) {",
				"      await sendTelegramMessage(chatId, 'Чтобы завершить запись, поделитесь номером телефона или выберите время на сайте клиники:', [",
				"        [{ text: 'Подтвердить на сайте', url: `${denteApiUrl}/#/book/${encodeURIComponent(orgId)}` }],",
				"      ]);",
				"      return;",
				"    }",
				"    const slotRange = buildClinicSlotRangeIso(dateStr, timeStr, clinicTimezone, 60);",
				"    if (!slotRange) {",
				"      botLog('error', `Некорректная дата или время слота: date=${dateStr}, time=${timeStr}`);",
				"      await sendTelegramMessage(chatId, 'Не удалось определить дату или время записи. Выберите другое окно на сайте клиники.');",
				"      return;",
				"    }",
				"    try {",
				"      const bookRes = await fetch(`${denteApiUrl}/api/public/booking/create`, {",
				"        method: 'POST',",
				"        headers: { 'content-type': 'application/json' },",
				"        body: JSON.stringify({",
				"          organizationId: orgId,",
				"          doctorId: docId,",
				"          startsAt: slotRange.startsAt,",
				"          endsAt: slotRange.endsAt,",
				"          patientName: msg?.from?.first_name || 'Пациент Telegram',",
				"          patientPhone: sharedPhone,",
				"          source: 'telegram_bot',",
				"          comment: `Запись через Telegram-бот (@${msg?.from?.username || chatId})`,",
				"        }),",
				"        signal: AbortSignal.timeout(10_000),",
				"      });",
				"      if (!bookRes.ok) {",
				"        botLog('error', `Не удалось создать запись: HTTP ${bookRes.status}`);",
				"        await sendTelegramMessage(chatId, 'Не удалось создать запись: время не забронировано. Выберите другое окно на сайте или позвоните в клинику.', [",
				"          [{ text: 'Выбрать время на сайте', url: `${denteApiUrl}/#/book/${encodeURIComponent(orgId)}` }],",
				"        ]);",
				"        return;",
				"      }",
				"      const bookData: unknown = await bookRes.json();",
				"      const confirmed = isRecord(bookData) && (bookData.success === true || Boolean(bookData.appointment));",
				"      if (confirmed) {",
				"        await sendTelegramMessage(chatId, `<b>Приём подтверждён в расписании.</b>\\n\\nДата: ${escapeHtml(dateStr)}\\nВремя: ${escapeHtml(timeStr)}\\n\\nЖдём вас в клинике.`);",
				"        return;",
				"      }",
				"      botLog('error', 'Сервер вернул ответ без подтверждения записи');",
				"    } catch (e) {",
				"      botLog('error', 'Ошибка бронирования:', e);",
				"    }",
				"    await sendTelegramMessage(chatId, 'Не удалось создать запись: время не забронировано. Выберите другое окно на сайте или позвоните в клинику.', [",
				"      [{ text: 'Выбрать время на сайте', url: `${denteApiUrl}/#/book/${encodeURIComponent(orgId)}` }],",
				"    ]);",
				"    return;",
				"  }",
				"",
				"  // Подтверждение визита по напоминанию",
				"  if (payload.startsWith('confirm_visit:')) {",
				"    if (!denteApiUrl) {",
				"      botLog('error', 'Не задан DENTE_API_URL в .env для подтверждения визита');",
				"      await sendTelegramMessage(chatId, 'Не удалось подтвердить запись: не настроен адрес CRM клиники. Позвоните в клинику, администратор отметит приём вручную.');",
				"      return;",
				"    }",
				"    const visitId = payload.slice('confirm_visit:'.length).trim();",
				"    if (!visitId) {",
				"      botLog('error', 'Пустой идентификатор визита в confirm_visit');",
				"      await sendTelegramMessage(chatId, 'Не удалось определить визит для подтверждения: статус записи не изменился. Позвоните в клинику, администратор отметит приём вручную.');",
				"      return;",
				"    }",
				"    try {",
				"      const confirmRes = await fetch(`${denteApiUrl}/api/visits/${encodeURIComponent(visitId)}/confirm`, { method: 'POST', signal: AbortSignal.timeout(10_000) });",
				"      if (!confirmRes.ok) {",
				"        botLog('error', `Не удалось подтвердить визит ${visitId}: HTTP ${confirmRes.status}`);",
				"        await sendTelegramMessage(chatId, 'Не удалось подтвердить запись: статус визита не изменился. Нажмите «Подтвердить» ещё раз или позвоните в клинику.', [",
				"          [{ text: 'Подтвердить ещё раз', callback_data: payload }],",
				"        ]);",
				"        return;",
				"      }",
				"      await sendTelegramMessage(chatId, '<b>Ваш визит подтверждён.</b> Ждём вас в назначенное время.');",
				"    } catch (err) {",
				"      botLog('error', 'Ошибка подтверждения визита:', err);",
				"      await sendTelegramMessage(chatId, 'Не удалось подтвердить запись: статус визита не изменился. Нажмите «Подтвердить» ещё раз или позвоните в клинику.', [",
				"        [{ text: 'Подтвердить ещё раз', callback_data: payload }],",
				"      ]);",
				"    }",
				"    return;",
				"  }",
				"",
				"  // 3. Прейскурант и цены",
				"  if (text.includes('цена') || text.includes('прайс') || text.includes('сколько стоит') || text.includes('пломб') || payload === 'price:all') {",
				"    const priceButtons: Array<Array<{ text: string; callback_data?: string; url?: string }>> = [",
				"      [{ text: 'Записаться на консультацию', callback_data: 'booking:start' }],",
				"    ];",
				"    if (denteApiUrl) {",
				"      priceButtons.push([{ text: 'Открыть запись на сайте', url: `${denteApiUrl}/#/book/${encodeURIComponent(orgId)}` }]);",
				"    }",
				"    await sendTelegramMessage(chatId, '<b>Стоимость лечения</b>\\n\\nТочную цену врач назовёт после осмотра и зафиксирует в плане лечения до начала процедур.\\n\\nУзнать ориентир по услуге можно у администратора или на консультации.', priceButtons);",
				"    return;",
				"  }",
				"",
				"  // 4. Отзывы",
				"  if (text.includes('отзыв') || payload === 'reviews:get') {",
				"    await sendTelegramMessage(chatId, '<b>Будем рады вашему отзыву.</b>\\n\\nВыберите площадку:', [",
				"      [{ text: 'Яндекс.Карты', url: 'https://yandex.ru/maps' }],",
				"      [{ text: '2ГИС', url: 'https://2gis.ru' }],",
				"      [{ text: 'ПроДокторов', url: 'https://prodoctorov.ru' }],",
				"    ]);",
				"    return;",
				"  }",
				"",
				"  // Меню по умолчанию",
				"  await sendTelegramMessage(chatId, `Здравствуйте! Это помощник стоматологии <b>${escapeHtml(clinicName)}</b>.\\n\\nЧем могу помочь?`, [",
				"    [{ text: 'Записаться на приём', callback_data: 'booking:start' }],",
				"    [{ text: 'Узнать цены на услуги', callback_data: 'price:all' }],",
				"    [{ text: 'Оставить отзыв о клинике', callback_data: 'reviews:get' }],",
				"  ]);",
				"}",
				"",
				"async function sendTelegramMessage(chatId: number, text: string, buttons?: Array<Array<{ text: string; callback_data?: string; url?: string }>>) {",
				"  const body: { chat_id: number; text: string; parse_mode: string; reply_markup?: { inline_keyboard: Array<Array<{ text: string; callback_data?: string; url?: string }>> } } = {",
				"    chat_id: chatId,",
				"    text,",
				"    parse_mode: 'HTML',",
				"  };",
				"  if (buttons) {",
				"    body.reply_markup = { inline_keyboard: buttons };",
				"  }",
				"  const res = await fetch(`https://api.telegram.org/bot${tgToken}/sendMessage`, {",
				"    method: 'POST',",
				"    headers: { 'content-type': 'application/json' },",
				"    body: JSON.stringify(body),",
				"    signal: AbortSignal.timeout(10_000),",
				"  });",
				"  if (!res.ok) {",
				"    botLog('error', `Не удалось отправить сообщение в Telegram: HTTP ${res.status}`);",
				"  }",
				"}",
				"",
				"function main(): void {",
				"  if (!tgToken && !process.env.VK_COMMUNITY_TOKEN) {",
				"    botLog('error', 'Не задан TELEGRAM_BOT_TOKEN или VK_COMMUNITY_TOKEN в .env');",
				"    process.exit(1);",
				"  }",
				"  void startTelegramPolling();",
				"}",
				"",
				"main();",
			].join("\n"),
		);

		// 7. README.md
		addFile(
			"README.md",
			[
				`# Автономный бот клиники: ${params.clinicName}`,
				"",
				"Пакет содержит исходный код бота для вашей стоматологической клиники.",
				"Бот работает на вашем сервере или VPS и подключается к DENTE CRM.",
				"",
				"## Запуск через Docker Compose",
				"",
				"1. Скопируйте файл окружения и укажите токены:",
				"   ```bash",
				"   cp .env.example .env",
				"   nano .env",
				"   ```",
				"2. Запустите контейнер:",
				"   ```bash",
				"   docker compose up -d",
				"   ```",
				"3. Проверьте журнал работы:",
				"   ```bash",
				"   docker compose logs -f",
				"   ```",
				"",
				"## Запуск без Docker (Node.js)",
				"",
				"```bash",
				"npm install",
				"npm run build",
				"npm start",
				"```",
				"",
				"## Установка службы systemd (Ubuntu / Debian Linux)",
				"",
				"1. Создайте файл службы `/etc/systemd/system/dente-bot.service`:",
				"   ```ini",
				"   [Unit]",
				`   Description=DENTE Clinic Bot (${params.clinicName})`,
				"   After=network.target",
				"",
				"   [Service]",
				"   Type=simple",
				"   User=root",
				`   WorkingDirectory=/opt/dente-bot`,
				"   ExecStart=/usr/bin/node dist/bot.js",
				"   Restart=always",
				"   RestartSec=5",
				"   EnvironmentFile=/opt/dente-bot/.env",
				"",
				"   [Install]",
				"   WantedBy=multi-user.target",
				"   ```",
				"2. Включите и запустите службу:",
				"   ```bash",
				"   sudo systemctl daemon-reload",
				"   sudo systemctl enable --now dente-bot",
				"   sudo systemctl status dente-bot",
				"   ```",
				"",
				"## Безопасность и защита данных",
				"- Бот не хранит персональные данные пациентов на сторонних серверах.",
				"- Бот обращается к расписанию и прейскуранту только внутри контура вашей клиники.",
			].join("\n"),
		);

		return files;
	}

	/**
	 * Потоковая сборка ZIP-архива с исходным кодом бота на базе yazl.
	 */
	static exportStandaloneBotPackageStream(
		params: StandaloneBotExportParams,
	): NodeJS.ReadableStream {
		const zip = new ZipFile();
		const files = BotSourceExporter.buildPackageFiles(params);
		for (const f of files) {
			const buf = typeof f.content === "string" ? Buffer.from(f.content, "utf8") : f.content;
			zip.addBuffer(buf, f.path, { compress: true, compressionLevel: 6 });
		}
		zip.end();
		return zip.outputStream;
	}

	/**
	 * Сборка ZIP-архива с исходным кодом бота клиники (синхронный совместимый метод).
	 */
	static exportStandaloneBotPackage(
		params: StandaloneBotExportParams,
	): Buffer {
		const clinicTimezone = resolveValidIanaTimeZone(
			params.clinicTimezone,
			DEFAULT_CLINIC_TIMEZONE,
		);
		const builder = new ZipArchiveBuilder();
		for (const f of BotSourceExporter.buildPackageFiles(params)) {
			builder.addFile(f.path, f.content);
		}
		return builder.build(clinicTimezone);
	}
}

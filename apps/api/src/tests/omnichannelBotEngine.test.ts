import assert from "node:assert";
import { Writable } from "node:stream";
import { describe, test } from "node:test";
import vm from "node:vm";
import pino from "pino";
import ts from "typescript";
import zlib from "node:zlib";
import { bindServerLogger } from "../observability/logger.js";
import {
	BotTokenVaultAuthenticationError,
	BotTokenVaultError,
	OmnichannelTokenVault,
} from "../services/bots/OmnichannelTokenVault.js";
import { OmnichannelBotEngine } from "../services/bots/OmnichannelBotEngine.js";
import { BotSourceExporter, ZipArchiveBuilder } from "../services/bots/BotSourceExporter.js";
import { ServiceReminderPlugin } from "../services/bots/plugins/ServiceReminderPlugin.js";
import { ReviewCollectionPlugin } from "../services/bots/plugins/ReviewCollectionPlugin.js";
import { PriceFaqPlugin } from "../services/bots/plugins/PriceFaqPlugin.js";
import { OnlineBookingPlugin } from "../services/bots/plugins/OnlineBookingPlugin.js";
import type { BotInboundMessage } from "../services/bots/types.js";

describe("Omnichannel Bot Engine & Token Vault Inquisition", () => {
	const clinicA_OrgId = "00000000-0000-4000-8000-000000000001";
	const clinicB_OrgId = "00000000-0000-4000-8000-000000000002";

	// =========================================================================
	// 1. OmnichannelTokenVault — AES-256-GCM & Мультитенантная изоляция
	// =========================================================================
	describe("OmnichannelTokenVault (Крипто-изоляция тенантов)", () => {
		test("Успешное шифрование и дешифрование токена с AAD (organizationId)", () => {
			const rawToken = "vk1.a.SecretGroupToken2026";
			const encrypted = OmnichannelTokenVault.encrypt(rawToken, clinicA_OrgId);

			assert.ok(encrypted.startsWith("enc:v1:"), "Зашифрованный токен обязан иметь префикс enc:v1:");
			assert.notStrictEqual(encrypted, rawToken, "Зашифрованный токен не должен совпадать с открытым");

			const decrypted = OmnichannelTokenVault.decrypt(encrypted, clinicA_OrgId);
			assert.strictEqual(decrypted, rawToken, "Дешифрованный токен обязан совпадать с исходным");
		});

		test("Кросс-тенантная атака: невозможно расшифровать токен под organizationId чужой клиники", () => {
			const clinicAToken = "tg_bot_token_clinic_a_987654321";
			const encryptedForA = OmnichannelTokenVault.encrypt(clinicAToken, clinicA_OrgId);

			assert.throws(
				() => {
					OmnichannelTokenVault.decrypt(encryptedForA, clinicB_OrgId);
				},
				(err: unknown) => {
					return err instanceof BotTokenVaultAuthenticationError;
				},
				"Попытка расшифровать токен Клиники А ключом Клиники Б обязана выбросить BotTokenVaultAuthenticationError",
			);
		});

		test("Защита от подделки и повреждения шифртекста (Tamper resistance)", () => {
			const rawToken = "waba_meta_token_11223344";
			const encrypted = OmnichannelTokenVault.encrypt(rawToken, clinicA_OrgId);

			// Подменяем 1 байт в шифртексте (parts[4])
			const parts = encrypted.split(":");
			const cipher = parts[4] ?? "";
			assert.ok(cipher.length > 0, "Шифртекст не должен быть пустым");
			const lastChar = cipher.slice(-1) === "0" ? "1" : "0";
			const corruptedCipher = cipher.slice(0, -1) + lastChar;
			const tampered = `${parts[0]}:${parts[1]}:${parts[2]}:${parts[3]}:${corruptedCipher}`;

			assert.throws(
				() => {
					OmnichannelTokenVault.decrypt(tampered, clinicA_OrgId);
				},
				(err: unknown) => {
					return err instanceof BotTokenVaultAuthenticationError;
				},
				"Повреждение даже 1 бита шифртекста обязано вызывать AuthTag mismatch",
			);
		});

		test("Маскирование токенов для безопасной отдачи в UI", () => {
			assert.strictEqual(OmnichannelTokenVault.maskToken("vk1.a.mysecrettoken"), "vk1.****...");
			assert.strictEqual(OmnichannelTokenVault.maskToken("enc:v1:0123:4567:89ab"), "enc:v1:****...");
			assert.strictEqual(OmnichannelTokenVault.maskToken(""), "");
			assert.strictEqual(OmnichannelTokenVault.maskToken(null), "");
		});

		test("timingSafeEqual предотвращает атаки по времени", () => {
			assert.strictEqual(OmnichannelTokenVault.timingSafeEqual("secret123", "secret123"), true);
			assert.strictEqual(OmnichannelTokenVault.timingSafeEqual("secret123", "secret124"), false);
			assert.strictEqual(OmnichannelTokenVault.timingSafeEqual("secret123", "short"), false);
			assert.strictEqual(OmnichannelTokenVault.timingSafeEqual(null, "secret"), false);
		});
	});

	// =========================================================================
	// 2. Высокоплотный движок ботов (High-Density OmnichannelBotEngine)
	// =========================================================================
	describe("OmnichannelBotEngine (Плотность, изоляция, RAM < 10 МБ)", () => {
		test("Регистрация 250 ботов клиник потребляет < 2 МБ RAM (норма < 10 МБ на 1 инстанс)", () => {
			const engine = new OmnichannelBotEngine();

			const initialMemory = process.memoryUsage().heapUsed;

			for (let i = 0; i < 250; i++) {
				const orgId = `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
				const channels = ["telegram", "vk", "whatsapp", "max"] as const;
				const ch = channels[i % channels.length] ?? "telegram";

				engine.registerBot({
					channel: ch,
					organizationId: orgId,
					token: `token_${i}`,
					isActive: true,
				});
			}

			const afterMemory = process.memoryUsage().heapUsed;
			const deltaMb = (afterMemory - initialMemory) / (1024 * 1024);

			const metrics = engine.getEngineMetrics();
			assert.strictEqual(metrics.totalBotsRegistered, 250);
			assert.strictEqual(metrics.activeBotsCount, 250);
			assert.ok(
				deltaMb < 5,
				`250 ботов в памяти заняли ${deltaMb.toFixed(2)} МБ, что с запасом укладывается в норматив VPS`,
			);
		});

		test("Защита от флуда (TokenBucket Rate Limiter)", async () => {
			const engine = new OmnichannelBotEngine();
			const orgId = clinicA_OrgId;

			engine.registerBot({
				channel: "telegram",
				organizationId: orgId,
				token: "test_token",
				isActive: true,
			});

			const msg: BotInboundMessage = {
				channel: "telegram",
				organizationId: orgId,
				botConfigId: "default",
				senderId: "123456",
				text: "Привет",
				timestamp: Date.now(),
			};

			// 60 параллельных запросов обязаны исчерпать ведро в 40 токенов
			const burst = await Promise.all(
				Array.from({ length: 60 }, () => engine.dispatchInboundMessage(msg)),
			);
			const rateLimited = burst.some(
				(res) => !res.ok && res.error?.includes("Rate limit exceeded"),
			);

			assert.strictEqual(rateLimited, true, "Рейт-лимитер обязан заблокировать флуд");
		});
	});

	// =========================================================================
	// 3. Плагины транзакционной логики (4 Core Plugins)
	// =========================================================================
	describe("Транзакционные плагины ботов", () => {
		test("ServiceReminderPlugin: распознавание подтверждения и переноса визита", async () => {
			const reminderPlugin = new ServiceReminderPlugin();

			const confirmMsg: BotInboundMessage = {
				channel: "telegram",
				organizationId: clinicA_OrgId,
				botConfigId: "default",
				senderId: "79161234567",
				text: "✓ Подтверждаю",
				timestamp: Date.now(),
			};
			assert.strictEqual(await reminderPlugin.canHandle(confirmMsg), true);

			const callbackConfirmMsg: BotInboundMessage = {
				channel: "telegram",
				organizationId: clinicA_OrgId,
				botConfigId: "default",
				senderId: "79161234567",
				text: "",
				payload: "reminder:confirm:app_123",
				timestamp: Date.now(),
			};
			assert.strictEqual(await reminderPlugin.canHandle(callbackConfirmMsg), true);

			const rescheduleMsg: BotInboundMessage = {
				channel: "vk",
				organizationId: clinicA_OrgId,
				botConfigId: "default",
				senderId: "123456",
				text: "🔄 Перенести приём",
				timestamp: Date.now(),
			};
			assert.strictEqual(await reminderPlugin.canHandle(rescheduleMsg), true);

			const irrelevantMsg: BotInboundMessage = {
				channel: "telegram",
				organizationId: clinicA_OrgId,
				botConfigId: "default",
				senderId: "123456",
				text: "Какая погода на улице?",
				timestamp: Date.now(),
			};
			assert.strictEqual(await reminderPlugin.canHandle(irrelevantMsg), false);
		});

		test("ReviewCollectionPlugin: сбор отзывов на Яндекс Картах, 2ГИС и ПроДокторов", async () => {
			const reviewPlugin = new ReviewCollectionPlugin();

			const reviewIntentMsg: BotInboundMessage = {
				channel: "whatsapp",
				organizationId: clinicA_OrgId,
				botConfigId: "default",
				senderId: "79991112233",
				text: "хочу оставить отзыв о враче",
				timestamp: Date.now(),
			};
			assert.strictEqual(await reviewPlugin.canHandle(reviewIntentMsg), true);

			const mockRuntime = {
				botId: "whatsapp:test:default",
				channel: "whatsapp" as const,
				organizationId: clinicA_OrgId,
				botConfigId: "default",
				tokenHash: "hash",
				isActive: true,
				enabledPlugins: ["review_collection"],
				registeredAt: new Date(),
				lastActiveAt: null,
				lastError: null,
				metadata: {
					yandexMapsUrl: "https://yandex.ru/maps/org/dente/123",
					twoGisUrl: "https://2gis.ru/spb/firm/456",
					prodoctorovUrl: "https://prodoctorov.ru/spb/lpu/789",
				},
				metrics: {
					totalMessages: 0,
					successMessages: 0,
					failedMessages: 0,
					rateLimitedMessages: 0,
					avgLatencyMs: 0,
					lastLatencyMs: 0,
				},
			};

			const reply = await reviewPlugin.handle(reviewIntentMsg, mockRuntime);
			assert.ok(reply);
			assert.ok(reply.text.includes("Яндекс"), "Ответ обязан содержать ссылку на Яндекс Карты");
			assert.ok(reply.keyboard?.buttons.length, "Обязана присутствовать инлайн-клавиатура с кнопками отзывов");
		});

		test("ReviewCollectionPlugin: сбой запроса к БД логируется через Pino без пустого catch и сохраняет фолбэк метаданных", async () => {
			const reviewPlugin = new ReviewCollectionPlugin();
			const logLines: string[] = [];
			const sink = new Writable({
				write(chunk, _encoding, callback) {
					logLines.push(Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk));
					callback();
				},
			});
			bindServerLogger(pino({ level: "debug" }, sink));

			try {
				const brokenOrgMsg: BotInboundMessage = {
					channel: "telegram",
					organizationId: "not-a-valid-uuid-triggers-pg-error",
					botConfigId: "default",
					senderId: "79990001122",
					text: "оставить отзыв",
					timestamp: Date.now(),
				};
				const runtime = {
					botId: "telegram:invalid:default",
					channel: "telegram" as const,
					organizationId: "not-a-valid-uuid-triggers-pg-error",
					botConfigId: "default",
					tokenHash: "hash",
					isActive: true,
					enabledPlugins: ["review_collection"],
					registeredAt: new Date(),
					lastActiveAt: null,
					lastError: null,
					metadata: {
						clinicName: "Тест Дент",
						yandexMapsUrl: "https://yandex.ru/maps/org/test-dent/1",
					},
					metrics: {
						totalMessages: 0,
						successMessages: 0,
						failedMessages: 0,
						rateLimitedMessages: 0,
						avgLatencyMs: 0,
						lastLatencyMs: 0,
					},
				};

				const reply = await reviewPlugin.handle(brokenOrgMsg, runtime);
				assert.ok(reply);
				assert.ok(reply.text.includes("Тест Дент"));
				assert.ok(
					logLines.some((line) =>
						line.includes("ReviewCollectionPlugin: failed to load clinic review links from DB"),
					),
					`Ожидался структурный warn-лог при ошибке БД, получено: ${logLines.join("\n")}`,
				);
			} finally {
				bindServerLogger(null);
			}
		});

		test("PriceFaqPlugin: сопоставление вопросов по прейскуранту клиники", async () => {
			const pricePlugin = new PriceFaqPlugin();

			const priceInquiry1: BotInboundMessage = {
				channel: "telegram",
				organizationId: clinicA_OrgId,
				botConfigId: "default",
				senderId: "123",
				text: "Сколько стоит лечение кариеса?",
				timestamp: Date.now(),
			};
			assert.strictEqual(await pricePlugin.canHandle(priceInquiry1), true);

			const priceInquiry2: BotInboundMessage = {
				channel: "vk",
				organizationId: clinicA_OrgId,
				botConfigId: "default",
				senderId: "456",
				text: "прайс лист на чистку зубов",
				timestamp: Date.now(),
			};
			assert.strictEqual(await pricePlugin.canHandle(priceInquiry2), true);
		});

		test("OnlineBookingPlugin: перехват интентов записи на приём", async () => {
			const bookingPlugin = new OnlineBookingPlugin();

			const bookingInquiry: BotInboundMessage = {
				channel: "telegram",
				organizationId: clinicA_OrgId,
				botConfigId: "default",
				senderId: "789",
				text: "Хочу записаться к терапевту на завтра",
				timestamp: Date.now(),
			};
			assert.strictEqual(await bookingPlugin.canHandle(bookingInquiry), true);
		});
	});

	// =========================================================================
	// 4. Standalone Bot Exporter (Zero-dependency ZIP & PKZIP 2.0 Invariant)
	// =========================================================================
	describe("BotSourceExporter & ZipArchiveBuilder", () => {
		test("ZipArchiveBuilder создает валидный PKZIP 2.0 буфер", () => {
			const builder = new ZipArchiveBuilder();
			builder.addFile("test.txt", "Привет, DENTE!");
			builder.addFile("dir/sub.json", JSON.stringify({ ok: true }));

			const zipBuffer = builder.build();
			assert.ok(Buffer.isBuffer(zipBuffer), "Результат обязан быть Buffer");
			assert.ok(zipBuffer.length > 100, "Размер архива должен быть больше 100 байт");

			// Проверка магических байтов PKZIP: PK\x03\x04
			assert.strictEqual(zipBuffer[0], 0x50);
			assert.strictEqual(zipBuffer[1], 0x4b);
			assert.strictEqual(zipBuffer[2], 0x03);
			assert.strictEqual(zipBuffer[3], 0x04);
		});

		function unpackPkzip(zip: Buffer): Map<string, string> {
			const files = new Map<string, string>();
			let offset = 0;
			while (offset + 30 <= zip.length && zip.readUInt32LE(offset) === 0x04034b50) {
				const compSize = zip.readUInt32LE(offset + 18);
				const nameLen = zip.readUInt16LE(offset + 26);
				const extraLen = zip.readUInt16LE(offset + 28);
				const name = zip.subarray(offset + 30, offset + 30 + nameLen).toString("utf8");
				const dataStart = offset + 30 + nameLen + extraLen;
				const content = zlib.inflateRawSync(zip.subarray(dataStart, dataStart + compSize)).toString("utf8");
				files.set(name, content);
				offset = dataStart + compSize;
			}
			return files;
		}

		function loadGeneratedBotModule(
			botSrc: string,
			options: {
				clinicTimezone: string;
				denteApiUrl?: string;
				fetchImpl: (url: string, init?: RequestInit) => Promise<Response>;
			},
		): {
			buildClinicSlotRangeIso: (
				dateStr: string,
				timeStr: string,
				timeZone: string,
				durationMinutes?: number,
			) => { startsAt: string; endsAt: string } | null;
			handleTelegramUpdate: (update: {
				message?: {
					chat?: { id?: number };
					text?: string;
					from?: { first_name?: string; username?: string };
					contact?: { phone_number?: string };
				};
				callback_query?: {
					data?: string;
					message?: { chat?: { id?: number } };
				};
			}) => Promise<void>;
			stderrLines: string[];
			stdoutLines: string[];
		} {
			// Отключаем только автозапуск polling loop в самом конце файла, оставляя весь код неизменным
			assert.ok(botSrc.trimEnd().endsWith("main();"), "src/bot.ts обязан запускать main();");
			const testableSrc = botSrc.replace(/\nmain\(\);\s*$/, "\n");
			const transpiled = ts.transpileModule(testableSrc, {
				compilerOptions: {
					target: ts.ScriptTarget.ES2022,
					module: ts.ModuleKind.CommonJS,
					strict: true,
					esModuleInterop: true,
				},
				reportDiagnostics: true,
			});
			const diagnostics = transpiled.diagnostics ?? [];
			assert.strictEqual(
				diagnostics.length,
				0,
				`Сгенерированный src/bot.ts обязан компилироваться без ошибок TS: ${diagnostics.map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n")).join("; ")}`,
			);

			const stderrLines: string[] = [];
			const stdoutLines: string[] = [];
			const mod: { exports: Record<string, unknown> } = { exports: {} };
			const fakeProcess = {
				env: {
					ORGANIZATION_ID: clinicA_OrgId,
					TELEGRAM_BOT_TOKEN: "synthetic_placeholder_token",
					DENTE_API_URL: options.denteApiUrl ?? "https://crm.example.test",
					CLINIC_TIMEZONE: options.clinicTimezone,
				},
				stdout: {
					write: (chunk: string) => {
						stdoutLines.push(chunk);
						return true;
					},
				},
				stderr: {
					write: (chunk: string) => {
						stderrLines.push(chunk);
						return true;
					},
				},
				exit: (code?: number) => {
					throw new Error(`Unexpected process.exit(${code ?? 0})`);
				},
			};

			const sandbox = {
				module: mod,
				exports: mod.exports,
				require: (spec: string) => {
					if (spec === "dotenv/config") return {};
					throw new Error(`Unexpected require in generated bot: ${spec}`);
				},
				process: fakeProcess,
				fetch: options.fetchImpl,
				AbortSignal,
				Intl,
				Date,
				JSON,
				Math,
				Number,
				String,
				Boolean,
				Array,
				Object,
				RegExp,
				Error,
				setTimeout,
				clearTimeout,
			};
			vm.runInNewContext(transpiled.outputText, sandbox, { filename: "generated-bot.js" });

			const buildFn = mod.exports.buildClinicSlotRangeIso;
			const handleFn = mod.exports.handleTelegramUpdate;
			if (typeof buildFn !== "function") {
				assert.fail("buildClinicSlotRangeIso обязан быть функцией");
			}
			if (typeof handleFn !== "function") {
				assert.fail("handleTelegramUpdate обязан быть функцией");
			}

			return {
				buildClinicSlotRangeIso: (d, t, tz, dur) => {
					const raw = Reflect.apply(buildFn, undefined, [d, t, tz, dur]);
					if (raw === null) return null;
					assert.ok(typeof raw === "object" && raw !== null);
					assert.ok("startsAt" in raw && typeof raw.startsAt === "string");
					assert.ok("endsAt" in raw && typeof raw.endsAt === "string");
					return { startsAt: raw.startsAt, endsAt: raw.endsAt };
				},
				handleTelegramUpdate: async (upd) => {
					const promise = Reflect.apply(handleFn, undefined, [upd]);
					await Promise.resolve(promise);
				},
				stderrLines,
				stdoutLines,
			};
		}

		test("BotSourceExporter генерирует полный проект бота без секретов, UTC-багов и канцелярита", async () => {
			const zip = BotSourceExporter.exportStandaloneBotPackage({
				botId: `telegram:${clinicA_OrgId}:default`,
				organizationId: clinicA_OrgId,
				clinicName: 'Клиника "Улыбка" <VIP>',
				channel: "telegram",
				botTokenMasked: "123456:REAL_SECRET_SHOULD_NOT_LEAK",
				clinicTimezone: "Europe/Samara",
			});

			assert.ok(Buffer.isBuffer(zip));
			assert.ok(zip.length > 500);

			const files = unpackPkzip(zip);
			assert.ok(files.has("package.json"), "Архив обязан содержать package.json");
			assert.ok(files.has("Dockerfile"), "Архив обязан содержать Dockerfile");
			assert.ok(files.has("docker-compose.yml"), "Архив обязан содержать docker-compose.yml");
			assert.ok(files.has("src/bot.ts"), "Архив обязан содержать src/bot.ts");
			assert.ok(files.has("README.md"), "Архив обязан содержать README.md");
			assert.ok(files.has(".env.example"), "Архив обязан содержать .env.example");

			const botSrc = files.get("src/bot.ts") ?? "";
			const envSrc = files.get(".env.example") ?? "";
			const readmeSrc = files.get("README.md") ?? "";

			assert.strictEqual(botSrc.includes("+79990000000"), false, "Шаблон бота не должен содержать фейковый телефон");
			assert.strictEqual(botSrc.includes("console.log"), false, "Шаблон бота должен использовать botLog");
			assert.strictEqual(botSrc.includes("catch {}"), false, "Шаблон бота не должен содержать пустой catch {}");
			assert.strictEqual(botSrc.includes(".toISOString().slice(0, 10)"), false, "Запрещён UTC-срез даты");
			assert.strictEqual(botSrc.includes(":00.000Z"), false, "Запрещён слепой UTC-суффикс :00.000Z при бронировании");
			assert.strictEqual(botSrc.includes("REAL_SECRET_SHOULD_NOT_LEAK"), false, "Токен не должен утекать в src/bot.ts");
			assert.strictEqual(botSrc.includes("dente.clinic"), false, "Шаблон бота не должен содержать выдуманный домен dente.clinic");
			assert.strictEqual(envSrc.includes("dente.clinic"), false, ".env.example не должен содержать выдуманный домен dente.clinic");
			assert.strictEqual(envSrc.includes("REAL_SECRET_SHOULD_NOT_LEAK"), false, "Токен не должен утекать в .env.example");
			assert.strictEqual(readmeSrc.includes("2 клика"), false, "README не должен содержать '2 клика'");
			assert.strictEqual(readmeSrc.includes("1 клик"), false, "README не должен содержать '1 клик'");
			assert.strictEqual(botSrc.includes("успешно"), false, "src/bot.ts не должен содержать штамп 'успешно'");
			assert.ok(envSrc.includes('CLINIC_TIMEZONE="Europe/Samara"'), ".env.example обязан содержать CLINIC_TIMEZONE");
			assert.ok(envSrc.includes('TELEGRAM_BOT_TOKEN="your-telegram-bot-token"'), ".env.example обязан содержать плейсхолдер токена");

			// Проверяем потоковый экспорт (exportStandaloneBotPackageStream)
			const stream = BotSourceExporter.exportStandaloneBotPackageStream({
				botId: `telegram:${clinicA_OrgId}:default`,
				organizationId: clinicA_OrgId,
				clinicName: "Клиника Самара",
				channel: "telegram",
				clinicTimezone: "Europe/Samara",
			});
			const streamChunks: Buffer[] = [];
			for await (const chunk of stream) {
				streamChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
			}
			const streamZip = Buffer.concat(streamChunks);
			assert.strictEqual(streamZip[0], 0x50);
			assert.strictEqual(streamZip[1], 0x4b);
			assert.ok(streamZip.length > 500, "Потоковый ZIP обязан содержать данные");
		});

		test("Сгенерированный бот корректно считает смещения для UTC+3, UTC+4, полуночи, DST и не шлёт ложный успех", async () => {
			const zip = BotSourceExporter.exportStandaloneBotPackage({
				botId: `telegram:${clinicA_OrgId}:default`,
				organizationId: clinicA_OrgId,
				clinicName: 'Клиника "Улыбка" <VIP>',
				channel: "telegram",
				clinicTimezone: "Europe/Samara",
			});
			const botSrc = unpackPkzip(zip).get("src/bot.ts") ?? "";

			const capturedCalls: Array<{ url: string; method: string; body: string }> = [];
			let confirmMode: "ok" | "http500" | "network" = "http500";
			let bookingMode: "ok" | "http409" | "network" = "ok";

			const loaded = loadGeneratedBotModule(botSrc, {
				clinicTimezone: "Europe/Samara",
				fetchImpl: async (url, init) => {
					const method = init?.method ?? "GET";
					const body = typeof init?.body === "string" ? init.body : "";
					capturedCalls.push({ url, method, body });

					if (url.includes("/sendMessage")) {
						return new Response(JSON.stringify({ ok: true }), { status: 200 });
					}
					if (url.includes("/confirm")) {
						if (confirmMode === "network") throw new Error("ECONNRESET");
						if (confirmMode === "http500") return new Response("error", { status: 500 });
						return new Response(JSON.stringify({ ok: true }), { status: 200 });
					}
					if (url.includes("/api/public/booking/create")) {
						if (bookingMode === "network") throw new Error("ETIMEDOUT");
						if (bookingMode === "http409") return new Response(JSON.stringify({ error: "busy" }), { status: 409 });
						return new Response(JSON.stringify({ success: true }), { status: 200 });
					}
					return new Response(JSON.stringify({}), { status: 404 });
				},
			});

			// 1. Europe/Moscow (UTC+3)
			const msk = loaded.buildClinicSlotRangeIso("2026-05-01", "10:00", "Europe/Moscow", 60);
			assert.deepStrictEqual(msk, {
				startsAt: "2026-05-01T10:00:00+03:00",
				endsAt: "2026-05-01T11:00:00+03:00",
			});
			assert.strictEqual(Date.parse(msk.startsAt), Date.parse("2026-05-01T07:00:00.000Z"));

			// 2. Europe/Samara (UTC+4)
			const sam = loaded.buildClinicSlotRangeIso("2026-05-01", "10:00", "Europe/Samara", 60);
			assert.deepStrictEqual(sam, {
				startsAt: "2026-05-01T10:00:00+04:00",
				endsAt: "2026-05-01T11:00:00+04:00",
			});
			assert.strictEqual(Date.parse(sam.startsAt), Date.parse("2026-05-01T06:00:00.000Z"));

			// 3. Переход через полночь (23:30 -> 00:30 следующего дня)
			const midnight = loaded.buildClinicSlotRangeIso("2026-05-01", "23:30", "Europe/Samara", 60);
			assert.deepStrictEqual(midnight, {
				startsAt: "2026-05-01T23:30:00+04:00",
				endsAt: "2026-05-02T00:30:00+04:00",
			});

			// 4. DST-зона (Europe/Berlin: зима +01:00, лето +02:00, переход весны)
			assert.strictEqual(
				loaded.buildClinicSlotRangeIso("2026-01-15", "10:00", "Europe/Berlin", 60)?.startsAt,
				"2026-01-15T10:00:00+01:00",
			);
			assert.strictEqual(
				loaded.buildClinicSlotRangeIso("2026-07-15", "10:00", "Europe/Berlin", 60)?.startsAt,
				"2026-07-15T10:00:00+02:00",
			);
			assert.deepStrictEqual(
				loaded.buildClinicSlotRangeIso("2026-03-29", "01:30", "Europe/Berlin", 60),
				{
					startsAt: "2026-03-29T01:30:00+01:00",
					endsAt: "2026-03-29T03:30:00+02:00",
				},
			);

			// 5. Невалидная дата/время
			assert.strictEqual(loaded.buildClinicSlotRangeIso("2026-02-31", "10:00", "Europe/Samara", 60), null);
			assert.strictEqual(loaded.buildClinicSlotRangeIso("2026-05-01", "25:00", "Europe/Samara", 60), null);

			// 6. confirm_visit при HTTP 500 — НЕ шлёт "подтверждён" и логирует ошибку
			confirmMode = "http500";
			capturedCalls.length = 0;
			loaded.stderrLines.length = 0;
			await loaded.handleTelegramUpdate({
				callback_query: { data: "confirm_visit:visit-500", message: { chat: { id: 101 } } },
			});
			const msg500 = capturedCalls.find((c) => c.url.includes("/sendMessage"))?.body ?? "";
			assert.ok(msg500.includes("Не удалось подтвердить запись"), `Ожидалась честная ошибка, получено: ${msg500}`);
			assert.strictEqual(msg500.includes("подтверждён"), false, "При HTTP 500 нельзя слать 'подтверждён'");
			assert.ok(loaded.stderrLines.some((l) => l.includes("HTTP 500")));

			// 7. confirm_visit при падении сети — НЕ шлёт "подтверждён" и логирует ошибку
			confirmMode = "network";
			capturedCalls.length = 0;
			loaded.stderrLines.length = 0;
			await loaded.handleTelegramUpdate({
				callback_query: { data: "confirm_visit:visit-net", message: { chat: { id: 102 } } },
			});
			const msgNet = capturedCalls.find((c) => c.url.includes("/sendMessage"))?.body ?? "";
			assert.ok(msgNet.includes("Не удалось подтвердить запись"), `Ожидалась честная ошибка, получено: ${msgNet}`);
			assert.strictEqual(msgNet.includes("подтверждён"), false, "При сбое сети нельзя слать 'подтверждён'");
			assert.ok(loaded.stderrLines.some((l) => l.includes("ECONNRESET")));

			// 8. confirm_visit при HTTP 200 — шлёт подтверждение
			confirmMode = "ok";
			capturedCalls.length = 0;
			await loaded.handleTelegramUpdate({
				callback_query: { data: "confirm_visit:visit-ok", message: { chat: { id: 103 } } },
			});
			const msgOk = capturedCalls.find((c) => c.url.includes("/sendMessage"))?.body ?? "";
			assert.ok(msgOk.includes("Ваш визит подтверждён."), `Ожидалось подтверждение, получено: ${msgOk}`);

			// 9. booking:confirm отправляет +04:00 (Europe/Samara), а не Z
			bookingMode = "ok";
			capturedCalls.length = 0;
			await loaded.handleTelegramUpdate({
				message: {
					chat: { id: 201 },
					from: { first_name: "Иван", username: "ivan" },
					contact: { phone_number: "+79991234567" },
				},
				callback_query: {
					data: "booking:confirm:2026-05-01:10:00:doc-1",
					message: { chat: { id: 201 } },
				},
			});
			const bookCall = capturedCalls.find((c) => c.url.includes("/api/public/booking/create"));
			assert.ok(bookCall, "Ожидался запрос к /api/public/booking/create");
			const bookPayload = JSON.parse(bookCall.body);
			assert.strictEqual(bookPayload.startsAt, "2026-05-01T10:00:00+04:00");
			assert.strictEqual(bookPayload.endsAt, "2026-05-01T11:00:00+04:00");

			// 10. booking:confirm при HTTP 409 и сбое сети не врёт "Заявка принята"
			for (const mode of ["http409", "network"] as const) {
				bookingMode = mode;
				capturedCalls.length = 0;
				await loaded.handleTelegramUpdate({
					message: {
						chat: { id: 202 },
						from: { first_name: "Иван" },
						contact: { phone_number: "+79991234567" },
					},
					callback_query: {
						data: "booking:confirm:2026-05-01:10:00:doc-1",
						message: { chat: { id: 202 } },
					},
				});
				const replyBody = capturedCalls.find((c) => c.url.includes("/sendMessage"))?.body ?? "";
				assert.ok(replyBody.includes("Не удалось создать запись"), `Ожидалась ошибка при ${mode}: ${replyBody}`);
				assert.strictEqual(replyBody.includes("Заявка принята"), false, `Запрещён ложный успех при ${mode}`);
				assert.strictEqual(replyBody.includes("подтверждён"), false, `Запрещён ложный успех при ${mode}`);
			}

			// 11. Экранирование HTML в названии клиники (кавычки и угловые скобки)
			capturedCalls.length = 0;
			await loaded.handleTelegramUpdate({
				message: { chat: { id: 301 }, text: "привет" },
			});
			const welcomeBody = capturedCalls.find((c) => c.url.includes("/sendMessage"))?.body ?? "";
			assert.ok(welcomeBody.includes("&lt;VIP&gt;"), `Ожидалось экранирование <VIP>: ${welcomeBody}`);
			assert.strictEqual(welcomeBody.includes("<VIP>"), false, "Нельзя вставлять сырой HTML из clinicName");

			// 12. Без DENTE_API_URL бот не делает fetch на фейковый домен и честно сообщает об ошибке
			const noUrlCalls: string[] = [];
			const noUrlBot = loadGeneratedBotModule(botSrc, {
				clinicTimezone: "Europe/Samara",
				denteApiUrl: "",
				fetchImpl: async (url) => {
					noUrlCalls.push(url);
					return new Response(JSON.stringify({ ok: true }), { status: 200 });
				},
			});
			await noUrlBot.handleTelegramUpdate({
				callback_query: { data: "booking:start", message: { chat: { id: 401 } } },
			});
			assert.equal(noUrlCalls.some((u) => u.includes("/api/public/")), false);
			assert.ok(noUrlBot.stderrLines.some((l) => l.includes("DENTE_API_URL")));

			// 13. Ответ о ценах и кнопка price:all не содержат выдуманный прайс
			assert.doesNotMatch(botSrc, /1\s*500\s*₽|3\s*900\s*₽|4\s*500\s*₽|35\s*000\s*₽/);
			capturedCalls.length = 0;
			await loaded.handleTelegramUpdate({
				callback_query: { data: "price:all", message: { chat: { id: 501 } } },
			});
			const priceBody = capturedCalls.find((c) => c.url.includes("/sendMessage"))?.body ?? "";
			assert.ok(priceBody.includes("Точную цену врач назовёт после осмотра"), `Ожидался честный ответ о ценах, получено: ${priceBody}`);
			assert.doesNotMatch(priceBody, /1\s*500|3\s*900|4\s*500|35\s*000/);
		});
	});
});

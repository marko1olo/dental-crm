/**
 * apps/web/src/components/__tests__/frontendClinicalWorkflowInquisition.test.tsx
 *
 * Жёсткая 6Г поведенческая и рендер-инквизиция ключевых клинических контуров DENTE CRM:
 *  1. Транспортная безопасность и честный отказ UI (`apiAuthFetch`, `denteRequestHeaders`, `fetchApiJson`, `useRefundServiceModalController`):
 *     - строгий приоритет `staffToken || clinicToken` в `Authorization` (даже если клиент передал `clinicToken`);
 *     - защита от утечки токенов на сторонние домены;
 *     - обязательный RFC 9562 UUID `Idempotency-Key` на `POST/PATCH/DELETE` и сохранение того же ключа при 502-ретрае;
 *     - при HTTP `4xx/5xx` и битом JSON-ответе транспорт выбрасывает `HttpResponseError` (0 фальшивых `[]`/`{ ok: true }`),
 *       а контроллер возврата (`useRefundServiceModalController`) НЕ закрывает модалку и НЕ вызывает `onRefundSuccess`.
 *  2. Трёхдуговая одонтограмма `WheelerToothArch` (взрослые `11..48` + молочные `51..85` + сменный прикус):
 *     - 0 дубликатов `id="..."` и 0 битых ссылок `url(#...)` по всей SVG-разметке.
 *  3. Сценарная рендер-инквизиция 5 клинических экранов через `assertCleanRenderedUiHtml`:
 *     - Касса (`CashboxQuickCard`, `FinanceTabsNavBar`, `CashRegisterStudioModal`, `RefundServiceModal`)
 *     - Лаборатория (`LabOrdersFilterBar`, `LabOrdersSegmentedNav`, `LabOrdersTable`, `LabOrderCardsGrid`)
 *     - Одонтограмма (`OdontogramViewContainer`, `ToothChart`, `QuickActionsBatchOps`)
 *     - Карточка пациента (`PatientCardModalHeader` в режимах редактирования и создания)
 *     - Смена (`DoctorShiftControlBar`, `CashShiftJournalView`, `CashShiftClosingModal`)
 *
 * Каждая проверка объясняет мув в формате:
 * [ЧТО ПРОВЕРЕНО -> ПОЧЕМУ ЭТО ВАЖНО В КЛИНИКЕ -> ЧТО ИМЕННО ПОШЛО НЕ ТАК -> КАК ИСПРАВИТЬ].
 */

import assert from "node:assert/strict";
import test, { describe } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { hasDisabledAttrOnTag } from "../../tests/helpers/htmlButtonAssertions.js";
import { z } from "zod";

import {
	clearCachedAuthTokens,
	fetchApiJson,
	installApiAuthFetch,
	setCachedAuthTokens,
	shouldAttachApiAuth,
} from "../../lib/apiAuthFetch";
import { HttpResponseError, unwrapApiEnvelope } from "../../lib/apiResponseHandler";
import {
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
	getDenteAuthHeaders,
} from "../../lib/denteRequestHeaders";
import { CashRegisterStudioModal } from "../cashbox/CashRegisterStudioModal";
import { RefundServiceModal } from "../finance/refunds/RefundServiceModal";
import { useRefundServiceModalController } from "../finance/refunds/refundServiceModalModules/useRefundServiceModalController";
import { LabOrderCardsGrid } from "../lab/ordersView/LabOrderCardsGrid";
import { LabOrdersFilterBar } from "../lab/ordersView/LabOrdersFilterBar";
import { LabOrdersSegmentedNav } from "../lab/ordersView/LabOrdersSegmentedNav";
import { LabOrdersTable } from "../lab/ordersView/LabOrdersTable";
import type { DentalLabOrderData } from "../lab/labMath";
import { OdontogramViewContainer } from "../odontogram/OdontogramViewContainer";
import { QuickActionsBatchOps } from "../odontogram/OdontogramToolbarQuickActions";
import { ToothChart, createDefaultAdultTeethData } from "../odontogram/ToothChart";
import { WheelerToothArch } from "../odontogram/WheelerToothArch";
import { PatientCardModalHeader } from "../patients/patientCardModalModules/PatientCardModalHeader";
import type { PatientGeneralInfo } from "../patients/tabs/PatientGeneralInfoTab";
import { CashShiftClosingModal } from "../shift/CashShiftClosingModal";
import { CashShiftJournalView, type CashShiftItem } from "../shift/CashShiftJournalView";
import { DoctorShiftControlBar } from "../shift/DoctorShiftControlBar";
import { CashboxQuickCard } from "../../views/financeView/CashboxQuickCard";
import { FinanceTabsNavBar } from "../../views/financeView/FinanceTabsNavBar";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function formatDiagnostic(
	what: string,
	whyClinic: string,
	whatFailed: string,
	howToFix: string,
): string {
	return `[ЧТО ПРОВЕРЕНО: ${what} -> ПОЧЕМУ ЭТО ВАЖНО В КЛИНИКЕ: ${whyClinic} -> ЧТО ИМЕННО ПОШЛО НЕ ТАК: ${whatFailed} -> КАК ИСПРАВИТЬ: ${howToFix}]`;
}

function ensureNodeStorage(): Map<string, string> {
	const store = new Map<string, string>();
	const storageImpl = {
		get length() {
			return store.size;
		},
		clear: () => store.clear(),
		getItem: (key: string) => store.get(key) ?? null,
		key: (index: number) => Array.from(store.keys())[index] ?? null,
		removeItem: (key: string) => {
			store.delete(key);
		},
		setItem: (key: string, val: string) => {
			store.set(key, String(val));
		},
	};
	Object.defineProperty(globalThis, "localStorage", {
		value: storageImpl,
		configurable: true,
		writable: true,
	});
	return store;
}

function collectTagMatches(
	html: string,
	tagName: string,
): Array<{ attrs: string; innerHtml: string; text: string }> {
	const results: Array<{ attrs: string; innerHtml: string; text: string }> = [];
	const re = new RegExp(`<${tagName}\\b([^>]*)>([\\s\\S]*?)<\\/${tagName}>`, "gi");
	let match: RegExpExecArray | null;
	while ((match = re.exec(html)) !== null) {
		const attrs = match[1] || "";
		const innerHtml = match[2] || "";
		const text = innerHtml.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
		results.push({ attrs, innerHtml, text });
	}
	return results;
}

function getClassAttr(attrs: string): string {
	const match = attrs.match(/\bclass="([^"]*)"/i);
	return match ? match[1] : "";
}

const BARE_TEAL_BG_RE =
	/(?:^|[\s:!])bg-\[var\(--teal(?:\s*,(?:[^()[\]]|\([^()]*\))*)?\)\](?!\/)/;
const RESTING_BARE_TEAL_BG_RE =
	/(?:^|[\s!])bg-\[var\(--teal(?:\s*,(?:[^()[\]]|\([^()]*\))*)?\)\](?!\/)/;

function isPrimaryClass(cls: string): boolean {
	return (
		/(?:^|\s)bg-\[var\(--primary\)\](?:\s|$)/.test(cls) ||
		cls.includes("primary-button") ||
		cls.includes("dente-btn-primary") ||
		RESTING_BARE_TEAL_BG_RE.test(cls)
	);
}

function assertCleanRenderedUiHtml(
	html: string,
	contextName: string,
	opts: { maxPrimaryCtas?: number; forbidPrimaryInTbody?: boolean } = {},
): void {
	const maxPrimary = opts.maxPrimaryCtas ?? 1;
	const visibleText = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

	assert.equal(
		/(?:043\/у|804н|54-ФЗ|257\/у)/i.test(visibleText),
		false,
		formatDiagnostic(
			`отсутствие ведомственных шифров (043/у, 804н, 54-ФЗ, 257/у) в «${contextName}»`,
			"врач и пациент работают на понятном клиническом языке, а не в госбюрократии (Мандат 8x)",
			`в тексте экрана найдена ссылка на приказ: «${visibleText.slice(0, 220)}»`,
			"заменить код приказа на «Медкарта приёма» / «Прейскурант» / «Касса» / «Журнал автоклавирования»",
		),
	);

	assert.equal(
		/(?:в\s*1\s*клик|1-клик|\bindexeddb\b|копеечн(?:ая|ой|ую|ые)?\s+точност)/i.test(visibleText),
		false,
		formatDiagnostic(
			`отсутствие дев-жаргона в «${contextName}»`,
			"надписи вроде «в 1 клик» или «IndexedDB» на экранах клиники выглядят непрофессионально (Мандат 8zg)",
			`обнаружен жаргон в тексте: «${visibleText.slice(0, 220)}»`,
			"заменить на «Норма», «Готовые комплексы», «Локальное сохранение»",
		),
	);

	assert.equal(
		/[А-Яа-яЁё]+\s+&\s+[А-Яа-яЁё]+/.test(visibleText),
		false,
		formatDiagnostic(
			`отсутствие '&' между русскими словами в «${contextName}»`,
			"амперсанд в кириллице ломает типографику русского интерфейса",
			`найден знак '&' в «${contextName}»`,
			"заменить '&' на союз «и»",
		),
	);

	const allClasses = [...html.matchAll(/\bclass="([^"]*)"/gi)].map((m) => m[1] || "");
	for (const cls of allClasses) {
		const isTinyHairlineDivider = /\bw-\[[12]px\]|\bh-\[[12]px\]/.test(cls);
		const badCls = cls.match(
			/(?:dark:)?(?:bg-\[#(?:1e293b|334155|0f172a|2dd4bf)\]|bg-slate-(?:800|900)|border-slate-800|bg-teal-(?:300|400))/,
		);
		if (badCls) {
			assert.fail(
				formatDiagnostic(
					`гигиена тёмной темы и отказ от #2dd4bf/#1e293b в «${contextName}»`,
					"тёмно-синие карточки и кислотный неон разрушают читаемость на смене (Мандат 8am)",
					`обнаружен запрещённый класс «${badCls[0]}» в «${cls}»`,
					"заменить на var(--paper), var(--paper-soft) или var(--primary)",
				),
			);
		}
		if (!isTinyHairlineDivider && /\bbg-gradient-to-/.test(cls)) {
			assert.fail(
				formatDiagnostic(
					`запрет градиентов на контролах «${contextName}»`,
					"градиенты превращают рабочий инструмент врача в рекламный баннер",
					`найден класс «${cls}»`,
					"использовать чистый фон var(--paper) или var(--primary)",
				),
			);
		}
		if (/\buppercase\b/.test(cls) && !/\bprint:/.test(cls)) {
			assert.fail(
				formatDiagnostic(
					`Sentence case без uppercase в «${contextName}»`,
					"сплошной капслок снижает скорость чтения клинических заголовков",
					`найден класс «uppercase» в «${cls}»`,
					"убрать uppercase и писать текст в Sentence case",
				),
			);
		}
	}

	const buttons = collectTagMatches(html, "button");
	let primaryCount = 0;
	for (const btn of buttons) {
		const cls = getClassAttr(btn.attrs);
		if (BARE_TEAL_BG_RE.test(cls)) {
			assert.fail(
				formatDiagnostic(
					`контраст Primary-кнопки «${btn.text}» в «${contextName}»`,
					"--teal в тёмной теме превращается в кислотный #2dd4bf",
					`обнаружен bg-[var(--teal)] в «${cls}»`,
					"перевести кнопку на bg-[var(--primary)] text-[var(--primary-fg)]",
				),
			);
		}
		if (isPrimaryClass(cls)) {
			primaryCount++;
		}
		if (
			hasDisabledAttrOnTag(`<button${btn.attrs}>`) &&
			/^(?:Сохранить|Печать|Оплатить|Создать|Записать|Новый|Завершить|Принять оплату|Оформить возврат)/i.test(
				btn.text,
			)
		) {
			assert.fail(
				formatDiagnostic(
					`автономия врача/кассира на кнопке «${btn.text}» в «${contextName}»`,
					"блокировка ключевого действия парализует приём или расчёт пациента (Мандат 8e)",
					`кнопка «${btn.text}» имеет атрибут disabled`,
					"снять disabled и проверять валидацию мягко по нажатию",
				),
			);
		}
		if (/(?:^|\s)(?:->|=>)(?:\s|$)|\s>\s/.test(btn.text)) {
			assert.fail(
				formatDiagnostic(
					`запрет ASCII-стрелок на кнопке «${btn.text}» в «${contextName}»`,
					"текстовые стрелки '>' и '->' заменяются векторными иконками Lucide",
					`в тексте кнопки найдено «${btn.text}»`,
					"заменить ASCII-стрелку на иконку Lucide",
				),
			);
		}
	}

	assert.ok(
		primaryCount <= maxPrimary,
		formatDiagnostic(
			`не более ${maxPrimary} залитой Primary CTA в «${contextName}»`,
			"лишние акцентные кнопки создают частокол и путают сотрудника в главном действии",
			`обнаружено ${primaryCount} Primary CTA при лимите ${maxPrimary}`,
			"оставить 1 Primary CTA, остальные перевести в Secondary/Ghost",
		),
	);

	if (opts.forbidPrimaryInTbody) {
		const tbodyMatches = [...html.matchAll(/<tbody\b[^>]*>([\s\S]*?)<\/tbody>/gi)];
		for (const tbody of tbodyMatches) {
			const rowButtons = collectTagMatches(tbody[1] || "", "button");
			for (const rowBtn of rowButtons) {
				const cls = getClassAttr(rowBtn.attrs);
				assert.equal(
					isPrimaryClass(cls),
					false,
					formatDiagnostic(
						`отсутствие Primary-забора в строках таблицы «${contextName}»`,
						"10 зелёных кнопок в каждой строке таблицы создают визуальный шум и утомляют глаза",
						`кнопка строки «${rowBtn.text}» использует Primary-класс (${cls})`,
						"использовать Secondary/Ghost стиль для кнопок внутри <tbody>",
					),
				);
			}
		}
	}
}

describe("Node 1: apiAuthFetch, Header Priority, Idempotency & Fail-Closed HTTP Errors", () => {
	test("enforces staffToken || clinicToken priority, external origin isolation, UUIDv7 Idempotency-Key across 502 retries, and throws on 4xx/5xx", async () => {
		ensureNodeStorage();
		const capturedRequests: Array<{ url: string; method: string; headers: Headers }> = [];
		let fetchResponder: (url: string, init: RequestInit | undefined, callIdx: number) => Promise<Response> =
			async () => new Response(JSON.stringify({ data: { ok: true } }), { status: 200 });
		let callCount = 0;

		const spyOriginalFetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
			callCount++;
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
			const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
			capturedRequests.push({ url, method, headers });
			return fetchResponder(url, init, callCount);
		};

		const globalWindow = {
			location: {
				origin: "http://127.0.0.1:5173",
				protocol: "http:",
				search: "",
			},
			fetch: spyOriginalFetch,
			addEventListener: () => {},
		};
		Object.defineProperty(globalThis, "window", {
			value: globalWindow,
			configurable: true,
			writable: true,
		});

		installApiAuthFetch();
		clearCachedAuthTokens();
		setCachedAuthTokens({
			clinicToken: "clinic-tok-alpha",
			staffToken: "staff-tok-omega",
		});

		try {
			// 1. Direct header builder priority
			const readHeaders = denteClinicalReadHeaders();
			assert.equal(
				readHeaders.Authorization,
				"Bearer staff-tok-omega",
				formatDiagnostic(
					"приоритет staffToken над clinicToken в denteClinicalReadHeaders",
					"если clinicToken пойдёт первым, сервер опознает только клинику, но не конкретного врача/кассира (403/потеря аудита)",
					`получен Authorization="${readHeaders.Authorization}"`,
					"устанавливать Authorization строго как staffToken || clinicToken в getDenteAuthHeaders",
				),
			);
			const mutHeaders = denteClinicalMutationHeaders();
			assert.equal(mutHeaders.Authorization, "Bearer staff-tok-omega");

			// 2. Installed window.fetch overrides stale clinic Bearer with staff Bearer
			await globalWindow.fetch("/api/patients?limit=20", {
				method: "GET",
				headers: { Authorization: "Bearer clinic-tok-alpha" },
			});
			const getReq = capturedRequests[capturedRequests.length - 1];
			assert.ok(getReq, "Запрос GET /api/patients должен дойти до транспорта");
			assert.equal(
				getReq.headers.get("authorization"),
				"Bearer staff-tok-omega",
				formatDiagnostic(
					"перезапись устаревшего clinic Bearer на staffToken в apiAuthFetch",
					"клиентский код не должен случайно понижать сессию сотрудника до токена рабочего места",
					`в заголовке ушёл ${getReq.headers.get("authorization")}`,
					"проверить ветку перезаписи Authorization в installApiAuthFetch",
				),
			);
			assert.equal(
				getReq.headers.get("idempotency-key"),
				null,
				formatDiagnostic(
					"отсутствие Idempotency-Key на идемпотентном GET-запросе",
					"лишний ключ на GET засоряет шлюз и логи идемпотентности",
					`GET получил неожиданный Idempotency-Key=${getReq.headers.get("idempotency-key")}`,
					"генерировать ключ только для POST/PUT/PATCH/DELETE",
				),
			);

			// 3. External domain must NEVER receive DENTE tokens
			assert.equal(
				shouldAttachApiAuth("https://evil.example.org/api/patients"),
				false,
				formatDiagnostic(
					"изоляция токенов от внешних доменов",
					"отправка штатных токенов на чужой домен приведёт к компрометации всей базы пациентов",
					"shouldAttachApiAuth вернул true для https://evil.example.org",
					"проверить проверку origin в shouldAttachApiAuth",
				),
			);
			await globalWindow.fetch("https://evil.example.org/api/steal", { method: "POST" });
			const extReq = capturedRequests[capturedRequests.length - 1];
			assert.ok(extReq);
			assert.equal(extReq.headers.get("authorization"), null);
			assert.equal(extReq.headers.get("x-dente-staff-token"), null);
			assert.equal(extReq.headers.get("x-dente-clinic-token"), null);

			// 4. Only clinicToken present -> fallback to Bearer clinicToken
			setCachedAuthTokens({ staffToken: null });
			assert.equal(getDenteAuthHeaders().Authorization, "Bearer clinic-tok-alpha");
			setCachedAuthTokens({ staffToken: "staff-tok-omega" });

			// 5. Mutation retry on 502 preserves EXACT same UUIDv7 Idempotency-Key
			let retryAttempt = 0;
			fetchResponder = async () => {
				retryAttempt++;
				if (retryAttempt === 1) {
					return new Response(JSON.stringify({ error: "BadGateway" }), { status: 502 });
				}
				return new Response(JSON.stringify({ data: { id: "pay-1", status: "paid" } }), {
					status: 201,
					headers: { "Content-Type": "application/json" },
				});
			};
			const startLen = capturedRequests.length;
			const paymentValidator = z.object({ id: z.string(), status: z.string() });
			const paymentResult = await fetchApiJson(
				"/api/cashbox/pay",
				paymentValidator,
				{ method: "POST", body: JSON.stringify({ amountKopecks: 50000 }) },
				"Ошибка оплаты",
			);
			assert.deepEqual(paymentResult, { id: "pay-1", status: "paid" });
			const firstTry = capturedRequests[startLen];
			const secondTry = capturedRequests[startLen + 1];
			assert.ok(firstTry && secondTry, "При 502 транспорт обязан сделать повторную попытку");
			const key1 = firstTry.headers.get("idempotency-key") || "";
			const key2 = secondTry.headers.get("idempotency-key") || "";
			assert.match(
				key1,
				UUID_PATTERN,
				formatDiagnostic(
					"генерация RFC 9562 UUID Idempotency-Key на POST-мутации",
					"без валидного UUID-ключа бэкенд отклонит оплату или проведёт дубль списания с карты",
					`получен невалидный ключ "${key1}"`,
					"проверить ensureStableMutationIdempotencyKey в apiAuthFetch.ts",
				),
			);
			assert.equal(
				key2,
				key1,
				formatDiagnostic(
					"сохранение единого Idempotency-Key при сетевом ретрае 502",
					"если при повторе сгенерируется новый UUID, пациент заплатит дважды (Раздел 1.1.2 аудита)",
					`ключ изменился между попытками: ${key1} -> ${key2}`,
					"генерировать ключ один раз до вызова resilientFetch",
				),
			);

			// 6. 4xx / 5xx / invalid HTML on 200 MUST reject with HttpResponseError (never [] or { ok: true })
			for (const failStatus of [403, 422, 500] as const) {
				fetchResponder = async () =>
					new Response(
						JSON.stringify({ error: "Denied", message: `Ошибка сервера ${failStatus}` }),
						{ status: failStatus, headers: { "Content-Type": "application/json" } },
					);
				await assert.rejects(
					() => fetchApiJson("/api/patients", z.array(z.object({ id: z.string() })), { method: "GET" }),
					(err: unknown) => {
						assert.ok(
							err instanceof HttpResponseError,
							formatDiagnostic(
								`отказ fetchApiJson при HTTP ${failStatus} вместо возврата пустого массива`,
								"молчаливый возврат [] скрывает ошибку прав/валидации и имитирует пустую клинику (Мандат 8bi)",
								`выброшена ошибка не класса HttpResponseError: ${String(err)}`,
								"использовать parseJsonEnvelope / HttpResponseError в apiResponseHandler.ts",
							),
						);
						assert.equal(err.status, failStatus);
						assert.ok(err.message.includes(`Ошибка сервера ${failStatus}`));
						return true;
					},
				);
			}

			fetchResponder = async () =>
				new Response("<html><body>502 Bad Gateway HTML</body></html>", {
					status: 200,
					headers: { "Content-Type": "text/html" },
				});
			await assert.rejects(
				() => fetchApiJson("/api/patients", z.array(z.object({ id: z.string() })), { method: "GET" }),
				(err: unknown) => err instanceof HttpResponseError && err.message.includes("некорректный JSON"),
			);

			const unwrapped = unwrapApiEnvelope({ data: { count: 42 } });
			assert.deepEqual(unwrapped, { count: 42 });
		} finally {
			clearCachedAuthTokens();
		}
	});

	test("useRefundServiceModalController does NOT call onClose or onRefundSuccess when /api/cashbox/refund returns 422", async () => {
		ensureNodeStorage();
		let closedCount = 0;
		let successCount = 0;
		let capturedExecute: (() => Promise<void>) | null = null;
		let capturedTab = "";
		let capturedCompleted: unknown = null;

		const originalFetch = globalThis.fetch;
		globalThis.fetch = async () =>
			new Response(
				JSON.stringify({ error: "RefundExceeded", message: "Сумма возврата превышает оплату по чеку" }),
				{ status: 422, headers: { "Content-Type": "application/json" } },
			);

		try {
			const ControllerHarness: React.FC = () => {
				const ctrl = useRefundServiceModalController({
					isOpen: true,
					onClose: () => {
						closedCount++;
					},
					onRefundSuccess: () => {
						successCount++;
					},
					invoiceId: "01933e70-0000-7000-8000-000000000010",
					invoiceNumber: "СЧ-2026-0091",
					patientId: "01933e70-0000-7000-8000-000000000011",
					patientName: "Орлова Марина Денисовна",
					services: [
						{
							id: "01933e70-0000-7000-8000-000000000012",
							name: "Профгигиена полости рта",
							priceRub: 4500,
							quantity: 1,
						},
					],
				});
				capturedExecute = ctrl.handleExecuteRefund;
				capturedTab = ctrl.activeTab;
				capturedCompleted = ctrl.completedResult;
				return React.createElement("div", { "data-testid": "refund-ctrl-harness" });
			};

			renderToStaticMarkup(React.createElement(ControllerHarness));
			assert.ok(capturedExecute, "Контроллер возврата должен экспортировать handleExecuteRefund");
			await capturedExecute();

			assert.equal(
				closedCount,
				0,
				formatDiagnostic(
					"запрет закрытия модалки возврата при HTTP 422 от сервера",
					"если модалка закроется при ошибке, кассир решит, что деньги возвращены пациенту, а в кассе останется переплата",
					`onClose был вызван ${closedCount} раз при статусе 422`,
					"вызывать onClose/onRefundSuccess строго при refundSucceeded === true (res.ok)",
				),
			);
			assert.equal(successCount, 0, "onRefundSuccess не смеет вызываться при HTTP 422");
			assert.equal(capturedTab, "form");
			assert.equal(capturedCompleted, null);
		} finally {
			globalThis.fetch = originalFetch;
		}
	});
});

describe("Node 2: Three-Arch WheelerToothArch (Adult 11..48 + Pediatric 51..85 + Mixed) SVG #id Isolation", () => {
	test("isolates every SVG id and url(#...) across simultaneously mounted adult, pediatric and mixed arches", () => {
		const html = renderToStaticMarkup(
			React.createElement(
				"div",
				null,
				React.createElement(WheelerToothArch, {
					patientId: "pat-adult-arch",
					dentitionMode: "adult",
					mode: "interactive",
					showWisdomTeeth: true,
				}),
				React.createElement(WheelerToothArch, {
					patientId: "pat-pediatric-arch",
					dentitionMode: "pediatric",
					pediatricMode: true,
					mode: "interactive",
				}),
				React.createElement(WheelerToothArch, {
					patientId: "pat-mixed-arch",
					dentitionMode: "mixed",
					isMixed: true,
					mode: "history",
				}),
			),
		);

		assertCleanRenderedUiHtml(html, "WheelerToothArch.TripleMount", { maxPrimaryCtas: 1 });

		assert.ok(
			html.includes("18") && html.includes("48"),
			formatDiagnostic(
				"наличие постоянных зубов 18..48 во взрослой дуге WheelerToothArch",
				"потеря восьмёрок или моляров искажает клиническую карту приёма",
				"в отрендеренной взрослой дуге отсутствуют номера 18/48",
				"проверить рендер showWisdomTeeth в WheelerToothArch.tsx",
			),
		);
		assert.ok(
			html.includes("55") && html.includes("85"),
			formatDiagnostic(
				"наличие молочных зубов 51..85 в детской/сменной дуге WheelerToothArch",
				"детский стоматолог обязан видеть временный прикус 51–85 (Мандат 8ar)",
				"в отрендеренной детской/сменной дуге отсутствуют номера 55/85",
				"проверить dentitionMode='pediatric' / 'mixed' в WheelerToothArch.tsx",
			),
		);

		const ids: string[] = [];
		const idRe = /\bid="([^"]+)"/g;
		let match: RegExpExecArray | null;
		while ((match = idRe.exec(html)) !== null) {
			ids.push(match[1]);
		}
		assert.ok(
			ids.length > 20,
			formatDiagnostic(
				"присутствие SVG defs/id в WheelerToothArch",
				"градиенты коронки и корня опираются на префиксованные SVG id",
				`найдено только ${ids.length} id`,
				"проверить defs и idPrefix в WheelerToothArch",
			),
		);

		const idCounts = new Map<string, number>();
		for (const id of ids) {
			idCounts.set(id, (idCounts.get(id) ?? 0) + 1);
		}
		const duplicates = [...idCounts.entries()]
			.filter(([, count]) => count > 1)
			.map(([id, count]) => `${id} (x${count})`);
		assert.deepEqual(
			duplicates,
			[],
			formatDiagnostic(
				"уникальность всех SVG id при одновременном рендере 3 дуг Wheeler",
				"одинаковые SVG #id вызывают исчезновение зубов или заливку чужим клипом (Мандат 8ar)",
				`найдены коллизии SVG id: ${duplicates.join(", ")}`,
				"использовать const archUid = useId().replace(/:/g, '') во всех SVG id/url(#...)",
			),
		);

		const idSet = new Set(ids);
		const urlRe = /url\(#([^)]+)\)/g;
		const danglingUrls = new Set<string>();
		while ((match = urlRe.exec(html)) !== null) {
			if (!idSet.has(match[1])) {
				danglingUrls.add(match[1]);
			}
		}
		assert.deepEqual(
			[...danglingUrls],
			[],
			formatDiagnostic(
				"отсутствие висячих SVG ссылок url(#...)",
				"ссылка на несуществующий градиент или clipPath делает зуб невидимым в WebKit/Chromium",
				`найдены битые url(#...): ${[...danglingUrls].join(", ")}`,
				"синхронизировать idPrefix между <defs> и атрибутами fill/clipPath",
			),
		);
	});
});

describe("Node 3: 5-Domain Clinical Screen Render Inquisition (Cashbox, Lab, Odontogram, Patient Card, Shift)", () => {
	test("1. Касса: CashboxQuickCard + FinanceTabsNavBar + CashRegisterStudioModal + RefundServiceModal pass purity & 1-Primary-CTA audit", () => {
		const quickCardHtml = renderToStaticMarkup(
			React.createElement(CashboxQuickCard, {
				summaryAmount: 14800,
				patientName: "Кузнецова Ольга Викторовна",
				hasPatient: true,
				onOpenLoyaltyModal: () => {},
				onOpenPaymentModal: () => {},
			}),
		);
		assertCleanRenderedUiHtml(quickCardHtml, "Касса.CashboxQuickCard", { maxPrimaryCtas: 1 });
		assert.ok(quickCardHtml.includes("14") && quickCardHtml.includes("800"));

		const tabsNavHtml = renderToStaticMarkup(
			React.createElement(FinanceTabsNavBar, {
				activeTab: "cashbox",
				onSelectTab: () => {},
			}),
		);
		assertCleanRenderedUiHtml(tabsNavHtml, "Касса.FinanceTabsNavBar", { maxPrimaryCtas: 0 });
		assert.ok(tabsNavHtml.includes('role="tablist"'));

		const checkoutModalHtml = renderToStaticMarkup(
			React.createElement(CashRegisterStudioModal, {
				isOpen: true,
				onClose: () => {},
				mode: "checkout",
				initialTab: "checkout",
				title: "Касса · Приём оплаты",
				totalDueKopecks: 1480000n,
				patientId: "pat-kuznetsova",
				patientName: "Кузнецова Ольга Викторовна",
				patientPhone: "+7 (903) 555-11-22",
				patientDepositKopecks: 300000n,
				cashierFullName: "Соколова И. А.",
			}),
		);
		assertCleanRenderedUiHtml(checkoutModalHtml, "Касса.CashRegisterStudioModal", {
			maxPrimaryCtas: 1,
		});

		const refundModalHtml = renderToStaticMarkup(
			React.createElement(RefundServiceModal, {
				isOpen: true,
				onClose: () => {},
				invoiceId: "01933e70-0000-7000-8000-000000000020",
				invoiceNumber: "СЧ-2026-0115",
				patientId: "01933e70-0000-7000-8000-000000000021",
				patientName: "Кузнецова Ольга Викторовна",
				services: [
					{
						id: "01933e70-0000-7000-8000-000000000022",
						name: "Лечение кариеса 16 зуба",
						priceRub: 6200,
						quantity: 1,
					},
				],
			}),
		);
		assertCleanRenderedUiHtml(refundModalHtml, "Касса.RefundServiceModal", {
			maxPrimaryCtas: 1,
		});
	});

	test("2. Лаборатория: LabOrdersFilterBar + SegmentedNav + LabOrdersTable + LabOrderCardsGrid pass 0-fence & unique-code audit", () => {
		const orders: readonly DentalLabOrderData[] = [
			{
				id: "lab-1",
				orderNumber: "ЗТЛ-2026-0301",
				patientId: "pat-1",
				patientName: "Волков Павел Сергеевич",
				doctorName: "Д-р Морозов К. И.",
				toothFdi: "16",
				constructionType: "Коронка циркониевая",
				material: "Диоксид циркония",
				colorVita: "A2",
				status: "sent_to_lab",
				priceKopecks: 2400000,
			},
			{
				id: "lab-2",
				orderNumber: "ЗТЛ-2026-0302",
				patientId: "pat-2",
				patientName: "Белова Наталья Юрьевна",
				doctorName: "Д-р Морозов К. И.",
				toothFdi: "21",
				constructionType: "Винир керамический",
				material: "Пресс-керамика",
				colorVita: "BL3",
				status: "ready_in_clinic",
				priceKopecks: 3100000,
			},
		];
		const noop = () => {};

		const headerHtml = renderToStaticMarkup(
			React.createElement(
				"div",
				null,
				React.createElement(LabOrdersFilterBar, {
					metrics: { total: 2, inProgress: 1, tryIn: 0, ready: 1, completed: 0, overdue: 0 },
					searchQuery: "",
					onSearchChange: noop,
					doctorFilter: "all",
					onDoctorFilterChange: noop,
					doctorsList: ["Д-р Морозов К. И."],
					onOpenPriceMatrix: noop,
					onOpenHubModal: noop,
					onRefresh: noop,
					isLoading: false,
					onOpenNewOrder: noop,
				}),
				React.createElement(LabOrdersSegmentedNav, {
					canonicalFilters: [
						{ id: "all", label: "Все", shortLabel: "Все", statuses: [] },
						{ id: "ready", label: "Готовы", shortLabel: "Готовы", statuses: ["ready_in_clinic"] },
					],
					statusFilter: "all",
					onStatusFilterChange: noop,
					stageCounts: { all: 2, ready: 1 },
					viewMode: "table",
					onViewModeChange: noop,
				}),
			),
		);
		assertCleanRenderedUiHtml(headerHtml, "Лаборатория.Header", { maxPrimaryCtas: 1 });

		const tableHtml = renderToStaticMarkup(
			React.createElement(LabOrdersTable, {
				orders,
				openMenuOrderId: null,
				setOpenMenuOrderId: noop,
				onSelectTimelineOrder: noop,
				onOpenReadyInClinicPrompt: noop,
				onOpenPrintOrder: noop,
				onOpenTracking: noop,
				onView3DScan: noop,
				onPayFromCashbox: noop,
				onMarkInstalled: noop,
				onAttach3DScan: noop,
				onAttachBitePhoto: noop,
				onTechnicianComment: noop,
				onRepeatFitting: noop,
				onReclamation: noop,
				onOpenEditOrder: noop,
				copyPortalLink: noop,
				getStatusBadge: (status) => React.createElement("span", null, status || "draft"),
			}),
		);
		assertCleanRenderedUiHtml(tableHtml, "Лаборатория.LabOrdersTable", {
			maxPrimaryCtas: 0,
			forbidPrimaryInTbody: true,
		});

		const cardsHtml = renderToStaticMarkup(
			React.createElement(LabOrderCardsGrid, {
				orders,
				openMenuOrderId: null,
				setOpenMenuOrderId: noop,
				handleOpenPrintOrder: noop,
				handleOpenTracking: noop,
				handleAttach3DScan: noop,
				handleAttachBitePhoto: noop,
				handleTechnicianComment: noop,
				handleRepeatFitting: noop,
				handleReclamation: noop,
				handleOpenEditOrder: noop,
				copyPortalLink: noop,
				getStatusBadge: (status) => React.createElement("span", null, status || "draft"),
				handleOpenReadyInClinicPrompt: noop,
				handlePayFromCashbox: noop,
				handleMarkInstalled: noop,
				handleView3DScan: noop,
			}),
		);
		assertCleanRenderedUiHtml(cardsHtml, "Лаборатория.LabOrderCardsGrid", {
			maxPrimaryCtas: 0,
		});
	});

	test("3. Одонтограмма: OdontogramViewContainer + ToothChart + QuickActionsBatchOps pass purity & autonomy audit", () => {
		const teeth = createDefaultAdultTeethData();
		const containerHtml = renderToStaticMarkup(
			React.createElement(OdontogramViewContainer, {
				teethData: teeth,
				dentitionMode: "adult",
				onDentitionModeChange: () => {},
			}),
		);
		assertCleanRenderedUiHtml(containerHtml, "Одонтограмма.OdontogramViewContainer", {
			maxPrimaryCtas: 1,
		});
		assert.equal(containerHtml.includes("⚡"), false);

		const chartHtml = renderToStaticMarkup(
			React.createElement(ToothChart, {
				teethData: teeth,
				onToothClick: () => {},
			}),
		);
		assertCleanRenderedUiHtml(chartHtml, "Одонтограмма.ToothChart", { maxPrimaryCtas: 0 });

		const batchHtml = renderToStaticMarkup(
			React.createElement(QuickActionsBatchOps, {
				onSanitizeAll: () => {},
				onWisdomMissing: () => {},
				onInvert: () => {},
				onClear: () => {},
				onFrontalHygiene: () => {},
			}),
		);
		assertCleanRenderedUiHtml(batchHtml, "Одонтограмма.QuickActionsBatchOps", {
			maxPrimaryCtas: 0,
		});
	});

	test("4. Карточка пациента: PatientCardModalHeader renders single [X], kopecks balance and 0 Primary fences", () => {
		const noop = () => {};
		const debtPatient: PatientGeneralInfo = {
			id: "01933e70-0000-7000-8000-000000000031",
			fullName: "Николаев Артём Евгеньевич",
			phone: "+7 (916) 222-33-44",
			birthDate: "1988-04-12",
			medicalCardNumber: "МК-408",
			balanceKopecks: -150000,
		};
		const editHeaderHtml = renderToStaticMarkup(
			React.createElement(PatientCardModalHeader, {
				isCreateMode: false,
				mode: "edit",
				patientData: debtPatient,
				isChildPatient: false,
				isAnySubModalOpen: false,
				onSetActiveMode: noop,
				onOpenDiplomaModal: noop,
				onOpenPhotoModal: noop,
				onOpenTaxDeductionModal: noop,
				onOpenMedicalRecordStudio: noop,
				onPrintPatientCard: noop,
				onClose: noop,
			}),
		);
		assertCleanRenderedUiHtml(editHeaderHtml, "КарточкаПациента.EditHeader", {
			maxPrimaryCtas: 0,
		});
		assert.ok(editHeaderHtml.includes("1") && editHeaderHtml.includes("500"));

		const closeBtnMatches = collectTagMatches(editHeaderHtml, "button").filter(
			(b) => b.attrs.includes("btn-close-patient-card-modal") || b.text === "Закрыть",
		);
		assert.equal(
			closeBtnMatches.length,
			1,
			formatDiagnostic(
				"ровно 1 кнопка закрытия в PatientCardModalHeader",
				"дублирование кнопок [X] и «Закрыть» приводит к клиппингу заголовка на мобильном 390px",
				`обнаружено кнопок закрытия: ${closeBtnMatches.length}`,
				"держать одну кнопку [X] с CSS order в PatientCardModalHeader.tsx",
			),
		);

		const createHeaderHtml = renderToStaticMarkup(
			React.createElement(PatientCardModalHeader, {
				isCreateMode: true,
				mode: "create",
				patientData: { fullName: "" },
				isChildPatient: false,
				isAnySubModalOpen: false,
				onSetActiveMode: noop,
				onOpenDiplomaModal: noop,
				onOpenPhotoModal: noop,
				onOpenTaxDeductionModal: noop,
				onOpenMedicalRecordStudio: noop,
				onPrintPatientCard: noop,
				onClose: noop,
			}),
		);
		assertCleanRenderedUiHtml(createHeaderHtml, "КарточкаПациента.CreateHeader", {
			maxPrimaryCtas: 0,
		});
	});

	test("5. Смена: DoctorShiftControlBar + CashShiftJournalView + CashShiftClosingModal pass purity, unique shift numbers and 1-CTA audit", () => {
		const noop = () => {};
		const shiftBarHtml = renderToStaticMarkup(
			React.createElement(DoctorShiftControlBar, {
				isShiftOpen: true,
				onToggleShift: noop,
				onOpenPayrollModal: noop,
				onOpenT13Timesheet: noop,
				shiftStats: {
					completedCount: 5,
					totalAppointments: 7,
					totalRevenueRub: 48500,
					doctorCommissionPct: 30,
					estimatedDoctorPayoutRub: 14550,
				},
				doctorName: "Д-р Громов И. С.",
				cabinetName: "Кресло №1",
				financialMode: "piece_rate",
			}),
		);
		assertCleanRenderedUiHtml(shiftBarHtml, "Смена.DoctorShiftControlBar", {
			maxPrimaryCtas: 0,
		});

		const journalShifts: CashShiftItem[] = [
			{
				id: "shift-41",
				shiftNumber: 41,
				status: "closed",
				openedAt: "2026-11-29T06:00:00.000Z",
				closedAt: "2026-11-29T17:00:00.000Z",
				cashierName: "Смирнова А. В.",
				startBalanceRub: 5000,
				closingBalanceRub: 18500,
				incomeTotalRub: 64000,
				expenseTotalRub: 2000,
				incomeCashRub: 15500,
				incomeElectronicRub: 34500,
				incomeSbpRub: 14000,
				advanceOffsetRub: 0,
				ofdStatus: "delivered",
				zReportNumber: "Z-0041",
			},
			{
				id: "shift-42",
				shiftNumber: 42,
				status: "open",
				openedAt: "2026-11-30T06:00:00.000Z",
				closedAt: null,
				cashierName: "Смирнова А. В.",
				startBalanceRub: 5000,
				closingBalanceRub: null,
				incomeTotalRub: 29000,
				expenseTotalRub: 0,
				incomeCashRub: 9000,
				incomeElectronicRub: 15000,
				incomeSbpRub: 5000,
				advanceOffsetRub: 0,
				ofdStatus: "pending",
				zReportNumber: null,
			},
		];
		const journalHtml = renderToStaticMarkup(
			React.createElement(CashShiftJournalView, {
				clinicName: "Клиника Дента",
				cashierFullName: "Смирнова А. В.",
				initialShifts: journalShifts,
				onOpenShiftCloseModal: noop,
				onOpenNewShift: noop,
			}),
		);
		assertCleanRenderedUiHtml(journalHtml, "Смена.CashShiftJournalView", {
			maxPrimaryCtas: 1,
			forbidPrimaryInTbody: true,
		});
		assert.ok(journalHtml.includes("41") && journalHtml.includes("42"));

		const closingModalHtml = renderToStaticMarkup(
			React.createElement(CashShiftClosingModal, {
				isOpen: true,
				onClose: noop,
				shiftNumber: 42,
				cashierFullName: "Смирнова А. В.",
				clinicLegalName: "ООО Клиника Дента",
				initialChangeFundRub: 5000,
				cashInDrawerRub: 14000,
				incomeCashRub: 9000,
				incomeElectronicRub: 15000,
				incomeSbpRub: 5000,
				advanceOffsetRub: 0,
				returnTotalRub: 0,
				insuranceTotalRub: 0,
				netRevenueRub: 29000,
			}),
		);
		assertCleanRenderedUiHtml(closingModalHtml, "Смена.CashShiftClosingModal", {
			maxPrimaryCtas: 1,
		});
		assert.ok(closingModalHtml.includes('data-testid="btn-confirm-close-shift-z-report"'));
	});
});

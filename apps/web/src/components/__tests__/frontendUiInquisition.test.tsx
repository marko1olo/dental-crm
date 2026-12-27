/**
 * apps/web/src/components/__tests__/frontendUiInquisition.test.tsx
 *
 * Реальная поведенческая UI-инквизиция поверх настоящего рендера React-компонентов
 * (`renderToStaticMarkup`, БЕЗ source-grep по исходникам и БЕЗ моков тестируемого SUT!).
 *
 * Ловит системный фронтенд-брак прямо в отрендеренном DOM:
 *  - >1 залитой Primary CTA в тулбаре/модалке
 *  - Primary-забор внутри строк таблицы <tbody> <tr>
 *  - Запрещённый неон #2dd4bf / bg-[var(--teal)] / градиенты / #1e293b / slate-800
 *  - Коллизии SVG <id="..."> и битые url(#...) в многодуговой одонтограмме Wheeler
 *  - Заблокированные (disabled) критические кнопки (Мандат 8e)
 *  - Утечки дев-жаргона, канцелярщины (043/у, 54-ФЗ), & вместо «и», ASCII '->' в кнопках
 *  - Дубли номеров нарядов/документов между разными строками таблицы
 */

import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Plus, Search, ShieldCheck } from "lucide-react";
import {
	DenteBadge,
	DenteButton,
	DenteEmptyState,
	DenteInput,
	DenteMoney,
	DenteSegmented,
	ResponsiveModalSurface,
} from "../ui/index";
import { LabOrdersFilterBar } from "../lab/ordersView/LabOrdersFilterBar";
import { LabOrderCardsGrid } from "../lab/ordersView/LabOrderCardsGrid";
import { LabOrdersSegmentedNav } from "../lab/ordersView/LabOrdersSegmentedNav";
import { LabOrdersTable } from "../lab/ordersView/LabOrdersTable";
import type { DentalLabOrderData } from "../lab/labMath";
import { WheelerToothArch } from "../odontogram/WheelerToothArch";

function formatDiagnostic(
	what: string,
	whyClinic: string,
	whatFailed: string,
	howToFix: string,
): string {
	return `[ЧТО ПРОВЕРЕНО: ${what} -> ПОЧЕМУ ЭТО ВАЖНО В КЛИНИКЕ: ${whyClinic} -> ЧТО ИМЕННО ПОШЛО НЕ ТАК: ${whatFailed} -> КАК ИСПРАВИТЬ: ${howToFix}]`;
}

function collectTagMatches(html: string, tagName: string): Array<{ attrs: string; innerHtml: string; text: string }> {
	const results: Array<{ attrs: string; innerHtml: string; text: string }> = [];
	const re = new RegExp(`<${tagName}\\b([^>]*)>([\\s\\S]*?)<\\/${tagName}>`, "gi");
	let m: RegExpExecArray | null;
	while ((m = re.exec(html)) !== null) {
		const attrs = m[1] || "";
		const innerHtml = m[2] || "";
		const text = innerHtml.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
		results.push({ attrs, innerHtml, text });
	}
	return results;
}

function getClassAttr(attrs: string): string {
	const m = attrs.match(/\bclass="([^"]*)"/i);
	return m ? m[1] : "";
}

function isPrimaryClass(cls: string): boolean {
	return (
		/(?:^|\s)bg-\[var\(--primary\)\](?:\s|$)/.test(cls) ||
		cls.includes("primary-button") ||
		cls.includes("dente-btn-primary") ||
		(/\bbg-\[var\(--teal\b/.test(cls) && !cls.includes("var(--teal)/"))
	);
}

function assertCleanRenderedUiHtml(html: string, contextName: string, opts: { maxPrimaryCtas?: number } = {}) {
	const maxPrimary = opts.maxPrimaryCtas ?? 1;
	const visibleText = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

	assert.equal(
		/(?:043\/у|804н|54-ФЗ|257\/у)/i.test(visibleText),
		false,
		formatDiagnostic(
			`отсутствие канцеляризмов (043/у, 804н, 54-ФЗ, 257/у) в ${contextName}`,
			"врач и пациент в частной клинике не должны видеть шифры госприказов в кнопках и карточках",
			`обнаружен запрещённый код приказа в тексте: ${visibleText.slice(0, 200)}`,
			"заменить на живые клинические названия («Медкарта приёма», «Прейскурант», «Касса», «Журнал автоклавирования»)",
		),
	);
	assert.equal(
		/(?:в\s*1\s*клик|1-клик|\bindexeddb\b|копеечн(?:ая|ой|ую|ые)?\s+точност)/i.test(visibleText),
		false,
		formatDiagnostic(
			`отсутствие дев-жаргона в видимом UI (${contextName})`,
			"программистский сленг вроде «1 клик» или «IndexedDB» подрывает доверие персонала",
			`в тексте экрана найдена утечка сленга: ${visibleText.slice(0, 200)}`,
			"заменить на «Норма», «Готовые комплексы», «Локальная очередь»",
		),
	);
	assert.equal(
		/[А-Яа-яЁё]+\s+&\s+[А-Яа-яЁё]+/.test(visibleText),
		false,
		formatDiagnostic(
			`отсутствие англицизма '&' в русской фразе (${contextName})`,
			"знак & посреди кириллицы выглядит как непереведённый шаблон",
			`обнаружен символ '&' между русскими словами в ${contextName}`,
			"заменить '&' на русский союз «и»",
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
					`цветовая чистота поверхностей (${contextName})`,
					"синие гробы #1e293b и неон #2dd4bf слепят глаза в Dark Mode и ломают дизайн-систему",
					`найден запрещённый класс "${badCls[0]}" в "${cls}"`,
					"перевести на семантические токены var(--paper), var(--paper-soft), var(--primary)",
				),
			);
		}
		if (!isTinyHairlineDivider && /\bbg-gradient-to-/.test(cls)) {
			assert.fail(
				formatDiagnostic(
					`запрет градиентов на контролах (${contextName})`,
					"градиенты создают визуальный шум и выбиваются из сдержанного клинического стиля",
					`обнаружен класс градиента "${cls}"`,
					"заменить на ровную поверхность var(--paper) или var(--primary)",
				),
			);
		}
		if (/\buppercase\b/.test(cls) && !/\bprint:/.test(cls)) {
			assert.fail(
				formatDiagnostic(
					`запрет КАПСЛОКА в интерфейсе (${contextName})`,
					"сплошной верхний регистр замедляет чтение заголовков и выглядит как крик",
					`обнаружен класс "uppercase" (${cls})`,
					"убрать uppercase и писать текст строго в Sentence case",
				),
			);
		}
	}

	const buttons = collectTagMatches(html, "button");
	let primaryCount = 0;
	for (const btn of buttons) {
		const cls = getClassAttr(btn.attrs);
		const nonClassAttrs = btn.attrs.replace(/\bclass="[^"]*"/gi, "");
		if (/\bbg-\[var\(--teal\b/.test(cls) && !cls.includes("var(--teal)/")) {
			assert.fail(
				formatDiagnostic(
					`контраст Primary-кнопки «${btn.text}» (${contextName})`,
					"токен --teal в тёмной теме становится ядовитым #2dd4bf и нечитабелен с белым шрифтом",
					`использован bg-[var(--teal)] в классе "${cls}"`,
					"использовать DenteButton variant='primary' или bg-[var(--primary)] text-white",
				),
			);
		}
		if (isPrimaryClass(cls)) {
			primaryCount++;
		}
		if (/\bdisabled\b/i.test(nonClassAttrs) && /^(?:Сохранить|Печать|Оплатить|Создать|Записать|Новый наряд|Завершить)/i.test(btn.text)) {
			assert.fail(
				formatDiagnostic(
					`клиническая автономия кнопки «${btn.text}» (${contextName})`,
					"врач/админ не должен быть заблокирован в рутине из-за необязательных полей (Мандат 8e)",
					`кнопка «${btn.text}» отрендерена с атрибутом disabled`,
					"снять disabled и использовать DenteButton с clinicalAutonomy",
				),
			);
		}
		if (/(?:^|\s)(?:->|=>)(?:\s|$)|\s>\s/.test(btn.text)) {
			assert.fail(
				formatDiagnostic(
					`отсутствие ASCII-стрелок на кнопке «${btn.text}» (${contextName})`,
					"сырые символы '->' и '>' в UI удешевляют интерфейс",
					`в подписи кнопки найдена текстовая стрелка: «${btn.text}»`,
					"заменить на иконку Lucide (ArrowRight / ChevronRight)",
				),
			);
		}
	}

	assert.ok(
		primaryCount <= maxPrimary,
		formatDiagnostic(
			`единственный Primary CTA в ${contextName}`,
			"более одной залитой кнопки рассеивает внимание на смене и нарушает иерархию действий (Мандат 8am)",
			`отрендерено ${primaryCount} залитых Primary-кнопок при потолке ${maxPrimary}`,
			"оставить 1 залитую Primary CTA, остальные кнопки перевести на Secondary или Ghost",
		),
	);
}

const SAMPLE_LAB_ORDERS: readonly DentalLabOrderData[] = [
	{
		id: "ord-inquisition-1",
		orderNumber: "ЗТЛ-2026-0101",
		patientId: "pat-1",
		patientName: "Иванов Сергей Петрович",
		doctorName: "Д-р Орлов А. В.",
		toothFdi: "36",
		constructionType: "Коронка диоксид циркония",
		material: "Цирконий",
		colorVita: "A2",
		status: "sent_to_lab",
		priceKopecks: 1850000,
	},
	{
		id: "ord-inquisition-2",
		orderNumber: "ЗТЛ-2026-0102",
		patientId: "pat-2",
		patientName: "Смирнова Анна Игоревна",
		doctorName: "Д-р Орлов А. В.",
		toothFdi: "14",
		constructionType: "Вкладка керамическая",
		material: "Керамика",
		colorVita: "A1",
		status: "ready_in_clinic",
		priceKopecks: 1200000,
	},
	{
		id: "ord-inquisition-3",
		orderNumber: "ЗТЛ-2026-0103",
		patientId: "pat-3",
		patientName: "Козлов Дмитрий Олегович",
		doctorName: "Д-р Орлов А. В.",
		toothFdi: "46",
		constructionType: "Винир",
		material: "Пресс-керамика",
		colorVita: "B1",
		status: "try_in",
		priceKopecks: 2200000,
	},
];

test("LabOrdersFilterBar + LabOrdersSegmentedNav render cleanly with <= 1 Primary CTA and 0 neon/slate violations", () => {
	const barHtml = renderToStaticMarkup(
		React.createElement(LabOrdersFilterBar, {
			metrics: { total: 3, inProgress: 1, tryIn: 1, ready: 1, completed: 0, overdue: 0 },
			searchQuery: "",
			onSearchChange: () => {},
			doctorFilter: "all",
			onDoctorFilterChange: () => {},
			doctorsList: ["Д-р Орлов А. В."],
			onOpenPriceMatrix: () => {},
			onOpenHubModal: () => {},
			onRefresh: () => {},
			isLoading: false,
			onOpenNewOrder: () => {},
		}),
	);
	const navHtml = renderToStaticMarkup(
		React.createElement(LabOrdersSegmentedNav, {
			canonicalFilters: [
				{ id: "all", label: "Все", shortLabel: "Все", statuses: [] },
				{ id: "in_work", label: "В работе", shortLabel: "В работе", statuses: ["sent_to_lab"] },
				{ id: "ready", label: "Готовы", shortLabel: "Готовы", statuses: ["ready_in_clinic"] },
			],
			statusFilter: "all",
			onStatusFilterChange: () => {},
			stageCounts: { all: 3, in_work: 1, ready: 1 },
			viewMode: "table",
			onViewModeChange: () => {},
		}),
	);

	const combined = `${barHtml}\n${navHtml}`;
	assertCleanRenderedUiHtml(combined, "LabOrdersHeader+SegmentedNav", { maxPrimaryCtas: 1 });
	assert.ok(barHtml.includes("Новый наряд"), "Primary CTA должна рендериться в хедере");
});

test("LabOrdersTable renders unique order codes and ZERO Primary CTA fences inside tbody rows", () => {
	const noop = () => {};
	const tableHtml = renderToStaticMarkup(
		React.createElement(LabOrdersTable, {
			orders: SAMPLE_LAB_ORDERS,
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

	assertCleanRenderedUiHtml(tableHtml, "LabOrdersTable", { maxPrimaryCtas: 0 });

	const tbodyMatch = tableHtml.match(/<tbody\b[^>]*>([\s\S]*?)<\/tbody>/i);
	assert.ok(tbodyMatch, "LabOrdersTable должен рендерить <tbody>");
	const tbodyButtons = collectTagMatches(tbodyMatch[1], "button");
	assert.ok(tbodyButtons.length > 0, "В строках таблицы должны рендериться кнопки действий");
	for (const btn of tbodyButtons) {
		const cls = getClassAttr(btn.attrs);
		assert.equal(
			isPrimaryClass(cls),
			false,
			`Забор Primary-кнопок в <tbody>! Кнопка «${btn.text}» носит Primary-класс (${cls}) вместо Secondary/Ghost!`,
		);
	}

	const trs = collectTagMatches(tbodyMatch[1], "tr");
	assert.equal(trs.length, SAMPLE_LAB_ORDERS.length);
	const seenCodes = new Set<string>();
	for (const tr of trs) {
		const m = tr.text.match(/ЗТЛ-\d{4}-\d{4}/);
		assert.ok(m, `Строка таблицы потеряла код наряда: ${tr.text}`);
		assert.equal(seenCodes.has(m[0]), false, `Дубликат кода наряда ${m[0]} в соседних строках таблицы!`);
		seenCodes.add(m[0]);
	}
});

test("Dual-mounted WheelerToothArch (adult + mixed) isolates every SVG #id via useId without collisions", () => {
	const html = renderToStaticMarkup(
		React.createElement(
			"div",
			null,
			React.createElement(WheelerToothArch, {
				patientId: "pat-adult",
				dentitionMode: "adult",
				mode: "interactive",
				showWisdomTeeth: true,
			}),
			React.createElement(WheelerToothArch, {
				patientId: "pat-mixed",
				dentitionMode: "mixed",
				isMixed: true,
				mode: "history",
			}),
		),
	);

	assertCleanRenderedUiHtml(html, "DualWheelerToothArch", { maxPrimaryCtas: 1 });

	const ids: string[] = [];
	const idRe = /\bid="([^"]+)"/g;
	let m: RegExpExecArray | null;
	while ((m = idRe.exec(html)) !== null) {
		ids.push(m[1]);
	}
	assert.ok(ids.length > 10, `Ожидались SVG defs/id элементы в WheelerToothArch, найдено только ${ids.length}`);

	const counts = new Map<string, number>();
	for (const id of ids) {
		counts.set(id, (counts.get(id) || 0) + 1);
	}
	const dupes = [...counts.entries()].filter(([, c]) => c > 1).map(([id, c]) => `${id} x${c}`);
	assert.deepEqual(
		dupes,
		[],
		`Коллизия SVG #id при двойном рендере одонтограммы Wheeler! Поломка градиентов/clipPath: ${dupes.join(", ")}`,
	);

	const idSet = new Set(ids);
	const urlRe = /url\(#([^)]+)\)/g;
	const brokenUrls = new Set<string>();
	while ((m = urlRe.exec(html)) !== null) {
		if (!idSet.has(m[1])) {
			brokenUrls.add(m[1]);
		}
	}
	assert.deepEqual(
		[...brokenUrls],
		[],
		`Битые ссылки url(#...) без соответствующего SVG id (сломанный префикс useId): ${[...brokenUrls].join(", ")}`,
	);
});

test("LabOrderCardsGrid renders cards cleanly with unique codes, ZERO Primary CTA fences and 0 slate/neon classes", () => {
	const noop = () => {};
	const cardsHtml = renderToStaticMarkup(
		React.createElement(LabOrderCardsGrid, {
			orders: SAMPLE_LAB_ORDERS,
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

	assertCleanRenderedUiHtml(cardsHtml, "LabOrderCardsGrid", { maxPrimaryCtas: 0 });
	for (const order of SAMPLE_LAB_ORDERS) {
		assert.ok(
			cardsHtml.includes(String(order.patientName)),
			formatDiagnostic(
				"отображение ФИО пациента в карточке наряда ЗТЛ",
				"техник и врач на мобильном экране обязаны видеть, чья коронка в работе",
				`в HTML карточек потерян пациент ${order.patientName}`,
				"проверить рендер patientName в LabOrderCardsGrid.tsx",
			),
		);
		assert.ok(
			cardsHtml.includes(String(order.toothFdi)),
			formatDiagnostic(
				"отображение номера зуба FDI в карточке наряда ЗТЛ",
				"без номера зуба возможна путаница при примерке ортопедической конструкции",
				`в HTML карточек потерян зуб ${order.toothFdi}`,
				"проверить рендер toothFdi в LabOrderCardsGrid.tsx",
			),
		);
	}
});

test("DenteButton enforces Mandate 8e Primary CTA autonomy, desktop density and <=768px 44px touch targets without pointer:coarse", () => {
	const primaryEvenWithDisabledHtml = renderToStaticMarkup(
		React.createElement(
			DenteButton,
			{
				variant: "primary",
				size: "md",
				disabled: true,
				leftIcon: React.createElement(Plus, null),
			},
			"Сохранить приём",
		),
	);

	assertCleanRenderedUiHtml(primaryEvenWithDisabledHtml, "DenteButton.Primary", { maxPrimaryCtas: 1 });
	const [primaryBtn] = collectTagMatches(primaryEvenWithDisabledHtml, "button");
	assert.ok(primaryBtn, "DenteButton обязан отрендерить <button>");
	const primaryNonClassAttrs = primaryBtn.attrs.replace(/\bclass="[^"]*"/gi, "");
	assert.equal(
		/\bdisabled\b/i.test(primaryNonClassAttrs),
		false,
		formatDiagnostic(
			"разблокированный Primary CTA по Мандату 8e",
			"даже при переданном disabled=true главная клиническая кнопка по умолчанию остаётся доступной врачу",
			`кнопка «${primaryBtn.text}» получила атрибут disabled`,
			"проверить default isAutonomous = clinicalAutonomy ?? variant === 'primary' в DenteButton.tsx",
		),
	);
	const primaryCls = getClassAttr(primaryBtn.attrs);
	assert.ok(
		primaryCls.includes("h-9") && primaryCls.includes("min-h-[36px]"),
		formatDiagnostic(
			"десктопная высота Primary-кнопки (36px)",
			"на мониторе 1440x900 кнопки должны сохранять плотность Studio HIG (h-9 = 36px)",
			`классы кнопки не содержат h-9 min-h-[36px]: ${primaryCls}`,
			"проверить SIZE_CLASSES.md в DenteButton.tsx",
		),
	);
	assert.ok(
		primaryCls.includes("max-md:h-11") && primaryCls.includes("max-md:min-h-[44px]"),
		formatDiagnostic(
			"мобильный тач-таргет >=44px на <=768px без раздувания ПК-моноблоков",
			"врач в перчатках на смартфоне 390px обязан уверенно попадать по кнопке, не ломая десктоп через (pointer: coarse)",
			`отсутствуют классы max-md:h-11 / max-md:min-h-[44px] в ${primaryCls}`,
			"задать max-md:min-h-[44px] max-md:h-11 в SIZE_CLASSES.md",
		),
	);
	assert.equal(
		primaryCls.includes("pointer: coarse") || primaryCls.includes("pointer:coarse"),
		false,
		formatDiagnostic(
			"запрет глобального (pointer: coarse) на кнопках",
			"сенсорные моноблоки >=1024px при pointer:coarse раздуваются в детские подушки",
			`обнаружен pointer:coarse в классах кнопки: ${primaryCls}`,
			"ограничить тач-размеры строго брейкпоинтом max-md:",
		),
	);

	const secondaryDisabledHtml = renderToStaticMarkup(
		React.createElement(
			DenteButton,
			{ variant: "secondary", size: "sm", disabled: true },
			"Обновить",
		),
	);
	assert.ok(
		/\bdisabled\b/.test(secondaryDisabledHtml),
		formatDiagnostic(
			"поддержка disabled на Secondary кнопках",
			"вспомогательные кнопки без clinicalAutonomy должны уметь блокироваться на время запроса",
			"Secondary кнопка с disabled=true не получила атрибут disabled",
			"проверить effectiveDisabled для variant !== 'primary' в DenteButton.tsx",
		),
	);

	const iconOnlyHtml = renderToStaticMarkup(
		React.createElement(DenteButton, {
			variant: "ghost",
			size: "md",
			"aria-label": "Проверить статус",
			leftIcon: React.createElement(ShieldCheck, null),
		}),
	);
	assert.ok(
		iconOnlyHtml.includes("max-md:w-11") && iconOnlyHtml.includes("max-md:min-w-[44px]"),
		formatDiagnostic(
			"мобильный хитбокс >=44x44px для icon-only кнопки",
			"мелкие иконочные кнопки <44px на смартфоне приводят к промахам",
			`в icon-only кнопке отсутствуют max-md:w-11 max-md:min-w-[44px]: ${iconOnlyHtml}`,
			"проверить iconOnlySizeClass в DenteButton.tsx",
		),
	);
});

test("DenteMoney formats bigint, 0n, negative debt, large kopecks without float drift and renders '—' for null/NaN", () => {
	const zeroHtml = renderToStaticMarkup(React.createElement(DenteMoney, { kopecks: 0n }));
	const zeroText = zeroHtml.replace(/<[^>]+>/g, "").trim();
	assert.match(
		zeroText,
		/^0[\s\u00a0]*₽$/,
		formatDiagnostic(
			"рендер нулевого баланса 0n в DenteMoney",
			"нулевой баланс должен честно отображаться как «0 ₽», а не пропадать",
			`получено «${zeroText}» вместо «0 ₽»`,
			"проверить formatDisplayAmount(0n) в DenteMoney.tsx",
		),
	);

	const nullHtml = renderToStaticMarkup(React.createElement(DenteMoney, { kopecks: null }));
	const nanHtml = renderToStaticMarkup(React.createElement(DenteMoney, { kopecks: Number.NaN }));
	assert.equal(
		nullHtml.replace(/<[^>]+>/g, "").trim(),
		"—",
		formatDiagnostic(
			"рендер null суммы как '—' вместо ложного '0 ₽' (Мандат 8bi)",
			"незагруженная сумма не должна вводить кассира в заблуждение, будто долг равен 0 ₽",
			`для kopecks=null отрендерено «${nullHtml}»`,
			"возвращать '—' при kopecks === null || kopecks === undefined",
		),
	);
	assert.equal(
		nanHtml.replace(/<[^>]+>/g, "").trim(),
		"—",
		formatDiagnostic(
			"защита DenteMoney от NaN/Infinity",
			"нечисловые значения не должны превращаться в 'NaN ₽'",
			`для kopecks=NaN отрендерено «${nanHtml}»`,
			"проверять Number.isFinite(kopecks) в DenteMoney.tsx",
		),
	);

	const debtHtml = renderToStaticMarkup(
		React.createElement(DenteMoney, {
			kopecks: -125050n,
			showKopecks: true,
			emphasize: "debt",
		}),
	);
	const debtText = debtHtml.replace(/<[^>]+>/g, "").trim();
	assert.ok(
		debtText.includes("1") && debtText.includes("250") && debtText.includes("50") && debtText.includes("₽"),
		formatDiagnostic(
			"форматирование отрицательного долга -125050n с копейками в DenteMoney",
			"потеря знака минус или копеек искажает долг пациента в кассе",
			`получена строка «${debtText}»`,
			"проверить formatKopecksToRub для отрицательных bigint",
		),
	);
	assert.ok(
		debtText.startsWith("-") || debtText.startsWith("−"),
		formatDiagnostic(
			"сохранение знака минус у отрицательного долга",
			"долг пациента нельзя показывать как положительный депозит",
			`отсутствует знак минус в начале: «${debtText}»`,
			"сохранять префикс минуса в formatKopecksToRub",
		),
	);

	const hugeBigintHtml = renderToStaticMarkup(
		React.createElement(DenteMoney, { kopecks: 123456789012345n, showKopecks: true }),
	);
	const hugeText = hugeBigintHtml.replace(/<[^>]+>/g, "").trim();
	assert.ok(
		hugeText.includes("45") && hugeText.includes("123"),
		formatDiagnostic(
			"отсутствие потери точности float на крупных bigint суммах",
			"IEEE 754 float теряет копейки при >9e15 / делении на 100 (Мандат 8bm)",
			`крупное bigint значение исказилось: «${hugeText}»`,
			"использовать formatKopecksToRub(exact) для bigint без Number()",
		),
	);
	assert.ok(
		debtHtml.includes("dente-money") &&
			debtHtml.includes("font-sans") &&
			!debtHtml.includes("font-mono") &&
			debtHtml.includes("tabular-nums") &&
			debtHtml.includes("text-right"),
		formatDiagnostic(
			"табулярное пропорциональное выравнивание сумм в DenteMoney без slashed-zero",
			"font-mono на Windows рисует перечёркнутый ноль (0̶) и широкий разрыв перед ₽; font-sans с tabular-nums держит ровные колонки без перечёркивания",
			`некорректные классы в DenteMoney (ожидается dente-money font-sans tabular-nums text-right без font-mono): ${debtHtml}`,
			"проверить базовые классы DenteMoney.tsx",
		),
	);
});

test("ResponsiveModalSurface enforces strictly ONE [X] button, Cancel-left-of-CTA order, unique useId() and BottomSheet geometry", () => {
	const modalA = renderToStaticMarkup(
		React.createElement(
			ResponsiveModalSurface,
			{
				open: true,
				onClose: () => {},
				title: "Закрытие кассовой смены",
				subtitle: "Смена №12 · Администратор",
				primaryAction: {
					label: "Закрыть смену",
					onClick: () => {},
				},
			},
			React.createElement("p", null, "Сверка наличных и эквайринга"),
		),
	);
	const dualModalsHtml = renderToStaticMarkup(
		React.createElement(
			React.Fragment,
			null,
			React.createElement(
				ResponsiveModalSurface,
				{
					open: true,
					onClose: () => {},
					title: "Закрытие кассовой смены",
				},
				React.createElement("p", null, "Первая модалка"),
			),
			React.createElement(
				ResponsiveModalSurface,
				{
					open: true,
					onClose: () => {},
					title: "Новый наряд в ЗТЛ",
				},
				React.createElement("p", null, "Вторая модалка"),
			),
		),
	);

	assertCleanRenderedUiHtml(modalA, "ResponsiveModalSurface", { maxPrimaryCtas: 1 });
	const buttons = collectTagMatches(modalA, "button");
	const closeButtons = buttons.filter(
		(b) => b.attrs.includes("close-btn") || b.attrs.includes('aria-label="Закрыть"') || b.text === "Закрыть",
	);
	assert.equal(
		closeButtons.length,
		1,
		formatDiagnostic(
			"единственная кнопка закрытия [X] в ResponsiveModalSurface",
			"дублирование [X] в шапке и второй кнопки «Закрыть» в футере загромождает модалку (Мандат 8al)",
			`найдено кнопок закрытия: ${closeButtons.length}`,
			"оставить ровно одну кнопку [X] в шапке модалки",
		),
	);

	const cancelIdx = modalA.indexOf(">Отмена<");
	const ctaIdx = modalA.indexOf(">Закрыть смену<");
	assert.ok(
		cancelIdx > 0 && ctaIdx > cancelIdx,
		formatDiagnostic(
			"порядок кнопок футера «Отмена» слева от Primary CTA",
			"по стандарту macOS/DENTE безопасное действие «Отмена» всегда слева от подтверждения",
			`cancelIdx=${cancelIdx}, ctaIdx=${ctaIdx}`,
			"разместить кнопку Отмена перед primaryAction в футере ResponsiveModalSurface",
		),
	);

	assert.ok(
		modalA.includes("dente-modal-backdrop") && modalA.includes("max-md:rounded-t-[24px]"),
		formatDiagnostic(
			"z-index слой и мобильный BottomSheet в ResponsiveModalSurface",
			"на <=768px модалка должна выезжать снизу со скруглением 24px и слоем z-[var(--z-studio,100)]",
			"отсутствуют dente-modal-backdrop или max-md:rounded-t-[24px]",
			"проверить классы modalTree в ResponsiveModalSurface.tsx",
		),
	);

	const labelledIds = [...dualModalsHtml.matchAll(/aria-labelledby="([^"]+)"/g)].map((m) => m[1]);
	assert.equal(labelledIds.length, 2);
	assert.notEqual(
		labelledIds[0],
		labelledIds[1],
		formatDiagnostic(
			"уникальный aria-labelledby через useId() между модалками",
			"совпадающие id ломают доступность и скринридеры при переключении окон",
			`получены id: A=${labelledIds[0]}, B=${labelledIds[1]}`,
			"генерировать titleId через React.useId()",
		),
	);

	const closedHtml = renderToStaticMarkup(
		React.createElement(
			ResponsiveModalSurface,
			{ open: false, onClose: () => {}, title: "Скрытая" },
			"content",
		),
	);
	assert.equal(closedHtml, "", "При open={false} модалка не должна оставлять мусорных узлов в DOM");
});

test("DenteEmptyState, DenteSegmented, DenteInput, DenteBadge adhere strictly to Design System 1.0 & HIG", () => {
	const emptyHtml = renderToStaticMarkup(
		React.createElement(DenteEmptyState, {
			title: "Счетов за смену пока нет",
			description: "Оформите первый приём или примите аванс от пациента.",
			actionLabel: "Создать счёт",
			onAction: () => {},
		}),
	);
	assertCleanRenderedUiHtml(emptyHtml, "DenteEmptyState", { maxPrimaryCtas: 0 });
	assert.equal(
		emptyHtml.includes("backdrop-blur"),
		false,
		formatDiagnostic(
			"запрет backdrop-blur на пустых состояниях (DenteEmptyState)",
			"GPU-размытие на карточках вешает моноблоки на 4 ГБ ОЗУ (Мандат 8t)",
			"в DenteEmptyState обнаружен backdrop-blur",
			"использовать спокойную подложку bg-[var(--paper-soft)] без blur",
		),
	);
	assert.ok(emptyHtml.includes("py-10") && emptyHtml.includes("w-10 h-10"));

	const segmentedHtml = renderToStaticMarkup(
		React.createElement(DenteSegmented, {
			value: "optimum",
			onChange: () => {},
			options: [
				{ value: "economy", label: "Эконом", count: 2 },
				{ value: "optimum", label: "Оптимум", count: 4 },
				{ value: "premium", label: "Премиум", count: 1 },
			],
		}),
	);
	assertCleanRenderedUiHtml(segmentedHtml, "DenteSegmented", { maxPrimaryCtas: 0 });
	assert.ok(
		segmentedHtml.includes('role="tablist"') &&
			segmentedHtml.includes("bg-[var(--paper-soft)]") &&
			segmentedHtml.includes("max-md:min-h-[44px]"),
		formatDiagnostic(
			"канонические токены и мобильные таргеты в DenteSegmented",
			"сегментный переключатель должен использовать --paper/--paper-soft без Primary-заливки и >=44px на мобильных",
			`классы DenteSegmented не соответствуют стандарту: ${segmentedHtml}`,
			"проверить DenteSegmented.tsx",
		),
	);

	const inputHtml = renderToStaticMarkup(
		React.createElement(DenteInput, {
			label: "Поиск пациента",
			value: "Иванов",
			leftIcon: React.createElement(Search, null),
			onClear: () => {},
			onVoiceTrigger: () => {},
			error: "Укажите минимум 2 символа",
		}),
	);
	assertCleanRenderedUiHtml(inputHtml, "DenteInput", { maxPrimaryCtas: 0 });
	assert.ok(
		inputHtml.includes("pl-10") &&
			inputHtml.includes("h-9 min-h-[36px] max-md:h-11 max-md:min-h-[44px]") &&
			inputHtml.includes('aria-invalid="true"'),
		formatDiagnostic(
			"защита от наезда иконки на текст и доступность ошибок в DenteInput",
			"при leftIcon обязателен pl-10, иначе иконка лупы наезжает на ФИО пациента; ошибка должна отмечаться aria-invalid",
			`проверьте классы DenteInput: ${inputHtml}`,
			"задавать pl-10 при leftIcon и aria-invalid='true' при error",
		),
	);

	const badgeHtml = renderToStaticMarkup(
		React.createElement(
			DenteBadge,
			{ tone: "success", dot: true },
			"Оплачено",
		),
	);
	assertCleanRenderedUiHtml(badgeHtml, "DenteBadge", { maxPrimaryCtas: 0 });
	assert.ok(
		badgeHtml.includes("h-6 px-2 text-xs") &&
			badgeHtml.includes("rounded-full") &&
			badgeHtml.includes('data-badge-dot="true"'),
		formatDiagnostic(
			"геометрия статус-пилюли DenteBadge",
			"статусы обязаны быть спокойными пилюлями h-6 px-2 text-xs rounded-full в Sentence case",
			`неверные классы DenteBadge: ${badgeHtml}`,
			"проверить DenteBadge.tsx",
		),
	);
});

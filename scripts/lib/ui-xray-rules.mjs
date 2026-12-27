/**
 * scripts/lib/ui-xray-rules.mjs
 *
 * Чистая логика оценки DOM X-Ray замеров живого браузера (`runDomXrayProbeInPage`).
 * Для каждого реального нарушения формирует точный разбор: что сломалось в браузере,
 * почему так делают только халтурщики и что именно нужно переделать в коде.
 */

export const XRAY_REMEDIATION_HINTS = {
	SPLASH_SCREEN_CAPTURED:
		"Ты сфотографировал экран загрузки вместо реального интерфейса. Так делать — прямое враньё в пруфе: жди гидратации контента и исчезновения .boot-state/спиннера до screenshot().",
	EMPTY_MAIN_SKELETON:
		"Основная рабочая область (<main>) пустая или показывает скелетон без текста. Проверь, не заблокировал ли рендер сбой/таймаут необязательного запроса.",
	HORIZONTAL_OVERFLOW:
		"Экран вылезает за правый край (scrollWidth > innerWidth). Убери жёсткие min-w / table-fixed перегрузы, проверь flex/grid min-w-0 и overflow-x-clip.",
	VIEWPORT_CLIPPED_CONTROLS:
		"Кнопки действий или табы режутся пополам правым краем экрана (rect.right > vw). Пользователь не может на них нажать! Пересчитай ширины колонок таблицы или сделай аккуратный перенос/скролл-полосу.",
	OVERLAPPING_CONTROLS:
		"Одна кнопка физически залезла поверх другой (часто FAB ИИ-ассистента поверх кнопки карточки на 390x844). Разнеси зоны через safe padding-bottom, перенос кнопки левее или скрытие FAB на тесном списке.",
	TABLE_ROW_PRIMARY_FENCE:
		"В строках таблицы <tr>/<td> торчат залитые Primary-кнопки, превращая экран в зелёный забор. В строках таблиц и карточках разрешены ТОЛЬКО нейтральные Secondary/Ghost-кнопки (var(--paper)+var(--line)).",
	MULTIPLE_MODAL_PRIMARY_CTA:
		"В одной модалке больше одной залитой Primary CTA — врач не понимает, что главное. Оставь СТРОГО 1 Primary CTA (справа от «Отмена»).",
	PRIMARY_CTA_FENCE:
		"На одном экране натыкано >=3 залитых Primary CTA (шапка + тулбар + тело/панель). Выдели 1 главное действие экрана, второстепенные переведи в Secondary.",
	LOW_CONTRAST_OR_NEON_BUTTON:
		"Вырвиглазный неон #2dd4bf (часто от bg-[var(--teal)] в Dark Mode!) или контраст текста ниже 4.5:1. Для Primary используй строго bg-[var(--primary)] text-white, для бейджей — var(--teal-surface) + var(--ink).",
	DARK_MODE_WHITE_BLOBS:
		"В Dark Mode висит ослепляющая белая плита. Убери хардкодный белый фон и замени на var(--paper) / var(--paper-strong).",
	BLUE_DARK_CARDS:
		"В тёмно-изумрудном интерфейсе DENTE торчат чужеродные синие карты #1e293b/#334155/slate-800. Переведи их на var(--paper) и var(--paper-soft).",
	DUPLICATE_CLOSE_BUTTON:
		"В модалке одновременно крестик [X] и вторая кнопка «Закрыть». Хватит дублировать закрытие — оставь только один [X] (или для формы — «Отмена» слева от CTA).",
	DUPLICATE_PRIMARY_LABEL:
		"Одна и та же Primary-кнопка («Показать администратору» и т.п.) продублирована на одном экране. Оставь в одном каноническом месте.",
	MOBILE_UNDERSIZED_TOUCH:
		"На 390x844 кнопки/табы меньше 44x44px — врач в перчатках промахнётся! Поставь min-h-[44px] h-11 / w-11 строго для <=768px (max-md:*), не трогая ПК!",
	WASHED_OUT_DARK_TAB:
		"В Dark Mode неактивный таб/сегмент выглядит как светло-серый выключенный блок. Переведи фон табов на var(--paper-soft)/var(--paper) + text-[var(--ink)].",
	BLANK_TOP_VOID:
		"Между шапкой и таблицей/контентом зияет пустая дыра >180px. Убери лишние пустые обёртки/flex-1 центрирования.",
	DISABLED_CRITICAL_CTA:
		"Кнопки Сохранить/Печать/Оплатить/Создать заблокированы (disabled)! По Мандату 8e врач НИКОГДА не должен упираться в заблокированную Primary CTA.",
	BROKEN_IMAGES:
		"На экране видна битая картинка (naturalWidth === 0). Почини URL/статик-ассет или убери битый <img>.",
	DUPLICATE_SVG_IDS:
		"В SVG-дереве дублируются одинаковые #id (коллизия градиентов/clipPath одонтограммы Wheeler!). Добавь const archUid = useId().replace(/:/g, '') и префиксируй все #id.",
	STACKED_MODAL_MATRYOSHKA:
		"На экране открыты сразу несколько модальных окон друг поверх друга (Depth > 1)! Разверни в плоский стек или встроенную боковую панель.",
	TOOLBAR_HEIGHT_MISMATCH:
		"Кнопки в одном тулбаре/строке разной высоты (>6px разброс). Выровняй единым стандартом h-9 desktop / h-11 mobile.",
	UI_TEXT_LEAK:
		"В живой DOM утекли UUID, undefined/NaN, коды приказов (043/у, 54-ФЗ), дев-жаргон (indexeddb, 1 клик, копеечная точность), '&' вместо «и», '>' в кнопке или кривые падежи. Чисти текст до живого русского.",
	MODAL_OCCLUDED_BY_NAV:
		"Модальное окно / BottomSheet оказалось ПОД нижней навигацией (.mobile-bottom-nav) на 390x844 — тап попадает мимо кнопки модалки! Подними шкалу z-index оверлея (z-[100] > z-30/z-40) или скрывай bottom-nav при открытом dialog.",
	TOAST_COVERING_CTA:
		"Фиксированный тост/плашка наехала поверх интерактивной кнопки действия! Размести тосты в верхней safe-зоне или дай отступ от нижней кнопки CTA.",
	ALL_CAPS_UI_TEXT:
		"В живом интерфейсе найден запрещённый КАПСЛОК (text-transform: uppercase или слова капсом вроде «ВЫРУЧКА ЗА ДЕНЬ»). Перепиши в Sentence case (только 1-я буква заглавная).",
	DUPLICATE_CARD_CODE:
		"Одинаковый номер заказа/счёта/наряда («ЗТЛ-...» / «СЧ-...») скопирован в несколько разных строк/карточек! Почини генерацию/ключ дедупликации на бэкенде или сиде.",
	RUNTIME_CONSOLE_OR_HTTP_ERROR:
		"Во время рендера живого экрана браузер поймал JS исключение (pageerror/console.error) или API ответил HTTP 5xx! Нельзя прятать рантайм-падение за красивой картинкой.",
	ICON_BUTTON_NO_LABEL:
		"Иконочная кнопка (голый <svg>/<img>, включая кнопку закрытия [X] и кнопку ассистента) не имеет ни видимого текста, ни aria-label, ни title, ни валидного aria-labelledby — врач и скринридер не понимают, что она делает. Добавь осмысленный aria-label (например «Закрыть» или «Спросить ассистента»).",
	CONTAINER_OVERFLOW_CONTROLS:
		"Кнопка, бейдж или текст физически вылезли за пределы своей карточки/панели (el.right > card.right). Убери whitespace-nowrap/shrink-0 у длинных кнопок, сократи подпись до сути (1–2 слова) или разреши перенос.",
	TEXT_COLLISION_OVERLAP:
		"Живые текстовые узлы наезжают друг на друга или вылезают за границы карточки (Range bounding-box overlap). Пересмотри flex/grid-раскладку, задай min-w-0 и достаточный gap >= 8px.",
	TYPOGRAPHY_BLOAT:
		"Избыточный или хаотичный шрифт: микротекст <11px, слипшийся межстрочный интервал (<1.12), гигантские заголовки (>=26px) внутри карточек или >8 разных размеров шрифта на одном экране. Приведи к 3 уровням: Title 14–16px, Body 13–14px, Meta 12px.",
	STYLE_BLOAT_CARDS:
		"Нагромождение стилей («style cancer»): 3+ вложенных рамок в одной карточке (карточка в карточке в рамке) или радужное конфетти >=4 ярких фоновых оттенков иконок/плашек в одном блоке. Вычисти вложенные бордеры, используй 1 чистый контур карточки + монохромные иконки currentColor.",
	MODAL_FOOTER_CLIPPED_OUTSIDE_VIEWPORT:
		"Футер открытой модалки обрезан нижним краем экрана (rect.bottom > viewportHeight)! Задай модалке жёсткий max-h-[88dvh] flex flex-col overflow-hidden, скролл строго внутри тела (flex-1 min-h-0 overflow-y-auto px-6 py-5 space-y-5), а шапка и футер обязаны иметь shrink-0 и быть видны на 100%.",
	SPATIAL_ZONING_CRAMPED_WALL:
		"В модалке/форме слипшаяся стена из >=9 блоков подряд с зазором <6px — нет воздуха и зонирования! Сгруппируй поля в 3–4 логические зоны (space-y-5, разделители border-t или мягкие карточки-секции), удали дубли полей и спрячь редкие опции в свёрнутый блок.",
	WORK_SURFACE_SQUEEZED_BY_SIDEBARS:
		"Главная рабочая область (сетка расписания/таблица) зажата боковыми панелями до <52% ширины рабочего полотна! Главный контент обязан занимать >=65% ширины ПК: сделай второстепенные боковые сводки сворачиваемыми/компактными.",
	HEADER_STACK_OVERFLOW:
		"Сверху экрана нагромождено >=3 этажей шапок/фильтров (>195px ПК / >125px Mobile), съедающих рабочее пространство. Сожми верхнюю зону до <=2 чистых строк с ровным ритмом и воздухом.",
	CBCT_BLANK_CANVAS_DETECTED:
		"В 3D-студии КЛКТ один или несколько активных вьюпортов (<canvas>) полностью чёрные/пустые вместо отрисованных срезов или 3D-костей! Жди data-volume-ready='true' и проверь рендер всех слоёв.",
	INNER_ELLIPSIS_IN_CONTROL:
		"Внутренний потомок кнопки/таба (<span class='truncate'> внутри DenteButton.tsx:149) обрезается троеточием '…' — сам button.scrollWidth этого не видит! Сократи подпись или добавь multiline на карточку.",
	PLACEHOLDER_CLIPPED:
		"Текст placeholder в <input> не помещается в ширину поля (Canvas measureText > innerWidth + 2px). Сократи подсказку или расширь поле ввода.",
	COLLAPSED_CARD_BUTTON:
		"Карточка-кнопка (<DenteButton> без multiline) схлопнулась в <=44px с потерей текста или обрезкой блочных детей. Передай проп multiline или убери фиксированную высоту.",
	DOUBLE_VERTICAL_SCROLL:
		"Внутри [data-dente-modal-body='true'] одновременно скроллятся и тело модалки, и вложенная панель (двойной вертикальный скролл). Передай fillBody на <ResponsiveModalSurface size='studio'> и оставь ровно один внутренний скроллер.",
	SCROLLED_TOP_HIDDEN_HEADER:
		"Модалка или статья открылась уже прокрученной (scrollTop > 0), заголовок h1/h2/h3 ушёл за верхний сгиб. Сбрось scrollTop = 0 при открытии/смене статьи.",
	CTA_CLIPPED_BY_SCROLLER_OR_FOOTER:
		"Кнопка действия внизу обрезана контейнером overflow:hidden, краем непрокручиваемого скроллера или наехавшим футером модалки. Проверь flex-1 min-h-0 и shrink-0 на футере.",
	UNREADABLE_SVG_MICROTEXT:
		"На мобильном экране (390×844) внутри схемы <svg> подпись сжата до <8px — текст невозможно прочитать! Увеличь viewBox/font-size или замени SVG-диаграмму на адаптивные HTML-карточки.",
	EMPTY_OR_INVISIBLE_BUTTON:
		"На экране есть пустая кнопка без подписи/aria-label/title/иконки либо текст кнопки сливается с фоном (контраст <2.0:1, например #0f766e на #0f766e!). Проверь классы цвета (`!text-[var(--primary)]` поверх `bg-[var(--primary)]`?) и задай text-white или видимую иконку.",
	MOBILE_BORDER_MATRYOSHKA:
		"На узком экране (<=430px) форма или поле ввода зажаты в 3+ вложенных рамок с отступами (потери >=96px) или полноширинная форма сжата <290px. Сними лишние вложенные карточки/border на мобильном — оставь один плоский контур.",
	INPUT_VALUE_CLIPPED:
		"Введённое значение внутри <input> шире доступной области (scrollWidth > clientWidth или measureText > innerWidth). Расширь поле, перенеси форму в стек на мобильном или сократи лишний текст.",
	CONTROL_HEIGHT_MISMATCH:
		"На десктопе соседние <input> и <button> в одной горизонтальной полосе отличаются по высоте на >=4px (например 32px vs 36px). Выровняй общим размером h-9 (36px) desktop.",
	PARTIAL_CLIPPED_LAST_ROW:
		"Нижняя строка таблицы/списка наполовину срезана границей контейнера (`overflow-y: auto|hidden`) при `scrollTop === 0`. Увеличь высоту блока под целое число строк или добавь пагинацию/явный скролл-градиент.",
	VERTICAL_TEXT_CRUSH:
		"Видимый заголовок, ссылка или текстовый блок (>=6 символов) сплющен в узкий вертикальный столбец (<40–48px ширины, >=3 строки по 1–3 буквы). Проверь flex/grid (добавь min-w-0/flex-wrap/shrink-0 у соседей или убери жёсткий узкий контейнер).",
	STICKY_HEADER_SLICES_CONTENT:
		"Липкая или фиксированная шапка/сабхедер перекрывает верхнюю часть липкой панели (top < height шапки) либо разрезает заголовок/селект/кнопку под ней. Задай панели top >= высоты шапки и добавь контенту padding-top / scroll-padding-top.",
};

export function evaluateDomXrayReport(domMetrics, context = {}) {
	if (!domMetrics || typeof domMetrics !== "object") {
		return {
			passed: false,
			blockers: [{ code: "MISSING_DOM_METRICS", message: "DOM X-Ray метрики не собраны — невозможно доказать качество экрана.", hint: "Подключи runDomXrayProbeInPage перед проверкой." }],
			warnings: [],
		};
	}

	const blockers = [];
	const warnings = [];
	const stateLabel = context.state || `${context.viewport?.width ?? "?"}x${context.viewport?.height ?? "?"} ${context.theme ?? ""}`.trim();
	const addBlocker = (code, message) => {
		const hintKey = code.startsWith("UI_TEXT_LEAK") ? "UI_TEXT_LEAK" : code;
		blockers.push({ code, message, hint: XRAY_REMEDIATION_HINTS[hintKey] || "" });
	};

	if ((domMetrics.splashScreenDetected)) {
		addBlocker("SPLASH_SCREEN_CAPTURED", `[${stateLabel}] Сфотографирован экран загрузки («Загрузка системы...») вместо рабочего интерфейса!`);
	}
	if (domMetrics.emptyMainDetected) {
		addBlocker("EMPTY_MAIN_SKELETON", `[${stateLabel}] Пустая рабочая область <main> (скелетон без содержимого).`);
	}
	if ((domMetrics.cbctBlankCanvasesCount ?? 0) > 0) {
		const samples = (domMetrics.cbctBlankCanvases || [])
			.slice(0, 3)
			.map((c) => `${c.selector} (${c.width}x${c.height}, nonBlack=${c.nonBlackRatio})`)
			.join(", ");
		addBlocker("CBCT_BLANK_CANVAS_DETECTED", `[${stateLabel}] Чёрный/пустой канвас КЛКТ (${domMetrics.cbctBlankCanvasesCount} шт.): ${samples}.`);
	}
	if ((domMetrics.innerEllipsisControlsCount ?? 0) > 0) {
		const samples = (domMetrics.innerEllipsisControls || [])
			.slice(0, 3)
			.map((c) => `"${c.text}" (${c.selector}, scrollW=${c.scrollWidth}>clientW=${c.clientWidth})`)
			.join(", ");
		addBlocker("INNER_ELLIPSIS_IN_CONTROL", `[${stateLabel}] Внутреннее троеточие внутри кнопки/таба (${domMetrics.innerEllipsisControlsCount} шт.): ${samples}.`);
	}
	if ((domMetrics.placeholderClippingCount ?? 0) > 0) {
		const samples = (domMetrics.placeholderClipping || [])
			.slice(0, 3)
			.map((p) => `"${p.placeholder}" (${p.textWidthPx}px > ${p.availableWidthPx}px, ${p.selector})`)
			.join(", ");
		addBlocker("PLACEHOLDER_CLIPPED", `[${stateLabel}] Обрезан placeholder в поле ввода (${domMetrics.placeholderClippingCount} шт.): ${samples}.`);
	}
	if ((domMetrics.collapsedCardButtonsCount ?? 0) > 0) {
		const samples = (domMetrics.collapsedCardButtons || [])
			.slice(0, 3)
			.map((b) => `"${b.text}" (${b.reason}, h=${b.heightPx}px, ${b.selector})`)
			.join(", ");
		addBlocker("COLLAPSED_CARD_BUTTON", `[${stateLabel}] Схлопнутая карточка-кнопка без multiline (${domMetrics.collapsedCardButtonsCount} шт.): ${samples}.`);
	}
	if ((domMetrics.doubleVerticalScrollModalsCount ?? 0) > 0) {
		const samples = (domMetrics.doubleVerticalScrollModals || [])
			.slice(0, 3)
			.map((m) => `${m.bodySelector} (+${m.bodyScrollOverflowPx}px) ∩ ${m.innerSelector} (+${m.innerScrollOverflowPx}px)`)
			.join(", ");
		addBlocker("DOUBLE_VERTICAL_SCROLL", `[${stateLabel}] Двойной вертикальный скролл в модалке (${domMetrics.doubleVerticalScrollModalsCount} шт.): ${samples}.`);
	}
	if (!context.allowScrolledState && (domMetrics.scrolledTopHiddenHeadersCount ?? 0) > 0) {
		const samples = (domMetrics.scrolledTopHiddenHeaders || [])
			.slice(0, 3)
			.map((s) => `${s.selector} (scrollTop=${s.scrollTop}px${s.hiddenHeading ? `, скрыт "${s.hiddenHeading}"` : ""})`)
			.join(", ");
		addBlocker("SCROLLED_TOP_HIDDEN_HEADER", `[${stateLabel}] Верх статьи/заголовка ушёл за сгиб при открытии (${domMetrics.scrolledTopHiddenHeadersCount} шт.): ${samples}.`);
	}
	if ((domMetrics.footerOrScrollerClippedCtasCount ?? 0) > 0) {
		const samples = (domMetrics.footerOrScrollerClippedCtas || [])
			.slice(0, 3)
			.map((c) => `"${c.text}" (${c.reason}, срезано ${c.clippedPx}px @ ${c.containerSelector})`)
			.join(", ");
		addBlocker("CTA_CLIPPED_BY_SCROLLER_OR_FOOTER", `[${stateLabel}] Нижняя кнопка обрезана скроллером или футером (${domMetrics.footerOrScrollerClippedCtasCount} шт.): ${samples}.`);
	}
	if ((domMetrics.unreadableSvgTextCount ?? 0) > 0) {
		const samples = (domMetrics.unreadableSvgText || [])
			.slice(0, 3)
			.map((t) => `"${t.text}" (${t.renderedFontSize}px < 8px, ${t.svgSelector})`)
			.join(", ");
		addBlocker("UNREADABLE_SVG_MICROTEXT", `[${stateLabel}] Нечитаемый микротекст внутри SVG на мобильном (${domMetrics.unreadableSvgTextCount} шт.): ${samples}.`);
	}
	if ((domMetrics.emptyOrInvisibleButtonsCount ?? 0) > 0) {
		const samples = (domMetrics.emptyOrInvisibleButtons || [])
			.slice(0, 3)
			.map((b) =>
				b.reason === "INVISIBLE_TEXT_CONTRAST"
					? `"${b.text}" (${b.selector}, bg=${b.bg}, fg=${b.fg}, CR=${b.contrastRatio})`
					: `${b.selector} (${b.reason})`,
			)
			.join(", ");
		addBlocker("EMPTY_OR_INVISIBLE_BUTTON", `[${stateLabel}] Пустая или невидимая кнопка (${domMetrics.emptyOrInvisibleButtonsCount} шт.): ${samples}.`);
	}
	if ((domMetrics.mobileBorderMatryoshkaCount ?? 0) > 0) {
		const samples = (domMetrics.mobileBorderMatryoshka || [])
			.slice(0, 3)
			.map((m) => `${m.selector} (${m.reason}, depth=${m.borderDepth}, width=${m.widthPx}px, loss=${m.lossPx}px)`)
			.join(", ");
		addBlocker("MOBILE_BORDER_MATRYOSHKA", `[${stateLabel}] Вложенные рамки/отступы сжали форму на мобильном (${domMetrics.mobileBorderMatryoshkaCount} шт.): ${samples}.`);
	}
	if ((domMetrics.inputValueClippedCount ?? 0) > 0) {
		const samples = (domMetrics.inputValueClipped || [])
			.slice(0, 3)
			.map((c) => `"${c.value}" (${c.textWidthPx}px > ${c.availableWidthPx}px, ${c.selector})`)
			.join(", ");
		addBlocker("INPUT_VALUE_CLIPPED", `[${stateLabel}] Обрезано значение в поле ввода (${domMetrics.inputValueClippedCount} шт.): ${samples}.`);
	}
	if ((domMetrics.controlHeightMismatchesCount ?? 0) > 0) {
		const samples = (domMetrics.controlHeightMismatches || [])
			.slice(0, 3)
			.map((m) => `${m.inputSelector} (${m.inputHeightPx}px) vs ${m.buttonSelector} "${m.buttonText}" (${m.buttonHeightPx}px)`)
			.join(", ");
		addBlocker("CONTROL_HEIGHT_MISMATCH", `[${stateLabel}] Разная высота соседних input и button (${domMetrics.controlHeightMismatchesCount} пар): ${samples}.`);
	}
	if ((domMetrics.stickyHeaderSlicesCount ?? 0) > 0) {
		const hasPanelClip = (domMetrics.stickyHeaderSlices || []).some((s) => s.reason === "STICKY_PANEL_CLIPPED_BY_BAR");
		if (hasPanelClip || !context.allowScrolledState) {
			const samples = (domMetrics.stickyHeaderSlices || [])
				.slice(0, 3)
				.map((s) => `${s.reason}: ${s.targetSelector} "${s.text}" под ${s.barSelector} (bottom=${s.barBottomPx}px, top=${s.targetTopPx}px, срезано ${s.slicedPx}px)`)
				.join(", ");
			addBlocker("STICKY_HEADER_SLICES_CONTENT", `[${stateLabel}] Липкая/фиксированная шапка срезает панель или контент (${domMetrics.stickyHeaderSlicesCount} шт.): ${samples}.`);
		}
	}
	if ((domMetrics.partialClippedLastRowsCount ?? 0) > 0) {
		const samples = (domMetrics.partialClippedLastRows || [])
			.slice(0, 3)
			.map((r) => `${r.containerSelector} row ${r.rowIndex}/${r.totalRows} (срезано ${r.clippedPct}%, "${r.text}")`)
			.join(", ");
		addBlocker("PARTIAL_CLIPPED_LAST_ROW", `[${stateLabel}] Нижняя строка таблицы/списка полусрезана (${domMetrics.partialClippedLastRowsCount} шт.): ${samples}.`);
	}

	if ((domMetrics.horizontalOverflowPx ?? 0) > 2) {
		addBlocker("HORIZONTAL_OVERFLOW", `[${stateLabel}] Горизонтальный скролл документа ${domMetrics.horizontalOverflowPx}px (норма 0px).`);
	}

	if ((domMetrics.viewportClippedControlsCount ?? 0) > 0) {
		const samples = (domMetrics.viewportClippedControls || [])
			.slice(0, 3)
			.map((c) => {
				if (c.rectLeft !== undefined && c.rectLeft < -1) {
					return `"${c.text || c.selector}" (left=${c.rectLeft}px < 0)`;
				}
				return `"${c.text || c.selector}" (right=${c.rectRight}px > vw=${c.viewportWidth}px)`;
			})
			.join(", ");
		addBlocker("VIEWPORT_CLIPPED_CONTROLS", `[${stateLabel}] Кнопки/табы обрезаны краем экрана (${domMetrics.viewportClippedControlsCount} шт.): ${samples}.`);
	}

	const overlapsCount = (domMetrics.overlappingControlsCount ?? 0) + (domMetrics.fabOverlapsCount ?? 0);
	if (overlapsCount > 0) {
		const samples = [...(domMetrics.fabOverlaps || []), ...(domMetrics.overlappingControls || [])]
			.slice(0, 3)
			.map((o) => `"${o.first}" ∩ "${o.second}" (${o.overlapPx})`)
			.join(", ");
		addBlocker("OVERLAPPING_CONTROLS", `[${stateLabel}] Наезд кнопок/FAB друг на друга (${overlapsCount} пар): ${samples}.`);
	}

	if ((domMetrics.tableRowPrimaryButtonsCount ?? 0) > 0) {
		const samples = (domMetrics.tableRowPrimaryButtons || []).slice(0, 3).map((b) => `"${b.text}" (${b.selector})`).join(", ");
		addBlocker("TABLE_ROW_PRIMARY_FENCE", `[${stateLabel}] Забор Primary CTA в строках таблицы (${domMetrics.tableRowPrimaryButtonsCount} шт.): ${samples}.`);
	}

	if ((domMetrics.modalPrimaryCtaCount ?? 0) > 1) {
		addBlocker("MULTIPLE_MODAL_PRIMARY_CTA", `[${stateLabel}] Внутри модалки ${domMetrics.modalPrimaryCtaCount} залитых Primary CTA (допускается строго 1!).`);
	}

	if ((domMetrics.workspacePrimaryCtaCount ?? 0) > 2) {
		const samples = (domMetrics.primaryCtas || []).slice(0, 5).map((b) => `"${b.text}"`).join(", ");
		addBlocker("PRIMARY_CTA_FENCE", `[${stateLabel}] Забор Primary CTA на одном экране (${domMetrics.workspacePrimaryCtaCount} шт.): ${samples}.`);
	}

	if ((domMetrics.lowContrastControlsCount ?? 0) > 0) {
		const samples = (domMetrics.lowContrastControls || [])
			.slice(0, 3)
			.map((c) => `"${c.text}" (${c.reason}, bg=${c.bg}, fg=${c.fg}, CR=${c.contrastRatio})`)
			.join("; ");
		addBlocker("LOW_CONTRAST_OR_NEON_BUTTON", `[${stateLabel}] Низкий контраст (<4.5:1) или неон на кнопках/чипах: ${samples}.`);
	}

	if ((domMetrics.darkModeWhiteBlobsCount ?? 0) > 0) {
		addBlocker("DARK_MODE_WHITE_BLOBS", `[${stateLabel}] Слепящие светлые поверхности в Dark Mode (${domMetrics.darkModeWhiteBlobsCount} шт.).`);
	}
	if ((domMetrics.blueDarkCardsCount ?? 0) > 0) {
		const samples = (domMetrics.blueDarkCards || []).slice(0, 3).map((b) => `${b.selector} (${b.backgroundColor})`).join(", ");
		addBlocker("BLUE_DARK_CARDS", `[${stateLabel}] Запрещённые синие карточки #1e293b/#334155 в Dark Mode: ${samples}.`);
	}

	if ((domMetrics.duplicateCloseButtonsCount ?? 0) > 0) {
		addBlocker("DUPLICATE_CLOSE_BUTTON", `[${stateLabel}] В модалке одновременно кнопка [X] и вторая кнопка «Закрыть».`);
	}
	if ((domMetrics.duplicatePrimaryLabelsCount ?? 0) > 0) {
		addBlocker("DUPLICATE_PRIMARY_LABEL", `[${stateLabel}] Дубль одинаковой Primary-кнопки: ${(domMetrics.duplicatePrimaryLabels || []).join(", ")}.`);
	}
	if ((domMetrics.washedOutDarkTabsCount ?? 0) > 0) {
		const samples = (domMetrics.washedOutDarkTabs || []).slice(0, 3).map((t) => `"${t.text}" (lum=${t.lum}, ${t.selector})`).join(", ");
		addBlocker("WASHED_OUT_DARK_TAB", `[${stateLabel}] В Dark Mode серые «битые» табы (${domMetrics.washedOutDarkTabsCount} шт.): ${samples}.`);
	}
	if ((domMetrics.blankTopVoidPx ?? 0) > 180) {
		addBlocker("BLANK_TOP_VOID", `[${stateLabel}] Пустая вертикальная дыра ${domMetrics.blankTopVoidPx}px над таблицей/контентом.`);
	}
	if ((domMetrics.disabledCriticalCtasCount ?? 0) > 0) {
		const samples = (domMetrics.disabledCriticalCtas || []).map((c) => `"${c.text}" (${c.selector})`).join(", ");
		addBlocker("DISABLED_CRITICAL_CTA", `[${stateLabel}] Заблокированы критические кнопки (${domMetrics.disabledCriticalCtasCount} шт.): ${samples}.`);
	}
	if ((domMetrics.brokenImagesCount ?? 0) > 0) {
		const samples = (domMetrics.brokenImages || []).map((i) => `${i.src} (${i.selector})`).join(", ");
		addBlocker("BROKEN_IMAGES", `[${stateLabel}] Битые картинки на экране (${domMetrics.brokenImagesCount} шт.): ${samples}.`);
	}
	if ((domMetrics.duplicateSvgIdsCount ?? 0) > 0) {
		addBlocker("DUPLICATE_SVG_IDS", `[${stateLabel}] Коллизия SVG #id (${domMetrics.duplicateSvgIdsCount} шт.): ${(domMetrics.duplicateSvgIds || []).join(", ")}.`);
	}
	if ((domMetrics.stackedModalsCount ?? 0) > 1) {
		addBlocker("STACKED_MODAL_MATRYOSHKA", `[${stateLabel}] Открыта матрёшка из ${domMetrics.stackedModalsCount} модалок одновременно (Depth > 1).`);
	}
	if ((domMetrics.modalOccludedByNavCount ?? 0) > 0) {
		const samples = (domMetrics.modalOccludedByNav || []).map((o) => `"${o.buttonText}" под ${o.navSelector}`).join(", ");
		addBlocker("MODAL_OCCLUDED_BY_NAV", `[${stateLabel}] Нижняя навигация перекрыла кнопки модалки (${domMetrics.modalOccludedByNavCount} шт.): ${samples}.`);
	}
	if ((domMetrics.toastCoveringControlsCount ?? 0) > 0) {
		const samples = (domMetrics.toastCoveringControls || []).map((t) => `"${t.toastText}" ∩ "${t.buttonText}" (${t.overlapPx})`).join(", ");
		addBlocker("TOAST_COVERING_CTA", `[${stateLabel}] Всплывающее уведомление наехало на кнопки экрана (${domMetrics.toastCoveringControlsCount} шт.): ${samples}.`);
	}
	if ((domMetrics.allCapsViolationsCount ?? 0) > 0) {
		const samples = (domMetrics.allCapsViolations || []).slice(0, 4).map((a) => `"${a.text}" (${a.selector})`).join(", ");
		addBlocker("ALL_CAPS_UI_TEXT", `[${stateLabel}] Запрещённый КАПСЛОК в интерфейсе (${domMetrics.allCapsViolationsCount} шт.): ${samples}.`);
	}
	if ((domMetrics.duplicateCardCodesCount ?? 0) > 0) {
		addBlocker("DUPLICATE_CARD_CODE", `[${stateLabel}] Дубль номера документа/наряда в списке: ${(domMetrics.duplicateCardCodes || []).join(", ")}.`);
	}
	if ((context.runtimeErrors?.length ?? 0) > 0) {
		const samples = context.runtimeErrors.slice(0, 4).join(" | ");
		addBlocker("RUNTIME_CONSOLE_OR_HTTP_ERROR", `[${stateLabel}] Рантайм-сбой в браузере/API (${context.runtimeErrors.length} шт.): ${samples}.`);
	}
	if ((domMetrics.iconButtonsMissingLabelCount ?? 0) > 0) {
		const samples = (domMetrics.iconButtonsMissingLabel || []).slice(0, 4).map((b) => b.selector).join(", ");
		addBlocker(
			"ICON_BUTTON_NO_LABEL",
			`[${stateLabel}] Немые иконочные кнопки без текста/aria-label/title/aria-labelledby (${domMetrics.iconButtonsMissingLabelCount} шт.): ${samples}.`,
		);
	}
	if ((domMetrics.toolbarHeightMismatchesCount ?? 0) > 0) {
		const samples = (domMetrics.toolbarHeightMismatches || []).map((m) => `${m.selector} (${m.minH}px vs ${m.maxH}px)`).join(", ");
		addBlocker("TOOLBAR_HEIGHT_MISMATCH", `[${stateLabel}] Разнобой высот кнопок в тулбаре: ${samples}.`);
	}

	const criticalLeakKinds = new Set(["UUID", "UNDEFINED_NAN", "DEV_ERROR_LEAK", "DEV_SLANG", "REG_CODE_UI", "BROKEN_PLURAL", "CYRILLIC_AMPERSAND", "BUTTON_ASCII_ARROW"]);
	for (const leak of domMetrics.rawMachineLeaks || []) {
		if (criticalLeakKinds.has(leak.kind)) {
			addBlocker(`UI_TEXT_LEAK_${leak.kind}`, `[${stateLabel}] Бракованный текст в живом DOM (${leak.kind}): ${leak.samples.join(", ")}.`);
		} else {
			warnings.push({
				code: `UI_TEXT_WARN_${leak.kind}`,
				message: `[${stateLabel}] Подозрительный текст в DOM (${leak.kind}): ${leak.samples.join(", ")}.`,
			});
		}
	}

	if ((domMetrics.containerOverflowControlsCount ?? 0) > 0) {
		const samples = (domMetrics.containerOverflowControls || [])
			.slice(0, 3)
			.map((c) => `"${c.text}" (${c.overflowPx}px past ${c.cardSelector})`)
			.join(", ");
		addBlocker("CONTAINER_OVERFLOW_CONTROLS", `[${stateLabel}] Кнопки/элементы вылезли за границу карточки (${domMetrics.containerOverflowControlsCount} шт.): ${samples}.`);
	}
	if ((domMetrics.textCollisionsCount ?? 0) > 0) {
		const samples = (domMetrics.textCollisions || [])
			.slice(0, 3)
			.map((t) => `"${t.first}" ∩ "${t.second}" (${t.overlapPx})`)
			.join(", ");
		addBlocker("TEXT_COLLISION_OVERLAP", `[${stateLabel}] Налезание текста друг на друга или вылет за рамку (${domMetrics.textCollisionsCount} шт.): ${samples}.`);
	}
	if ((domMetrics.verticalTextCrushCount ?? 0) > 0) {
		const samples = (domMetrics.verticalTextCrush || [])
			.slice(0, 3)
			.map((v) => `"${v.text}" (w=${v.clientWidthPx}px, lines=${v.lineCount}, h=${v.scrollHeightPx}px, ${v.selector})`)
			.join(", ");
		addBlocker("VERTICAL_TEXT_CRUSH", `[${stateLabel}] Текст сплющен в вертикальный столбец по 1–3 буквы (${domMetrics.verticalTextCrushCount} шт.): ${samples}.`);
	}
	if ((domMetrics.typographyBloatCount ?? 0) > 0) {
		const samples = (domMetrics.typographyBloat || [])
			.slice(0, 3)
			.map((t) => `"${t.text}" (${t.reason}: ${t.fontSize}px, lh=${t.lineHeightRatio})`)
			.join(", ");
		addBlocker("TYPOGRAPHY_BLOAT", `[${stateLabel}] Избыточный/слипшийся шрифт (${domMetrics.typographyBloatCount} шт.): ${samples}.`);
	}
	if ((domMetrics.styleBloatCount ?? 0) > 0) {
		const samples = (domMetrics.styleBloat || [])
			.slice(0, 3)
			.map((s) => `${s.selector} (${s.reason}: ${s.details})`)
			.join(", ");
		addBlocker("STYLE_BLOAT_CARDS", `[${stateLabel}] Нагромождение стилей / радужное конфетти в карточках (${domMetrics.styleBloatCount} шт.): ${samples}.`);
	}
	if ((domMetrics.modalFooterClippedCount ?? 0) > 0) {
		const samples = (domMetrics.modalFooterClipped || [])
			.slice(0, 3)
			.map((m) => `${m.selector} (bottom=${m.bottomPx}px > vh=${m.viewportHeight}px, срезано ${m.clippedPx}px)`)
			.join(", ");
		addBlocker("MODAL_FOOTER_CLIPPED_OUTSIDE_VIEWPORT", `[${stateLabel}] Футер модалки обрезан нижним краем вьюпорта (${domMetrics.modalFooterClippedCount} шт.): ${samples}.`);
	}
	if ((domMetrics.crampedModalSectionsCount ?? 0) > 0) {
		const samples = (domMetrics.crampedModalSections || [])
			.slice(0, 3)
			.map((m) => `${m.selector} (${m.blockCount} блоков, ${m.tightGapsCount} слипшихся зазоров <6px)`)
			.join(", ");
		addBlocker("SPATIAL_ZONING_CRAMPED_WALL", `[${stateLabel}] Слипшаяся стена полей без зонирования и воздуха (${domMetrics.crampedModalSectionsCount} шт.): ${samples}.`);
	}
	if ((domMetrics.squeezedWorkSurfacesCount ?? 0) > 0) {
		const samples = (domMetrics.squeezedWorkSurfaces || [])
			.slice(0, 3)
			.map((s) => `${s.selector} (${s.canvasWidthPx}px / ${s.availableWidthPx}px = ${s.widthSharePct}% < 52%)`)
			.join(", ");
		addBlocker("WORK_SURFACE_SQUEEZED_BY_SIDEBARS", `[${stateLabel}] Главная рабочая сетка зажата боковыми колонками (${domMetrics.squeezedWorkSurfacesCount} шт.): ${samples}.`);
	}
	const isMobileState = Boolean(context.viewport?.isMobile || domMetrics.viewport?.isMobile);
	const maxAllowedChromePx = isMobileState ? 125 : 195;
	if ((domMetrics.stackedModalsCount ?? 0) === 0 && (domMetrics.topChromeHeightPx ?? 0) > maxAllowedChromePx) {
		addBlocker("HEADER_STACK_OVERFLOW", `[${stateLabel}] Многоэтажная шапка сверху ${domMetrics.topChromeHeightPx}px (лимит <= ${maxAllowedChromePx}px).`);
	}

	if ((domMetrics.clippedTextsCount ?? 0) > 0) {
		const controlClipped = (domMetrics.clippedTexts || []).filter(
			(c) => c.insideControl || /^(?:button|th|td|h1|h2)/i.test(c.selector || "") || /role=['"]?tab/.test(c.selector || ""),
		);
		if (controlClipped.length > 0) {
			const samples = controlClipped.slice(0, 3).map((c) => `"${c.text}" (${c.selector}, scrollW=${c.scrollWidth}>clientW=${c.clientWidth})`).join(", ");
			addBlocker("VIEWPORT_CLIPPED_CONTROLS", `[${stateLabel}] Обрезан текст кнопок/табов/заголовков (${controlClipped.length} шт.): ${samples}.`);
		} else {
			const first = domMetrics.clippedTexts?.[0];
			warnings.push({
				code: "CLIPPED_TEXT_ELLIPSIS",
				message: `[${stateLabel}] Обрезка текста (${domMetrics.clippedTextsCount} шт.), напр. "${first?.text || ""}".`,
			});
		}
	}
	if ((domMetrics.undersizedTargetsCount ?? 0) > 0) {
		if (context.viewport?.isMobile || domMetrics.viewport?.isMobile) {
			const samples = (domMetrics.undersizedTargets || []).slice(0, 4).map((t) => `"${t.text}" (${t.width}x${t.height} < 44x44)`).join(", ");
			addBlocker("MOBILE_UNDERSIZED_TOUCH", `[${stateLabel}] На мобильном 390x844 мелкие кнопки <44x44px (${domMetrics.undersizedTargetsCount} шт.): ${samples}.`);
		} else {
			warnings.push({
				code: "UNDERSIZED_TOUCH_TARGET",
				message: `[${stateLabel}] Мелкие интерактивные цели (< min px): ${domMetrics.undersizedTargetsCount} шт.`,
			});
		}
	}

	if (domMetrics.navLastItemVisible === false) {
		warnings.push({
			code: "NAV_LAST_ITEM_CLIPPED",
			message:
				`[${stateLabel}] Нижний пункт сайдбара "${domMetrics.navLastItemText ?? "nav-item"}" срезан на ${domMetrics.navLastItemClippedPx ?? 0}px (navLastItemBottom=${domMetrics.navLastItemBottom}px > navBottom=${domMetrics.navBottom}px${domMetrics.navCanScroll ? ", nav scrollable" : ", nav NOT scrollable"}).`,
		});
	}

	return {
		passed: blockers.length === 0,
		blockers,
		warnings,
	};
}

export const QUICK_XRAY_IDS = new Set(["001", "002", "003", "004", "005", "006", "007", "008", "009", "010"]);

export function parseXrayArgs(argv) {
	const opts = { ids: null, groups: null, all: false, allViews: false, quick: false, boot: false };
	for (let i = 0; i < argv.length; i++) {
		if (argv[i] === "--ids") {
			const collected = [];
			while (i + 1 < argv.length && !argv[i + 1].startsWith("--")) {
				collected.push(...argv[++i].split(","));
			}
			opts.ids = new Set(collected.map((s) => s.trim()).filter(Boolean));
		} else if (argv[i]?.startsWith("--ids=")) {
			opts.ids = new Set(argv[i].slice(6).split(",").map((s) => s.trim()).filter(Boolean));
		} else if (argv[i] === "--group" && argv[i + 1]) {
			opts.groups = new Set(argv[++i].split(",").map((s) => s.trim()).filter(Boolean));
		} else if (argv[i]?.startsWith("--group=")) {
			opts.groups = new Set(argv[i].slice(8).split(",").map((s) => s.trim()).filter(Boolean));
		} else if (argv[i] === "--all") {
			opts.all = true;
		} else if (argv[i] === "--all-views") {
			opts.allViews = true;
		} else if (argv[i] === "--quick") {
			opts.quick = true;
		} else if (argv[i] === "--boot") {
			opts.boot = true;
		}
	}
	return opts;
}

export function resolveXrayTargets(allTargets, argv = []) {
	const opts = parseXrayArgs(argv);
	return allTargets.filter((t) => {
		if (opts.ids) return opts.ids.has(t.id);
		if (opts.groups) return opts.groups.has(t.group);
		if (opts.all) return true;
		if (opts.allViews) return t.group === "views";
		if (opts.quick) return QUICK_XRAY_IDS.has(t.id);
		return t.group !== "empty";
	});
}

export function formatDomXrayBlockers(report) {
	if (!report || report.passed) return "";
	return report.blockers
		.map((b, i) => `${i + 1}. [${b.code}] ${b.message}${b.hint ? `\n   ↳ ПОЧЕМУ ЭТО БРАК И КАК ЧИНИТЬ: ${b.hint}` : ""}`)
		.join("\n");
}

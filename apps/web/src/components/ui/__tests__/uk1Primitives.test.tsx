import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	applyInputMask,
	computeContextMenuCoordinates,
	CopyableValue,
	DenteCheckbox,
	DenteContextMenu,
	DenteDateInput,
	DenteDropdownMenu,
	DenteFileDropzone,
	DenteFormField,
	DenteHiddenFileInput,
	DenteInlineConfirm,
	DenteKeyValueRow,
	DenteMaskedInput,
	DenteMoney,
	DenteRadioGroup,
	DenteSlider,
	DenteStatTile,
	DenteSwitch,
	DenteTabs,
	DenteTextarea,
	DenteTooltip,
	formatBytesReadable,
	formatInstantForDateInput,
	formatInternationalPhoneMask,
	matchesAcceptFilter,
} from "../index";
import { extractApiFieldErrors, HttpResponseError } from "../../../lib/apiResponseHandler";

describe("UK-1 UI Toolkit Primitives & Cross-Stack Contracts (6G)", () => {
	it("re-exports CopyableValue, DenteContextMenu, DenteMaskedInput from @/components/ui barrel with working OMS & international phone contracts", () => {
		const copyHtml = renderToStaticMarkup(
			React.createElement(CopyableValue, {
				value: "+7 (999) 123-45-67",
				copyText: "+79991234567",
				label: "Телефон пациента",
				mono: true,
			}),
		);
		assert.ok(copyHtml.includes("+7 (999) 123-45-67"));
		assert.ok(copyHtml.includes('aria-label="Скопировать Телефон пациента"'));

		const maskedHtml = renderToStaticMarkup(
			React.createElement(DenteMaskedInput, {
				label: "Полис ОМС",
				mask: "oms",
				value: "7700123456789012",
				onValueChange: () => {},
			}),
		);
		assert.ok(maskedHtml.includes("Полис ОМС"));
		assert.ok(maskedHtml.includes('value="7700 1234 5678 9012"'));

		assert.equal(formatInternationalPhoneMask("+49 151 23456789"), "+4915123456789");
		assert.equal(applyInputMask("phone", "+49 151 23456789", "DE"), "+4915123456789");

		const coords = computeContextMenuCoordinates(
			{ x: 990, y: 790 },
			220,
			160,
			1024,
			800,
		);
		assert.ok(coords.x <= 1024 - 220, `Expected clamped x coordinate, got ${coords.x}`);
		assert.ok(coords.y <= 800 - 160, `Expected clamped y coordinate, got ${coords.y}`);

		const closedMenuHtml = renderToStaticMarkup(
			React.createElement(DenteContextMenu, {
				open: false,
				anchorPoint: { x: 10, y: 20 },
				onClose: () => {},
				items: [{ id: "copy", label: "Копировать", onSelect: () => {} }],
			}),
		);
		assert.equal(closedMenuHtml, "");
	});

	it("DenteMoney supports WorldCurrencyCode (USD, JPY, KWD) without breaking RUB default", () => {
		const rubHtml = renderToStaticMarkup(
			React.createElement(DenteMoney, { kopecks: 150050, showKopecks: true }),
		);
		assert.ok(rubHtml.includes("1\u00a0500,50\u00a0₽"), `Expected RUB default: ${rubHtml}`);

		const usdHtml = renderToStaticMarkup(
			React.createElement(DenteMoney, {
				kopecks: 125000,
				currencyCode: "USD",
				locale: "en-US",
				showSign: true,
			}),
		);
		assert.ok(usdHtml.includes("+$1,250"), `Expected USD formatting: ${usdHtml}`);

		const jpyHtml = renderToStaticMarkup(
			React.createElement(DenteMoney, {
				kopecks: 1500,
				currencyCode: "JPY",
				locale: "ja-JP",
			}),
		);
		assert.ok(jpyHtml.includes("1,500"), `Expected 0-decimal JPY formatting: ${jpyHtml}`);

		const kwdHtml = renderToStaticMarkup(
			React.createElement(DenteMoney, {
				kopecks: 12345,
				currencyCode: "KWD",
				locale: "en-KW",
				showKopecks: true,
			}),
		);
		assert.ok(kwdHtml.includes("12.345"), `Expected 3-decimal KWD formatting: ${kwdHtml}`);
	});

	it("DenteDateInput formats date/time/datetime-local strictly in clinicTimezone without UTC day-shift", () => {
		// 2026-12-07T22:30:00Z is already 2026-12-08 10:30 in Asia/Kamchatka (+12) and still 2026-12-07 17:30 in America/New_York (-5)
		const instant = "2026-12-07T22:30:00.000Z";
		assert.equal(formatInstantForDateInput(instant, "Asia/Kamchatka", "date"), "2026-12-08");
		assert.equal(formatInstantForDateInput(instant, "Asia/Kamchatka", "time"), "10:30");
		assert.equal(formatInstantForDateInput(instant, "Asia/Kamchatka", "datetime-local"), "2026-12-08T10:30");
		assert.equal(formatInstantForDateInput(instant, "America/New_York", "date"), "2026-12-07");
		assert.equal(formatInstantForDateInput(instant, "America/New_York", "time"), "17:30");

		const html = renderToStaticMarkup(
			React.createElement(DenteDateInput, {
				mode: "date",
				label: "Дата приёма",
				value: "2026-12-08",
				clinicTimezone: "Asia/Kamchatka",
				showQuickToday: true,
				onChange: () => {},
			}),
		);
		assert.ok(html.includes('type="date"'));
		assert.ok(html.includes("Сегодня"));
		assert.ok(html.includes("max-md:min-h-[44px]"));
	});

	it("DenteCheckbox, DenteSwitch, DenteRadioGroup, DenteSlider render accessible ARIA & mobile 44px targets", () => {
		const html = renderToStaticMarkup(
			React.createElement(
				"div",
				null,
				React.createElement(DenteCheckbox, {
					label: "Согласие на план лечения",
					checked: true,
					onCheckedChange: () => {},
				}),
				React.createElement(DenteSwitch, {
					label: "Автосохранение дневника",
					checked: true,
					onCheckedChange: () => {},
				}),
				React.createElement(DenteRadioGroup, {
					label: "Вариант оплаты",
					variant: "card",
					value: "card",
					onChange: () => {},
					options: [
						{ value: "card", label: "Карта", description: "Терминал у администратора" },
						{ value: "sbp", label: "СБП", description: "QR-код на экране" },
					],
				}),
				React.createElement(DenteSlider, {
					label: "Ширина окна (W)",
					min: 100,
					max: 4000,
					step: 50,
					value: 1500,
					unit: "HU",
					showMinMax: true,
					onChange: () => {},
				}),
			),
		);

		assert.ok(html.includes('type="checkbox"'));
		assert.ok(html.includes('role="switch"') && html.includes('aria-checked="true"'));
		assert.ok(html.includes('role="radiogroup"') && html.includes('type="radio"'));
		assert.ok(html.includes('type="range"') && html.includes("1\u00a0500 HU"));
		assert.equal(html.includes("bg-white"), false, "Must never emit hardcoded bg-white");
		assert.equal(html.includes("#2dd4bf"), false, "Must never emit neon #2dd4bf");
		assert.equal(html.includes("pointer:coarse"), false, "Must never emit global pointer:coarse");
	});

	it("DenteTabs, DenteDropdownMenu, DenteTooltip, DenteInlineConfirm, DenteStatTile, DenteKeyValueRow, DenteFormField render cleanly", () => {
		const apiErr = new HttpResponseError("Форма отправлена с неверными полями", 400, {
			fieldErrors: { phone: "Укажите корректный телефон" },
		});
		const fieldErrors = extractApiFieldErrors(apiErr);

		const html = renderToStaticMarkup(
			React.createElement(
				"div",
				null,
				React.createElement(DenteTabs, {
					variant: "underline",
					value: "mpr",
					onChange: () => {},
					items: [
						{ value: "mpr", label: "Срезы КТ", count: 4 },
						{ value: "arch", label: "Панорама" },
						{ value: "3d", label: "3D-модель" },
					],
				}),
				React.createElement(DenteDropdownMenu, {
					trigger: React.createElement("button", { type: "button" }, "Действия"),
					items: [
						{ id: "edit", label: "Редактировать", onSelect: () => {} },
						{ id: "del", label: "Удалить", destructive: true, onSelect: () => {} },
					],
				}),
				React.createElement(DenteFormField, {
					label: "Телефон",
					required: true,
					tooltip: "Используется для напоминаний о визите",
					error: fieldErrors.phone,
					children: React.createElement(DenteMaskedInput, {
						mask: "phone",
						value: "89161234567",
						onValueChange: () => {},
					}),
				}),
				React.createElement(DenteTooltip, {
					content: "Подсказка",
					children: React.createElement("button", { type: "button" }, "Инфо"),
				}),
				React.createElement(DenteInlineConfirm, {
					triggerLabel: "Сбросить фильтр",
					question: "Сбросить параметры?",
					onConfirm: () => {},
				}),
				React.createElement(DenteStatTile, {
					label: "Выручка смены",
					moneyKopecks: 2450000,
					delta: "+14%",
					deltaTone: "positive",
				}),
				React.createElement(DenteKeyValueRow, {
					label: "Телефон пациента",
					value: "+7 (916) 123-45-67",
					copyText: "+79161234567",
					mono: true,
				}),
				React.createElement(DenteTextarea, {
					label: "Дневник",
					value: "Норма",
					onChange: () => {},
					onVoiceInsert: () => {},
				}),
			),
		);

		assert.ok(html.includes('role="tablist"') && html.includes('role="tab"'));
		assert.ok(html.includes("Укажите корректный телефон"));
		assert.ok(html.includes("Выручка смены") && html.includes("24\u00a0500\u00a0₽"));
		assert.ok(html.includes("Скопировать"));
		assert.ok(html.includes("Сбросить фильтр"));
	});

	it("DenteFileDropzone validates accept MIME/extensions and formats byte sizes accurately", () => {
		assert.equal(formatBytesReadable(512), "512 Б");
		assert.equal(formatBytesReadable(2048), "2,0 КБ");
		assert.equal(formatBytesReadable(5 * 1024 * 1024), "5,0 МБ");

		const dcmFile = new File(["DICM"], "scan.dcm", { type: "application/dicom" });
		const exeFile = new File(["MZ"], "virus.exe", { type: "application/x-msdownload" });
		const jpgFile = new File(["JPG"], "photo.jpg", { type: "image/jpeg" });

		assert.equal(matchesAcceptFilter(dcmFile, ".dcm,.stl,image/*"), true);
		assert.equal(matchesAcceptFilter(jpgFile, ".dcm,.stl,image/*"), true);
		assert.equal(matchesAcceptFilter(exeFile, ".dcm,.stl,image/*"), false);

		const html = renderToStaticMarkup(
			React.createElement(DenteFileDropzone, {
				label: "Снимки КТ",
				accept: ".dcm,image/*",
				maxBytes: 10 * 1024 * 1024,
				files: [dcmFile],
				onFilesSelected: () => {},
				onRemoveFile: () => {},
			}),
		);
		assert.ok(html.includes('type="file"'));
		assert.ok(html.includes("scan.dcm"));
		assert.ok(html.includes("Выбрать файл"));
	});

	it("DenteHiddenFileInput resets value on click before picker opens and preserves directory/aria attributes", () => {
		const html = renderToStaticMarkup(
			React.createElement(DenteHiddenFileInput, {
				accept: ".dcm",
				directory: true,
				multiple: true,
				"aria-hidden": "true",
				tabIndex: -1,
				testId: "dicom-hidden-input",
				onChange: () => {},
			}),
		);
		assert.ok(html.includes('type="file"'));
		assert.ok(html.includes('data-testid="dicom-hidden-input"'));
		assert.ok(html.includes('aria-hidden="true"'));
		assert.ok(html.includes('webkitdirectory=""'));

		let forwardedClicks = 0;
		const renderFn = (
			DenteHiddenFileInput as unknown as {
				render: (
					p: React.ComponentProps<typeof DenteHiddenFileInput>,
					r: React.ForwardedRef<HTMLInputElement>,
				) => React.ReactElement<Record<string, unknown>>;
			}
		).render;
		const element = renderFn(
			{
				accept: ".csv",
				onClick: () => {
					forwardedClicks += 1;
				},
				onChange: () => {},
			},
			null,
		);
		const mockTarget = { value: "C:\\fakepath\\same-file.csv" };
		(element.props.onClick as (ev: { currentTarget: { value: string } }) => void)({
			currentTarget: mockTarget,
		});
		assert.equal(mockTarget.value, "", "Повторный выбор того же файла обязан сбрасывать value до пикера");
		assert.equal(forwardedClicks, 1);
	});

	it("DenteTextarea preserves explicit base width utilities instead of forcing w-full", () => {
		const defaultHtml = renderToStaticMarkup(
			React.createElement(DenteTextarea, {
				label: "Заметка",
				value: "",
				onChange: () => {},
			}),
		);
		const defaultRootClass = defaultHtml.match(/^<div class="([^"]+)"/)?.[1] ?? "";
		assert.ok(
			defaultRootClass.split(/\s+/).includes("w-full"),
			`Default DenteTextarea wrapper must include w-full, got "${defaultRootClass}"`,
		);

		const responsiveOnlyHtml = renderToStaticMarkup(
			React.createElement(DenteTextarea, {
				label: "Адаптивная ширина",
				containerClassName: "min-w-[200px] max-sm:min-w-0 max-sm:w-full",
				value: "",
				onChange: () => {},
			}),
		);
		const responsiveRootClass = responsiveOnlyHtml.match(/^<div class="([^"]+)"/)?.[1] ?? "";
		assert.ok(
			responsiveRootClass.split(/\s+/).includes("w-full"),
			`Responsive-only width must keep default base w-full, got "${responsiveRootClass}"`,
		);

		for (const widthCls of ["w-20", "w-[160px] shrink-0", "!w-40", "w-min", "w-max"]) {
			const html = renderToStaticMarkup(
				React.createElement(DenteTextarea, {
					label: "Фиксированная ширина",
					containerClassName: widthCls,
					value: "",
					onChange: () => {},
				}),
			);
			const rootClass = html.match(/^<div class="([^"]+)"/)?.[1] ?? "";
			assert.equal(
				rootClass.split(/\s+/).includes("w-full"),
				false,
				`Caller "${widthCls}" must not be overridden by w-full (got "${rootClass}")`,
			);
			assert.ok(rootClass.includes(widthCls), `Caller class "${widthCls}" must be preserved`);
		}

		const explicitFullHtml = renderToStaticMarkup(
			React.createElement(DenteTextarea, {
				label: "Явный w-full",
				containerClassName: "w-full md:w-[240px]",
				value: "",
				onChange: () => {},
			}),
		);
		const explicitRootClass = explicitFullHtml.match(/^<div class="([^"]+)"/)?.[1] ?? "";
		assert.equal(
			explicitRootClass.split(/\s+/).filter((tok) => tok === "w-full").length,
			1,
			`Explicit w-full must not be duplicated (got "${explicitRootClass}")`,
		);
	});
});

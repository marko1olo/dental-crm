/**
 * apps/web/src/components/documents/__tests__/documentsStudioSSOT.test.tsx
 *
 * Строгий Red Team тестовый сьют единого канонического SSOT Студии документов и согласий (ИДС).
 * Проверяет:
 *   - 4 канонических пакета клиники РФ («Первичный приём», «Информированное согласие на лечение»,
 *     «Справка для налогового вычета», «Медицинская карта приёма и выписка»)
 *   - 5 клинических подкатегорий согласия (Терапия, Хирургия, Имплантация, Ортопедия, Анестезия)
 *   - Мандат 8e (Автономия врача): ZERO disabled кнопок печати/подписания
 *   - Мандат 8am: Ровно 1 Primary CTA кнопка #0d9488
 *   - Мандат 8wy: 0 float-ошибок при расчете копеек
 *   - Мандат 8x: Искоренение советского канцелярита и шифров приказов (1051н, 804н, 043/у)
 *   - Мандат 8aq: Живое монтирование в AppShell, administrativeLaunchersRegistry, SpecializedAdministrativeLaunchers
 *   - Apple HIG Touch Ergonomics: тактильный drag handle 36x5px, нативный Bottom Sheet
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import {
	CANONICAL_CLINIC_PACKAGES,
	DEFAULT_CLINIC_REQUISITES,
	DEMO_SAMPLE_PATIENT,
	formatKopecksToRubles,
	generateCardExtractTemplate,
	generateContractTemplate,
	generateEgiszRefusalTemplate,
	generateInformedConsentTemplate,
	generateIntakePackageTemplate,
	generateStandalonePdnConsentTemplate,
	generateTaxCertificateTemplate,
	sumKopecks,
} from "../../consents/consentCatalogData";
import { generateA4PrintHtml } from "../studio/generateA4PrintHtml";
import {
	disableDemoShowcaseMode,
	enableDemoShowcaseMode,
	isDemoShowcaseMode,
} from "../../../lib/demoMode";
import {
	DocumentsStudioModal,
	NO_PATIENT_SELECTED_PLACEHOLDER,
} from "../DocumentsStudioModal";
import { WorkspaceStudioOverlayHost } from "../../appLayout/WorkspaceStudioOverlayHost";
import { resolveClinicRoute } from "../../../router/routeResolver";

describe("🏛️ Documents & Informed Consents SSOT: Catalog & Legal Packages", () => {
	it("1.1. Содержит 6 канонических пакетов (вкл. отдельное согласие ПДн 420-ФЗ и отказ ЕГИСЗ) без советского канцелярита", () => {
		assert.equal(CANONICAL_CLINIC_PACKAGES.length, 6, "Должно быть ровно 6 канонических пакетов клиники");

		const packageIds = CANONICAL_CLINIC_PACKAGES.map((p) => p.id);
		assert.ok(packageIds.includes("intake"), "Пакет 'Первичный приём' должен присутствовать");
		assert.ok(packageIds.includes("pdn_consent"), "Отдельный бланк 'Согласие на обработку данных' должен присутствовать");
		assert.ok(packageIds.includes("egisz_refusal"), "Бланк 'Отказ от передачи в ЕГИСЗ' должен присутствовать");
		assert.ok(packageIds.includes("informed_consent"), "Пакет 'Информированное согласие на лечение' должен присутствовать");
		assert.ok(packageIds.includes("tax_certificate"), "Пакет 'Справка для налогового вычета' должен присутствовать");
		assert.ok(packageIds.includes("card_extract"), "Пакет 'Медицинская карта приёма и выписка' должен присутствовать");

		// Мандат 8x: отсутствие номеров приказов в видимых заголовках
		for (const pkg of CANONICAL_CLINIC_PACKAGES) {
			assert.ok(!pkg.titleRu.includes("1051н"), `В названии пакета '${pkg.titleRu}' запрещен номер 1051н`);
			assert.ok(!pkg.titleRu.includes("804н"), `В названии пакета '${pkg.titleRu}' запрещен номер 804н`);
			assert.ok(!pkg.titleRu.includes("043/у"), `В названии пакета '${pkg.titleRu}' запрещен шифр 043/у`);
			assert.ok(!pkg.titleRu.includes("1151156"), `В названии пакета '${pkg.titleRu}' запрещен шифр КНД`);
		}
	});

	it("1.2. Расчет целочисленных копеек без потерь и float-ошибок (Мандат 8wy)", () => {
		assert.equal(formatKopecksToRubles(0), "0 ₽");
		assert.equal(formatKopecksToRubles(100), "1 ₽");
		assert.equal(formatKopecksToRubles(250000), "2 500 ₽");
		assert.equal(formatKopecksToRubles(789050), "7 890,50 ₽");

		const testServices = [
			{ amountKopecks: 150000 },
			{ amountKopecks: 550000 },
			{ amountKopecks: 80000 },
		];
		const sum = sumKopecks(testServices);
		assert.equal(sum, 780000);
		assert.equal(formatKopecksToRubles(sum), "7 800 ₽");
	});

	it("1.3. Генерирует информированное согласие по 5 ключевым направлениям (Терапия, Хирургия, Имплантация, Ортопедия, Анестезия)", () => {
		const ctx = {
			clinic: DEFAULT_CLINIC_REQUISITES,
			patient: {
				fullName: "Соколов Михаил Романович",
				birthDate: "10.02.1992",
				passport: "45 14 778899",
				address: "г. Москва, ул. Арбат, 1",
				phone: "+7 900 123-45-67",
			},
			doctor: {
				fullName: "Смирнова Елена Сергеевна",
				specialty: "Врач-стоматолог терапевт",
			},
			documentNumber: "ИДС-2026/01",
			documentDate: "01.11.2026",
			services: [],
			totalAmountKopecks: 0,
		};

		const therapyText = generateInformedConsentTemplate(ctx, "therapy");
		assert.ok(therapyText.includes("ТЕРАПЕВТИЧЕСКОЕ ЛЕЧЕНИЕ И ПЛОМБИРОВАНИЕ ЗУБОВ"));
		assert.ok(therapyText.includes("Соколов Михаил Романович"));

		const surgeryText = generateInformedConsentTemplate(ctx, "surgery");
		assert.ok(surgeryText.includes("ХИРУРГИЧЕСКОЕ ЛЕЧЕНИЕ И УДАЛЕНИЕ ЗУБОВ"));

		const implantText = generateInformedConsentTemplate(ctx, "implant");
		assert.ok(implantText.includes("ДЕНТАЛЬНУЮ ИМПЛАНТАЦИЮ И ОСТЕОПЛАСТИКУ"));

		const orthoText = generateInformedConsentTemplate(ctx, "orthopedics");
		assert.ok(orthoText.includes("ОРТОПЕДИЧЕСКОЕ ЛЕЧЕНИЕ И ПРОТЕЗИРОВАНИЕ"));

		const anesthText = generateInformedConsentTemplate(ctx, "anesthesia");
		assert.ok(anesthText.includes("МЕСТНОЕ ОБЕЗБОЛИВАНИЕ В СТОМАТОЛОГИИ"));
	});

	it("1.4. Генерирует официальную справку для налоговых органов РФ (ФНС, 13% НДФЛ)", () => {
		const clinicWithInn = {
			...DEFAULT_CLINIC_REQUISITES,
			inn: "7707083893",
		};
		const ctx = {
			clinic: clinicWithInn,
			patient: {
				fullName: "Соколов Михаил Романович",
				birthDate: "10.02.1992",
				passport: "45 14 778899",
				address: "г. Москва",
				phone: "+7 900 123-45-67",
				inn: "770198765432",
			},
			doctor: {
				fullName: "Смирнова Елена Сергеевна",
				specialty: "Врач-стоматолог терапевт",
			},
			documentNumber: "ФНС-2026/102",
			documentDate: "01.11.2026",
			taxYear: 2026,
			services: [],
			totalAmountKopecks: 6500000,
		};

		const text = generateTaxCertificateTemplate(ctx);
		assert.ok(text.includes("СПРАВКА ОБ ОПЛАТЕ МЕДИЦИНСКИХ УСЛУГ ДЛЯ НАЛОГОВОГО ВЫЧЕТА (13% НДФЛ)"));
		assert.ok(text.includes("65 000 ₽"));
		assert.ok(text.includes("ИНН: 7707083893"));
		assert.equal(text.includes("7701234567"), false);
		assert.ok(text.includes("ИНН налогоплательщика: 770198765432"));

		const emptyInnText = generateTaxCertificateTemplate({
			...ctx,
			clinic: DEFAULT_CLINIC_REQUISITES,
		});
		assert.equal(emptyInnText.includes("ИНН:"), false, "Пустой ИНН клиники не должен выводиться как 'ИНН: '");
	});

	it("1.5. W09: Разделяет КНД 1151156 Код 1 (лимит 150 000 ₽) и Код 2 (имплантация без лимита), отдельное согласие ПДн (420-ФЗ) и отказ ЕГИСЗ", () => {
		const ctx = {
			clinic: DEFAULT_CLINIC_REQUISITES,
			patient: {
				fullName: "Орлова Мария Викторовна",
				birthDate: "15.03.1991",
				passport: "45 19 112233",
				address: "г. Москва, ул. Покровка, 8",
				phone: "+7 916 555-44-33",
			},
			doctor: { fullName: "Смирнова Елена Сергеевна", specialty: "Врач-стоматолог" },
			documentNumber: "ФНС-2026/205",
			documentDate: "10.12.2026",
			taxYear: 2026,
			services: [
				{ id: "s1", title: "Лечение кариеса (терапия)", code: "A16.07.002", quantity: 1, priceKopecks: 20_000_000, amountKopecks: 20_000_000 },
				{ id: "s2", title: "Дентальная имплантация и костная пластика", code: "A16.07.054", quantity: 1, priceKopecks: 30_000_000, amountKopecks: 30_000_000 },
			],
			totalAmountKopecks: 50_000_000,
		};

		// 1. KND Code 1 capped at 150 000 + Code 2 300 000 uncapped = 450 000 eligible -> 13% = 58 500 ₽
		const taxText = generateTaxCertificateTemplate(ctx);
		assert.ok(taxText.includes("Код услуги 1 (обычное лечение): 200 000 ₽"));
		assert.ok(taxText.includes("Код услуги 2 (дорогостоящее лечение): 300 000 ₽"));
		assert.ok(taxText.includes("450 000 ₽"));
		assert.ok(taxText.includes("58 500 ₽"));

		// 2. Intake contract does NOT embed PDn consent inside the contract
		const intakeText = generateIntakePackageTemplate(ctx);
		assert.ok(!intakeText.includes("[ДОКУМЕНТ 2: СОГЛАСИЕ НА ОБРАБОТКУ ПЕРСОНАЛЬНЫХ ДАННЫХ]"));
		assert.ok(intakeText.includes("НЕ включается в текст настоящего договора"));

		// 3. Standalone PDn consent (420-FZ) renders separate document + messenger checkbox
		const pdnChecked = generateStandalonePdnConsentTemplate(ctx, { allowMessengerNotifications: true });
		assert.ok(pdnChecked.includes("отдельный документ"));
		assert.ok(pdnChecked.includes("[✓] Согласен(-на) на получение сервисных напоминаний"));

		// 4. Official EGISZ Refusal without SNILS guarantees uninterrupted care
		const refusalText = generateEgiszRefusalTemplate(ctx);
		assert.ok(refusalText.includes("Официальный отказ пациента от передачи данных в ЕГИСЗ"));
		assert.ok(refusalText.includes("не ограничивает моё право на получение стоматологической помощи"));

		// 5. Swiss Print Kit A4 enforces pure white background & break-inside: avoid
		const printHtml = generateA4PrintHtml({
			clinic: DEFAULT_CLINIC_REQUISITES,
			patient: ctx.patient,
			doctorFullName: ctx.doctor.fullName,
			currentDate: ctx.documentDate,
			totalAmountKopecks: 0,
			documentText: refusalText,
		});
		assert.ok(printHtml.includes("@page { size: A4 portrait; margin: 15mm 12mm 15mm 14mm; }"));
		assert.ok(printHtml.includes("background: #ffffff !important"));
		assert.ok(printHtml.includes("break-inside: avoid"));
	});
});

describe("🏛️ DocumentsStudioModal: Mandates 8e, 8am & Apple HIG", () => {
	it("2.1. Рендерит единую Студию документов и согласий с ровно 1 Primary CTA кнопкой #0d9488", () => {
		const html = renderToString(
			<DocumentsStudioModal
				isOpen={true}
				onClose={() => {}}
			/>,
		);

		assert.ok(html.includes("data-testid=\"documents-studio-modal\""), "Модалка должна монтироваться");
		assert.ok(html.includes("Студия документов и печати"), "Заголовок должен отображаться");

		// Мандат 8am: Ровно 1 Primary CTA кнопка
		const primaryMatches = html.match(/class="[^"]*dente-btn-primary-cta[^"]*"/g) || [];
		assert.equal(primaryMatches.length, 1, `Должна быть ровно ОДНА Primary CTA кнопка, найдено: ${primaryMatches.length}`);
		assert.ok(html.includes("Распечатать пакет приёма и подписать"), "Текст кнопки должен отражать действие без дев-жаргона и эмодзи");

		// Мандат 8e: ZERO disabled кнопок
		assert.equal(/<button\b[^>]*\sdisabled(?:\s*=|\s|>)/i.test(html), false, "Кнопки сохранения и печати НИКОГДА не должны быть disabled");

		// Apple HIG: Drag handle для мобильных экранов
		assert.ok(html.includes("dente-mobile-drag-handle"), "Должен присутствовать drag handle для мобильного Bottom Sheet");

		// A4 Paper Sheet
		assert.ok(html.includes("dente-a4-paper-sheet"), "Должен присутствовать лист формата А4");
	});

	it("2.2. Проверяет наличие всех 6 пакетов (вкл. ПДн 420-ФЗ и отказ ЕГИСЗ) и отсутствие NO_MEDOPL/ТКС жаргона на кнопках", () => {
		const html = renderToString(
			<DocumentsStudioModal
				isOpen={true}
				onClose={() => {}}
			/>,
		);

		assert.ok(html.includes("Первичный приём"), "Пакет Первичный приём должен быть доступен");
		assert.ok(html.includes("Согласие на обработку данных"), "Отдельное согласие ПДн должно быть доступно");
		assert.ok(html.includes("Отказ от передачи в госреестр"), "Отказ от передачи в госреестр должен быть доступен");
		assert.ok(!html.includes("ЕГИСЗ"), "Канцелярит ЕГИСЗ запрещён в видимом UI студии документов");
		assert.ok(html.includes("Информированное согласие на лечение"), "Пакет ИДС должен быть доступен");
		assert.ok(html.includes("Справка для налогового вычета"), "Пакет Справка ФНС должен быть доступен");
		assert.ok(html.includes("Медицинская карта приёма и выписка"), "Пакет Карта приёма должен быть доступен");

		const taxHtml = renderToString(
			<DocumentsStudioModal
				isOpen={true}
				onClose={() => {}}
				initialTemplate="tax_certificate"
			/>,
		);
		assert.ok(taxHtml.includes("Скачать XML для ФНС"), "Кнопка XML должна иметь понятное название");
		assert.ok(!taxHtml.includes("NO_MEDOPL (5.01)"), "Технический шифр NO_MEDOPL (5.01) запрещён в видимом UI");
		assert.ok(!taxHtml.includes("(ТКС)"), "Аббревиатура ТКС запрещена в видимом UI");
		assert.equal(/<button\b[^>]*\sdisabled(?:\s*=|\s|>)/i.test(taxHtml), false, "Ни одна кнопка в справке не должна быть disabled");

		const egiszHtml = renderToString(
			<DocumentsStudioModal
				isOpen={true}
				onClose={() => {}}
				initialTemplate="egisz_refusal"
			/>,
		);
		assert.ok(egiszHtml.includes("Официальный отказ пациента от передачи данных в государственный реестр"));
		assert.ok(!egiszHtml.includes("ЕГИСЗ"), "Канцелярит ЕГИСЗ не должен протекать в превью отказа");
		assert.equal(/<button\b[^>]*\sdisabled(?:\s*=|\s|>)/i.test(egiszHtml), false, "Отказ от передачи в госреестр без СНИЛС никогда не блокирует CTA");
	});
});

describe("🏛️ Single-Shell Studio Mounting & Deep Links (Mandate 8aq)", () => {
	it("3.1. WorkspaceStudioOverlayHost возвращает пустоту без активного оверлея и DocumentsStudioModal уважает isOpen=false", () => {
		const hostHtml = renderToString(<WorkspaceStudioOverlayHost />);
		assert.strictEqual(hostHtml, "");

		const closedModalHtml = renderToString(
			<DocumentsStudioModal isOpen={false} onClose={() => {}} />,
		);
		assert.strictEqual(closedModalHtml, "");
	});

	it("3.2. routeResolver маршрутизирует #documents и #consents в единый каркас", () => {
		assert.equal(resolveClinicRoute("", "#documents").view, "documents");
		assert.equal(resolveClinicRoute("", "#consents").studio?.kind, "consents");
	});

	it("3.3. В боевом режиме (!isDemoShowcaseMode()) без переданного профиля клиники не подставляются фейковые реквизиты 7701234567", () => {
		disableDemoShowcaseMode();
		const html = renderToString(
			<DocumentsStudioModal
				isOpen={true}
				onClose={() => {}}
				initialTemplate="intake"
				patientContext={{ id: "pat-real-1", fullName: "Тестов Тест Тестович", birthDate: "1990-01-01" }}
			/>,
		);
		assert.ok(!html.includes("7701234567"), "В боевом режиме без реквизитов клиники не должно быть хардкода ИНН 7701234567");
		assert.ok(html.includes(String(new Date().getFullYear())), "Документ обязан использовать текущий год");
		assert.ok(html.includes('data-testid="missing-clinic-requisites-notice"'), "При пустых реквизитах клиники показывается честная подсказка");
		assert.ok(html.includes('data-testid="btn-open-clinic-settings-from-docs"'), "Показывается кнопка перехода к настройкам реквизитов клиники");
	});

	it("3.4. DocumentsPackageSelector вычисляет 3 налоговых года динамически (включая 2027+) от часового пояса клиники", async () => {
		const { DocumentsPackageSelector } = await import("../studio/DocumentsPackageSelector");
		const { getSupportedTaxYears } = await import("../ndflXml/fnsNdflXmlPresets");
		const vladivostokNy = new Date("2026-12-31T21:30:00.000Z");
		const years = getSupportedTaxYears("Asia/Vladivostok", vladivostokNy);
		assert.deepEqual(years, [2027, 2026, 2025, 2024]);

		const selectorHtml = renderToString(
			<DocumentsPackageSelector
				activePackage="tax_certificate"
				onSelectPackage={() => {}}
				activeConsentSubKind="therapy"
				onSelectConsentSubKind={() => {}}
				taxYear={2027}
				referenceNow={vladivostokNy}
				clinicTimezone="Asia/Vladivostok"
			/>,
		);
		assert.ok(selectorHtml.includes("2027 год"), "Селектор обязан отображать 2027 год с 1 января 2027");
		assert.ok(selectorHtml.includes("2026 год"));
		assert.ok(selectorHtml.includes("2025 год"));
		assert.ok(!selectorHtml.includes("2024 год"), "Окно из 3 лет в 2027 году не включает 2024");
	});

	it("3.5. FastClinicalPrintEngine форматирует Date birthDate в часовом поясе клиники без сдвига дня (UTC+3)", async () => {
		disableDemoShowcaseMode();
		const { FastClinicalPrintEngine } = await import("../FastClinicalPrintEngine");
		const midnightUtcDate = new Date("1990-05-15T22:00:00.000Z");
		const html = renderToString(
			<FastClinicalPrintEngine
				isOpen={true}
				onClose={() => {}}
				initialDocType="medical_card"
				patient={{
					id: "pat-tz-birth",
					fullName: "Орлов Дмитрий Иванович",
					birthDate: midnightUtcDate,
				}}
			/>,
		);
		assert.ok(html.includes("16.05.1990"), "22:00 UTC соответствует 16.05.1990 по Europe/Moscow, без сдвига назад на -1 день");
	});
});

describe("🏛️ DocumentsStudioModal: Mandate 8wy Production & Demo Isolation", () => {
	it("4.1. В боевом режиме (!isDemoShowcaseMode()) без переданного пациента: пустой пациент, 0 услуг, сумма 0 ₽, честный плейсхолдер", () => {
		disableDemoShowcaseMode();
		assert.equal(isDemoShowcaseMode(), false, "Режим должен быть боевым");

		const html = renderToString(
			<DocumentsStudioModal
				isOpen={true}
				onClose={() => {}}
			/>,
		);

		// Честный плейсхолдер в теле документа
		assert.ok(
			html.includes(NO_PATIENT_SELECTED_PLACEHOLDER),
			"В теле документа обязан отображаться честный плейсхолдер отсутствия пациента",
		);

		// Мандат 8bi: при 0 ₽ лишняя строка суммы не шумит в шапке A4
		assert.ok(
			!html.includes("7 800 ₽"),
			"В боевом режиме без услуг не должно быть выдуманных сумм",
		);

		// Полное отсутствие демо-мокапов (Мандат 8wy)
		assert.ok(!html.includes("Смирнов Алексей Петрович"), "Мокап пациента 'Смирнов Алексей Петрович' запрещен в проде");
		assert.ok(!html.includes("45 12 654321"), "Мокап паспорта запрещен в проде");
		assert.ok(!html.includes("ул. Тверская, д. 14"), "Мокап адреса запрещен в проде");
		assert.ok(!html.includes("Восстановление зуба 4.6"), "Мокап лечения 4.6 зуба запрещен в проде");
		assert.ok(!html.includes("Кариес дентина зуба 4.6"), "Мокап диагноза запрещен в проде");
		assert.ok(!html.includes("7 800 ₽"), "Демо-сумма 7 800 ₽ запрещена в проде");
	});

	it("4.2. В боевом режиме (!isDemoShowcaseMode()) с реальным пациентом: реквизиты пациента подставляются, фейковые услуги не примешиваются", () => {
		disableDemoShowcaseMode();
		assert.equal(isDemoShowcaseMode(), false, "Режим должен быть боевым");

		const realPatient = {
			id: "pat-prod-007",
			fullName: "Васильева Анна Сергеевна",
			birthDate: "05.11.1995",
			passport: "45 18 998877 выдан ТП № 1",
			address: "г. Москва, Ломоносовский пр-т, 23",
			phone: "+7 (925) 777-88-99",
		};

		// 1. Проверяем первичный пакет (intake)
		const intakeHtml = renderToString(
			<DocumentsStudioModal
				isOpen={true}
				onClose={() => {}}
				initialTemplate="intake"
				patientContext={realPatient}
			/>,
		);

		// Реквизиты реального пациента в пакете приёма
		assert.ok(intakeHtml.includes("Васильева Анна Сергеевна"), "Имя реального пациента должно отображаться");
		assert.ok(intakeHtml.includes("05.11.1995"), "Дата рождения реального пациента должна отображаться");

		// Плейсхолдер отсутствия пациента не должен выводиться
		assert.ok(!intakeHtml.includes(NO_PATIENT_SELECTED_PLACEHOLDER), "При выбранном пациенте плейсхолдер не выводится");

		// Фейковые демо-услуги и демо-пациент Смирнов отсутствуют
		assert.ok(!intakeHtml.includes("Смирнов Алексей Петрович"), "Мокап пациента Смирнова запрещен");
		assert.ok(!intakeHtml.includes("Восстановление зуба 4.6"), "Мокап услуги 4.6 зуба запрещен");
		assert.ok(!intakeHtml.includes("7 800 ₽"), "Без назначенных услуг демо-сумма 7 800 ₽ не выводится");

		// 2. Проверяем пакет с паспортными данными (tax_certificate)
		const taxHtml = renderToString(
			<DocumentsStudioModal
				isOpen={true}
				onClose={() => {}}
				initialTemplate="tax_certificate"
				patientContext={realPatient}
			/>,
		);
		assert.ok(taxHtml.includes("45 18 998877"), "Паспорт реального пациента должен отображаться в справке");

		// 3. Проверяем пакет с адресом (informed_consent)
		const consentHtml = renderToString(
			<DocumentsStudioModal
				isOpen={true}
				onClose={() => {}}
				initialTemplate="informed_consent"
				patientContext={realPatient}
			/>,
		);
		assert.ok(consentHtml.includes("Ломоносовский пр-т, 23"), "Адрес реального пациента должен отображаться в согласии");

		// 4. Проверяем выписку из карты приёма (card_extract)
		const cardHtml = renderToString(
			<DocumentsStudioModal
				isOpen={true}
				onClose={() => {}}
				initialTemplate="card_extract"
				patientContext={realPatient}
			/>,
		);
		assert.ok(!cardHtml.includes("Восстановление зуба 4.6"), "В выписке не должно быть фейкового лечения 4.6 зуба");
		assert.ok(!cardHtml.includes("K02.1 Кариес дентина"), "В выписке не должно быть фейкового диагноза кариеса 4.6");
	});

	it("4.3. В витринном демо-режиме (enableDemoShowcaseMode()): витринный Демо-пациент, 3 демо-услуги и сумма 7 800 ₽", () => {
		try {
			enableDemoShowcaseMode();
			assert.equal(isDemoShowcaseMode(), true, "Демо-режим должен быть активен");

			const html = renderToString(
				<DocumentsStudioModal
					isOpen={true}
					onClose={() => {}}
					initialTemplate="card_extract"
				/>,
			);

			// В демо-режиме отображается витринный пациент и услуги (без фантомного ФИО Смирнов)
			assert.ok(html.includes(DEMO_SAMPLE_PATIENT.fullName), "В демо-режиме должен быть витринный Демо-пациент");
			assert.equal(html.includes("Смирнов Алексей Петрович"), false, "Фантомный пациент Смирнов не должен возвращаться даже в демо-режиме");
			assert.ok(html.includes("Восстановление зуба 4.6"), "В демо-режиме должны быть витринные услуги");
			assert.ok(html.includes("7 800 ₽") && html.includes("Сумма"), "В демо-режиме сумма должна быть 7 800 ₽");
			assert.ok(html.includes("K02.1 Кариес дентина зуба 4.6"), "В демо-режиме должен быть витринный диагноз");
			assert.ok(!html.includes(NO_PATIENT_SELECTED_PLACEHOLDER), "В демо-режиме плейсхолдер отсутствия пациента не выводится");
		} finally {
			disableDemoShowcaseMode();
			assert.equal(isDemoShowcaseMode(), false, "Демо-режим обязан быть сброшен после теста");
		}
	});
});

import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { hasDisabledButtonAttr } from "./helpers/htmlButtonAssertions.js";
import { renderToStaticMarkup } from "react-dom/server";
import { CLINICAL_TOOTH_STATE_VALUES } from "@dental/shared";
import {
	AI_STATES_WITHOUT_FORMULA_STATE,
	AI_TO_TOOTH_STATE,
	planVisiographFindings,
} from "../components/imaging/visiographFindings";
import { DicomViewerModalHeader } from "../components/imaging/dicomViewerModal/DicomViewerModalHeader";
import { DicomViewerModalDropzone } from "../components/imaging/dicomViewerModal/DicomViewerModalDropzone";
import { DicomAiFindingsFooter } from "../components/imaging/aiFindings/DicomAiFindingsFooter";
import { getDirectRvgExportFileName } from "../components/radiology/DirectRvgCaptureModal";
import { IncomingCallPopup } from "../components/telephony/IncomingCallPopup";
import { useAppStore } from "../store/appStore";

/**
 * Страж записи находок снимка в карту пациента.
 *
 * ЧТО ЗДЕСЬ ОХРАНЯЕТСЯ И ПОЧЕМУ ИМЕННО ПРОГОНОМ. Разбор прицельного снимка идёт
 * через платный вызов внешней модели, поэтому глазами на экране этот код
 * проверяется один раз и дорого. При этом решается судьба содержимого КАРТЫ
 * ПАЦИЕНТА: какая находка становится диагнозом, а какую врач ставит руками.
 * Ошибка не видна ни в типах, ни на экране — формула просто окажется не той.
 *
 * ЧТО БЫЛО СЛОМАНО. Находки писались в store/patientStore через setToothStatus, а
 * этот стор читал ровно один файл во всём apps/web/src — несмонтированный
 * components/Odontogram.tsx. Живая формула берёт состояния с сервера. Экран
 * печатал врачу «Внесено в зубную формулу: N зубов из M», в карте не появлялось
 * ничего, и после перезагрузки находки исчезали вместе со стором.
 */

test("состояния, которые пишутся в карту, существуют в каталоге клинических состояний @dental/shared", () => {
	const sharedStates: readonly string[] = CLINICAL_TOOTH_STATE_VALUES;
	assert.ok(sharedStates.length >= 8);

	for (const state of Object.values(AI_TO_TOOTH_STATE)) {
		assert.ok(
			sharedStates.includes(state),
			`состояние «${state}» пишется в карту, но CLINICAL_TOOTH_STATE_VALUES его не знает`,
		);
	}
});

test("один статус ИИ не может одновременно писаться и не писаться", () => {
	const overlap = Object.keys(AI_TO_TOOTH_STATE).filter(
		(state) => state in AI_STATES_WITHOUT_FORMULA_STATE,
	);
	assert.deepEqual(
		overlap,
		[],
		`статус ${overlap.join(", ")} стоит в обоих списках. Врачу тогда одновременно записывают ` +
			"диагноз в карту и говорят «отметьте руками» — одно из двух утверждений ложно.",
	);
});

test("«требует лечения» и «зуб отсутствует» уходят в карту, каждое своей группой", () => {
	const plan = planVisiographFindings({
		"26": "treatment",
		"36": "treatment",
		"31": "missing",
	});

	assert.equal(
		plan.groups.length,
		2,
		"зубы с одинаковым состоянием обязаны идти одним запросом: маршрут формулы принимает одно " +
			"состояние на запрос, и запрос на каждый зуб дал бы отдельную запись в истории зуба",
	);
	const caries = plan.groups.find((group) => group.state === "Caries");
	const missing = plan.groups.find((group) => group.state === "Missing");
	assert.deepEqual(
		caries?.teeth.map((t) => t.toothNumber),
		[26, 36],
	);
	assert.deepEqual(
		missing?.teeth.map((t) => t.toothNumber),
		[31],
	);
	assert.deepEqual([...plan.unreadableCodes], []);
	assert.deepEqual([...plan.noFormulaStateCodes], []);
});

test("«наблюдение», «план» и «ранее вылечен» в карту не пишутся, но и не молчат", () => {
	const plan = planVisiographFindings({
		"27": "watch",
		"16": "planned",
		"45": "done",
	});

	assert.deepEqual(
		plan.groups,
		[],
		"эти три статуса не имеют соответствия в формуле. Запись любого из них — выдуманный факт о " +
			"пациенте: «требует наблюдения» это не диагноз, а «ранее вылечен» не говорит чем именно.",
	);
	assert.deepEqual(
		[...plan.noFormulaStateCodes].sort(),
		["16", "27", "45"],
		"находка обязана быть названа врачу отдельно от непонятых: здесь она ясна, и её надо отметить " +
			"руками, а не искать место на снимке заново",
	);
});

test("мусорный номер зуба и незнакомое слово не становятся кариесом", () => {
	const plan = planVisiographFindings({
		"99": "treatment",
		"0": "treatment",
		"12abc": "treatment",
		"": "treatment",
		"46": "погрызено",
		"47": "",
	});

	assert.deepEqual(
		plan.groups,
		[],
		"Раньше здесь стояло `AI_TO_ODONTOGRAM[state] ?? 'Caries'`, и опечатка модели, новое слово или " +
			"пустая строка становились диагнозом «кариес» в карте пациента — а по нему строится план " +
			"лечения и смета. Номер вне FDI заводил в формуле ключ, которого нет ни в одном ряду.",
	);
	// Сортировка, а не порядок ответа: числовые ключи объекта JS всегда идут
	// первыми и по возрастанию, а нечисловые — в порядке вставки. Проверять здесь
	// порядок значило бы закреплять правило движка, а не поведение разбора.
	assert.deepEqual([...plan.unreadableCodes].sort(), [
		"",
		"0",
		"12abc",
		"46",
		"47",
		"99",
	]);
});

test("пустой ответ модели не даёт ни записи, ни отказа", () => {
	for (const empty of [null, undefined, {}]) {
		const plan = planVisiographFindings(empty);
		assert.deepEqual(plan.groups, []);
		assert.deepEqual([...plan.unreadableCodes], []);
		assert.deepEqual([...plan.noFormulaStateCodes], []);
	}
});

test("Мандат 8e / 8x: DicomViewerModalHeader, Dropzone и Footer рендерят честную дропзону, кнопку нормы и ручное подтверждение ИИ", () => {
	const dropzoneHtml = renderToStaticMarkup(
		React.createElement(DicomViewerModalDropzone, {
			isDragOver: false,
			setIsDragOver: () => {},
			onDrop: () => {},
			onFileInputClick: () => {},
			onLoadDemoScan: () => {},
		}),
	);
	assert.ok(dropzoneHtml.includes('data-testid="dicom-viewer-dropzone"'));

	const headerHtml = renderToStaticMarkup(
		React.createElement(DicomViewerModalHeader, {
			title: "Снимок RVG",
			toothFdiCode: "16",
			viewMode: "2d",
			onSwitchViewMode: () => {},
			isNormaApplied: false,
			onInsertNormaToEmk: () => {},
			isProtocolsDropdownOpen: false,
			setIsProtocolsDropdownOpen: () => {},
			appliedProtocolId: null,
			onApplyProtocol: () => {},
			protocolsDropdownRef: { current: null },
			isAnalyzing: false,
			aiReport: null,
			onRunAiAnalysis: () => {},
			hasAiFindings: false,
			selectedFindingCodesCount: 0,
			onToggleFindingsDrawer: () => {},
			quickFilterState: {
				preset: "standard",
				brightness: 100,
				contrast: 100,
				sharpness: 0,
				invert: false,
				gamma: 1,
			} as unknown as Parameters<typeof DicomViewerModalHeader>[0]["quickFilterState"],
			onQuickFilterChange: () => {},
			onReset: () => {},
			onClose: () => {},
		}),
	);
	assert.ok(headerHtml.includes('data-testid="btn-dicom-norma-043"') || headerHtml.includes("btn-dicom-norma-emk"));
	assert.ok(headerHtml.includes("btn-dicom-run-ai"));

	const footerHtml = renderToStaticMarkup(
		React.createElement(DicomAiFindingsFooter, {
			isApplyingToChart: false,
			onApplyFindingsToChart: () => {},
		}),
	);
	assert.ok(footerHtml.includes('data-testid="btn-dicom-apply-findings"'));
	assert.equal(hasDisabledButtonAttr(footerHtml), false);
});

test("Мандат 8e: DirectRvgCaptureModal экспортирует .dcm, а IncomingCallPopup не прерывает приём врача", () => {
	const dicomExport = getDirectRvgExportFileName(["16", "26"], "МК-42", true, "data:image/jpeg;base64,123");
	assert.equal(dicomExport.isDicom, true);
	assert.equal(dicomExport.filename, "RVG_Tooth_16_26_МК-42.dcm");
	assert.equal(dicomExport.mimeType, "application/dicom");

	const jpegExport = getDirectRvgExportFileName(["16", "26"], "МК-42", false, "data:image/jpeg;base64,123");
	assert.equal(jpegExport.isDicom, false);
	assert.equal(jpegExport.filename, "RVG_Tooth_16_26_МК-42.jpg");
	assert.equal(jpegExport.mimeType, "image/jpeg");
	assert.equal(jpegExport.filename.endsWith(".dcm"), false);

	const pngExport = getDirectRvgExportFileName(["16", "26"], "МК-42", false, "data:image/png;base64,123");
	assert.equal(pngExport.isDicom, false);
	assert.equal(pngExport.filename, "RVG_Tooth_16_26_МК-42.png");
	assert.equal(pngExport.mimeType, "image/png");

	const prevRole = useAppStore.getState().selectedWorkspaceRole;
	useAppStore.setState({ selectedWorkspaceRole: "doctor" });
	try {
		const popupHtml = renderToStaticMarkup(React.createElement(IncomingCallPopup));
		assert.equal(popupHtml, "", "IncomingCallPopup должен возвращать null в стерильной зоне врача");
	} finally {
		useAppStore.setState({ selectedWorkspaceRole: prevRole });
	}
});


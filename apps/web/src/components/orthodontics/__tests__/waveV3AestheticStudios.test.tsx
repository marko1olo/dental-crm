import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import { normalizePerioDentition } from "../../perio/perioCatalogData";
import { PerioVoiceDictationBar } from "../../perio/PerioVoiceDictationBar";
import { PerioHealingProgressChart } from "../../perio/PerioHealingProgressChart";
import { Dsd2StudioModal } from "../../dsd/Dsd2StudioModal";
import { GnathoTmjStudioModal } from "../../gnathology/GnathoTmjStudioModal";
import { CephCollageStudioPanel } from "../CephCollageStudioPanel";
import { OrthoRemoteInboxView } from "../OrthoRemoteInboxView";
import { OrthoPhotoTimelapseStudio } from "../OrthoPhotoTimelapseStudio";
import { AlignerHomeCaptureWizard } from "../AlignerHomeCaptureWizard";
import { OrthodonticsStudioModal } from "../OrthodonticsStudioModal";
import { resolveClinicRoute } from "../../../router/routeResolver";

const DEV_JARGON_BAN = [
	"Tier 0",
	"0 токенов",
	"Confidence-Gated",
	"UUID",
	"1 клик",
	"043/у",
	"804н",
	"54-ФЗ",
	"ReAct",
	"BiDi",
];

describe("Wave V3-A1..A4 UI Components: Perio Voice, DSD 2.0, Ceph MINE-10, Ortho Inbox/Timelapse/PWA, Gnathology 8n", () => {
	it("1. PerioVoiceDictationBar + PerioHealingProgressChart render with implant sulcus indicator and zero dev jargon", () => {
		const teeth = normalizePerioDentition(null).map((t) =>
			t.toothNumber === 16 ? { ...t, isImplant: true } : t,
		);
		const voiceHtml = renderToString(
			<PerioVoiceDictationBar teeth={teeth} onChangeTeeth={() => undefined} />,
		);
		assert.ok(voiceHtml.includes("Диктовать"));
		assert.ok(voiceHtml.includes("Зуб 18"));

		const healHtml = renderToString(<PerioHealingProgressChart patientId="demo-patient" />);
		assert.ok(healHtml.includes("График заживления дёсен До и После"));
		assert.ok(healHtml.includes("Контроль через 3 мес."));

		for (const banned of DEV_JARGON_BAN) {
			assert.equal(voiceHtml.includes(banned), false, `Forbidden jargon found: ${banned}`);
			assert.equal(healHtml.includes(banned), false, `Forbidden jargon found: ${banned}`);
		}
	});

	it("2. Dsd2StudioModal uses Image-Space aspect-locked overlay and zero dev jargon", () => {
		const html = renderToString(
			<Dsd2StudioModal
				isOpen={true}
				onClose={() => undefined}
				patientId="demo-patient"
				patientName="Иванова Мария"
			/>,
		);
		assert.ok(html.includes("Дизайн улыбки"));
		assert.ok(html.includes("BL2"));
		assert.ok(html.includes("aspect-ratio:1.6"));
		assert.ok(html.includes('preserveAspectRatio="xMidYMid meet"'));
		assert.equal(html.includes("#f5d0c5"), false, "Cartoon pink SVG placeholder must be removed");
		assert.ok(html.includes("Сохранить дизайн улыбки"));
		for (const banned of DEV_JARGON_BAN) {
			assert.equal(html.includes(banned), false, `Forbidden jargon in DSD2: ${banned}`);
		}
	});

	it("3. GnathoTmjStudioModal obeys Mandate 8n (0px in solo_doctor/therapist, 2x2 studio in specialist clinic)", () => {
		const soloHtml = renderToString(
			<GnathoTmjStudioModal
				isOpen={true}
				onClose={() => undefined}
				patientId="demo-patient"
				clinicMode="solo_doctor"
				staffRole="head_doctor"
			/>,
		);
		assert.equal(soloHtml, "", "solo_doctor must render strictly 0px");

		const therapistHtml = renderToString(
			<GnathoTmjStudioModal
				isOpen={true}
				onClose={() => undefined}
				patientId="demo-patient"
				clinicMode="small_clinic"
				staffRole="therapist"
				gnathologyEnabled={true}
			/>,
		);
		assert.equal(therapistHtml, "", "non-gnathology therapist must render strictly 0px");

		const specialistHtml = renderToString(
			<GnathoTmjStudioModal
				isOpen={true}
				onClose={() => undefined}
				patientId="demo-patient"
				clinicMode="small_clinic"
				staffRole="head_doctor"
			/>,
		);
		assert.ok(specialistHtml.includes("Гнатология и сустав ВНЧС"));
		assert.ok(specialistHtml.includes("Мичиганская стабилизирующая шина"));
		assert.ok(specialistHtml.includes("Сохранить карту ВНЧС"));
	});

	it("4. Orthodontics Cockpit 2.0 tabs, Ceph MINE-10 panel, Remote Inbox, Timelapse 152.1, PWA wizard & routeResolver", () => {
		const orthoHtml = renderToString(
			<OrthodonticsStudioModal
				isOpen={true}
				onClose={() => undefined}
				patientId="demo-patient"
			/>,
		);
		assert.ok(orthoHtml.includes("Фотоконтроль"));
		assert.ok(orthoHtml.includes("Динамика"));
		assert.equal(orthoHtml.includes("Таймлапс"), false);
		assert.equal(orthoHtml.includes("ceph_modal"), false, "Nested Depth=2 Ceph modal must not render");

		const cephHtml = renderToString(
			<CephCollageStudioPanel patientId="demo-patient" snaDeg={82} snbDeg={79} anbDeg={3} />,
		);
		assert.ok(cephHtml.includes("наложение по линии S-N"));

		const inboxHtml = renderToString(<OrthoRemoteInboxView patientId="demo-patient" />);
		assert.ok(inboxHtml.includes("Домашние фотоотчёты пациентов"));

		const timelapseHtml = renderToString(<OrthoPhotoTimelapseStudio patientId="demo-patient" />);
		assert.ok(timelapseHtml.includes("Динамика лечения по фото"));
		assert.ok(timelapseHtml.includes("ortho-timelapse-preview"));
		assert.ok(timelapseHtml.includes("Месяц 3"));

		const cephTabHtml = renderToString(
			<OrthodonticsStudioModal
				isOpen={true}
				onClose={() => undefined}
				patientId="demo-patient"
				initialTab="photo_trg"
			/>,
		);
		assert.ok(cephTabHtml.includes("ceph-darkroom-stage"), "Photo & TRG tab must render Darkroom TRG canvas by default");

		const pwaHtml = renderToString(<AlignerHomeCaptureWizard alignerStep={3} />);
		assert.ok(pwaHtml.includes("Домашний фотоконтроль (шаг 3)"));

		assert.equal(resolveClinicRoute("", "#dsd")?.studio?.kind, "dsd");
		assert.equal(resolveClinicRoute("", "#gnathology")?.studio?.kind, "gnathology");
		const inboxRoute = resolveClinicRoute("", "#ortho-inbox")?.studio;
		assert.equal(inboxRoute?.kind, "orthodontics");
		if (inboxRoute?.kind === "orthodontics") {
			assert.equal(inboxRoute.initialTab, "remote_inbox");
		}
	});
});

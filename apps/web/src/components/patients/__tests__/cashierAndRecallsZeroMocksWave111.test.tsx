import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { CashShiftClosingModal } from "../../shift/CashShiftClosingModal";
import { PatientRecallsHubModal } from "../../recalls/PatientRecallsHubModal";
import { DocumentsStudioModal } from "../../documents/DocumentsStudioModal";
import { calculateCashShiftBalances } from "../../finance/cashShift/reconciliationEngine";

test("Wave 111 — CashShiftClosingModal renders canonical SSOT shift closing modal", () => {
	const markup = renderToStaticMarkup(
		<CashShiftClosingModal isOpen={true} onClose={() => {}} shiftNumber={101} cashierFullName="Кассир" />,
	);
	assert.ok(markup.includes('data-testid="cash-shift-closing-modal"'));
	assert.ok(markup.includes("Закрытие смены и Z-отчёт"));
});

test("Wave 111 — PatientRecallsHubModal renders honest empty state without DEFAULT_REGISTRY mocks", () => {
	const markup = renderToStaticMarkup(
		<PatientRecallsHubModal isOpen={true} onClose={() => {}} initialCandidates={[]} />,
	);
	assert.ok(markup.includes("recall-empty-state"));
	assert.ok(!markup.includes("Смирнов Алексей Викторович"));
	assert.ok(!markup.includes("Волкова Мария Сергеевна"));
});

test("Wave 111 — Runtime verification: Zero synthetic mock patients in DocumentsStudioModal & cashShift reconciliation", () => {
	const docsMarkup = renderToStaticMarkup(
		<DocumentsStudioModal isOpen={true} onClose={() => {}} />,
	);
	assert.equal(docsMarkup.includes("Иванова Анна Сергеевна"), false);
	assert.equal(docsMarkup.includes("Барабаш Сергей Владимирович"), false);
	assert.equal(docsMarkup.includes("4510 № 123456"), false);

	const shiftCalc = calculateCashShiftBalances({
		shiftNumber: 1,
		openedAtIso: "2026-04-01T08:00:00Z",
		cashierFullName: "Кассир",
		operations: [],
	});
	const shiftJson = JSON.stringify(shiftCalc);
	assert.equal(shiftJson.includes("Смирнов А. В."), false);
	assert.equal(shiftJson.includes("Кузнецова Е. И."), false);
});

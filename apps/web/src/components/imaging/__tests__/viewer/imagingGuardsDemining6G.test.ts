import "../../../../../testCssStub.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { fetchStudyMeasurementsAndSession } from "../../persistence/imagingMeasurementsApi";
import { mapRawApiOrderToWorkflowOrder } from "../../../lab/dentalLabApiMapper";
import {
	parseOrderTeeth,
	resolveOrderDueDate,
	resolveOrderLab,
	resolveOrderMaterialId,
	resolveOrderNotes,
	resolveOrderShade,
} from "../../../lab/orderHelpers/dentalLabOrderMappers";
import { uploadScanFile } from "../../../lab/attachScanModules/labScanUploadApi";

test("fetchStudyMeasurementsAndSession validates payload records and handles !ok responses", async () => {
	const originalFetch = globalThis.fetch;
	try {
		globalThis.fetch = async (input) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			if (url.endsWith("/measurements")) {
				return new Response(
					JSON.stringify([
						"corrupt-entry",
						{
							id: "m-1",
							toothCode: "16",
							coordinates: { start: { x: 10, y: 20 }, end: { x: 30, y: 40 } },
							measurements: { lengthMm: "12.5" },
						},
					]),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			return new Response(
				JSON.stringify({ session: { state: { zoom: 1.5 } } }),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		};

		const okResult = await fetchStudyMeasurementsAndSession("study-1", {});
		assert.equal(okResult.measurements.length, 1);
		assert.equal(okResult.measurements[0]?.lengthMm, 12.5);
		assert.equal(okResult.measurements[0]?.startX, 10);
		assert.equal(okResult.measurements[0]?.label, "Зуб 16");
		assert.deepEqual(okResult.sessionState, { zoom: 1.5 });

		globalThis.fetch = async () => new Response(JSON.stringify({ message: "Server failure" }), {
			status: 500,
			headers: { "Content-Type": "application/json" },
		});
		await assert.rejects(
			() => fetchStudyMeasurementsAndSession("study-1", {}),
			(err: unknown) => err instanceof Error && err.message.includes("Server failure"),
		);
	} finally {
		globalThis.fetch = originalFetch;
	}
});

test("uploadScanFile rejects missing uploadUrl and surfaces envelope error message", async () => {
	const originalFetch = globalThis.fetch;
	try {
		globalThis.fetch = async () =>
			new Response(
				JSON.stringify({ data: { message: "Квота хранилища исчерпана" } }),
				{ status: 400, headers: { "Content-Type": "application/json" } },
			);

		const dummyFile = new File(["solid"], "scan.stl", { type: "model/stl" });
		await assert.rejects(
			() => uploadScanFile("ord-1", dummyFile, "stl"),
			(err: unknown) => err instanceof Error && err.message === "Квота хранилища исчерпана",
		);

		globalThis.fetch = async () =>
			new Response(
				JSON.stringify({ data: {} }),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);

		await assert.rejects(
			() => uploadScanFile("ord-1", dummyFile, "stl"),
			(err: unknown) => err instanceof Error && err.message.includes("URL"),
		);
	} finally {
		globalThis.fetch = originalFetch;
	}
});

test("dentalLabApiMapper and dentalLabOrderMappers safely handle mixed order shapes and history", () => {
	const mapped = mapRawApiOrderToWorkflowOrder(
		{
			id: "ord-99",
			patientId: "pat-1",
			toothFdi: "16, 26",
			stageHistory: [
				{ stage: "sent", timestamp: "2026-01-01T10:00:00Z", note: "Ок" },
				{ stage: "unknown_stage", timestamp: "invalid-is-ok" },
			],
		},
		0,
	);
	assert.equal(mapped.id, "ord-99");
	assert.equal(mapped.stageHistory.length, 2);

	const orderInput = {
		patientId: "pat-1",
		toothFdi: "11, 12",
		material: "Диоксид циркония",
		colorVita: "A2",
		labName: "ДентеЛаб",
		dueDate: "2026-05-10T12:00:00Z",
		clinicalNotes: "Проверить прикус",
	};
	assert.deepEqual(parseOrderTeeth(orderInput), [11, 12]);
	assert.equal(resolveOrderMaterialId(orderInput), "zirconia_multilayer");
	assert.equal(resolveOrderShade(orderInput), "A2");
	assert.equal(resolveOrderLab(orderInput), "ДентеЛаб");
	assert.equal(resolveOrderDueDate(orderInput), "2026-05-10");
	assert.equal(resolveOrderNotes(orderInput), "Проверить прикус");
	assert.equal(resolveOrderNotes({ patientId: "pat-1", clinicalNotes: "" }), "");
	assert.equal(resolveOrderNotes({ patientId: "pat-1" }), null);
});

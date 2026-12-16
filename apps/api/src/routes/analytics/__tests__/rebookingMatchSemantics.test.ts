import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	applyRebookingPeriodBounds,
	matchRebookingCandidates,
	type RebookingCandidateInput,
	type RebookingVisitInput,
} from "../utils.js";

/**
 * Старый алгоритм — дословная копия прежнего инлайн-скана
 * rebookingRoutes.ts (до [F7]): полный фильтр пула на каждом визите.
 * Эталон для проверки семантики 1:1 нового matchRebookingCandidates.
 */
function legacyInlineScan(
	completedVisits: readonly RebookingVisitInput[],
	appointmentsPool: readonly RebookingCandidateInput[],
): Array<{ visitId: string; candidateId: string }> {
	const computedPairs: Array<{ visitId: string; candidateId: string }> = [];
	const processedApptIds = new Set<string>();

	for (const visit of completedVisits) {
		const completedAt =
			visit.signedAt ?? visit.updatedAt ?? visit.appointmentEndsAt ?? visit.createdAt;

		const patientAppts = appointmentsPool.filter(
			(a) =>
				a.patientId === visit.patientId &&
				a.id !== visit.appointmentId &&
				!processedApptIds.has(a.id),
		);

		let candidateAppt: RebookingCandidateInput | null = null;
		let minDeltaMs = Number.POSITIVE_INFINITY;

		for (const appt of patientAppts) {
			const apptCreatedAt = appt.createdAt ?? appt.startsAt;
			const deltaMs = apptCreatedAt.getTime() - completedAt.getTime();

			if (deltaMs >= -1800000 && deltaMs < minDeltaMs) {
				minDeltaMs = deltaMs;
				candidateAppt = appt;
			}
		}

		if (candidateAppt) {
			processedApptIds.add(candidateAppt.id);
			computedPairs.push({ visitId: visit.visitId, candidateId: candidateAppt.id });
		}
	}

	return computedPairs;
}

function visit(
	visitId: string,
	patientId: string,
	overrides: Partial<RebookingVisitInput> = {},
): RebookingVisitInput {
	return {
		visitId,
		patientId,
		appointmentId: null,
		signedAt: new Date("2026-12-01T10:00:00Z"),
		updatedAt: new Date("2026-12-01T10:00:00Z"),
		appointmentEndsAt: null,
		createdAt: new Date("2026-12-01T09:00:00Z"),
		...overrides,
	};
}

function appt(
	id: string,
	patientId: string,
	createdAt: Date,
	startsAt = createdAt,
): RebookingCandidateInput {
	return { id, patientId, createdAt, startsAt };
}

describe("matchRebookingCandidates — семантика 1:1 со старым инлайн-сканом (F7)", () => {
	it("1. Ближайший последующий приём побеждает (известный ответ: b2, delta 10 мин)", () => {
		const visits = [visit("v1", "p1")];
		const pool = [
			appt("b-far", "p1", new Date("2026-12-01T12:00:00Z")),
			appt("b-near", "p1", new Date("2026-12-01T10:10:00Z")),
			appt("b-mid", "p1", new Date("2026-12-01T11:00:00Z")),
		];

		const matches = matchRebookingCandidates(visits, pool);
		const [m] = matches;
		assert.ok(m, "expected exactly one match");
		assert.equal(matches.length, 1);
		assert.equal(m.candidate.id, "b-near");
		assert.equal(m.deltaMs, 10 * 60 * 1000);
	});

	it("2. Кандидат внутри 30-минутного окна ДО завершения визита допускается (запись у кресла)", () => {
		const visits = [visit("v1", "p1", { signedAt: new Date("2026-12-01T10:00:00Z") })];
		const during = appt("b-during", "p1", new Date("2026-12-01T09:40:00Z"));
		const matches = matchRebookingCandidates(visits, [during]);
		const [m] = matches;
		assert.ok(m, "expected the chairside candidate to match");
		assert.equal(matches.length, 1);
		assert.equal(m.candidate.id, "b-during");
		assert.equal(m.deltaMs, -20 * 60 * 1000);
	});

	it("3. Кандидат старше 30 минут до завершения — вне окна, пары нет", () => {
		const visits = [visit("v1", "p1")];
		const tooEarly = appt("b-old", "p1", new Date("2026-12-01T09:29:00Z"));

		const matches = matchRebookingCandidates(visits, [tooEarly]);
		assert.equal(matches.length, 0);
	});

	it("4. Второй визит не может занять уже обработанный кандидат (processedApptIds)", () => {
		const visits = [
			visit("v1", "p1"),
			visit("v2", "p1", { signedAt: new Date("2026-12-02T10:00:00Z") }),
		];
		const shared = appt("b-shared", "p1", new Date("2026-12-01T10:05:00Z"));
		const later = appt("b-later", "p1", new Date("2026-12-02T15:00:00Z"));

		const matches = matchRebookingCandidates(visits, [shared, later]);
		const [m0, m1] = matches;
		assert.ok(m0 && m1, "expected two matches");
		assert.equal(matches.length, 2);
		assert.equal(m0.candidate.id, "b-shared");
		assert.equal(m1.candidate.id, "b-later", "v2 must not steal v1's candidate");
	});

	it("5. Приём-источник визита исключается из кандидатов", () => {
		const own = appt("b-own", "p1", new Date("2026-12-01T10:05:00Z"));
		const other = appt("b-other", "p1", new Date("2026-12-01T14:00:00Z"));
		const visits = [visit("v1", "p1", { appointmentId: "b-own" })];

		const matches = matchRebookingCandidates(visits, [own, other]);
		const [m] = matches;
		assert.ok(m, "expected the non-source appointment to match");
		assert.equal(matches.length, 1);
		assert.equal(m.candidate.id, "b-other");
	});

	it("6. Кандидаты других пациентов не видны (бакетизация по пациенту)", () => {
		const visits = [visit("v1", "p1")];
		const foreign = appt("b-foreign", "p2", new Date("2026-12-01T10:01:00Z"));

		const matches = matchRebookingCandidates(visits, [foreign]);
		assert.equal(matches.length, 0);
	});

	it("7. Порядок визитов решает при конкуренции за одного кандидата", () => {
		const nearForV1 = appt("b-x", "p1", new Date("2026-12-01T10:30:00Z"));
		const visits = [
			visit("v1", "p1", { signedAt: new Date("2026-12-01T10:00:00Z") }),
			visit("v2", "p1", { signedAt: new Date("2026-12-01T10:20:00Z") }),
		];

		const matches = matchRebookingCandidates(visits, [nearForV1]);
		const [m] = matches;
		assert.ok(m, "expected v1 to win the contested candidate");
		assert.equal(matches.length, 1);
		assert.equal(m.visit.visitId, "v1");
	});

	it("8. completedAt fallback: signedAt ?? updatedAt ?? appointmentEndsAt ?? createdAt", () => {
		const signed = new Date("2026-12-01T10:00:00Z");
		const updated = new Date("2026-12-01T11:00:00Z");
		const ends = new Date("2026-12-01T12:00:00Z");
		const created = new Date("2026-12-01T13:00:00Z");

		const full = visit("v1", "p1", {
			signedAt: signed,
			updatedAt: updated,
			appointmentEndsAt: ends,
			createdAt: created,
		});
		const noSigned = visit("v2", "p1", {
			signedAt: null,
			updatedAt: updated,
			appointmentEndsAt: ends,
			createdAt: created,
		});
		const onlyCreated = visit("v3", "p1", {
			signedAt: null,
			updatedAt: null,
			appointmentEndsAt: null,
			createdAt: created,
		});

		const candidate = appt("b-c", "p1", new Date("2026-12-01T10:05:00Z"));
		const matches = matchRebookingCandidates([full, noSigned, onlyCreated], [candidate]);
		const [m] = matches;
		assert.ok(m, "signedAt visit must win the fallback chain");
		assert.equal(matches.length, 1);
		assert.equal(m.visit.visitId, "v1", "signedAt wins when present");
		assert.equal(m.deltaMs, 5 * 60 * 1000);
	});

	it("9. Рандомизированный паритет: новый матчер == старый инлайн-скан на 300 сценариях", () => {
		let seed = 0x2f6e2b1;
		const rand = () => {
			// детерминированный LCG — без зависимости от Math.random
			seed = (seed * 1664525 + 1013904223) >>> 0;
			return seed / 0x100000000;
		};

		for (let scenario = 0; scenario < 300; scenario++) {
			const patientCount = 1 + Math.floor(rand() * 4);
			const visitCount = 1 + Math.floor(rand() * 8);
			const apptCount = 1 + Math.floor(rand() * 12);

			const visits: RebookingVisitInput[] = Array.from({ length: visitCount }, (_, i) => {
				const base = new Date(Date.UTC(2026, 0, 1 + i, 9, 0, 0));
				return {
					visitId: `v${scenario}_${i}`,
					patientId: `p${Math.floor(rand() * patientCount)}`,
					appointmentId: rand() < 0.3 ? `a${scenario}_${i}` : null,
					signedAt: base,
					updatedAt: rand() < 0.5 ? base : new Date(base.getTime() + 3600_000),
					appointmentEndsAt: null,
					createdAt: new Date(base.getTime() - 3600_000),
				};
			});

			const firstVisitSignedAt = visits[0]?.signedAt ?? null;
			const pool: RebookingCandidateInput[] = Array.from({ length: apptCount }, (_, i) => {
				// разброс от -2 часов до +3 суток относительно первого визита
				const offsetMs = Math.floor((rand() * 3 * 24 * 60 - 2 * 60) * 60 * 1000);
				const created = new Date((firstVisitSignedAt ?? new Date(0)).getTime() + offsetMs);
				return {
					id: `a${scenario}_${i}`,
					patientId: `p${Math.floor(rand() * patientCount)}`,
					createdAt: created,
					startsAt: new Date(created.getTime() + 30 * 60 * 1000),
				};
			});

			const expected = legacyInlineScan(visits, pool);
			const actual = matchRebookingCandidates(visits, pool).map((m) => ({
				visitId: m.visit.visitId,
				candidateId: m.candidate.id,
			}));

			assert.deepEqual(
				actual,
				expected,
				`parity broken on scenario ${scenario}`,
			);
		}
	});
});

describe("applyRebookingPeriodBounds — обязательный период (F7)", () => {
	const endDate = new Date("2026-12-16T12:00:00Z");
	const YEAR_MS = 365 * 24 * 60 * 60 * 1000;

	it("1. Без startDate дефолт — 12 месяцев до endDate", () => {
		const { startDate } = applyRebookingPeriodBounds(undefined, endDate);
		assert.equal(startDate.getTime(), endDate.getTime() - YEAR_MS);
		assert.equal(applyRebookingPeriodBounds(undefined, endDate).endDate, endDate);
	});

	it("2. Явный startDate сохраняется, если внутри потолка", () => {
		const explicit = new Date("2026-11-01T00:00:00Z");
		const res = applyRebookingPeriodBounds(explicit, endDate);
		assert.equal(res.startDate, explicit);
		assert.equal(res.endDate, endDate);
	});

	it("3. startDate глубже 3 лет подрезается к потолку 3 года", () => {
		const ancient = new Date(endDate.getTime() - 5 * YEAR_MS);
		const { startDate } = applyRebookingPeriodBounds(ancient, endDate);
		assert.equal(startDate.getTime(), endDate.getTime() - 3 * YEAR_MS);
	});

	it("4. Граница ровно 3 года не сдвигается", () => {
		const edge = new Date(endDate.getTime() - 3 * YEAR_MS);
		const { startDate } = applyRebookingPeriodBounds(edge, endDate);
		assert.equal(startDate.getTime(), edge.getTime());
	});
});

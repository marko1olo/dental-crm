/**
 * Repro for R10 R-1: cash refund debits a cashless box.
 * Run: DATABASE_URL=... npx tsx /home/user/work/repro_r1.ts
 */
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { pool } from "./src/db/client.js";
import {
	cashBoxes,
	organizations,
	patients,
	payments,
} from "./src/db/schema.js";
import { withTenantWriteCtx } from "./src/db/rls.js";
import { executeCashRefundTransaction } from "./src/routes/cashbox/refundModules/refundExecutionEngine.js";

const orgId = randomUUID();
const boxId = randomUUID();
const patientId = randomUUID();
const paymentId = randomUUID();

await pool.query(`DELETE FROM organizations WHERE id = $1`, [orgId]);
try {
	await withTenantWriteCtx(orgId, async (tx) => {
		await tx.insert(organizations).values({ id: orgId, name: "R1 repro" });
		await tx.insert(patients).values({
			id: patientId,
			organizationId: orgId,
			fullName: "Репро Безнал",
		});
		// Cashless box with ZERO balance.
		await tx.insert(cashBoxes).values({
			id: boxId,
			organizationId: orgId,
			name: "Эквайринг",
			type: "cashless",
			isMain: false,
			isCashless: true,
			balanceKopecks: 0n,
		});
		await tx.insert(payments).values({
			id: paymentId,
			organizationId: orgId,
			patientId,
			amountKopecks: 500000n,
			method: "card",
			status: "paid",
			paidAt: new Date(),
			clientMutationId: randomUUID(),
		});
	});

	const result = await executeCashRefundTransaction(orgId, {
		cashBoxId: boxId,
		refundKop: 300000,
		amountRub: 3000,
		method: "cash",
		paymentId,
		patientId,
		effectiveMutationId: randomUUID(),
	});

	console.log("RESULT KIND:", result.kind);
	if (result.kind === "ok") {
		console.log("cashBox balance after:", result.cashBox.balanceKopecks);
	} else {
		console.log("failure payload:", JSON.stringify(result, (_, v) => (typeof v === "bigint" ? v.toString() : v)));
	}

	const [boxAfter] = await withTenantWriteCtx(orgId, async (tx) =>
		tx.select().from(cashBoxes).where(eq(cashBoxes.id, boxId)),
	);
	console.log("cashless box balance in DB:", boxAfter?.balanceKopecks);
} finally {
	await pool.query(`DELETE FROM organizations WHERE id = $1`, [orgId]);
	await pool.end();
}

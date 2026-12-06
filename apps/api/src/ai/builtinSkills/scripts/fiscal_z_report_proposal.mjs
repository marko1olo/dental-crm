export default async function run(args, dente) {
  const proposal = await dente.proposeMutation({
    actionType: "fiscal_close_shift",
    summaryRu: "Подготовить закрытие кассовой смены (Z-отчёт) с подтверждением администратора",
    payload: { cashBoxId: args.cashBoxId ?? null },
  });
  return { ok: true, pendingConfirmation: proposal };
}
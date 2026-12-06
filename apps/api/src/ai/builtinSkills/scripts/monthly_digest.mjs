export default async function run(_args, dente) {
  const summary = await dente.querySummary("revenue_digest");
  return { ok: true, summary };
}
export default async function run(_args, dente) {
  const summary = await dente.querySummary("backup_health");
  return { ok: true, summary };
}
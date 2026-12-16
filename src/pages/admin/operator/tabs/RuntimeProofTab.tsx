import { ShieldCheck, ArrowUpRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { DataTable } from '../../../../components/operations/OperationsTable';

type Row = Record<string, unknown>;
const status = (value: unknown) => typeof value === 'string' && value.trim() ? value.trim().toUpperCase() : 'UNKNOWN';
const evidence = (value: unknown): string => {
  if (value === null || value === undefined || value === '') return 'UNKNOWN';
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
};

export function runtimeEvidenceRows(runtimeProof?: Row | null): Row[] {
  if (!runtimeProof) return [{ category: 'Runtime configuration report', status: 'UNKNOWN', summary: 'No runtime report is available.' }];
  const rows: Row[] = [{ category: 'Runtime configuration report', status: status(runtimeProof.status), summary: `Generated at: ${evidence(runtimeProof.generated_at)}` }];
  const proof = runtimeProof.proof;
  if (proof && typeof proof === 'object' && !Array.isArray(proof)) {
    for (const [key, value] of Object.entries(proof)) rows.push({
      category: key.replaceAll('_', ' '), status: value === null || value === undefined ? 'UNKNOWN' : 'OBSERVED', summary: evidence(value),
    });
  }
  return rows;
}

export function RuntimeProofTab({ runtimeProof, schedulerTruth = [], sourceError }: {
  runtimeProof?: Row | null;
  schedulerTruth?: Row[];
  sourceError?: string | null;
}) {
  const availableProof = sourceError ? null : runtimeProof;
  const blockers = Array.isArray(availableProof?.blockers) ? availableProof.blockers.filter(value => typeof value === 'string' && value.trim()) : [];
  const columns = [
    { header: 'Observation', accessor: (row: Row) => <span className="font-bold text-zinc-100">{String(row.category)}</span> },
    { header: 'Reported status', accessor: (row: Row) => {
      const reported = status(row.status);
      const color = reported === 'PASS' ? 'text-emerald-300 border-emerald-500/30' : reported === 'FAIL' ? 'text-red-300 border-red-500/30' : reported === 'WARNING' ? 'text-amber-300 border-amber-500/30' : 'text-zinc-300 border-zinc-700';
      return <span className={`rounded-full border px-2.5 py-0.5 text-[10px] font-bold ${color}`}>{reported}</span>;
    } },
    { header: 'Recorded evidence', accessor: (row: Row) => <span className="break-words text-xs text-zinc-300">{evidence(row.summary)}</span> },
  ];
  const schedules = schedulerTruth.map(row => ({
    category: `Schedule: ${evidence(row.job_name)}`, status: status(row.status),
    summary: `${evidence(row.provider)} · ${evidence(row.environment)} · Last run: ${evidence(row.last_run_at)}${row.latest_blocker ? ` · ${evidence(row.latest_blocker)}` : ''}`,
  }));

  return <div className="space-y-6">
    <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-zinc-800 bg-zinc-900/80 p-5">
      <div>
        <h2 className="flex items-center gap-2 text-base font-bold text-zinc-100"><ShieldCheck className="text-blue-400" size={18} /> Runtime evidence</h2>
        <p className="mt-1 max-w-2xl text-xs leading-5 text-zinc-400">Recorded configuration and scheduler observations. Provider connectivity, protection and lifecycle verification require evidence from the selected account.</p>
      </div>
      <Link to="/admin/providers" className="flex items-center gap-2 rounded-xl bg-blue-600 px-5 py-2.5 text-xs font-bold text-white hover:bg-blue-500">Choose account for provider proof <ArrowUpRight size={15}/></Link>
    </div>
    {sourceError && <p role="alert" className="text-sm text-amber-200">Runtime evidence is unavailable: {sourceError}</p>}
    <DataTable columns={columns} data={runtimeEvidenceRows(availableProof)}/>
    {blockers.length > 0 && <div className="rounded-xl border border-amber-900/50 p-4 text-sm text-amber-200"><h3 className="font-semibold">Reported blockers</h3><ul className="mt-2 list-inside list-disc">{blockers.map((blocker, index) => <li key={index}>{String(blocker)}</li>)}</ul></div>}
    <details className="rounded-xl border border-zinc-800 p-4">
      <summary className="cursor-pointer text-sm text-zinc-300">Scheduler observations ({schedules.length})</summary>
      <div className="mt-3"><DataTable columns={columns} data={schedules.length ? schedules : [{ category: 'Scheduler observations', status: 'UNKNOWN', summary: 'No scheduler observations are available.' }]}/></div>
    </details>
  </div>;
}

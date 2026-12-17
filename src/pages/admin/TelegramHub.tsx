import { useSearchParams, Link } from 'react-router-dom';
import { AdminLayout } from '../../components/layout/AdminLayout';
import { SignalModeReadinessPanel } from '../../components/admin/SignalModeReadinessPanel';
import { TelegramDayReview } from '../../components/operations/TelegramDayReview';
import { TelegramChannelsPanel } from '../../components/operations/TelegramChannelsPanel';
import { TelegramMembersPanel } from './TelegramLinks';
import { TelegramDeliveryPanel } from './TelegramLogs';
import { CanonicalReportingQueue } from '../../components/operations/CanonicalReportingQueue';
import { ConditionalSignalsPanel } from '../../components/operations/ConditionalSignalsPanel';
import { PhaseOAgentsOperations } from '../../components/operations/PhaseOAgentsOperations';
import { ReleaseSchedules } from '../../components/operations/ReleaseSchedules';
import { ProfessionalSignalProgram } from '../../components/operations/ProfessionalSignalProgram';
import { ScannerAiReviewPanel } from '../../components/operations/ScannerAiReviewPanel';
import { AiOpportunityProgram } from '../../components/operations/AiOpportunityProgram';
import { WebNewsResearchPanel } from '../../components/operations/WebNewsResearchPanel';
import { SignalDaySummary } from '../../components/operations/SignalDaySummary';
import { SignalModeSetupPanel } from '../../components/operations/SignalModeSetupPanel';

const tabs = [
  ['setup', 'Signal setup'],
  ['channels', 'Channels & health'], ['readiness', 'Activation readiness'], ['day', '24-hour review'],
  ['content', 'Content & destinations'], ['setups', 'Setups & follow-ups'], ['members', 'Members & access'],
  ['delivery', 'Delivery & recovery'], ['schedules', 'Schedules'],
] as const;

export default function TelegramHub() {
  const [params, setParams] = useSearchParams();
  const requested = params.get('tab');
  const tab = tabs.some(([key]) => key === requested) ? requested : 'setup';
  return <AdminLayout><main className="mx-auto max-w-7xl min-w-0 space-y-5 pb-16">
    <header>
      <p className="text-xs font-semibold uppercase tracking-widest text-blue-300">Channels, content, delivery &amp; membership</p>
      <h1 className="mt-2 text-3xl font-bold">Telegram Hub</h1>
      <p className="mt-3 max-w-3xl text-sm leading-6 text-zinc-400">Manage Free, Crypto VIP, Forex &amp; Gold VIP and private operations. Confirmations and management updates follow each strategy's rules and stay linked to their original message receipts.</p>
      <div className="mt-3 flex flex-wrap gap-4 text-sm text-blue-300"><Link to="/admin/telegram?tab=content">Telegram God Mode &amp; AI controls →</Link><Link to="/admin/growth-goal">Growth funnel &amp; campaigns →</Link><Link to="/admin/operator/signals">Signal strategies &amp; publication →</Link><Link to="/admin/operator/signals?tab=review">Weekly exports &amp; reviewed guidance →</Link></div>
    </header>
    <nav aria-label="Telegram sections" className="flex flex-wrap gap-2">{tabs.map(([key, label]) => <button type="button" aria-current={tab === key ? 'page' : undefined} key={key} onClick={() => setParams(previous => { const next = new URLSearchParams(previous); next.set('tab', key); return next; })} className={`min-h-11 rounded-xl border px-3 py-2 text-sm ${tab === key ? 'border-blue-500 bg-blue-600 text-white' : 'border-zinc-700 text-zinc-300'}`}>{label}</button>)}</nav>
    {tab !== 'setup' && <SignalModeReadinessPanel compact={tab !== 'readiness'}/>}
    {tab === 'setup' && <SignalModeSetupPanel/>}
    {tab === 'channels' && <>
      <TelegramChannelsPanel/>
      <section className="rounded-xl border border-zinc-800 p-4"><h2 className="font-semibold">Breakout manual alerts</h2><p className="mt-2 text-sm text-zinc-400">Breakout alerts use the linked Telegram identity on each approved manual account.</p><Link className="mt-3 inline-block text-sm text-blue-300" to="/admin/customer-fleet?preset=BREAKOUT_1STEP_MANUAL">Review Breakout routing →</Link></section>
    </>}
    {tab === 'day' && <><SignalDaySummary/><TelegramDayReview/></>}
    {tab === 'content' && <>
      <ProfessionalSignalProgram/>
      <AiOpportunityProgram/>
      <ScannerAiReviewPanel/>
      <WebNewsResearchPanel/>
      <section className="rounded-xl border border-zinc-800 p-4 sm:p-5">
        <h2 className="text-lg font-semibold">Subscriber content policy</h2>
        <dl className="mt-4 grid gap-4 text-sm md:grid-cols-3">
          <div className="rounded-xl bg-zinc-900 p-4"><dt className="font-semibold text-blue-200">Free</dt><dd className="mt-2 leading-6 text-zinc-400">Market context, education, approved invitations and selected setup previews. Up to one qualifying Crypto sample and one Forex &amp; Gold sample per Nairobi day. Entry, stop and target levels stay hidden. Sample outcomes remain linked to the original preview.</dd></div>
          <div className="rounded-xl bg-zinc-900 p-4"><dt className="font-semibold text-blue-200">Crypto VIP / Forex &amp; Gold VIP</dt><dd className="mt-2 leading-6 text-zinc-400">New setups use the standard Scalp or Intraday profile for their market, with explicit confirmation, invalidation and bounded holding time. Original AI plans and GPT-reviewed strategy candidates retain their declared stops, targets and management. Swing, unbounded and overlong candidates are held; existing published references continue under their original rules.</dd></div>
          <div className="rounded-xl bg-zinc-900 p-4"><dt className="font-semibold text-blue-200">Admin &amp; customer accounts</dt><dd className="mt-2 leading-6 text-zinc-400">Operational failures and recovery diagnostics go to Admin. Customer execution notices use the linked private account destination. Subscriber losses and unresolved references receive the appropriate original-channel follow-up.</dd></div>
        </dl>
        <p className="mt-4 text-xs leading-5 text-zinc-400">A chart reference is not a broker fill. Delivery requires acknowledged Telegram receipts. Guides, briefings and promotional content use their own schedules, bound approvals and destination policies.</p>
      </section>
      <PhaseOAgentsOperations section="content"/>
    </>}
    {tab === 'setups' && <>
      <section className="rounded-xl border border-zinc-800 p-4"><h2 className="font-semibold">Current VIP publication</h2><p className="mt-2 text-sm text-zinc-400">Use the signal workspace for the current native and legacy publication journal. The conditional diagnostics below retain their own recorded setups, history and source evidence.</p><Link to="/admin/operator/signals?tab=activity" className="mt-3 inline-block text-sm text-blue-300">Open confirmations and outcomes →</Link></section>
      <ConditionalSignalsPanel/>
    </>}
    {tab === 'members' && <TelegramMembersPanel/>}
    {tab === 'delivery' && <><CanonicalReportingQueue/><TelegramDeliveryPanel/></>}
    {tab === 'schedules' && <ReleaseSchedules/>}
  </main></AdminLayout>;
}

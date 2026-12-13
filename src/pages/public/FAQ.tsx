import { useState } from 'react';
import { PublicLayout } from '../../components/layout/PublicLayout';
import { 
  HelpCircle, ChevronDown, Search 
} from 'lucide-react';
import { Link } from 'react-router-dom';

export default function FAQ() {
  const [searchTerm, setSearchTerm] = useState('');
  const [openIndex, setOpenIndex] = useState<string | null>('gen-1');

  const faqs = [
    // General
    {
      id: 'gen-1',
      category: 'General',
      q: 'What is HashiBot?',
      a: 'HashiBot is a professional trading platform combining AI-assisted market scanning, rule-based strategy qualification, deterministic arbitration, automated execution, risk management, and operational monitoring across Crypto and MetaTrader 5.',
    },
    {
      id: 'gen-2',
      category: 'General',
      q: 'Does HashiBot hold customer funds?',
      a: 'No. HashiBot is a non-custodial software platform. All customer funds remain securely in your personal exchange accounts (Binance/Bybit) or MetaTrader 5 broker terminals.',
    },
    // Signal Mode
    {
      id: 'sig-1',
      category: 'Signal Mode',
      q: 'How are signals delivered?',
      a: 'Receive trade setups and updates through Telegram and your customer dashboard. Each confirmed setup includes its trading track, entry conditions, protective stop and targets or a trailing exit. Signal frequency varies with market conditions.',
    },
    {
      id: 'sig-2',
      category: 'Signal Mode',
      q: 'Do I need exchange API keys for VIP Signals?',
      a: 'No. VIP Signals costs KES 3,500 for 30 days or USD 29 per month through the available checkout. It includes the Crypto and Forex & Gold rooms. You choose whether to trade each setup on a compatible account; broker prices and available instruments may differ.',
    },
    // Crypto Automation
    {
      id: 'crypto-1',
      category: 'Crypto Automation',
      q: 'Which exchanges are supported for crypto auto-trading?',
      a: 'Crypto Personal Bot ($100/month per connected execution account) currently supports Binance (Spot & USDT-M Futures) and Bybit (Unified Margin V5 & Futures).',
    },
    {
      id: 'crypto-2',
      category: 'Crypto Automation',
      q: 'Is my API key safe?',
      a: 'Yes. API keys are write-only during input, encrypted at rest, and never exposed in the frontend. HashiBot strictly forbids withdrawal permissions.',
    },
    // MT5 Automation
    {
      id: 'mt5-1',
      category: 'MT5 Automation',
      q: 'How does MetaTrader 5 automation work?',
      a: 'MetaTrader 5 automation connects HashiBot cloud signals and risk controls directly to your local MT5 terminal via our dedicated Windows Daemon Bridge, routing account-authorized orders and returning provider observations.',
    },
    {
      id: 'mt5-2',
      category: 'MT5 Automation',
      q: 'Can HashiBot be used on prop firm accounts?',
      a: 'MT5 Prop accounts use a separate policy with account risk and drawdown limits. Compatibility depends on the actual firm rules and account setup; challenge success is not guaranteed. Auto Execution is priced per account.',
    },
    // Payments & M-Pesa
    {
      id: 'pay-1',
      category: 'Payments & M-Pesa',
      q: 'How do I pay using M-Pesa?',
      a: 'Open Pricing and confirm the current amount. For manual M-Pesa, pay 0748895235 and send your transaction code, plan, signup email and Telegram contact to the same number on WhatsApp. We verify payment and can help you register before linking your account and Telegram access. Signed-in customers can also submit a receipt directly. Automatic checkout appears when configured. Never share your M-Pesa PIN.',
    },
    {
      id: 'pay-2',
      category: 'Payments & M-Pesa',
      q: 'How long does account activation take after payment?',
      a: 'Manual payment remains pending until the received payment is verified by an administrator. Configured automatic checkout activates access after provider verification. Your Billing page shows the result and expiry. If you already paid, check that status or ask support before paying again.',
    },
    {
      id: 'sig-3', category: 'Signal Mode', q: 'Does a TP1 or TP2 update show my profit?',
      a: 'No. It records a price level reached on the stated signal feed. Your own entry, spread, fees, position size and fill determine your result. Updates also include stops, cancellations and expiry. Some strategies use a trailing or timed exit instead of fixed targets.',
    },
    {
      id: 'free-1', category: 'General', q: 'Can I use Free without paying?',
      a: 'Yes. Create your account, choose Free and link Telegram. The Free community includes market context, educational posts and selected previews with private trading levels hidden. No payment or paid subscription is required.',
    },
    {
      id: 'mt5-3', category: 'MT5 Automation', q: 'Can I control the bot from my phone?',
      a: 'Yes. Use the customer dashboard to see your plan, account and connection status and request Start, Pause new entries or Stop after flat. The requested state and connected runner status are shown separately. MT5 automation still runs on an available Windows terminal or VPS; your phone is the control screen.',
    },
    // Risk & Disclaimers
    {
      id: 'risk-1',
      category: 'Risk & Disclaimers',
      q: 'Are profits guaranteed?',
      a: 'No. HashiBot provides market analysis, structured trade setups and software tools. Trading involves risk, and returns are not guaranteed.',
    },
  ];

  const filteredFaqs = faqs.filter(f => 
    f.q.toLowerCase().includes(searchTerm.toLowerCase()) || 
    f.a.toLowerCase().includes(searchTerm.toLowerCase()) ||
    f.category.toLowerCase().includes(searchTerm.toLowerCase())
  );

  return (
    <PublicLayout>
      {/* Header */}
      <section className="py-16 sm:py-20 px-4 sm:px-6 bg-zinc-900/40 border-b border-zinc-800/80">
        <div className="max-w-4xl mx-auto text-center space-y-4">
          <div className="inline-flex items-center gap-2 bg-blue-500/10 border border-blue-500/20 rounded-full px-3.5 py-1 text-xs text-blue-400 font-bold uppercase tracking-wider">
            <HelpCircle size={14} />
            Knowledge Base & Frequently Asked Questions
          </div>
          <h1 className="text-3xl sm:text-5xl font-extrabold text-white tracking-tight">
            Frequently Asked Questions
          </h1>
          <p className="text-sm sm:text-base text-zinc-300 leading-relaxed max-w-2xl mx-auto">
            Find immediate answers regarding signal mode, automated execution, M-Pesa payments, and platform security.
          </p>

          {/* Search Box */}
          <div className="pt-4 max-w-md mx-auto">
            <div className="relative">
              <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-500" />
              <input
                type="text"
                placeholder="Search questions or keywords..."
                value={searchTerm}
                onChange={e => setSearchTerm(e.target.value)}
                className="w-full bg-zinc-900 border border-zinc-800 rounded-xl pl-10 pr-4 py-3 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-blue-500 shadow-xl"
              />
            </div>
          </div>
        </div>
      </section>

      {/* Accordion List */}
      <section className="py-16 px-4 sm:px-6 max-w-4xl mx-auto space-y-4">
        {filteredFaqs.length === 0 ? (
          <div className="text-center py-12 text-zinc-500 text-xs">
            No matching questions found for &quot;{searchTerm}&quot;.
          </div>
        ) : (
          filteredFaqs.map((faq) => {
            const isOpen = openIndex === faq.id;
            return (
              <div 
                key={faq.id} 
                className="bg-zinc-900/80 border border-zinc-800 rounded-2xl overflow-hidden transition-all hover:border-zinc-700"
              >
                <button
                  onClick={() => setOpenIndex(isOpen ? null : faq.id)}
                  className="w-full p-5 text-left flex items-center justify-between gap-4 focus:outline-none"
                >
                  <div className="space-y-1">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-blue-400 font-mono">
                      {faq.category}
                    </span>
                    <h3 className="font-bold text-sm text-white">{faq.q}</h3>
                  </div>
                  <ChevronDown size={18} className={`text-zinc-400 transition-transform duration-200 shrink-0 ${isOpen ? 'rotate-180 text-blue-400' : ''}`} />
                </button>

                {isOpen && (
                  <div className="px-5 pb-5 pt-1 text-xs text-zinc-300 leading-relaxed border-t border-zinc-800/60">
                    {faq.a}
                  </div>
                )}
              </div>
            );
          })
        )}
      </section>

      {/* Still Have Questions CTA */}
      <section className="py-16 px-4 sm:px-6 bg-zinc-900/60 border-t border-zinc-800/80 text-center">
        <div className="max-w-xl mx-auto space-y-4">
          <h2 className="text-2xl font-extrabold text-white">Still Have Questions?</h2>
          <p className="text-xs text-zinc-400">
            Our support team is ready to assist with account setup or M-Pesa payment queries.
          </p>
          <div className="flex items-center justify-center gap-3">
            <Link
              to="/contact#contact-form"
              className="bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs px-6 py-3 rounded-xl transition-all shadow-lg shadow-blue-600/20"
            >
              Contact Support Form
            </Link>
            <Link
              to="/pricing#pricing-plans"
              className="bg-zinc-800 hover:bg-zinc-700 text-zinc-200 font-semibold text-xs px-6 py-3 rounded-xl transition-all border border-zinc-700"
            >
              View Pricing & Plans
            </Link>
          </div>
        </div>
      </section>
    </PublicLayout>
  );
}

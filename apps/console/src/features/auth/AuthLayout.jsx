import { CheckCircle2, ShieldCheck, Workflow } from 'lucide-react';

export function AuthLayout({ children, title, subtitle }) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[1.05fr_1fr]">
      <aside className="relative hidden overflow-hidden bg-brand p-10 text-brand-fg lg:flex lg:flex-col lg:justify-between">
        <div className="pointer-events-none absolute -top-32 -right-24 size-[28rem] rounded-full bg-accent/25 blur-3xl" aria-hidden />
        <div className="pointer-events-none absolute -bottom-40 -left-24 size-[26rem] rounded-full bg-white/5 blur-3xl" aria-hidden />
        <div className="relative flex items-center gap-3">
          <img src="/prism.svg" alt="" className="size-10 rounded-xl ring-1 ring-white/10" />
          <div>
            <p className="text-lg font-semibold tracking-wide">PRISM</p>
            <p className="text-xs text-brand-muted">Procurement Record Ingestion, Structuring &amp; Monitoring</p>
          </div>
        </div>
        <div className="relative max-w-md">
          <h2 className="text-3xl leading-tight font-semibold">Raw tender data in. Validated, structured records out.</h2>
          <ul className="mt-8 space-y-4 text-sm text-brand-muted">
            {[
              [Workflow, 'Rules-based extraction across five portal families, with every input record accounted for.'],
              [CheckCircle2, 'Schema validation routes each tender to Validated or the human review queue.'],
              [ShieldCheck, 'Role-based access, two-factor sign-in and a complete audit trail.'],
            ].map(([Icon, text]) => (
              <li key={text} className="flex gap-3"><Icon className="mt-0.5 size-5 shrink-0 text-brand-fg" aria-hidden />{text}</li>
            ))}
          </ul>
        </div>
        <p className="relative text-xs text-brand-muted">Built on the DGMarket tender extraction engine · rules-only, AI disabled by default</p>
      </aside>
      <main className="flex items-center justify-center bg-bg px-4 py-10 sm:px-8">
        <div className="w-full max-w-sm">
          <div className="mb-8 flex items-center gap-3 lg:hidden">
            <img src="/prism.svg" alt="" className="size-10 rounded-xl" />
            <p className="text-lg font-semibold text-fg">PRISM</p>
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-fg">{title}</h1>
          {subtitle && <p className="mt-1.5 text-sm text-fg-3">{subtitle}</p>}
          <div className="mt-8">{children}</div>
        </div>
      </main>
    </div>
  );
}

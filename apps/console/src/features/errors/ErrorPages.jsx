import { Link } from 'react-router-dom';
import { Compass, ShieldAlert } from 'lucide-react';
import { usePage } from '../../app/providers/PageMetaProvider.jsx';
import { Button } from '../../shared/ui/index.js';

function ErrorPage({ icon: Icon, code, title, text }) {
  usePage({ title });
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center text-center">
      <div className="rounded-2xl bg-surface-2 p-4 text-fg-3"><Icon className="size-8" aria-hidden /></div>
      <p className="mt-6 text-sm font-semibold text-accent-text">{code}</p>
      <h1 className="mt-1 text-2xl font-semibold tracking-tight text-fg">{title}</h1>
      <p className="mt-2 max-w-md text-sm text-fg-3">{text}</p>
      <Link to="/" className="mt-6"><Button>Back to the dashboard</Button></Link>
    </div>
  );
}

export const ForbiddenPage = () => (
  <ErrorPage icon={ShieldAlert} code="403" title="You don't have access to this page" text="Your role does not include this area. Ask an administrator if you need access." />
);

export const NotFoundPage = () => (
  <ErrorPage icon={Compass} code="404" title="Page not found" text="The page you are looking for does not exist or has moved." />
);

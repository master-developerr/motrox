import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { Protected } from '../components/Protected';
import { FormError } from '../components/AuthShell';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card';
import { Input } from '../components/ui/input';
import { loadPageIndex } from '../lib/overrides';
import type { PageIndexEntry } from '../lib/slots';

const GROUP_NAME: Record<string, string> = { pages: 'Main pages', services: 'Service pages', blog: 'Blog', landing: 'Landing page' };
const GROUP_ORDER = ['pages', 'services', 'blog', 'landing'];

function PagesContent() {
  const [pages, setPages] = useState<PageIndexEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState('');

  useEffect(() => {
    loadPageIndex().then(setPages).catch(() => setError('Could not load the list of pages. Reload the page.'));
  }, []);

  const groups = useMemo(() => {
    const term = q.trim().toLowerCase();
    const shown = (pages ?? []).filter((p) => !term || p.title.toLowerCase().includes(term) || p.page.toLowerCase().includes(term));
    return GROUP_ORDER.map((g) => ({ id: g, items: shown.filter((p) => p.group === g) })).filter((g) => g.items.length);
  }, [pages, q]);

  return (
    <div className="space-y-6">
      <div>
        <Link to="/content" className="text-sm font-medium text-red hover:underline">← Content</Link>
        <h1 className="mt-1 text-3xl">Pages</h1>
        <p className="mt-1 max-w-3xl text-gunmetal">
          Pick a page and click any text or photo on it to change it. Changes are saved as a draft and go live when an owner publishes.
        </p>
        <p className="mt-2 max-w-3xl rounded-xl border border-concrete bg-paper px-4 py-3 text-sm">
          The menu, footer, enquiry form and logo are the same on every page. Change them once under{' '}
          <Link to="/content/shared" className="font-medium text-red hover:underline">Shared sections</Link>.
        </p>
      </div>
      <FormError message={error} />
      <Input className="max-w-sm" placeholder="Search pages" aria-label="Search pages" value={q} onChange={(e) => setQ(e.target.value)} />
      {!pages && !error ? <p className="text-gunmetal" role="status">Loading…</p> : null}
      {groups.map((g) => (
        <Card key={g.id}>
          <CardHeader>
            <CardTitle>{GROUP_NAME[g.id] ?? g.id}</CardTitle>
            <CardDescription>{g.items.length} {g.items.length === 1 ? 'page' : 'pages'}</CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            <ul className="divide-y divide-concrete">
              {g.items.map((p) => (
                <li key={p.page} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-6 py-3 hover:bg-paper">
                  <Link to={`/content/edit/${p.page}`} className="min-w-0 flex-1">
                    <b className="block text-sm">{p.title}</b>
                    <span className="font-mono text-xs text-gunmetal">{p.page}</span>
                  </Link>
                  <span className="flex items-center gap-4 text-sm text-gunmetal">
                    <span>{p.images} photos · {p.texts} pieces of text</span>
                    <Link to={`/content/edit/${p.page}`} className="font-medium text-red hover:underline">Edit on the page</Link>
                    <Link to={`/content/pages/${p.page}`} className="hover:underline">List</Link>
                  </span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

export function Pages() {
  return <Protected>{() => <PagesContent />}</Protected>;
}

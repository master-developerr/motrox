import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { Protected } from '../components/Protected';
import { FormError } from '../components/AuthShell';
import { Button } from '../components/ui/button';
import { Card } from '../components/ui/card';
import { Badge } from '../components/ui/select';
import { blogErrorMessage, dateText } from '../lib/blog';
import { siteUrl } from '../lib/slots';
import { supabase } from '../lib/supabase';

interface Row { id: number; slug: string; status: 'draft' | 'published'; title: string; category: string; published_on: string; read_minutes: number }

function BlogContent() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const { data, error: e } = await supabase.from('blog_posts').select('id, slug, status, title, category, published_on, read_minutes').order('published_on', { ascending: false }).order('slug', { ascending: true });
    if (e) return setError('Could not load the posts. Reload the page.');
    setRows((data ?? []) as Row[]);
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function remove(id: number) {
    setBusy(true);
    setError(null);
    setNotice(null);
    const { error: e } = await supabase.from('blog_posts').delete().eq('id', id);
    if (e) setError(blogErrorMessage(e.message));
    else setNotice('The draft was deleted.');
    setConfirm(null);
    await load();
    setBusy(false);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Link to="/content" className="text-sm font-medium text-red hover:underline">← Content</Link>
          <h1 className="mt-1 text-3xl">Blog</h1>
          <p className="mt-1 max-w-3xl text-gunmetal">
            Write articles for the Journal. A <b>draft</b> is only for you. A <b>published</b> post goes on the website, in the blog list, on the home page (the latest three) and in the sitemap, once an owner presses Publish on the Content screen.
          </p>
        </div>
        <Button asChild><Link to="/content/blog/new">Write a new post</Link></Button>
      </div>
      <FormError message={error} />
      {notice ? <p className="rounded-xl bg-green-50 px-4 py-3 text-sm text-green-900" role="status">{notice}</p> : null}
      <Card>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead className="border-b border-concrete text-xs uppercase tracking-wider text-gunmetal">
              <tr><th className="px-5 py-3 font-semibold">Post</th><th className="px-3 py-3 font-semibold">Category</th><th className="px-3 py-3 font-semibold">Date</th><th className="px-3 py-3 font-semibold">State</th><th className="px-5 py-3 text-right font-semibold">Actions</th></tr>
            </thead>
            <tbody className="divide-y divide-concrete">
              {rows === null ? <tr><td colSpan={5} className="px-5 py-8 text-center text-gunmetal" role="status">Loading…</td></tr> : rows.length === 0 ? <tr><td colSpan={5} className="px-5 py-8 text-center text-gunmetal">No posts yet.</td></tr> : rows.map((r) => (
                <tr key={r.id}>
                  <td className="px-5 py-3"><b className="block">{r.title}</b><span className="font-mono text-xs text-gunmetal">blog/{r.slug}.html · {r.read_minutes} min read</span></td>
                  <td className="px-3 py-3 text-gunmetal">{r.category}</td>
                  <td className="whitespace-nowrap px-3 py-3 text-gunmetal">{dateText(r.published_on)}</td>
                  <td className="px-3 py-3">{r.status === 'published' ? <Badge className="bg-green-100 normal-case text-green-900">Published</Badge> : <Badge className="bg-concrete normal-case text-gunmetal">Draft</Badge>}</td>
                  <td className="px-5 py-3">
                    <div className="flex flex-wrap justify-end gap-2">
                      <Button asChild size="sm" variant="outline"><Link to={`/content/blog/${r.id}`}>Edit</Link></Button>
                      {r.status === 'published' ? <Button asChild size="sm" variant="ghost"><a href={siteUrl(`blog/${r.slug}.html`)} target="_blank" rel="noopener noreferrer">View live</a></Button> : null}
                      {r.status === 'draft' ? (confirm === r.id ? (
                        <>
                          <Button size="sm" variant="outline" className="border-red text-red-deep" disabled={busy} onClick={() => remove(r.id)}>Yes, delete this draft</Button>
                          <Button size="sm" variant="ghost" onClick={() => setConfirm(null)}>Cancel</Button>
                        </>
                      ) : <Button size="sm" variant="ghost" className="text-red-deep" onClick={() => setConfirm(r.id)}>Delete</Button>) : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <p className="text-sm text-gunmetal">To take a published post off the website, open it, set it to Draft, save, and publish. A published post cannot be deleted directly.</p>
    </div>
  );
}

export function Blog() {
  return <Protected>{() => <BlogContent />}</Protected>;
}

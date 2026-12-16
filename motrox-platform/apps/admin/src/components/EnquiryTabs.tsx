import { Link, NavLink } from 'react-router';
import { cn } from '../lib/utils';

// Three views: enquiries that were sent, entries people started but did not send, and taps on the phone and WhatsApp buttons.
const tab = ({ isActive }: { isActive: boolean }) =>
  cn(
    'rounded-full px-4 py-2 text-sm font-medium transition-colors',
    isActive ? 'bg-carbon text-white' : 'bg-white text-gunmetal hover:text-carbon',
  );

/** `exportType` shows an "Export CSV" button for owners; `from` and `to` carry the screen's date filter into the export. */
export function EnquiryTabs({ owner = false, exportType, from, to }: { owner?: boolean; exportType?: 'enquiries' | 'unfinished'; from?: string; to?: string }) {
  const qs = new URLSearchParams({ type: exportType ?? 'enquiries' });
  if (from) qs.set('from', from);
  if (to) qs.set('to', to);
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <nav className="flex flex-wrap gap-2" aria-label="Enquiry views">
        <NavLink to="/leads" className={tab}>Sent enquiries</NavLink>
        <NavLink to="/unfinished" className={tab}>Unfinished entries</NavLink>
        <NavLink to="/taps" className={tab}>Phone and WhatsApp taps</NavLink>
      </nav>
      {owner && exportType ? (
        <Link to={`/export?${qs.toString()}`} className="inline-flex items-center rounded-full border border-concrete bg-white px-4 py-2 text-sm font-medium hover:bg-paper">
          Export CSV
        </Link>
      ) : null}
    </div>
  );
}

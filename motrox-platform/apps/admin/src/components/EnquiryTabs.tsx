import { NavLink } from 'react-router';
import { cn } from '../lib/utils';

// Two views of the same idea: enquiries that were sent, and entries people started but did not send.
const tab = ({ isActive }: { isActive: boolean }) =>
  cn(
    'rounded-full px-4 py-2 text-sm font-medium transition-colors',
    isActive ? 'bg-carbon text-white' : 'bg-white text-gunmetal hover:text-carbon',
  );

export function EnquiryTabs() {
  return (
    <nav className="flex flex-wrap gap-2" aria-label="Enquiry views">
      <NavLink to="/leads" className={tab}>Sent enquiries</NavLink>
      <NavLink to="/unfinished" className={tab}>Unfinished entries</NavLink>
    </nav>
  );
}

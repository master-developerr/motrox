import { Badge } from './ui/select';
import { cn } from '../lib/utils';
import { STATUS_LABEL, type LeadStatus } from '../lib/format';

const STYLE: Record<LeadStatus, string> = {
  new: 'bg-red/10 text-red-deep',
  contacted: 'bg-amber-100 text-amber-900',
  closed: 'bg-concrete text-gunmetal',
};

export function StatusBadge({ status }: { status: LeadStatus }) {
  return <Badge className={cn('normal-case', STYLE[status])}>{STATUS_LABEL[status] ?? status}</Badge>;
}

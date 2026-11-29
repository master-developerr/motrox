import * as React from 'react';
import { cn } from '../../lib/utils';

export const Select = React.forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(
  ({ className, ...props }, ref) => (
    <select
      ref={ref}
      className={cn(
        'h-10 rounded-xl border border-concrete bg-white px-3 text-sm text-carbon transition-colors focus-visible:border-red focus-visible:outline-none disabled:opacity-50',
        className,
      )}
      {...props}
    />
  ),
);
Select.displayName = 'Select';

export const Badge = ({ className, ...props }: React.HTMLAttributes<HTMLSpanElement>) => (
  <span
    className={cn('inline-flex items-center rounded-full bg-concrete px-2.5 py-0.5 text-xs font-semibold capitalize text-carbon', className)}
    {...props}
  />
);

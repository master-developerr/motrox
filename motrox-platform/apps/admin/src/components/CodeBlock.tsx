import { useState } from 'react';
import { Button } from './ui/button';

/** A block of code or text with a Copy button. */
export function CodeBlock({ text, label }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      /* the text is on screen to select by hand */
    }
  }
  return (
    <div className="overflow-hidden rounded-xl bg-carbon">
      <div className="flex items-center justify-between gap-2 border-b border-steel px-4 py-2">
        <span className="text-xs uppercase tracking-wider text-alloy">{label ?? 'Code'}</span>
        <Button size="sm" variant="ghost" className="text-alloy hover:bg-steel hover:text-white" onClick={copy}>
          {copied ? 'Copied' : 'Copy'}
        </Button>
      </div>
      <pre className="max-h-96 overflow-auto p-4 text-xs leading-relaxed text-white"><code>{text}</code></pre>
    </div>
  );
}

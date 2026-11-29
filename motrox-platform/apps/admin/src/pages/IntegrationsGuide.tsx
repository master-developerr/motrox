import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { ArrowLeft, Sparkles } from 'lucide-react';
import { Protected } from '../components/Protected';
import { CodeBlock } from '../components/CodeBlock';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card';
import {
  EVENT_TYPES,
  EXAMPLE_HEADERS,
  EXAMPLE_JSON,
  FIELDS,
  RECIPES,
  SNIPPET_MANUAL,
  SNIPPET_NODE_LIB,
  SNIPPET_PYTHON_LIB,
  SPEC_NAME,
  SPEC_URL,
  SPEC_VERSION,
  TROUBLESHOOTING,
  buildAiPrompt,
  type PromptKind,
} from '../lib/webhookGuide';

const TOC = [
  ['what', 'What this does'],
  ['standard', 'The standard it follows'],
  ['receive', 'What your tool receives'],
  ['fields', 'Which field goes where in a CRM'],
  ['connect', 'Connect it, step by step'],
  ['direct', 'Connecting straight to a CRM'],
  ['verify', 'Checking a message is genuine'],
  ['test', 'Testing and fixing problems'],
  ['ai', 'Let an AI assistant help'],
] as const;

function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} className="scroll-mt-24 space-y-3">
      <h2 className="text-2xl">{title}</h2>
      {children}
    </section>
  );
}

function AiPrompts() {
  const [copied, setCopied] = useState<PromptKind | null>(null);
  const [open, setOpen] = useState<PromptKind | null>(null);
  const origin = window.location.origin;

  async function copy(kind: PromptKind) {
    try {
      await navigator.clipboard.writeText(buildAiPrompt(kind, origin));
      setCopied(kind);
      setTimeout(() => setCopied(null), 2200);
    } catch {
      setOpen(kind); // show the text so it can be selected by hand
    }
  }

  const options: { kind: PromptKind; title: string; help: string }[] = [
    { kind: 'connect', title: 'Help me connect my CRM', help: 'For non-technical people. The AI asks which CRM you use, picks the simplest route, and walks you through it click by click.' },
    { kind: 'developer', title: 'Build me a receiver', help: 'For a developer or a technical person. The AI writes a small, safe receiver with signature checking, duplicate protection and tests.' },
  ];

  return (
    <div className="grid gap-4 md:grid-cols-2">
      {options.map((o) => (
        <Card key={o.kind}>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg"><Sparkles className="h-5 w-5 text-red" aria-hidden /> {o.title}</CardTitle>
            <CardDescription>{o.help}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => copy(o.kind)}>{copied === o.kind ? 'Copied: paste it into your AI' : 'Copy AI prompt'}</Button>
              <Button variant="outline" onClick={() => setOpen(open === o.kind ? null : o.kind)}>{open === o.kind ? 'Hide' : 'Read it first'}</Button>
            </div>
            {open === o.kind ? <CodeBlock label="Prompt" text={buildAiPrompt(o.kind, origin)} /> : null}
          </CardContent>
        </Card>
      ))}
      <p className="text-sm text-gunmetal md:col-span-2">
        Open Claude (claude.ai) or ChatGPT (chatgpt.com), start a new chat and paste the prompt. The prompt never contains your signing secret, and the AI is told never to ask for it. Do not paste the secret, a password or an API key into the chat yourself.
      </p>
    </div>
  );
}

function GuideContent() {
  const { hash } = useLocation();
  // links such as /integrations/guide#verify jump to their section
  useEffect(() => {
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView();
  }, [hash]);
  return (
    <div className="space-y-8">
      <div>
        <Link to="/integrations" className="inline-flex items-center gap-1 text-sm font-medium text-red hover:underline">
          <ArrowLeft className="h-4 w-4" aria-hidden /> Back to Integrations
        </Link>
        <h1 className="mt-2 text-3xl">How to connect Motrox to your CRM</h1>
        <p className="mt-1 max-w-3xl text-gunmetal">
          A plain-English guide, then the technical detail. About 10 minutes for the easy route.
        </p>
      </div>

      <Card>
        <CardContent className="flex flex-wrap gap-x-6 gap-y-2 p-5 text-sm">
          {TOC.map(([id, label]) => (
            <a key={id} href={`#${id}`} className="font-medium text-red hover:underline">{label}</a>
          ))}
        </CardContent>
      </Card>

      <Section id="what" title="What this does">
        <p>
          Each time a customer sends the enquiry form on the website, Motrox can also send a copy straight to another tool: your CRM, a spreadsheet, a chat channel, an automation. This is called a <strong>webhook</strong>: a small message sent over the internet to an address you choose.
        </p>
        <ul className="list-disc space-y-1 pl-6">
          <li>You choose the address (it comes from the receiving tool) and which events to send.</li>
          <li>Messages arrive about <strong>2 to 4 minutes</strong> after the enquiry. They are not instant.</li>
          <li>The enquiry is always saved in Motrox first. If the receiving tool is down, Motrox keeps trying (10 times over about 3 days), so nothing is lost and nothing is slowed down.</li>
          <li>You can see every attempt on the Integrations page, and press Retry on any that failed.</li>
        </ul>
      </Section>

      <Section id="standard" title="The standard it follows">
        <p>
          There is no single standard format for CRMs themselves: each CRM has its own way of receiving data. For sending messages <em>to</em> them there is a standard, and Motrox follows it: <strong>{SPEC_NAME} v{SPEC_VERSION}</strong> (<a className="text-red hover:underline" href={SPEC_URL} target="_blank" rel="noopener noreferrer">standardwebhooks.com</a>), an open specification used by many services. That means:
        </p>
        <ul className="list-disc space-y-1 pl-6">
          <li>Three standard headers carry the message id, time and signature, so ready-made libraries in every major language can verify a message in one line.</li>
          <li>The body is always <code>type</code>, <code>timestamp</code> and <code>data</code>.</li>
          <li>Event names are dotted words such as <code>lead.created</code>.</li>
          <li>The same message id is used on every retry, so a receiver can safely ignore repeats.</li>
          <li>Secrets look like <code>whsec_…</code> and are the same format other services use.</li>
        </ul>
        <p>
          A machine-readable description (OpenAPI 3.1) is here: <a className="text-red hover:underline" href="/webhooks/openapi.json" target="_blank" rel="noopener noreferrer">openapi.json</a>. Give it to a developer or an AI assistant.
        </p>
        <h3 className="text-lg font-semibold">Events you can receive</h3>
        <ul className="space-y-1">
          {EVENT_TYPES.map((e) => (
            <li key={e.type}><code className="rounded bg-concrete px-1.5 py-0.5">{e.type}</code> <span className="text-gunmetal">{e.when}</span></li>
          ))}
        </ul>
      </Section>

      <Section id="receive" title="What your tool receives">
        <p>Every message is an HTTPS POST. The three <code>webhook-…</code> headers are the standard ones.</p>
        <CodeBlock label="Headers" text={EXAMPLE_HEADERS} />
        <CodeBlock label="Body (JSON)" text={EXAMPLE_JSON} />
        <p className="text-sm text-gunmetal">
          Fields with no value are <code>null</code>. The customer&apos;s name, phone and any message are personal data: only send them to tools you trust, and list those tools in your privacy policy.
        </p>
      </Section>

      <Section id="fields" title="Which field goes where in a CRM">
        <div className="overflow-x-auto rounded-2xl border border-concrete bg-white">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="border-b border-concrete text-xs uppercase tracking-wider text-gunmetal">
              <tr><th className="px-4 py-3 font-semibold">Field in the message</th><th className="px-4 py-3 font-semibold">What it is</th><th className="px-4 py-3 font-semibold">Usual place in a CRM</th></tr>
            </thead>
            <tbody className="divide-y divide-concrete">
              {FIELDS.map((f) => (
                <tr key={f.field}>
                  <td className="px-4 py-2 font-mono text-xs">{f.field}</td>
                  <td className="px-4 py-2 text-gunmetal">{f.meaning}</td>
                  <td className="px-4 py-2">{f.crm}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section id="connect" title="Connect it, step by step">
        <p>
          The easiest route for almost every CRM is a small automation tool in the middle. Zapier, Make and n8n all have ready-made connections to the common CRMs (HubSpot, Zoho CRM, Pipedrive, Salesforce, Odoo, Google Sheets and others), so you do not write any code. Pick one:
        </p>
        <div className="space-y-4">
          {RECIPES.map((r) => (
            <Card key={r.id} id={r.id}>
              <CardHeader>
                <CardTitle className="text-lg">{r.name}</CardTitle>
                <CardDescription>{r.summary}</CardDescription>
              </CardHeader>
              <CardContent>
                <ol className="list-decimal space-y-2 pl-6 text-sm">
                  {r.steps.map((s, i) => <li key={i}>{s}</li>)}
                </ol>
              </CardContent>
            </Card>
          ))}
        </div>
        <p className="text-sm text-gunmetal">Screens and button names change over time in these tools. If a step does not match what you see, use the AI assistant below: it can read your screen description and adapt.</p>
      </Section>

      <Section id="direct" title="Connecting straight to a CRM">
        <p>
          Some CRMs can receive webhooks directly, without a tool in the middle. This depends on the CRM and on your plan, so check before you rely on it: search the CRM&apos;s help for <em>&ldquo;incoming webhook&rdquo;</em> or <em>&ldquo;webhook trigger&rdquo;</em>, and look for which plan includes it. If it gives you an HTTPS address, add that address in Motrox exactly as in the steps above.
        </p>
        <p>
          If the CRM can only receive data through its API, you (or a developer) need a small receiver that takes the Motrox message and calls the CRM&apos;s API. The &ldquo;Build me a receiver&rdquo; AI prompt below produces one.
        </p>
      </Section>

      <Section id="verify" title="Checking a message is genuine (for developers)">
        <p>
          Anyone who knows your receiving address could send it fake messages. Each Motrox message is signed with your endpoint&apos;s secret, so a custom receiver can prove it came from Motrox. Tools like Zapier and Make keep the address private instead and do not check the signature.
        </p>
        <ul className="list-disc space-y-1 pl-6 text-sm">
          <li>Verify the <strong>raw</strong> body text, exactly as received.</li>
          <li>Reject a <code>webhook-timestamp</code> more than 5 minutes old (stops replays).</li>
          <li>Remember <code>webhook-id</code> for a few days and ignore repeats.</li>
          <li>Answer with a 2xx within 15 seconds. Do slow work afterwards.</li>
          <li>Keep the secret in an environment variable, never in code, and make a new one from the Integrations page if it leaks.</li>
        </ul>
        <CodeBlock label="Node.js, with the official library" text={SNIPPET_NODE_LIB} />
        <CodeBlock label="Python, with the official library" text={SNIPPET_PYTHON_LIB} />
        <CodeBlock label="By hand, in any language" text={SNIPPET_MANUAL} />
      </Section>

      <Section id="test" title="Testing and fixing problems">
        <ol className="list-decimal space-y-1 pl-6 text-sm">
          <li>Add the integration, copy the secret if you need it, and press <strong>Send test</strong>.</li>
          <li>Wait up to 4 minutes. The Delivery history shows <em>Delivered</em> with the answer the receiver gave.</li>
          <li>If it shows <em>Waiting</em> or <em>Failed</em>, read the detail text and match it below. Then press <strong>Retry</strong>.</li>
          <li>Send one real test enquiry on the website, and check it reached your CRM once, not twice.</li>
        </ol>
        <div className="overflow-x-auto rounded-2xl border border-concrete bg-white">
          <table className="w-full min-w-[560px] text-left text-sm">
            <tbody className="divide-y divide-concrete">
              {TROUBLESHOOTING.map((t) => (
                <tr key={t.sign}>
                  <td className="whitespace-nowrap px-4 py-2 font-mono text-xs font-semibold">{t.sign}</td>
                  <td className="px-4 py-2 text-gunmetal">{t.meaning}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-sm text-gunmetal">
          Retry timing if a receiver keeps failing: after 1 minute, 5 minutes, 15 minutes, 1 hour, 3 hours, 6 hours, 12 hours, then twice a day, 10 tries in total. A receiver that answers <code>410 Gone</code> is switched off at once.
        </p>
      </Section>

      <Section id="ai" title="Let an AI assistant help">
        <p>If you use Claude or ChatGPT, copy a ready-made prompt that explains everything above to the AI, so it can guide you or write the code.</p>
        <AiPrompts />
      </Section>
    </div>
  );
}

export function IntegrationsGuide() {
  return <Protected ownerOnly>{() => <GuideContent />}</Protected>;
}

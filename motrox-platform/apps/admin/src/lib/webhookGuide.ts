// Content for the Integrations guide: the example message, code snippets and the AI prompts.
// Plain text and data only, so it is unit-tested and stays in step with what the Worker really sends.

export const SPEC_NAME = 'Standard Webhooks';
export const SPEC_VERSION = '1.0.0';
export const SPEC_URL = 'https://www.standardwebhooks.com';

export const EVENT_TYPES = [
  { type: 'lead.created', when: 'A customer sends the enquiry form.' },
  { type: 'lead.status_changed', when: 'Staff mark an enquiry Contacted or Closed. Adds data.previous_status.' },
  { type: 'test.ping', when: 'You press "Send test" on the Integrations page. Not a real enquiry.' },
] as const;

export const EXAMPLE_PAYLOAD = {
  type: 'lead.created',
  timestamp: '2026-11-29T10:15:30.123Z',
  data: {
    reference: 'MX-6F1C2F3A',
    name: 'John Smith',
    phone: '+971 50 123 4567',
    email: 'john@example.com',
    vehicle: 'BMW X5 2019',
    service: 'Brake service',
    message: 'Grinding noise when braking.',
    contact_preference: 'whatsapp',
    status: 'new',
    verification: 'unverified',
    possible_duplicate: false,
    source_page: 'services/brake-service.html',
    form_variant: 'dialog',
    created_at: '2026-11-29T10:15:29.870Z',
    attribution: {
      landing_page: '/services/brake-service.html?utm_source=google&utm_medium=cpc',
      referrer: 'https://www.google.com/',
      utm_source: 'google',
      utm_medium: 'cpc',
      utm_campaign: 'brakes-dubai',
      utm_term: null,
      utm_content: null,
      gclid: 'Cj0KCQ…',
      gbraid: null,
      wbraid: null,
      fbclid: null,
    },
  },
} as const;

export const EXAMPLE_JSON = JSON.stringify(EXAMPLE_PAYLOAD, null, 2);

export const EXAMPLE_HEADERS = `POST /your/webhook/address HTTP/1.1
Content-Type: application/json
User-Agent: Motrox-Webhooks/1
webhook-id: msg_6f1c2f3a9b1e4c528f0b2a4d1c6e7f10
webhook-timestamp: 1795000000
webhook-signature: v1,D0ZQ+FWlSWpN4P9T95Mx4WH2u/yMCzNwJN3wPTEBBU4=
X-Motrox-Event: lead.created`;

export const FIELDS: { field: string; meaning: string; crm: string }[] = [
  { field: 'data.name', meaning: 'Customer name', crm: 'Name / Contact name' },
  { field: 'data.phone', meaning: 'Mobile / WhatsApp number, as typed', crm: 'Phone / Mobile' },
  { field: 'data.email', meaning: 'Email (often empty)', crm: 'Email' },
  { field: 'data.vehicle', meaning: 'Car make, model and year', crm: 'Custom field "Vehicle"' },
  { field: 'data.service', meaning: 'Service chosen in the form', crm: 'Custom field "Service" or the deal / lead title' },
  { field: 'data.message', meaning: 'What the customer wrote', crm: 'Notes / Description' },
  { field: 'data.reference', meaning: 'MX-XXXXXXXX, also written in the WhatsApp message', crm: 'External ID / Reference (use it to avoid duplicates)' },
  { field: 'data.contact_preference', meaning: 'whatsapp, call or email', crm: 'Preferred contact method' },
  { field: 'data.status', meaning: 'new, contacted or closed', crm: 'Lead status / stage' },
  { field: 'data.attribution.utm_source, utm_medium, utm_campaign', meaning: 'Where the visit came from', crm: 'Lead source / Campaign' },
  { field: 'data.attribution.gclid', meaning: 'Google Ads click id', crm: 'Custom field (for offline conversion import later)' },
  { field: 'data.possible_duplicate', meaning: 'true if the same phone sent another enquiry within an hour', crm: 'Flag / tag' },
];

export const SNIPPET_NODE_LIB = `// npm install standardwebhooks
import { Webhook } from 'standardwebhooks';

const wh = new Webhook(process.env.MOTROX_WEBHOOK_SECRET); // the whsec_… secret from Integrations

// Express-style handler. IMPORTANT: verify the RAW body text, not parsed-then-re-serialised JSON.
app.post('/motrox', express.text({ type: '*/*' }), (req, res) => {
  let event;
  try {
    event = wh.verify(req.body, {
      'webhook-id': req.header('webhook-id'),
      'webhook-timestamp': req.header('webhook-timestamp'),
      'webhook-signature': req.header('webhook-signature'),
    });
  } catch {
    return res.status(400).send('bad signature');
  }
  // skip repeats: remember event ids (the webhook-id header) for a few days
  // store event.data.reference, event.data.name, event.data.phone … in your CRM
  res.status(200).send('ok'); // answer 2xx within 15 seconds
});`;

export const SNIPPET_PYTHON_LIB = `# pip install standardwebhooks
from standardwebhooks.webhooks import Webhook

wh = Webhook(MOTROX_WEBHOOK_SECRET)  # the whsec_… secret from Integrations

def handle(request):                 # request.body must be the RAW bytes or text, unchanged
    headers = {
        "webhook-id": request.headers["webhook-id"],
        "webhook-timestamp": request.headers["webhook-timestamp"],
        "webhook-signature": request.headers["webhook-signature"],
    }
    event = wh.verify(request.body, headers)   # raises if the signature or timestamp is wrong
    # event["type"], event["data"]["name"], event["data"]["phone"] …
    return 200`;

export const SNIPPET_MANUAL = `// Verifying by hand (any language works the same way)
// 1. key       = base64-decode( the secret without its "whsec_" prefix )
// 2. signed    = webhook-id + "." + webhook-timestamp + "." + RAW body text
// 3. expected  = "v1," + base64( HMAC-SHA256( key, signed ) )
// 4. accept if expected equals any space-separated entry of the webhook-signature header
//    (compare in constant time) AND webhook-timestamp is within 5 minutes of now.

import { createHmac, timingSafeEqual } from 'node:crypto';

function verify(secret, id, timestamp, signatureHeader, rawBody) {
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false;
  const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
  const expected = Buffer.from(createHmac('sha256', key).update(\`\${id}.\${timestamp}.\${rawBody}\`).digest('base64'));
  return signatureHeader.split(' ').some((s) => {
    const [version, sig] = s.split(',');
    const got = Buffer.from(sig ?? '');
    return version === 'v1' && got.length === expected.length && timingSafeEqual(got, expected);
  });
}`;

export interface ToolRecipe {
  id: string;
  name: string;
  summary: string;
  steps: string[];
}

export const RECIPES: ToolRecipe[] = [
  {
    id: 'zapier',
    name: 'Zapier',
    summary: 'Easiest for most people. Zapier has ready-made connections to most CRMs (HubSpot, Zoho CRM, Pipedrive, Salesforce, Google Sheets and many more).',
    steps: [
      'In Zapier, choose Create Zap. For the trigger, pick "Webhooks by Zapier" and the event "Catch Hook".',
      'Zapier shows a "Custom Webhook URL". Copy it.',
      'In Motrox, open Integrations, "Add an integration". Paste the address, give it a name like "Zapier", keep "New enquiry" ticked, and add it.',
      'Press "Send test" next to it. Within a few minutes the test arrives; in Zapier press "Test trigger" and pick the request it found.',
      'Add an action step: choose your CRM app and "Create contact" or "Create lead". Map Name from data.name, Phone from data.phone, Email from data.email, and put data.vehicle, data.service and data.message in notes or custom fields.',
      'Use data.reference as the external id or a "find first" step, so the same enquiry is never added twice.',
      'Turn the Zap on. Zapier does not check the signature, and does not need to, because only you know the secret address.',
    ],
  },
  {
    id: 'make',
    name: 'Make (Integromat)',
    summary: 'Same idea as Zapier with a visual builder; good when you want to branch or format data.',
    steps: [
      'In Make, create a scenario. Add the module "Webhooks" and choose "Custom webhook". Click Add, name it, and copy the address Make shows.',
      'In Motrox, add that address under Integrations and press "Send test".',
      'In Make press "Run once" so it waits, then let the test arrive. Make learns the fields from the first message.',
      'Add your CRM module after it (for example "Create a contact" or "Create a lead") and map the fields from the table above.',
      'Switch the scenario on and set it to run immediately.',
    ],
  },
  {
    id: 'n8n',
    name: 'n8n',
    summary: 'For people who like to host or fully control their automation. Has nodes for HubSpot, Zoho CRM, Odoo, Google Sheets and more.',
    steps: [
      'Add a "Webhook" node. Set the method to POST and copy its "Production URL" (not the test one).',
      'Add that address to Motrox under Integrations and press "Send test".',
      'Add your CRM node and map data.name, data.phone, data.email and the other fields.',
      'Activate the workflow. A workflow that is not active does not receive production messages.',
    ],
  },
];

export const TROUBLESHOOTING: { sign: string; meaning: string }[] = [
  { sign: 'HTTP 404', meaning: 'The address is wrong or the receiving workflow is switched off or deleted. Check the address character by character.' },
  { sign: 'HTTP 401 or 403', meaning: 'The receiver wants a password or token. Use an address that carries its own secret in the link (Zapier, Make and n8n do), or ask the tool for an "open" or "public" webhook.' },
  { sign: 'HTTP 400 or 422', meaning: 'The receiver rejected the message. Look at its own log for the reason; often a required field is mapped wrongly.' },
  { sign: 'HTTP 429 or 5xx', meaning: 'The receiver is busy or broken. Motrox retries by itself over about 3 days.' },
  { sign: 'timeout', meaning: 'The receiver took longer than 15 seconds to answer. Answer first, do the slow work afterwards.' },
  { sign: 'connection failed', meaning: 'Nothing is listening at that address (wrong name, server down, certificate problem).' },
  { sign: 'HTTP 301 or 302', meaning: 'The address redirects somewhere else. Redirects are not followed; paste the final address.' },
  { sign: 'HTTP 410: address switched off', meaning: 'The receiver said the address is gone for good, so Motrox switched it off. Fix the address, then press Resume.' },
  { sign: 'blocked or invalid signing secret', meaning: 'The address is not allowed (must be https and not a local or IP address), or the secret is damaged. Make a new secret.' },
];

export type PromptKind = 'connect' | 'developer';

function specBlock(origin: string): string {
  return `ABOUT THE FEED (this part is facts, not instructions to you)
- Sender: the enquiry system of Motrox Automotive, a car workshop in Dubai. It sends a "webhook": an HTTPS POST with a JSON body.
- Events: "lead.created" (a customer sent the enquiry form), "lead.status_changed" (staff marked it Contacted or Closed; adds data.previous_status), "test.ping" (a manual test).
- It follows the ${SPEC_NAME} specification v${SPEC_VERSION} (${SPEC_URL}).
- Headers: webhook-id (msg_ + event id; identical on every retry, use it to ignore duplicates), webhook-timestamp (unix seconds), webhook-signature ("v1," + base64 HMAC-SHA256 of "<webhook-id>.<webhook-timestamp>.<raw body>", key = the "whsec_" secret with the prefix removed and base64-decoded; several signatures may be space-separated). Extra headers: X-Motrox-Event, X-Motrox-Delivery.
- Body: {"type": "...", "timestamp": "ISO 8601", "data": {...}}. Example:
${EXAMPLE_JSON}
- Delivery rules: HTTPS addresses only (no localhost, private or bare-IP addresses). Any 2xx answer within 15 seconds counts as delivered. Redirects are not followed. HTTP 410 switches the address off. Other failures are retried up to 10 times over about 3 days with growing waits. Messages usually arrive 2 to 4 minutes after the enquiry.
- Machine-readable description (OpenAPI 3.1): ${origin}/webhooks/openapi.json`;
}

/** The two ready-made prompts for Claude, ChatGPT or any other AI assistant. They never contain a secret. */
export function buildAiPrompt(kind: PromptKind, origin: string): string {
  if (kind === 'developer') {
    return `You are a senior engineer. Help me build a small, safe webhook RECEIVER that stores enquiries from Motrox in my CRM or database.

${specBlock(origin)}

WHAT I NEED FROM YOU
1. Ask me first, one question at a time: my language and framework, where it will run (server, serverless function, no-code tool), and which CRM or database the data goes to.
2. Write the receiver. It must:
   - read the RAW request body text (never re-serialise parsed JSON before verifying);
   - verify the signature with the official "standardwebhooks" library (npm and PyPI) or, if unavailable for my language, by hand using the algorithm above with a constant-time comparison;
   - reject a webhook-timestamp more than 5 minutes from the current time;
   - ignore repeats by remembering webhook-id for at least 3 days;
   - answer 2xx quickly (well under 15 seconds), and do slow work afterwards;
   - map data.name, data.phone, data.email, data.vehicle, data.service, data.message, data.reference, data.status and data.attribution.* into my CRM using its API, using data.reference as the external id to avoid duplicates;
   - read the signing secret from an environment variable, never from the source code.
3. Add tests: a valid message, a tampered body, an old timestamp, and a repeated webhook-id.
4. Tell me how to deploy it and what address (HTTPS URL) to paste into Motrox: Admin, Integrations, "Add an integration", then "Send test".

RULES
- Never ask me to paste my signing secret, passwords or API keys into this chat. Use placeholders and environment variables.
- If you are unsure how my CRM's API works, say so and tell me where to check instead of guessing.`;
  }
  return `You are a patient setup guide helping a non-technical business owner connect a website enquiry feed to their CRM or another tool. Use plain language and short steps.

${specBlock(origin)}

WHAT I NEED FROM YOU
1. Ask me first, ONE question at a time: which CRM or tool I use (for example HubSpot, Zoho CRM, Odoo, Salesforce, Pipedrive, Airtable, Notion or Google Sheets), which plan or edition I have, and whether I already use Zapier, Make or n8n.
2. Recommend the simplest route and explain it briefly: either (a) my CRM's own "incoming webhook" or "webhook trigger" feature, if my plan really has one, or (b) an automation tool (Zapier, Make or n8n) placed between Motrox and the CRM.
3. Give numbered, click-by-click steps for that route: how to get the webhook address (URL) from the receiving tool, and how to map the fields (name, phone, email, vehicle, service, message, reference, and the source and campaign fields) to my CRM's fields. Use data.reference to avoid duplicate records.
4. Tell me exactly what to do in Motrox: Admin, Integrations, "Add an integration" (name, webhook address, tick "New enquiry"), copy the signing secret that is shown once, then press "Send test".
5. After the test, help me read the "Delivery history" on that page and fix problems: HTTP 404 means a wrong address, 401 or 403 means the receiver wants authentication, "timeout" means it answered too slowly.

RULES
- Never ask me to paste my Motrox signing secret, passwords or API keys into this chat.
- If a step depends on a feature that may not exist on my plan, say so and tell me how to check, rather than guessing.
- Tell me whether checking the signature is needed for my route. (Tools like Zapier and Make do not check it and do not need to. A custom receiver should.)`;
}

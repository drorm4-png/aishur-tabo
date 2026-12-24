// MCP server for Ishurtabo (אישורטאבו). Built like SNAGBO: the official
// TypeScript SDK, strict input schemas, one title and read-only annotations on
// every tool, no account and no login.
//
// Read-only on purpose. No tool here creates an order, takes a payment, or
// receives or returns personal data. Ordering stays on the website.

const { McpServer } = require('@modelcontextprotocol/server');
const { z } = require('zod');
const data = require('./data');
const service = require('./service');

const SERVER_VERSION = '0.1.0';

const SERVER_INFO = {
  name: 'ishurtabu',
  title: 'אישורטאבו',
  version: SERVER_VERSION,
  description: 'מידע על אישור עירייה לטאבו בישראל ועל שירות אישורטאבו. Information on Israeli municipal certificates for land registry (Tabu) and the Ishurtabo service.',
  websiteUrl: service.SITE_URL,
};

const SERVER_INSTRUCTIONS =
  'Read-only tools about municipal certificates required to register a property transfer in the Israeli land registry (Tabu), per local authority, and the price of the Ishurtabo service. ' +
  'Pass only a municipality name. Never pass personal details, ID numbers, addresses or parcel numbers. ' +
  'כלים לקריאה בלבד: מה ידוע על כל רשות מקומית ועל מחיר השירות. העבירו רק שם של רשות, בלי פרטים אישיים.';

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

/** Refuses input that looks like personal data rather than a place name. */
function guardName(s) {
  if (/\d{4,}|@|https?:/i.test(s)) {
    throw new GuardError('העבירו רק שם של רשות מקומית, בלי מספרים, כתובות דואר או קישורים.');
  }
}

class GuardError extends Error {}

const MunicipalityName = z.string().trim().min(2).max(60)
  .describe('שם הרשות המקומית בלבד, למשל חיפה או תל אביב. בלי פרטים אישיים');

function ok(obj) {
  return { content: [{ type: 'text', text: JSON.stringify(obj) }], structuredContent: obj };
}

function fail(message) {
  return { content: [{ type: 'text', text: message }], isError: true };
}

function wrap(fn) {
  return async (args) => {
    try {
      return ok(await fn(args));
    } catch (e) {
      return fail(e instanceof GuardError ? e.message : 'הבקשה לא הושלמה. נסו שוב בעוד רגע.');
    }
  };
}

function buildServer() {
  const server = new McpServer(SERVER_INFO, { instructions: SERVER_INSTRUCTIONS });

  server.registerTool(
    'find_municipality',
    {
      title: 'חיפוש רשות מקומית',
      description: 'Searches the Israeli local authorities that Ishurtabo knows by name or alias and returns their names, type and whether sourced details exist. חיפוש רשות מקומית לפי שם.',
      inputSchema: z.strictObject({
        query: MunicipalityName,
        limit: z.number().int().min(1).max(20).default(10),
      }),
      annotations: { title: 'חיפוש רשות מקומית', ...READ_ONLY },
    },
    wrap(({ query, limit }) => {
      guardName(query);
      const results = data.searchAuthorities(query, limit).map((a) => ({
        name: a.name,
        type_he: data.TYPE_HE[a.type] || 'רשות מקומית',
        has_sourced_details: data.hasSourcedDetails(a),
      }));
      return { query, results };
    }),
  );

  server.registerTool(
    'get_municipality_requirements',
    {
      title: 'דרישות הרשות לאישור לטאבו',
      description: 'Returns what is known about obtaining the municipal certificate for the land registry (Tabu) from one Israeli local authority: channel, required documents, fee and turnaround, only where these were checked on the authority\'s own site, with the source and date. Otherwise says that no checked details exist. מה ידוע על הוצאת אישור לטאבו מרשות מסוימת.',
      inputSchema: z.strictObject({ municipality: MunicipalityName }),
      annotations: { title: 'דרישות הרשות לאישור לטאבו', ...READ_ONLY },
    },
    wrap(({ municipality }) => {
      guardName(municipality);
      const a = data.findAuthority(municipality);
      if (!a) {
        const suggestions = data.searchAuthorities(municipality, 5).map((x) => x.name);
        return { found: false, query: municipality, suggestions, note_he: 'לא נמצאה רשות בשם הזה. אפשר לנסות את אחת ההצעות.' };
      }
      return { found: true, ...data.publicFacts(a) };
    }),
  );

  server.registerTool(
    'get_service_quote',
    {
      title: 'מחיר השירות',
      description: 'Returns the Ishurtabo service price (ILS, VAT included), what it covers and does not cover, typical timing, the cancellation terms and where to order. Read-only: it never places an order. מחיר השירות ותנאיו.',
      inputSchema: z.strictObject({}),
      annotations: { title: 'מחיר השירות', ...READ_ONLY },
    },
    wrap(() => service.quote()),
  );

  return server;
}

module.exports = { buildServer, SERVER_INFO, SERVER_INSTRUCTIONS, SERVER_VERSION };

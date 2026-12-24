// Express adapter for the MCP endpoint. Stateless, JSON responses, no session,
// no login. Mounted by server.js only when MCP_ENABLED=1.
//
// Browser pages from other sites are refused (Origin check). Requests from
// agents such as Claude carry no Origin and pass. Nothing about the request is
// logged or stored here.

const { createMcpHandler, originValidationResponse } = require('@modelcontextprotocol/server');
const { buildServer } = require('./server');

const ALLOWED_ORIGIN_HOSTS = ['ishurtabu.co.il', 'www.ishurtabu.co.il', 'claude.ai', 'claude.com', 'localhost', '127.0.0.1'];

const handler = createMcpHandler(() => buildServer(), { responseMode: 'json' });

function toRequest(req) {
  const url = `http://${req.headers.host || 'localhost'}${req.originalUrl || req.url}`;
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (Array.isArray(v)) v.forEach((x) => headers.append(k, x));
    else if (typeof v === 'string') headers.set(k, v);
  }
  let body;
  if (!['GET', 'HEAD'].includes(req.method)) {
    if (req.rawBody) body = req.rawBody;
    else if (req.body !== undefined && typeof req.body === 'object') body = JSON.stringify(req.body);
  }
  return new Request(url, { method: req.method, headers, body });
}

async function send(res, response) {
  res.status(response.status);
  response.headers.forEach((v, k) => res.setHeader(k, v));
  res.send(Buffer.from(await response.arrayBuffer()));
}

function mcpExpressHandler() {
  return async (req, res, next) => {
    try {
      const request = toRequest(req);
      const bad = originValidationResponse(request, ALLOWED_ORIGIN_HOSTS);
      if (bad) return send(res, bad);
      return send(res, await handler.fetch(request));
    } catch (e) {
      return next(e);
    }
  };
}

module.exports = { mcpExpressHandler, ALLOWED_ORIGIN_HOSTS };

/**
 * Route builder: registers Express handlers *and* records OpenAPI 3.1 metadata from the
 * same zod schemas that validate the request - documentation cannot drift from code.
 */
import { z } from 'zod';
import { authorize } from '../security/session-guard.js';
import { validate } from './toolkit.js';

const registry = [];

export function routeTable(router, basePath, tag) {
  const add = (method) => (path, spec, ...handlers) => {
    registry.push({ method, path: path === '/' ? basePath : `${basePath}${path}`, tag, ...spec });
    // order matters: authorise first, then rate-limit, then accept files, then validate
    const chain = [];
    if (spec.roles) chain.push(authorize(spec.roles));
    if (spec.limit) chain.push(spec.limit);
    if (spec.upload) chain.push(...[].concat(spec.upload));
    if (spec.body || spec.query || spec.params) chain.push(validate({ body: spec.body, query: spec.query, params: spec.params }));
    router[method](path, ...chain, ...handlers);
  };
  return { get: add('get'), post: add('post'), put: add('put'), patch: add('patch'), delete: add('delete') };
}

function jsonSchema(schema) {
  if (!schema) return undefined;
  try {
    return z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' });
  } catch {
    return { type: 'object' };
  }
}

function parameters(spec) {
  const out = [];
  for (const [location, schema] of [['path', spec.params], ['query', spec.query]]) {
    const json = jsonSchema(schema);
    for (const [name, prop] of Object.entries(json?.properties ?? {})) {
      out.push({ name, in: location, required: location === 'path' || (json.required ?? []).includes(name), schema: prop });
    }
  }
  return out;
}

export function buildOpenApi({ version }) {
  const paths = {};
  for (const route of registry) {
    const path = route.path.replace(/:(\w+)/g, '{$1}');
    paths[path] ??= {};
    const operation = {
      tags: [route.tag],
      summary: route.summary,
      description: route.description,
      parameters: parameters(route),
      responses: {
        [route.status ?? 200]: { description: route.responseDescription ?? 'Success' },
        default: { description: 'Problem Details (RFC 9457)', content: { 'application/problem+json': { schema: { $ref: '#/components/schemas/Problem' } } } },
      },
    };
    if (route.public) operation.security = [];
    if (route.roles) operation['x-roles'] = [].concat(route.roles).flat();
    if (route.body) {
      operation.requestBody = { required: true, content: { 'application/json': { schema: jsonSchema(route.body) } } };
    }
    if (route.upload) operation.requestBody = { content: { 'multipart/form-data': { schema: { type: 'object' } } } };
    paths[path][route.method] = operation;
  }
  return {
    openapi: '3.1.0',
    info: {
      title: 'PRISM API',
      version,
      description: 'Procurement Record Ingestion, Structuring & Monitoring - control-plane REST API.',
    },
    servers: [{ url: '/' }],
    security: [{ cookieAuth: [], csrfToken: [] }],
    components: {
      securitySchemes: {
        cookieAuth: { type: 'apiKey', in: 'cookie', name: 'prism_at' },
        csrfToken: { type: 'apiKey', in: 'header', name: 'X-CSRF-Token' },
      },
      schemas: {
        Problem: {
          type: 'object',
          properties: {
            type: { type: 'string' }, title: { type: 'string' }, status: { type: 'integer' }, detail: { type: 'string' },
            code: { type: 'string' }, instance: { type: 'string' }, requestId: { type: 'string' },
            errors: { type: 'array', items: { type: 'object' } },
          },
        },
      },
    },
    paths,
  };
}

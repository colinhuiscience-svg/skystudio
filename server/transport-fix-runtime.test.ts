import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import { DrizzleQueryError } from 'drizzle-orm/errors';

const mock = vi.hoisted(() => ({
  listPublishedArticles: vi.fn(),
  saveDraft: vi.fn(),
  savePaper: vi.fn(),
  safeSelfUser: vi.fn((u: any) => u ? { id: u.id, name: u.name } : null),
  getUserById: vi.fn(),
  assertTeamAccess: vi.fn(),
  listTeamMessages: vi.fn(),
  isOwnerRequest: vi.fn(),
  createContext: vi.fn(),
  createConnection: vi.fn(() => { throw new Error('DB CONNECTION FORBIDDEN'); }),
  user: { id: 42, role: 'user', name: 'Synthetic student', sessionVersion: 7 },
}));
vi.mock('./db', () => ({ ...mock, ACTIVATION_EVENT_SOURCES: ['studio'] }));
vi.mock('./ai', () => ({
  conciergeReply: () => { throw new Error('AI FORBIDDEN'); },
  evaluateFocus: () => { throw new Error('AI FORBIDDEN'); },
  reviewFeedback: () => { throw new Error('AI FORBIDDEN'); },
  conciergeProviderStatus: () => ({ configured: false, reachability: 'not_verified' }),
}));
vi.mock('./emailAuth', () => ({}));
vi.mock('./stripe', () => ({
  PRODUCTS: {}, handleStripeWebhook: () => { throw new Error('PAYMENT FORBIDDEN'); },
}));
vi.mock('./beta', () => ({
  isOwnerRequest: mock.isOwnerRequest, getPhase: async () => 'beta',
}));
vi.mock('./betaModeration', () => ({}));
vi.mock('./_core/context', () => ({
  createContext: mock.createContext,
}));
vi.mock('./_core/oauth', () => ({ registerOAuthRoutes: vi.fn() }));
vi.mock('./_core/vite', () => ({ serveStatic: vi.fn(), setupVite: vi.fn() }));
vi.mock('mysql2/promise', () => ({ createConnection: mock.createConnection }));

import { createRuntimeApp, createApiRateLimiter, createTrpcAdmission, normalizeRequestMediaType, runtimeErrorHandler, API_BODY_LIMIT_BYTES, API_MAX_BATCH_ITEMS, API_MAX_INFLIGHT_ITEMS } from './_core/index';
import { appRouter } from './routers';
import { apiFetch } from '../client/src/lib/apiFetch';

// Real Express application/real tRPC adapter, but no listener, outbound request,
// SQL, email, payment, or AI. IncomingMessage and ServerResponse stay in memory.
async function request(app: any, url: string, options: { method?: string; body?: string; headers?: Record<string,string>; capture?: (req: any, res: any) => void } = {}) {
  const req = new IncomingMessage(new Socket());
  // A consumed synthetic stream has no real keep-alive socket. Do not turn its
  // normal end-of-body into a client disconnect before the resolver completes.
  (req as any)._readableState.autoDestroy = false;
  req.url = url;
  req.method = options.method || 'GET';
  req.headers = { host: 'memory.invalid', ...options.headers };
  if (options.body !== undefined) req.headers['content-length'] = String(Buffer.byteLength(options.body));
  const res = new ServerResponse(req);
  const chunks: Buffer[] = [];
  let finish!: (value: any) => void;
  const done = new Promise<any>(resolve => { finish = resolve; });
  Object.assign(res, {
    write(chunk: any) { chunks.push(Buffer.from(chunk)); return true; },
    end(chunk?: any) {
      if (chunk) chunks.push(Buffer.from(chunk));
      const body = Buffer.concat(chunks).toString();
      finish({ status: res.statusCode, headers: res.getHeaders(), body });
      res.emit('finish');
      return res;
    },
  });
  options.capture?.(req, res);
  app.handle(req, res);
  if (options.body !== undefined) req.push(Buffer.from(options.body));
  req.push(null);
  return done;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('DATABASE_URL', '');
  vi.stubEnv('NODE_ENV', 'test');
  vi.stubEnv('SKY_PUBLIC_ORIGIN', '');
  vi.stubEnv('SKY_ALLOWED_ORIGINS', '');
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('OUTBOUND FETCH FORBIDDEN'); }));
  mock.listPublishedArticles.mockResolvedValue([]);
  mock.saveDraft.mockResolvedValue(4);
  mock.savePaper.mockResolvedValue({ id: 4 });
  mock.isOwnerRequest.mockResolvedValue(false);
  mock.createContext.mockImplementation(async ({ req, res }) => ({ req, res, user: mock.user }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.useRealTimers(); });

const expectedPostHeaders = { 'content-type': 'application/json', origin: 'https://sky-studio.manus.space' };
const payload = (input: any) => JSON.stringify({ json: input });
const caller = () => appRouter.createCaller({ user: mock.user as any, req: {headers:{}} as any, res:{} as any });

describe('transport-fix confirmed boundary regressions', () => {
  it('CACHE_CASE: every reachable case variant of a personalized API is no-store', async () => {
    const app = createRuntimeApp();
    const normal = await request(app, '/api/trpc/auth.me');
    const variant = await request(app, '/API/trpc/auth.me');
    console.log('CACHE_CASE evidence', { normal, variant });
    expect(normal.status).toBe(200);
    expect(normal.headers['cache-control']).toBe('no-store');
    expect(variant.status).toBe(200);
    expect(variant.body).toContain('Synthetic student');
    expect(variant.headers['cache-control']).toBe('no-store');
  });

  it('BATCH_BUDGET: one HTTP request cannot amplify the 180-request allowance into 250 DB reads', async () => {
    const app = createRuntimeApp();
    const result = await request(app, '/api/trpc/' + Array(250).fill('articles.list').join(',') + '?batch=1');
    console.log('BATCH_BUDGET evidence', { status: result.status, calls: mock.listPublishedArticles.mock.calls.length, bytes: result.body.length });
    // The original <=180 behavior assertion stays; rejected oversized batches
    // now also must dispatch zero work and return an explicit bounded response.
    expect(result.status).toBe(429);
    expect(result.body).toContain('BATCH_LIMIT_EXCEEDED');
    expect(mock.listPublishedArticles.mock.calls.length).toBeLessThanOrEqual(180);
    expect(mock.listPublishedArticles).not.toHaveBeenCalled();
  });

  it('SAFE_TRPC_ERROR: production tRPC errors do not expose real Drizzle SQL and private parameters', async () => {
    // Error construction is real; no SQL operation occurs. Use the real router's
    // production formatter config to verify this is not merely dev stack output.
    const { getErrorShape, getTRPCErrorFromUnknown } = await import('@trpc/server/unstable-core-do-not-import');
    const queryError = new DrizzleQueryError(
      'update articles set body = ? where id = ? and authorId = ?',
      ['SYNTHETIC_PRIVATE_DRAFT', 4, 42], new Error('ER_TABLEACCESS_DENIED_ERROR'),
    );
    mock.saveDraft.mockRejectedValue(queryError);
    const error = await caller().articles.saveDraft({id:4, body:'synthetic'}).catch(e => e);
    const shape = getErrorShape({
      config: { ...appRouter._def._config, isDev: false },
      error: getTRPCErrorFromUnknown(error), type:'mutation', path:'articles.saveDraft', input:undefined, ctx:undefined,
    });
    console.log('SAFE_TRPC_ERROR evidence', shape);
    expect(JSON.stringify(shape)).not.toMatch(/update articles|SYNTHETIC_PRIVATE_DRAFT|params:/);
  });

  it('MEDIA_STATUS: unsupported input encodings retain a safe 415 instead of an internal failure', async () => {
    const app = createRuntimeApp();
    const result = await request(app, '/api/trpc/articles.saveDraft', {
      method:'POST', headers:{...expectedPostHeaders, 'content-type':'application/json; charset=iso-8859-1'},
      body:payload({body:'synthetic'}),
    });
    console.log('MEDIA_STATUS evidence', result);
    expect(result.status).toBe(415);
    expect(mock.saveDraft).not.toHaveBeenCalled();
  });

  it('MEDIA_CASE: valid case-insensitive application/json is accepted consistently by Express and tRPC', async () => {
    const result = await request(createRuntimeApp(), '/api/trpc/articles.saveDraft', {
      method:'POST', headers:{...expectedPostHeaders, 'content-type':'Application/JSON'},
      body:payload({body:'synthetic'}),
    });
    console.log('MEDIA_CASE evidence', {status:result.status,body:result.body});
    expect(result.status).toBe(200);
    expect(mock.saveDraft).toHaveBeenCalledOnce();
    expect(result.body).toContain('"json":4');
  });

  it('API_NOT_FOUND: unknown API paths never fall through to HTML', async () => {
    const result=await request(createRuntimeApp(),'/api/does-not-exist');
    console.log('API_NOT_FOUND evidence',{status:result.status,type:result.headers['content-type'],body:result.body.slice(0,100)});
    expect(result.status).toBe(404);
    expect(result.headers['content-type']).toContain('application/json');
  });

  it('HTML_CASE: case-insensitive HTML fallback detection retries a transient valid MIME response', async () => {
    vi.useFakeTimers();
    const transport=vi.fn().mockResolvedValueOnce(new Response('<html>Preview restart</html>',{headers:{'content-type':'Text/HTML'}})).mockResolvedValueOnce(new Response('{"ok":true}',{headers:{'content-type':'application/json'}}));
    vi.stubGlobal('fetch',transport);
    const pending=apiFetch('https://memory.invalid/api/trpc/auth.me');
    await vi.advanceTimersByTimeAsync(180);
    const result=await pending;
    console.log('HTML_CASE evidence',{calls:transport.mock.calls.length,type:result.headers.get('content-type')});
    expect(transport).toHaveBeenCalledTimes(2);
    expect(result.headers.get('content-type')).toBe('application/json');
  });

  it('transport-fix real in-flight admission caps held DB work before context and survives premature response close', async () => {
    const app = createRuntimeApp();
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    mock.listPublishedArticles.mockImplementation(async () => { await held; return []; });
    const url = '/api/trpc/' + Array(API_MAX_BATCH_ITEMS).fill('articles.list').join(',') + '?batch=1';
    const responses: any[] = [];
    const pending = Array.from({ length: API_MAX_INFLIGHT_ITEMS / API_MAX_BATCH_ITEMS }, () => request(app, url, { capture: (_req, res) => responses.push(res) }));
    let overflow: Promise<any> | undefined;
    try {
      await vi.waitFor(() => expect(mock.listPublishedArticles).toHaveBeenCalledTimes(API_MAX_INFLIGHT_ITEMS));
      responses[0].emit('close');
      overflow = request(app, url);
      const denied = await Promise.race([overflow, new Promise(resolve => setImmediate(() => resolve({ status: 'OVER_ADMITTED' })))]);
      expect(denied.status).toBe(503);
      expect(denied.body).toContain('API_BUSY');
      expect(mock.createContext).toHaveBeenCalledTimes(6);
      expect(mock.listPublishedArticles).toHaveBeenCalledTimes(API_MAX_INFLIGHT_ITEMS);
    } finally { release(); await Promise.all([...pending, ...(overflow ? [overflow] : [])]); }
    await new Promise(resolve => setImmediate(resolve));
    expect((await request(app, '/api/trpc/articles.list')).status).toBe(200);
  });

});

describe('transport-fix negative controls', () => {
  it('malformed JSON is safe 400, oversize JSON is safe 413; neither calls DB', async () => {
    for (const [body,status] of [['{',400], [payload({body:'x'.repeat(API_BODY_LIMIT_BYTES)}),413]] as const) {
      const result = await request(createRuntimeApp(), '/api/trpc/articles.saveDraft', {method:'POST', headers:expectedPostHeaders, body});
      expect(result.status).toBe(status);
      expect(result.body).not.toContain('"body"');
    }
    expect(mock.saveDraft).not.toHaveBeenCalled();
  });
  it('no-store, trusted CORS, CSRF denial and GET mutation method refusal are active', async () => {
    const app = createRuntimeApp();
    const csrf = await request(app, '/api/trpc/articles.saveDraft', {method:'POST', body:payload({body:'x'}), headers:{'content-type':'application/json',origin:'https://evil.invalid'}});
    expect(csrf.status).toBe(403);
    expect(csrf.body).toContain('CSRF_ORIGIN_REJECTED');
    const getMutation = await request(app, '/api/trpc/articles.saveDraft?input=' + encodeURIComponent(payload({body:'x'})));
    expect(getMutation.status).toBe(405);
    expect(mock.saveDraft).not.toHaveBeenCalled();
    const health = await request(app, '/api/health', {headers:{origin:'https://sky-studio.manus.space'}});
    expect(health.headers['access-control-allow-origin']).toBe('https://sky-studio.manus.space');
    expect(health.headers['cache-control']).toBe('no-store');
    expect(health.body).not.toMatch(/DSN|password|token|secret/i);
  });
  it('canonical per-IP limiter counts request paths and ignores forwarded IP spoofing', () => {
    const limit = createApiRateLimiter({maxRequests:2});
    const next = vi.fn();
    let code=200; const res:any={setHeader:vi.fn(),status(n:number){code=n;return res;},json:vi.fn()};
    for(let i=0;i<3;i++) limit({ip:'192.0.2.1',headers:{'x-forwarded-for':`198.51.100.${i}`}} as any,res,next);
    expect(next).toHaveBeenCalledTimes(2);
    expect(code).toBe(429);
  });
  it('admin and owner denials fail closed without querying protected data', async () => {
    await expect(caller().moderation.reports()).rejects.toThrow('FORBIDDEN');
    await expect(caller().owner.reviewQueue()).rejects.toThrow('OWNER_ACCESS_REQUIRED');
    expect(mock.isOwnerRequest).toHaveBeenCalledOnce();
  });
  it('client distinguishes caller cancellation from timeout without replaying a POST', async () => {
    vi.useFakeTimers();
    const fetchMock=vi.fn(() => new Promise(() => {}));
    vi.stubGlobal('fetch',fetchMock);
    const c=new AbortController();
    const reason=new DOMException('synthetic stop','AbortError');
    const result=apiFetch('https://memory.invalid/api/trpc/articles.saveDraft',{method:'POST',signal:c.signal}).catch(e=>e);
    c.abort(reason);
    expect(await result).toBe(reason);
    expect(fetchMock).toHaveBeenCalledOnce();
  });
  it('no actual outbound fetch or database connection was made', () => {
    expect(process.env.DATABASE_URL).toBe('');
    expect(mock.createConnection).not.toHaveBeenCalled();
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});


describe('transport-fix admission and serialization edges', () => {
  it('case/query/trailing API boundaries remain no-store and terminal JSON before SPA, without claiming /apiary', async () => {
    const app = createRuntimeApp();
    app.use((_req: any, res: any) => { res.type('html').status(200).send('SPA_FIXTURE'); });
    for (const path of ['/API/trpc/auth.me?fixture=1', '/aPi/health/', '/api?fixture=1', '/API/', '/API/missing?fixture=1']) {
      const result = await request(app, path);
      expect(result.headers['cache-control']).toBe('no-store');
      expect(result.headers['content-type']).toContain('application/json');
      expect(result.body).not.toContain('SPA_FIXTURE');
    }
    const spa = await request(app, '/apiary');
    expect(spa.body).toBe('SPA_FIXTURE');
    expect(spa.headers['cache-control']).toBeUndefined();
  });
  it('encoded oversized paths and POST batches fail before context or any resolver', async () => {
    const app = createRuntimeApp();
    const path = '/API/trpc/' + Array(11).fill('articles.list').join('%2C') + '?batch=1';
    expect((await request(app, path)).status).toBe(429);
    const post = '/api/trpc/' + Array(11).fill('articles.saveDraft').join(',') + '?batch=1';
    expect((await request(app, post, { method: 'POST', headers: expectedPostHeaders, body: JSON.stringify({}) })).status).toBe(429);
    expect(mock.createContext).not.toHaveBeenCalled();
    expect(mock.listPublishedArticles).not.toHaveBeenCalled();
    expect(mock.saveDraft).not.toHaveBeenCalled();
  });
  it('exactly eighteen ten-item batches consume the 180 procedure budget; the next batch runs zero work', async () => {
    const app = createRuntimeApp();
    const url = '/api/trpc/' + Array(10).fill('articles.list').join(',') + '?batch=1';
    for (let i = 0; i < 18; i++) {
      const allowed = await request(app, url);
      expect(allowed.status).toBe(200);
      expect(JSON.parse(allowed.body)).toHaveLength(10);
    }
    expect(mock.listPublishedArticles).toHaveBeenCalledTimes(180);
    const denied = await request(app, url);
    expect(denied.status).toBe(429);
    expect(Number(denied.headers['retry-after'])).toBeGreaterThan(0);
    expect(mock.listPublishedArticles).toHaveBeenCalledTimes(180);
    expect(mock.createContext).toHaveBeenCalledTimes(18);
  });
  it('mixed single and batch requests spend weight atomically; socket identity beats spoofed req.ip', () => {
    const limiter = createApiRateLimiter({ maxRequests: 3 });
    const next = vi.fn();
    const res: any = { setHeader: vi.fn(), status: vi.fn(() => res), json: vi.fn() };
    const req = (path: string, i: number) => ({ originalUrl: path, socket: { remoteAddress: '192.0.2.3' }, ip: `198.51.100.${i}`, headers: { 'x-forwarded-for': `203.0.113.${i}` } });
    limiter(req('/api/trpc/articles.list,articles.list?batch=1', 1) as any, res, next);
    limiter(req('/api/trpc/articles.list,articles.list?batch=1', 2) as any, res, next);
    limiter(req('/api/trpc/articles.list', 3) as any, res, next);
    limiter(req('/api/trpc/articles.list', 4) as any, res, next);
    expect(next).toHaveBeenCalledTimes(2);
    expect(res.status).toHaveBeenCalledWith(429);
  });
  it('JSON media normalization preserves parameter values; unsupported encoding is safely 415', async () => {
    const req: any = { headers: { 'content-type': 'Application/JSON; charset=UTF-8; fixture=MiXeD' } };
    const next = vi.fn();
    normalizeRequestMediaType(req, {} as any, next);
    expect(req.headers['content-type']).toBe('application/json; charset=UTF-8; fixture=MiXeD');
    expect(next).toHaveBeenCalledOnce();
    const result = await request(createRuntimeApp(), '/api/trpc/articles.saveDraft', { method: 'POST', headers: { ...expectedPostHeaders, 'content-encoding': 'fixture-unsupported' }, body: payload({ body: 'synthetic' }) });
    expect(result.status).toBe(415);
    expect(result.body).toBe('{"error":"UNSUPPORTED_REQUEST_ENCODING"}');
    expect(mock.saveDraft).not.toHaveBeenCalled();
  });
  it('real dev and production formatters retain safe contracts/status but never stacks, arbitrary SQL, or uppercase driver codes', async () => {
    const { getErrorShape, getTRPCErrorFromUnknown } = await import('@trpc/server/unstable-core-do-not-import');
    const { TRPCError } = await import('@trpc/server');
    const examples = [
      ['DRAFT_CONFLICT', 'DRAFT_CONFLICT'], ['NOTE_CONFLICT', 'NOTE_CONFLICT'], ['AI_CREDITS_EXHAUSTED:2027-01-08T00:00:00.000Z', 'AI_CREDITS_EXHAUSTED:2027-01-08T00:00:00.000Z'],
      ['CONCIERGE_PROVIDER_ERROR:AI_CREDIT_RETURNED', 'CONCIERGE_PROVIDER_ERROR:AI_CREDIT_RETURNED'], ['CONCIERGE_PROVIDER_ERROR:AI_CREDIT_NOT_RETURNED', 'CONCIERGE_PROVIDER_ERROR:AI_CREDIT_NOT_RETURNED'], ['CONCIERGE_PROVIDER_ERROR:AI_CREDIT_RETURN_UNKNOWN', 'CONCIERGE_PROVIDER_ERROR:AI_CREDIT_RETURN_UNKNOWN'],
      ['CONCIERGE_PROVIDER_ERROR:returned', 'CONCIERGE_PROVIDER_ERROR'], ['CONCIERGE_PROVIDER_ERROR:not_returned', 'CONCIERGE_PROVIDER_ERROR'], ['CONCIERGE_PROVIDER_ERROR:unknown', 'CONCIERGE_PROVIDER_ERROR'],
      ['CONCIERGE_PROVIDER_ERROR:AI_CREDIT_RETURNED:secret', 'CONCIERGE_PROVIDER_ERROR'],
      ['CONCIERGE_PROVIDER_ERROR:SYNTHETIC_PRIVATE_QUERY', 'CONCIERGE_PROVIDER_ERROR'], ['ER_TABLEACCESS_DENIED_ERROR', 'CONFLICT'], ['select SYNTHETIC_PRIVATE_VALUE', 'CONFLICT'],
    ];
    for (const isDev of [true, false]) for (const [message, expected] of examples) {
      const error = new TRPCError({ code: 'CONFLICT', message, cause: new Error('SYNTHETIC_PRIVATE_CAUSE') });
      const shape = getErrorShape({ config: { ...appRouter._def._config, isDev }, error: getTRPCErrorFromUnknown(error), type: 'mutation', path: 'articles.saveDraft', input: undefined, ctx: undefined });
      expect(shape.message).toBe(expected);
      expect(shape.data.httpStatus).toBe(409);
      expect(shape.data.code).toBe('CONFLICT');
      expect(shape.data).not.toHaveProperty('stack');
      expect(JSON.stringify(shape)).not.toMatch(/SYNTHETIC_PRIVATE|ER_TABLEACCESS|select /);
    }
    const forbidden = await request(createRuntimeApp(), '/api/trpc/articles.saveDraft', { method: 'POST', headers: expectedPostHeaders, body: payload({ body: 'synthetic' }) });
    expect(forbidden.status).toBe(200);
  });
  it('unknown real resolver failures return sanitized JSON in development as well as production', async () => {
    mock.saveDraft.mockRejectedValue(new Error('SQL SYNTHETIC_PRIVATE_VALUE'));
    const result = await request(createRuntimeApp(), '/api/trpc/articles.saveDraft', { method: 'POST', headers: expectedPostHeaders, body: payload({ body: 'synthetic' }) });
    expect(result.status).toBe(500);
    expect(result.body).toContain('INTERNAL_SERVER_ERROR');
    expect(result.body).not.toMatch(/SYNTHETIC_PRIVATE|SQL|stack/);
  });
  it('admission releases slots after both success and failure, not early close, without a queued wait', async () => {
    let resolve!: () => void;
    let reject!: (error: Error) => void;
    const handler = vi.fn().mockImplementationOnce(() => new Promise<void>(r => { resolve = r; })).mockImplementationOnce(() => new Promise<void>((_r, j) => { reject = j; })).mockResolvedValue(undefined);
    const admission = createTrpcAdmission(handler, { maxInflight: 1 });
    const req: any = { originalUrl: '/api/trpc/articles.list' };
    const res: any = { setHeader: vi.fn(), status: vi.fn(() => res), json: vi.fn() };
    const next = vi.fn();
    admission(req, res, next);
    admission(req, res, next);
    expect(handler).toHaveBeenCalledOnce();
    expect(res.status).toHaveBeenCalledWith(503);
    resolve(); await Promise.resolve(); await Promise.resolve();
    admission(req, res, next);
    expect(handler).toHaveBeenCalledTimes(2);
    reject(new Error('synthetic failure')); await Promise.resolve(); await Promise.resolve();
    expect(next).toHaveBeenCalledOnce();
    admission(req, res, next);
    expect(handler).toHaveBeenCalledTimes(3);
  });
  it('raw terminal API JSON errors are never replayed even by GET fallback handling', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{"error":"API_NOT_FOUND"}', { status: 404, headers: { 'content-type': 'Application/JSON' } }));
    vi.stubGlobal('fetch', fetchMock);
    expect((await apiFetch('https://memory.invalid/API/missing')).status).toBe(404);
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});

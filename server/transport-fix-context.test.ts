import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mock = vi.hoisted(() => ({
  getUserByOpenId: vi.fn(), getPhase: vi.fn(), getDb: vi.fn(),
  post: vi.fn(() => { throw new Error('OUTBOUND HTTP FORBIDDEN'); }),
  user: {id:42,openId:'email:synthetic',name:'Synthetic',loginMethod:'email',passwordHash:'synthetic-only',email:'synthetic@example.invalid',emailVerifiedAt:new Date(),sessionVersion:7,betaInviteId:1},
}));
vi.mock('./db', () => ({getUserByOpenId:mock.getUserByOpenId,getDb:mock.getDb}));
vi.mock('./beta', () => ({getPhase:mock.getPhase}));
vi.mock('./_core/env', () => ({ENV:{appId:'synthetic-project',cookieSecret:'synthetic-only',oAuthServerUrl:''}}));
vi.mock('axios', () => ({default:{create:()=>({post:mock.post})}}));
import { sdk } from './_core/sdk';
import { createContext } from './_core/context';
import { publicProcedure, protectedProcedure, router } from './_core/trpc';
import { fetchRequestHandler } from '@trpc/server/adapters/fetch';
const probe = router({ me:publicProcedure.query(({ctx})=>ctx.user), private:protectedProcedure.query(()=>({ok:true})) });
const req:any={path:'/api/trpc',headers:{cookie:'webdev_app_session=synthetic'},socket:{remoteAddress:'192.0.2.1'}};
async function call(path:string) {
  return fetchRequestHandler({endpoint:'/api/trpc',req:new Request('https://memory.invalid/api/trpc/'+path),router:probe,
    createContext:()=>createContext({req,res:{} as any} as any)});
}
beforeEach(()=>{
  vi.clearAllMocks();
  vi.stubEnv('DATABASE_URL','');
  vi.stubGlobal('fetch',vi.fn(()=>{throw new Error('OUTBOUND FETCH FORBIDDEN');}));
  vi.spyOn(sdk,'verifySession').mockResolvedValue({openId:'email:synthetic',appId:'synthetic-project',name:'Synthetic',sessionVersion:7});
  mock.getDb.mockResolvedValue({synthetic:true});
  mock.getPhase.mockResolvedValue('beta');
  mock.getUserByOpenId.mockResolvedValue(mock.user);
});
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();vi.unstubAllEnvs();});
describe('transport-fix auth outage classification',()=>{
  it.each(['private','me'])('AUTH_OUTAGE: DB failure is unavailable, not unauthenticated, for %s',async(path)=>{
    mock.getUserByOpenId.mockRejectedValue(new Error('SYNTHETIC_DB_CONNECTION_TIMEOUT'));
    const result=await call(path);
    const text=await result.text();
    console.log('AUTH_OUTAGE evidence',{path,status:result.status,body:text});
    expect(text).not.toContain('SYNTHETIC_DB_CONNECTION_TIMEOUT');
    expect(result.status).toBe(503);
  });
  it('still rejects missing credentials and revoked sessions without exposing secrets',async()=>{
    vi.mocked(sdk.verifySession).mockResolvedValueOnce(null);
    expect((await call('private')).status).toBe(401);
    mock.getUserByOpenId.mockResolvedValue({...mock.user,sessionVersion:8});
    expect((await call('private')).status).toBe(401);
    expect(mock.post).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(process.env.DATABASE_URL).toBe('');
  });
  it('returns verified sessions normally without provider calls',async()=>{
    expect((await call('private')).status).toBe(200);
    expect(mock.post).not.toHaveBeenCalled();
  });
});


describe('transport-fix precise authentication failure edges', () => {
  it.each(['private', 'me'])('unavailable handle remains a safe 503 rather than USER_NOT_FOUND for %s', async path => {
    mock.getDb.mockResolvedValue(null);
    mock.getUserByOpenId.mockResolvedValue(undefined);
    const result = await call(path);
    expect(result.status).toBe(503);
    expect(await result.text()).toContain('AUTH_SERVICE_UNAVAILABLE');
    expect(mock.getUserByOpenId).not.toHaveBeenCalled();
    expect(mock.post).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
  it.each(['private', 'me'])('phase persistence outage remains safely unavailable for %s', async path => {
    mock.getPhase.mockRejectedValue(new Error('SYNTHETIC_PRIVATE_PHASE_SQL'));
    const result = await call(path);
    const text = await result.text();
    expect(result.status).toBe(503);
    expect(text).toContain('AUTH_SERVICE_UNAVAILABLE');
    expect(text).not.toMatch(/SYNTHETIC_PRIVATE|stack/);
  });
  it.each([
    undefined,
    { ...mock.user, email: null },
    { ...mock.user, emailVerifiedAt: null },
    { ...mock.user, loginMethod: 'google' },
    { ...mock.user, betaInviteId: null },
    { ...mock.user, sessionVersion: 8 },
  ])('absent/retired/unverified/unbound/revoked identity still denies without successful authorization', async user => {
    mock.getUserByOpenId.mockResolvedValue(user);
    expect((await call('private')).status).toBe(401);
    const me = await call('me');
    expect(me.status).toBe(200);
    expect(await me.text()).toContain('null');
    expect(mock.post).not.toHaveBeenCalled();
  });
  it('missing session version stays denied without re-provisioning', async () => {
    vi.mocked(sdk.verifySession).mockResolvedValue({ openId: 'email:synthetic', appId: 'synthetic-project', name: 'Synthetic' });
    expect((await call('private')).status).toBe(401);
  });
  it('unexpected JWT verification error stays unavailable instead of clearing identity', async () => {
    vi.mocked(sdk.verifySession).mockRejectedValue(new Error('SYNTHETIC_PRIVATE_VERIFIER_ERROR'));
    const result = await call('private');
    const text = await result.text();
    expect(result.status).toBe(503);
    expect(text).not.toMatch(/SYNTHETIC_PRIVATE|stack/);
    expect(mock.getDb).not.toHaveBeenCalled();
  });
  it('real malformed JWT remains a deliberate credential denial', async () => {
    vi.mocked(sdk.verifySession).mockRestore();
    expect(await sdk.verifySession('synthetic-not-a-jwt')).toBeNull();
    expect((await call('private')).status).toBe(401);
    expect(mock.getDb).not.toHaveBeenCalled();
    expect(mock.post).not.toHaveBeenCalled();
  });
  it('real verifier missing-secret/configuration failure propagates to safe context unavailable', async () => {
    vi.mocked(sdk.verifySession).mockRestore();
    vi.spyOn(sdk as any, 'getSessionSecret').mockImplementation(() => { throw new Error('SYNTHETIC_SECRET_UNAVAILABLE'); });
    const result = await call('private');
    const text = await result.text();
    expect(result.status).toBe(503);
    expect(text).toContain('AUTH_SERVICE_UNAVAILABLE');
    expect(text).not.toContain('SYNTHETIC_SECRET_UNAVAILABLE');
    expect(mock.getDb).not.toHaveBeenCalled();
  });
});

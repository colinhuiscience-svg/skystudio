// AUTH-FIX audit regressions. Run with DATABASE_URL='' node this-file.mjs.
// Uses the available tsc CLI (no project configuration or dependency imports).
// The compiler emits only selected real source; every DB/service boundary is injected.
import assert from 'node:assert/strict';
import { readFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { runInNewContext } from 'node:vm';
import * as crypto from 'node:crypto';
import * as util from 'node:util';

assert.equal(process.env.DATABASE_URL, '', 'DATABASE_URL must explicitly be empty');
const root = resolve(process.env.AUTH_FIX_SOURCE_ROOT || resolve(dirname(fileURLToPath(import.meta.url)), '..'));
const output = process.env.AUTH_FIX_BUILD_DIR ? resolve(process.env.AUTH_FIX_BUILD_DIR) : mkdtempSync(resolve(tmpdir(), 'sky-auth-regression-'));
mkdirSync(output, { recursive: true });
const globalsPath = resolve(output, 'auth-fix-globals.d.ts');
writeFileSync(globalsPath, ['interface Array<T> {}', 'interface Boolean {}', 'interface CallableFunction {}', 'interface Function {}', 'interface IArguments {}', 'interface NewableFunction {}', 'interface Number {}', 'interface Object {}', 'interface RegExp {}', 'interface String {}'].join('\n') + '\n');
const selected = ['server/emailAuth.ts', 'client/src/pages/Auth.tsx', 'client/src/pages/VerifyEmail.tsx', 'shared/validation.ts'];
const compile = spawnSync('tsc', ['--noCheck', '--noResolve', '--noLib', '--typeRoots', output, '--target', 'ES2022', '--module', 'commonjs', '--jsx', 'react-jsx', '--rootDir', root, '--outDir', output, globalsPath, ...selected.map(path => resolve(root, path))], { cwd: output, encoding: 'utf8', env: { ...process.env, DATABASE_URL: '' } });
assert.equal(compile.status, 0, `Isolated source emit failed: ${compile.stdout}${compile.stderr}`);
function load(path, dependencies = {}, globals = {}) {
  const exports = {};
  runInNewContext(readFileSync(resolve(output, path.replace(/\.tsx?$/, '.js')), 'utf8'), {
    exports, require(name) { if (name in dependencies) return dependencies[name]; throw new Error(`UNMOCKED_IMPORT_FORBIDDEN: ${name}`); },
    Buffer, Date, Error, URL, URLSearchParams, AbortController, setTimeout, clearTimeout,
    process: { env: { DATABASE_URL: '', RESEND_API_KEY: 'fixture-only', RESEND_FROM_EMAIL: 'SKY <mail@example.test>', SKY_PUBLIC_ORIGIN: 'https://sky.example' } },
    fetch() { throw new Error('NETWORK_FORBIDDEN'); }, ...globals,
  }, { filename: path });
  return exports;
}
function spy(implementation = () => undefined) {
  const fn = (...args) => { fn.calls.push(args); return fn.impl(...args); };
  fn.calls = []; fn.impl = implementation; return fn;
}
const fixtureUser = { id: 1, openId: 'email:fixture', email: 'student@example.test', name: 'Student', loginMethod: 'email', passwordHash: `scrypt$salt$${crypto.scryptSync('valid888', 'salt', 64).toString('hex')}`, emailVerifiedAt: new Date(), sessionVersion: 0, betaInviteId: 10, premium: true, planTier: 'supernova', coins: 10, aiCredits: 3 };
function backend() {
  const m = Object.fromEntries(['getUserByEmail', 'createEmailUserWithInvite', 'createEmailVerificationToken', 'getActiveEmailVerificationToken', 'markEmailVerified', 'touchEmailLogin', 'createPasswordResetToken', 'getActivePasswordResetToken', 'consumePasswordResetToken', 'safeSelfUser', 'getPhase', 'validateUnusedBetaCode', 'redeemBetaCode', 'validateBetaCodeForUser', 'createSessionToken', 'fetch'].map(name => [name, spy()]));
  m.getPhase.impl = async () => 'beta'; m.createEmailUserWithInvite.impl = async () => 1; m.fetch.impl = async () => ({ ok: true }); m.createSessionToken.impl = async () => 'fixture-session'; m.touchEmailLogin.impl = async () => fixtureUser; m.safeSelfUser.impl = user => ({ id: user.id, email: user.email });
  const env = { DATABASE_URL: '', RESEND_API_KEY: 'fixture-only', RESEND_FROM_EMAIL: 'SKY <mail@example.test>', SKY_PUBLIC_ORIGIN: 'https://sky.example' };
  const api = load('server/emailAuth.ts', { 'node:crypto': crypto, 'node:util': util, '@shared/const': { COOKIE_NAME: 'webdev_app_session' }, './db': m, './beta': { ...m, hashBetaCode: code => code.trim().toUpperCase() }, './_core/sdk': { sdk: m }, './_core/cookies': { getSessionCookieOptions: () => ({ httpOnly: true, secure: true, sameSite: 'none', path: '/' }) }, './trustedOrigins': { resolveEmailOrigin: () => 'https://sky.example' } }, { fetch: m.fetch, process: { env } });
  let count = 0;
  return { api, m, env, req: peer => ({ path: '/api/trpc', headers: {}, socket: { remoteAddress: peer || `fixture-${++count}` }, ip: `192.0.2.${count}` }), signup: email => ({ email, password: 'valid888', name: 'Student', ageConfirmed: true, termsAccepted: true, betaCode: 'TEST-INVITE' }) };
}
function ui() {
  const h = { states: [], cursor: 0, effects: [], phase: { data: 'beta', isLoading: false, isFetching: false, isError: false, refetch: spy() } };
  for (const name of ['signup', 'login', 'resend', 'request', 'reset', 'verify']) h[name] = { isPending: false, mutate: spy() };
  const react = {
    useState(initial) { const i = h.cursor++; if (!(i in h.states)) h.states[i] = typeof initial === 'function' ? initial() : initial; return [h.states[i], value => { h.states[i] = typeof value === 'function' ? value(h.states[i]) : value; }]; },
    useRef(initial) { const i = h.cursor++; if (!(i in h.states)) h.states[i] = { current: initial }; return h.states[i]; },
    useEffect(effect) { h.effects.push(effect); },
  };
  const jsx = (type, props) => ({ type, props });
  const location = { search: '', hash: '', pathname: '/auth', origin: 'https://sky.example', href: 'https://sky.example/auth', assign: spy() };
  const window = { location, history: { state: null, replaceState: spy((_state, _unused, url) => { const u = new URL(url, location.origin); Object.assign(location, { href: u.href, hash: u.hash, search: u.search, pathname: u.pathname }); }) } };
  const storage = { getItem: spy(() => null), setItem: spy(), removeItem: spy() };
  const deps = { react, 'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'fragment' }, 'lucide-react': new Proxy({}, { get: (_target, name) => String(name) }), '@/lib/trpc': { trpc: { auth: Object.fromEntries([['login', 'login'], ['signup', 'signup'], ['resendVerification', 'resend'], ['requestPasswordReset', 'request'], ['resetPassword', 'reset'], ['verifyEmail', 'verify']].map(([name, mock]) => [name, { useMutation: () => h[mock] }])), beta: { phase: { useQuery: () => h.phase } } } }, '@shared/validation': load('shared/validation.ts') };
  const globals = { window, localStorage: storage, document: { getElementById: spy(() => ({ focus: spy() })) } };
  const Auth = load('client/src/pages/Auth.tsx', deps, globals);
  const Verify = load('client/src/pages/VerifyEmail.tsx', deps, globals);
  const render = (component = Auth.default) => { h.cursor = 0; h.effects = []; return component(); };
  const nodes = root => !root || typeof root !== 'object' ? [] : Array.isArray(root) ? root.flatMap(nodes) : [root, ...nodes(root.props?.children)];
  const text = root => typeof root === 'string' || typeof root === 'number' ? String(root) : Array.isArray(root) ? root.map(text).join('') : text(root?.props?.children ?? '');
  const byId = (tree, id) => nodes(tree).find(node => node.props?.id === id);
  const button = (tree, label) => nodes(tree).find(node => node.type === 'button' && text(node) === label);
  const change = (id, value) => byId(render(), id).props.onChange({ target: { value } });
  const submit = () => nodes(render()).find(node => node.type === 'form').props.onSubmit({ preventDefault() {} });
  const fillSignup = (consent = true) => { button(render(), 'Create account').props.onClick(); change('login-email', 'Student@example.test'); change('signup-name', 'Student'); change('login-password', 'valid888'); change('confirm-password', 'valid888'); change('beta-code', 'test-invite'); if (consent) { const checks = nodes(render()).filter(node => node.type === 'input' && node.props.type === 'checkbox'); checks[0].props.onChange({ target: { checked: true } }); checks[1].props.onChange({ target: { checked: true } }); } };
  const startVerify = () => { location.search = '?token=fixture-verification-token-1234567890'; render(Verify.default); h.effects[0](); };
  return { h, window, storage, Auth, Verify, render, nodes, text, byId, button, change, submit, fillSignup, startVerify };
}
const tests = [];
const test = (name, fn) => tests.push([name, fn]);
test('AUTH-FIX control generic duplicate signup preserves normalized-email throttle', async () => {
  const b = backend(); b.m.getPhase.impl = async () => 'public'; b.m.getUserByEmail.impl = async () => fixtureUser;
  for (let i = 0; i < 12; i++) await b.api.signupWithEmail(b.req(), b.signup(i % 2 ? ' STUDENT@example.test ' : fixtureUser.email));
  await assert.rejects(b.api.signupWithEmail(b.req(), b.signup(fixtureUser.email)), error => error.message === 'AUTH_RATE_LIMITED');
  assert.equal(b.m.createEmailUserWithInvite.calls.length, 0);
});
test('AUTH-FIX control peer throttle remains protective despite spoofed client IP', async () => {
  const b = backend(); b.m.getPhase.impl = async () => 'public'; b.m.getUserByEmail.impl = async () => fixtureUser;
  for (let i = 0; i < 12; i++) await b.api.signupWithEmail(b.req('same-peer'), b.signup(`student-${i}@example.test`));
  await assert.rejects(b.api.signupWithEmail(b.req('same-peer'), b.signup('student-last@example.test')), error => error.message === 'AUTH_RATE_LIMITED');
});
test('AUTH-FIX AUTH-06 resend after committed token-store failure does not recreate account or recycle invite', async () => {
  const b = backend(); b.m.createEmailVerificationToken.impl = async () => { throw new Error('private store fixture'); };
  const result = await b.api.signupWithEmail(b.req(), b.signup(fixtureUser.email)); assert.equal(result.emailSent, false);
  b.m.getUserByEmail.impl = async () => ({ ...fixtureUser, emailVerifiedAt: null }); b.m.createEmailVerificationToken.impl = async () => 2;
  assert.equal(JSON.stringify(await b.api.resendVerificationEmail(b.req(), fixtureUser.email)), '{"sent":true}');
  assert.equal(b.m.createEmailUserWithInvite.calls.length, 1); assert.equal(b.m.createEmailVerificationToken.calls.length, 2); assert.equal(b.m.redeemBetaCode.calls.length, 0); assert.equal(b.m.fetch.calls.length, 1);
});
test('AUTH-FIX control BETA_CLOSED from the locked create aborts verification side effects', async () => {
  const b = backend(); b.m.createEmailUserWithInvite.impl = async () => { throw new Error('BETA_CLOSED'); };
  await assert.rejects(b.api.signupWithEmail(b.req(), b.signup(fixtureUser.email)), error => error.message === 'BETA_CLOSED');
  assert.equal(b.m.createEmailVerificationToken.calls.length, 0); assert.equal(b.m.fetch.calls.length, 0);
});
test('AUTH-FIX AUTH-07 verification-completed issuance race remains generic', async () => {
  const b = backend(); b.m.getUserByEmail.impl = async () => ({ ...fixtureUser, emailVerifiedAt: null });
  b.m.createEmailVerificationToken.impl = async () => { throw new Error('EMAIL_ALREADY_VERIFIED'); };
  assert.equal(JSON.stringify(await b.api.resendVerificationEmail(b.req(), fixtureUser.email)), '{"sent":true}'); assert.equal(b.m.fetch.calls.length, 0);
});
test('AUTH-FIX AUTH-04 repeated effect and repeated retry clicks cannot dispatch a single-use token twice', () => {
  const u = ui(); u.startVerify(); u.h.effects[0](); assert.equal(u.h.verify.mutate.calls.length, 1);
  u.h.verify.mutate.calls[0][1].onError({ message: 'VERIFICATION_SERVICE_UNAVAILABLE' });
  const retry = u.button(u.render(u.Verify.default), 'Try verification again'); retry.props.onClick(); retry.props.onClick(); assert.equal(u.h.verify.mutate.calls.length, 2);
});
test('AUTH-FIX AUTH-08 stable live region is polite while loading and alert on failure', () => {
  const u = ui(); u.startVerify(); const region = tree => u.nodes(tree).find(node => node.props?.['aria-atomic'] === 'true');
  assert.equal(region(u.render(u.Verify.default)).props.role, 'status'); assert.equal(region(u.render(u.Verify.default)).props['aria-live'], 'polite');
  u.h.verify.mutate.calls[0][1].onError({ message: 'VERIFICATION_LINK_EXPIRED' }); assert.equal(region(u.render(u.Verify.default)).props.role, 'alert');
});
test('AUTH-FIX AUTH-03 email edits clear stale pending text but retain generic passwordless resend', () => {
  const u = ui(); u.change('login-email', 'old@example.test'); u.change('login-password', 'valid888'); u.change('beta-code', 'TEST-INVITE'); u.submit();
  u.h.login.mutate.calls[0][1].onError({ message: 'EMAIL_NOT_VERIFIED' }); assert.match(u.text(u.render()), /inbox and spam folder for old@example.test/);
  u.change('login-email', 'new@example.test'); assert.ok(!u.text(u.render()).includes('old@example.test')); assert.ok(u.button(u.render(), 'Resend verification email'));
});
test('AUTH-FIX AUTH-04 unavailable-store bridge propagates safe retry without mutating verification', async () => {
  const b = backend(); b.m.getActiveEmailVerificationToken.impl = async () => { throw new Error('DATABASE_UNAVAILABLE'); };
  await assert.rejects(b.api.verifyEmail('fixture-token'), error => error.message === 'VERIFICATION_SERVICE_UNAVAILABLE'); assert.equal(b.m.markEmailVerified.calls.length, 0);
});
// These six assertions preserve the original auth-ui/auth-server red probes.
test('AUTH-FIX original AUTH-03 expired verification must instruct resend, not signup', () => { const u = ui(); u.startVerify(); u.h.verify.mutate.calls[0][1].onError({ message: 'VERIFICATION_LINK_EXPIRED' }); const out = u.text(u.render(u.Verify.default)); assert.match(out, /resend|fresh verification email/i); assert.ok(!out.includes('sign up again')); });
test('AUTH-FIX original AUTH-04 transient verification must not claim invalid or used', () => { const u = ui(); u.startVerify(); u.h.verify.mutate.calls[0][1].onError({ message: 'SKY_NETWORK_TIMEOUT' }); const out = u.text(u.render(u.Verify.default)); assert.match(out, /temporarily|connection|retry|try again/i); assert.ok(!out.includes('invalid or has already been used')); });
test('AUTH-FIX original AUTH-08 asynchronous verification has accessible live status', () => { const u = ui(); u.startVerify(); u.h.verify.mutate.calls[0][1].onSuccess({ email: 'student@example.test' }); assert.ok(u.nodes(u.render(u.Verify.default)).some(node => node.props?.['aria-live'] || ['status', 'alert'].includes(node.props?.role))); });
test('AUTH-FIX original AUTH-05 uninvited anonymous signup outcomes are identical', async () => { const b = backend(); b.m.validateUnusedBetaCode.impl = async () => { throw new Error('BETA_CODE_INVALID_OR_USED'); }; const outputs = []; for (const existing of [undefined, { ...fixtureUser, emailVerifiedAt: null }, fixtureUser]) { b.m.getUserByEmail.impl = async () => existing; outputs.push(await b.api.signupWithEmail(b.req(), b.signup(`enum-${outputs.length}@example.test`)).then(() => 'generic success', error => error.message)); } assert.equal(new Set(outputs).size, 1); });
test('AUTH-FIX original AUTH-06 post-commit token failure returns pending recovery', async () => { const b = backend(); b.m.createEmailVerificationToken.impl = async () => { throw new Error('SQL token insert private fixture'); }; const result = await b.api.signupWithEmail(b.req(), b.signup('commit@example.test')); assert.equal(result.verificationRequired, true); assert.equal(result.emailSent, false); assert.equal(b.m.createEmailUserWithInvite.calls.length, 1); assert.equal(b.m.fetch.calls.length, 0); });
test('AUTH-FIX original AUTH-07 resend store failure is generic acknowledgement', async () => { const b = backend(); b.m.getUserByEmail.impl = async () => ({ ...fixtureUser, emailVerifiedAt: null }); b.m.createEmailVerificationToken.impl = async () => { throw new Error('SQL token insert private fixture'); }; assert.equal(JSON.stringify(await b.api.resendVerificationEmail(b.req(), fixtureUser.email)), '{"sent":true}'); });
// Stronger recovery and privacy regressions, plus original passing controls.
test('AUTH-FIX AUTH-03 passwordless resend is discoverable and changing email clears pending state', () => { const u = ui(); u.change('login-email', 'student@example.test'); const control = u.button(u.render(), 'Resend verification email'); assert.ok(control); control.props.onClick(); assert.deepEqual(JSON.parse(JSON.stringify(u.h.resend.mutate.calls[0][0])), { email: 'student@example.test' }); assert.equal(u.h.login.mutate.calls.length, 0); assert.equal(u.h.signup.mutate.calls.length, 0); });
test('AUTH-FIX AUTH-04 retry dispatches the identical token and announces loading', () => { const u = ui(); u.startVerify(); const input = u.h.verify.mutate.calls[0][0]; u.h.verify.mutate.calls[0][1].onError({ message: 'SKY_NETWORK_TIMEOUT' }); const retry = u.button(u.render(u.Verify.default), 'Try verification again'); assert.ok(retry); retry.props.onClick(); assert.equal(JSON.stringify(u.h.verify.mutate.calls[1][0]), JSON.stringify(input)); assert.match(u.text(u.render(u.Verify.default)), /Verifying/); });
test('AUTH-FIX AUTH-04 known invalid token never offers transport retry and errors are live', () => { const u = ui(); u.startVerify(); u.h.verify.mutate.calls[0][1].onError({ message: 'VERIFICATION_LINK_INVALID' }); const tree = u.render(u.Verify.default); assert.ok(!u.button(tree, 'Try verification again')); assert.match(u.text(tree), /invalid|already been used/i); assert.ok(u.nodes(tree).some(node => node.props?.role === 'alert')); });
test('AUTH-FIX AUTH-04 unknown verification SQL error becomes safe service unavailable', async () => { const b = backend(); b.m.getActiveEmailVerificationToken.impl = async () => { throw new Error('SQL verification token private fixture'); }; await assert.rejects(b.api.verifyEmail('fixture-token'), error => error.message === 'VERIFICATION_SERVICE_UNAVAILABLE'); });
test('AUTH-FIX AUTH-05 public duplicate pending/verified success matches new normal signup', async () => { const results = []; for (const existing of [undefined, { ...fixtureUser, emailVerifiedAt: null }, fixtureUser]) { const b = backend(); b.m.getPhase.impl = async () => 'public'; b.m.getUserByEmail.impl = async () => existing; results.push(JSON.stringify(await b.api.signupWithEmail(b.req(), b.signup(fixtureUser.email)))); if (existing) { assert.equal(b.m.createEmailUserWithInvite.calls.length, 0); assert.equal(b.m.createEmailVerificationToken.calls.length, 0); assert.equal(b.m.redeemBetaCode.calls.length, 0); } } assert.equal(new Set(results).size, 1); });
test('AUTH-FIX AUTH-05 unique-email race uses identical acknowledgement without reissuing tokens', async () => { const b = backend(); b.m.getPhase.impl = async () => 'public'; b.m.createEmailUserWithInvite.impl = async () => { throw Object.assign(new Error('SQL private fixture'), { code: 'ER_DUP_ENTRY' }); }; const result = await b.api.signupWithEmail(b.req(), b.signup(fixtureUser.email)); assert.equal(result.verificationRequired, true); assert.equal(b.m.createEmailVerificationToken.calls.length, 0); });
test('AUTH-FIX AUTH-05 signup UI success never announces known existence or verified state', () => { const u = ui(); assert.ok(!/Account created\.|That email already|That account is waiting/i.test(u.Auth.signupVerificationMessage({ emailSent: true, beta: true }))); });
test('AUTH-FIX AUTH-07 reset store failures and both recovery lookup failures remain generic', async () => { for (const operation of ['resendVerificationEmail', 'requestPasswordReset']) { const b = backend(); b.m.getUserByEmail.impl = async () => ({ ...fixtureUser, emailVerifiedAt: null }); b.m.createEmailVerificationToken.impl = b.m.createPasswordResetToken.impl = async () => { throw new Error('SQL private fixture'); }; assert.equal(JSON.stringify(await b.api[operation](b.req(), fixtureUser.email)), '{"sent":true}'); assert.equal(b.m.fetch.calls.length, 0); b.m.getUserByEmail.impl = async () => { throw new Error('SQL lookup private fixture'); }; assert.equal(JSON.stringify(await b.api[operation](b.req(), fixtureUser.email)), '{"sent":true}'); } });
test('AUTH-FIX control missing mail configuration is uniform before lookup', async () => { const b = backend(); b.env.RESEND_API_KEY = ''; for (const operation of ['resendVerificationEmail', 'requestPasswordReset']) await assert.rejects(b.api[operation](b.req(), fixtureUser.email), error => error.message === 'EMAIL_SERVICE_UNAVAILABLE'); assert.equal(b.m.getUserByEmail.calls.length, 0); assert.equal(b.m.fetch.calls.length, 0); });
test('AUTH-FIX control login verifies password before revealing verification and preserves session version', async () => { const b = backend(); b.m.getUserByEmail.impl = async () => ({ ...fixtureUser, emailVerifiedAt: null }); const res = { cookie: spy() }; await assert.rejects(b.api.loginWithEmail(b.req(), res, { email: fixtureUser.email, password: 'wrong888' }), error => error.message === 'INVALID_CREDENTIALS'); await assert.rejects(b.api.loginWithEmail(b.req(), res, { email: fixtureUser.email, password: 'valid888' }), error => error.message === 'EMAIL_NOT_VERIFIED'); b.m.getUserByEmail.impl = async () => fixtureUser; b.m.touchEmailLogin.impl = async () => ({ ...fixtureUser, sessionVersion: 1 }); await assert.rejects(b.api.loginWithEmail(b.req(), res, { email: fixtureUser.email, password: 'valid888', betaCode: 'TEST-INVITE' }), error => error.message === 'INVALID_CREDENTIALS'); assert.equal(res.cookie.calls.length, 0); });
test('AUTH-FIX control boundary expiry and atomic verification consumption are retained', async () => { const b = backend(); b.m.getActiveEmailVerificationToken.impl = async () => ({ id: 2, userId: 1, expiresAt: new Date(0) }); await assert.rejects(b.api.verifyEmail('fixture-token'), error => error.message === 'VERIFICATION_LINK_EXPIRED'); assert.equal(b.m.markEmailVerified.calls.length, 0); b.m.getActiveEmailVerificationToken.impl = async () => ({ id: 2, userId: 1, expiresAt: new Date(Date.now() + 60000) }); b.m.markEmailVerified.impl = async () => { throw new Error('VERIFICATION_LINK_INVALID'); }; await assert.rejects(b.api.verifyEmail('fixture-token'), error => error.message === 'VERIFICATION_LINK_INVALID'); assert.equal(b.m.markEmailVerified.calls.length, 1); });
test('AUTH-FIX control signup requires 13+ and terms consent and gates repeated submission', () => { const u = ui(); u.fillSignup(false); u.submit(); assert.equal(u.h.signup.mutate.calls.length, 0); assert.match(u.text(u.render()), /13 or older/); const checks = u.nodes(u.render()).filter(node => node.type === 'input' && node.props.type === 'checkbox'); checks[0].props.onChange({ target: { checked: true } }); u.submit(); assert.equal(u.h.signup.mutate.calls.length, 0); assert.match(u.text(u.render()), /accept the Terms/); checks[1].props.onChange({ target: { checked: true } }); u.submit(); assert.equal(u.h.signup.mutate.calls.length, 1); assert.equal(u.h.signup.mutate.calls[0][0].ageConfirmed, true); assert.equal(u.h.signup.mutate.calls[0][0].termsAccepted, true); assert.equal(u.h.signup.mutate.calls[0][0].betaCode, 'TEST-INVITE'); u.h.signup.isPending = true; u.submit(); assert.equal(u.h.signup.mutate.calls.length, 1); });
test('AUTH-FIX control committed signup retains invite binding, hash-only token and pending recovery UI', async () => { const b = backend(); b.m.fetch.impl = async () => { throw new Error('private provider fixture'); }; const result = await b.api.signupWithEmail(b.req(), b.signup(' STUDENT@example.test ')); assert.equal(result.email, 'student@example.test'); assert.equal(result.emailSent, false); assert.equal(b.m.createEmailUserWithInvite.calls[0][1], 'TEST-INVITE'); const account = b.m.createEmailUserWithInvite.calls[0][0]; assert.ok(account.ageConfirmedAt instanceof Date); assert.ok(account.termsAcceptedAt instanceof Date); assert.match(account.passwordHash, /^scrypt\$/); assert.match(b.m.createEmailVerificationToken.calls[0][1], /^[a-f0-9]{64}$/); const u = ui(); u.fillSignup(); u.submit(); u.h.signup.mutate.calls[0][1].onSuccess(result); assert.match(u.text(u.render()), /pending email verification/i); assert.ok(u.button(u.render(), 'Resend verification email')); assert.equal(u.window.location.hash, ''); });
test('AUTH-FIX signup displays the email-service outage as an accessible alert', () => { const u = ui(); u.fillSignup(); u.submit(); u.h.signup.mutate.calls[0][1].onError({ message: 'EMAIL_SERVICE_UNAVAILABLE' }); const tree = u.render(); const alert = u.nodes(tree).find(node => node.props?.id === 'auth-feedback'); assert.equal(alert.props.role, 'alert'); assert.match(u.text(alert), /verification email service.*temporarily unavailable/i); assert.match(u.text(alert), /require email verification/i); assert.ok(!u.text(alert).includes('EMAIL_SERVICE_UNAVAILABLE')); });
test('AUTH-FIX control fixed login destination and missing verification token never dispatches', () => { const u = ui(); u.change('login-email', fixtureUser.email); u.change('login-password', 'valid888'); u.change('beta-code', 'TEST-INVITE'); u.submit(); u.h.login.mutate.calls[0][1].onSuccess(); assert.equal(u.window.location.assign.calls[0][0], '/dashboard'); const v = ui(); v.render(v.Verify.default); v.h.effects[0](); assert.equal(v.h.verify.mutate.calls.length, 0); assert.match(v.text(v.render(v.Verify.default)), /missing its token/); v.button(v.render(v.Verify.default), 'Return to sign in').props.onClick(); assert.equal(v.window.location.assign.calls[0][0], '/auth'); });

let failed = 0;
const filter = process.env.AUTH_FIX_TEST_FILTER ? new RegExp(process.env.AUTH_FIX_TEST_FILTER) : null;
for (const [name, fn] of tests.filter(([name]) => !filter || filter.test(name))) {
  try { await fn(); console.log(`PASS ${name}`); } catch (error) { failed++; console.log(`FAIL ${name}: ${error.message}`); }
}
console.log(`AUTH-FIX result: ${tests.filter(([name]) => !filter || filter.test(name)).length - failed} passed, ${failed} failed; mocked services only; source ${root}`);
process.exitCode = failed ? 1 : 0;

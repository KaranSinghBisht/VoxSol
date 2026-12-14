import { describe, expect, it, vi } from 'vitest';
import {
  DELETE as answeredDelete,
  GET as answeredGet,
  OPTIONS as answeredOptions,
  PATCH as answeredPatch,
  POST as answeredPost,
  PUT as answeredPut,
} from '@/app/api/allowance/answered/route';
import {
  DELETE as claimDelete,
  GET as claimGet,
  OPTIONS as claimOptions,
  PATCH as claimPatch,
  POST as claimPost,
  PUT as claimPut,
} from '@/app/api/allowance/claim/route';
import {
  DELETE as routeDelete,
  GET as routeGet,
  OPTIONS as routeOptions,
  PATCH as routePatch,
  POST as routePost,
  PUT as routePut,
} from '@/app/api/allowance/route/route';
import {
  DELETE as screenDelete,
  GET as screenGet,
  OPTIONS as screenOptions,
  PATCH as screenPatch,
  POST as screenPost,
  PUT as screenPut,
} from '@/app/api/allowance/screen/route';

/** The switch, held here so both of its states can be tried whatever the code says today. */
const state = vi.hoisted(() => ({ on: false }));

vi.mock('../enabled', () => ({
  get ALLOWANCE_ENABLED() {
    return state.on;
  },
  allowanceShown: () => state.on,
}));

const ROUTES = [
  {
    post: answeredPost,
    others: [answeredGet, answeredPut, answeredPatch, answeredDelete, answeredOptions],
  },
  { post: claimPost, others: [claimGet, claimPut, claimPatch, claimDelete, claimOptions] },
  { post: routePost, others: [routeGet, routePut, routePatch, routeDelete, routeOptions] },
  { post: screenPost, others: [screenGet, screenPut, screenPatch, screenDelete, screenOptions] },
];

const request = () => new Request('http://localhost/api/allowance');

describe('the allowance routes and the switch', () => {
  it('answer 404 for every method while the switch is off, as if they did not exist', async () => {
    state.on = false;
    for (const { post, others } of ROUTES) {
      for (const handle of [post, ...others]) {
        const response = await handle(request());
        expect(response.status).toBe(404);
        expect(await response.json()).toEqual({ error: 'not_found' });
        expect(response.headers.get('cache-control')).toBe('no-store');
      }
    }
  });

  it('answer 405 for every method but POST while the switch is on', async () => {
    state.on = true;
    for (const { others } of ROUTES) {
      for (const handle of others) {
        const response = handle();
        expect(response.status).toBe(405);
        expect(await response.json()).toEqual({ error: 'method_not_allowed' });
        expect(response.headers.get('allow')).toBe('POST');
      }
    }
  });
});

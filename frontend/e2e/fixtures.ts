// A small stand-in for the API, holding invented data in memory. `make smoke` builds the app to call API.
import type { Page, Route } from '@playwright/test';

import type { Item, Snapshot } from '../src/api';

export const API = 'https://api.smoke.invalid';

export const SESSION = { token: 'smoke-token', householdId: 'h1', deviceId: 'd1', deviceName: "Victor's phone", person: 'Victor' };

const item = (id: string, storeId: string, name: string, addedBy: string): Item => ({
  id,
  storeId,
  name,
  note: '',
  checked: false,
  addedBy,
  updatedAt: 1,
});

const seed = (): Snapshot => ({
  stores: [
    { id: 'aaaaaaaaaaaa', name: 'Costco', order: 0 },
    { id: 'bbbbbbbbbbbb', name: 'Patel', order: 1 },
  ],
  items: [item('item00000001', 'aaaaaaaaaaaa', 'Milk', 'Victor'), item('item00000002', 'bbbbbbbbbbbb', 'Basmati rice', 'Yara')],
  frequent: [],
});

/** Answers the app's API calls, and returns the writes it received and any request nothing here answers. */
export async function serve(page: Page, appOrigin: string) {
  const data = seed();
  const writes: { call: string; body: unknown }[] = [];
  const unexpected: string[] = [];
  const cors = { 'access-control-allow-origin': appOrigin, 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': '*' };
  const reply = (route: Route, body: unknown, status = 200) => route.fulfill({ status, headers: cors, json: body });

  await page.route(
    (url) => url.origin !== appOrigin,
    async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const call = `${request.method()} ${url.pathname}`;
      if (url.origin !== API) {
        unexpected.push(request.url());
        return route.abort();
      }
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
      if (request.method() !== 'GET') writes.push({ call, body: request.postDataJSON() });
      if (call === 'GET /sync') return reply(route, data);
      if (call === 'GET /me') return reply(route, SESSION);
      if (call === 'GET /devices') return reply(route, { devices: [{ deviceId: 'd1', name: SESSION.deviceName, person: 'Victor', createdAt: 1, current: true }] });
      if (call === 'GET /people') return reply(route, { people: ['Victor', 'Yara'] });
      if (call === 'POST /items') {
        const body = request.postDataJSON() as { id: string; storeId: string; name: string };
        const added = item(body.id, body.storeId, body.name, 'Victor');
        data.items.push(added);
        return reply(route, added, 201);
      }
      const found = data.items.find((i) => call === `PATCH /items/${i.id}`);
      if (found) {
        Object.assign(found, request.postDataJSON() as Partial<Item>);
        return reply(route, found);
      }
      unexpected.push(call);
      return reply(route, { error: 'not found' }, 404);
    },
  );
  return { writes, unexpected };
}

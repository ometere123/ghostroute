import { describe, expect, it } from 'vitest';
import { ApiError } from '../../api/client';
import { createPublisher } from './publishRoute';

const req = { name: 'Synthetic', checkpoints: [] } as never;
const ID = '00000000-0000-4000-8000-000000000042';

describe('createPublisher 409 handling', () => {
  it('reports the route id the server names in its message', async () => {
    const publisher = createPublisher({
      createRoute: () =>
        Promise.reject(new ApiError(409, 'CONFLICT', `This request was already completed (route ${ID}, version 1).`)),
      newKey: () => 'key-12345678',
    });
    const outcome = await publisher.publish(req);
    expect(outcome).toMatchObject({ kind: 'already-published', routeId: ID });
  });

  it('reuses one key for a retry of the same body', async () => {
    const keys: string[] = [];
    let n = 0;
    const publisher = createPublisher({
      createRoute: (_r, key) => {
        keys.push(key);
        return Promise.reject(new ApiError(500, 'INTERNAL_ERROR', 'x'));
      },
      newKey: () => `key-${++n}-12345678`,
    });
    await publisher.publish(req);
    await publisher.publish(req);
    expect(keys[0]).toBe(keys[1]);
  });
});

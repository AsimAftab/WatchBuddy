import assert from "node:assert/strict";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import test from "node:test";
import { createAppServer } from "./index.js";

test("the free-tier preview limits admission to one room and five members", async () => {
  const previous = process.env.WATCHBUDDY_PREVIEW;
  process.env.WATCHBUDDY_PREVIEW = "1";
  const server = createAppServer();
  if (previous === undefined) delete process.env.WATCHBUDDY_PREVIEW;
  else process.env.WATCHBUDDY_PREVIEW = previous;
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  try {
    const config = await fetch(`${base}/api/config`);
    assert.deepEqual(await config.json(), { roomCapacity: 5 });

    const create = () => fetch(`${base}/api/rooms`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ displayName: "Host" }),
    });
    const created = await create();
    assert.equal(created.status, 201);
    const { invite } = await created.json() as { invite: string };
    assert.equal((await create()).status, 503);

    for (let i = 1; i <= 5; i++) {
      const joined = await fetch(`${base}/api/rooms/join`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ displayName: `Guest ${i}`, invite }),
      });
      assert.equal(joined.status, i <= 4 ? 200 : 409);
      if (i === 5) assert.match((await joined.json() as { message: string }).message, /5 people/);
    }
  } finally {
    server.close();
    await once(server, "close");
  }
});

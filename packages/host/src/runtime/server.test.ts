import { describe, expect, test } from "bun:test";
import { startHostServer } from "./server";

describe("startHostServer", () => {
  test("binds to ephemeral port, passes peer remoteAddress, and stops cleanly", async () => {
    const server = startHostServer({
      hostname: "127.0.0.1",
      port: 0,
      fetch(_request, env) {
        return Response.json({ remoteAddress: env.remoteAddress });
      },
    });

    try {
      const response = await fetch(`http://127.0.0.1:${server.port}/`);
      expect(response.status).toBe(200);
      const body = (await response.json()) as { remoteAddress: string };
      expect(["127.0.0.1", "::1", "::ffff:127.0.0.1"]).toContain(
        body.remoteAddress,
      );
    } finally {
      server.stop();
    }
  });
});

// === WHY THIS TEST EXISTS ===
// Express matches routes in the order they were registered. `GET /:gigId`
// accepts any single segment, so a static route registered after it is
// unreachable: `GET /api/v1/gigs/orders` was answered by the gig handler,
// which looked up a gig whose id is the literal string "orders" and replied
// 404. The client's order list therefore looked like a missing route even
// though it was defined, and the seller list (`/mine/orders`, two segments)
// worked, which made the failure look like a partial deployment.
//
// The contract is registration order, so the test asserts the order rather
// than a response body: no database or server is needed to see the stack.

import { describe, expect, it } from "vitest";
import { gigsRouter } from "../src/modules/gigs/gig.routes.js";

type Layer = {
  route?: {
    path: string;
    methods: Record<string, boolean>;
  };
};

function registeredRoutes(): string[] {
  const stack = (gigsRouter as unknown as { stack: Layer[] }).stack;
  return stack
    .filter((layer) => layer.route)
    .flatMap((layer) =>
      Object.keys(layer.route!.methods).map(
        (method) => `${method.toUpperCase()} ${layer.route!.path}`,
      ),
    );
}

describe("gig route registration order", () => {
  it("registers the static order list routes before GET /:gigId", () => {
    const routes = registeredRoutes();
    const orders = routes.indexOf("GET /orders");
    const gigById = routes.indexOf("GET /:gigId");

    expect(orders, "GET /orders must be registered").toBeGreaterThanOrEqual(0);
    expect(gigById, "GET /:gigId must be registered").toBeGreaterThanOrEqual(0);
    expect(
      orders,
      "GET /orders must come before GET /:gigId, or Express reads 'orders' as a gig id and answers 404",
    ).toBeLessThan(gigById);
  });
});

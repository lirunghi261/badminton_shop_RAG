import { randomUUID } from "node:crypto";
import type { RequestHandler } from "express";

export const requestLog: RequestHandler = (request, response, next) => {
  const requestId = randomUUID();
  const startedAt = performance.now();
  response.set("X-Request-Id", requestId);

  response.once("close", () => {
    const route = typeof request.route?.path === "string" ? `${request.baseUrl}${request.route.path}` : undefined;
    console.info(JSON.stringify({
      event: "http.request",
      requestId,
      method: request.method,
      route,
      status: response.writableFinished ? response.statusCode : null,
      durationMs: Math.round(performance.now() - startedAt),
    }));
  });

  next();
};

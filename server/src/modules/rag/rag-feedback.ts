import { createHmac, timingSafeEqual } from "node:crypto";
import { json, type ErrorRequestHandler, type RequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { env } from "../../config/env.js";

const feedbackInput = z.strictObject({
  requestId: z.uuid(),
  token: z.string().regex(/^[a-f0-9]{64}$/),
  rating: z.enum(["helpful", "not_helpful"]),
});

export function signRagFeedback(requestId: string): string {
  return createHmac("sha256", env.JWT_ACCESS_SECRET).update(`rag-feedback:${requestId}`).digest("hex");
}

const recordFeedback: RequestHandler = (request, response) => {
  const input = feedbackInput.safeParse(request.body);
  response.set("Cache-Control", "no-store");
  if (!input.success) {
    response.status(400).json({ success: false, error: { code: "VALIDATION_ERROR" } });
    return;
  }

  const { requestId, token, rating } = input.data;
  if (!timingSafeEqual(Buffer.from(token, "hex"), Buffer.from(signRagFeedback(requestId), "hex"))) {
    response.status(403).json({ success: false, error: { code: "INVALID_FEEDBACK_TOKEN" } });
    return;
  }

  console.info(JSON.stringify({ event: "rag.feedback", requestId, rating }));
  response.sendStatus(204);
};

export const ragFeedbackHandlers = [
  rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-8", legacyHeaders: false }),
  json({ limit: "1kb", inflate: false }),
  recordFeedback,
  ((error, _request, response, next) => {
    const errors: Record<string, [number, string]> = {
      "entity.parse.failed": [400, "VALIDATION_ERROR"],
      "request.size.invalid": [400, "VALIDATION_ERROR"],
      "entity.too.large": [413, "PAYLOAD_TOO_LARGE"],
      "encoding.unsupported": [415, "UNSUPPORTED_MEDIA_TYPE"],
      "charset.unsupported": [415, "UNSUPPORTED_MEDIA_TYPE"],
    };
    const known = errors[error?.type];
    if (!known || response.headersSent || response.destroyed) {
      next(error);
      return;
    }
    const [status, code] = known;
    response.set("Cache-Control", "no-store").status(status).json({ success: false, error: { code } });
  }) satisfies ErrorRequestHandler,
];

import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import helmet from "helmet";
import { isDatabaseReady } from "./config/database.js";
import { env } from "./config/env.js";
import { errorHandler, notFoundHandler } from "./middlewares/errorHandler.js";
import { requestLog } from "./middlewares/requestLog.js";
import { authRouter } from "./modules/auth/auth.routes.js";
import { brandsRouter } from "./modules/brands/brands.routes.js";
import { categoriesRouter } from "./modules/categories/categories.routes.js";
import { dashboardRouter } from "./modules/dashboard/dashboard.routes.js";
import { customerOrdersRouter } from "./modules/orders/customer-orders.routes.js";
import { ordersRouter } from "./modules/orders/orders.routes.js";
import { productsRouter } from "./modules/products/products.routes.js";
import { publicProductsRouter } from "./modules/products/public-products.routes.js";
import type { RagChatService } from "./modules/rag/rag-chat.js";
import { createRagChatRouter, ragRouter } from "./modules/rag/rag.routes.js";
import { checkoutRouter } from "./modules/checkout/checkout.routes.js";
import { catalogImagesRouter, uploadsRouter } from "./modules/uploads/uploads.routes.js";
import { usersRouter } from "./modules/users/users.routes.js";

export function createApp({ ragChat, logRequests = false }: { ragChat?: RagChatService; logRequests?: boolean } = {}) {
  const app = express();

  app.disable("x-powered-by");
  app.set("trust proxy", env.TRUST_PROXY_HOPS);
  if (logRequests) app.use(requestLog);
  app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));
  app.use(cors({ origin: env.CLIENT_URL, credentials: true, exposedHeaders: ["X-Request-Id"] }));
  app.use("/api/rag", createRagChatRouter(ragChat));
  app.use(express.json({ limit: "1mb" }));
  app.use(express.urlencoded({ extended: true, limit: "1mb" }));
  app.use(cookieParser());
  app.use("/uploads/catalog", catalogImagesRouter);

  app.get("/api/health", (_request, response) => {
    response.json({
      success: true,
      data: { service: "badminton-shop-api", status: "ok", timestamp: new Date().toISOString() },
    });
  });

  app.get("/api/ready", async (_request, response) => {
    const ready = await isDatabaseReady();
    response.set("Cache-Control", "no-store").status(ready ? 200 : 503).json({
      success: ready,
      data: { service: "badminton-shop-api", status: ready ? "ready" : "unavailable" },
    });
  });

  app.use("/api/auth", authRouter);
  app.use("/api/products", publicProductsRouter);
  app.use("/api/rag", ragRouter);
  app.use("/api/checkout", checkoutRouter);
  app.use("/api/customer/orders", customerOrdersRouter);
  app.use("/api/admin/dashboard", dashboardRouter);
  app.use("/api/admin/orders", ordersRouter);
  app.use("/api/admin/users", usersRouter);
  app.use("/api/admin/categories", categoriesRouter);
  app.use("/api/admin/brands", brandsRouter);
  app.use("/api/admin/products", productsRouter);
  app.use("/api/admin/uploads", uploadsRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

export const app = createApp();

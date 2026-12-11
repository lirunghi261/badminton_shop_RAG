import { createApp } from "./app.js";
import { connectDatabase, disconnectDatabase } from "./config/database.js";
import { env } from "./config/env.js";
import { createCatalogChatService } from "./modules/rag/catalog-chat.service.js";
import { createGroundedChat } from "./modules/rag/grounded-chat.js";

function logServerError(event: string, error: unknown): void {
  console.error(JSON.stringify({
    event,
    errorType: error instanceof Error ? error.constructor.name : "UnknownError",
  }));
}

async function bootstrap(): Promise<void> {
  await connectDatabase();
  const app = createApp({
    ragChat: env.RAG_MODE === "ollama" ? createGroundedChat() : createCatalogChatService(),
    logRequests: true,
  });
  const server = app.listen(env.PORT, () => {
    console.info(JSON.stringify({ event: "server.started", port: env.PORT, ragMode: env.RAG_MODE }));
  });
  server.on("error", (error) => {
    logServerError("server.listen_failed", error);
    process.exitCode = 1;
    void disconnectDatabase().catch((disconnectError) => logServerError("database.disconnect_failed", disconnectError));
  });

  let stopping = false;
  const shutdown = (signal: string) => {
    if (stopping) return;
    stopping = true;
    console.info(JSON.stringify({ event: "server.stopping", signal }));
    server.close(() => {
      void disconnectDatabase().catch((error) => {
        logServerError("database.disconnect_failed", error);
        process.exitCode = 1;
      });
    });
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

bootstrap().catch((error) => {
  logServerError("server.start_failed", error);
  process.exitCode = 1;
});

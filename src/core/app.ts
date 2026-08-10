import Fastify from "fastify";
import { isAppError } from "@mcp-marketing/shared";
import type { AppContext } from "./context.js";
import { registerRoutes } from "../routes/index.js";
import { initFirebaseAdmin } from "./firebaseAdmin.js";

export async function createHttpApp(ctx: AppContext) {
  // Instantiate Firebase Admin SDK singleton during startup
  try {
    const { app: adminApp } = initFirebaseAdmin();
    ctx.logger.info(
      { firebaseProject: adminApp.options.projectId },
      "Firebase Admin SDK singleton initialized in application startup",
    );
  } catch (err) {
    ctx.logger.warn({ err }, "Failed to initialize Firebase Admin SDK in app startup");
  }

  const app = Fastify({
    logger: false,
  });

  app.setErrorHandler((error, _request, reply) => {
    if (isAppError(error)) {
      ctx.logger.warn({ err: error, code: error.code }, error.message);
      return reply.code(error.statusCode).send({
        error: {
          code: error.code,
          message: error.message,
          details: error.details,
        },
      });
    }

    ctx.logger.error({ err: error }, "Unhandled error");
    return reply.code(500).send({
      error: {
        code: "INTERNAL",
        message: "Internal server error",
      },
    });
  });

  await registerRoutes(app, ctx);
  return app;
}

import Fastify, { type FastifyInstance, type FastifyListenOptions, type FastifyServerOptions } from 'fastify';

export type RouteRegistrar = (app: FastifyInstance) => void | Promise<void>;

export interface HttpServerOptions {
  port?: number;
  host?: string;
  logger?: FastifyServerOptions['logger'];
  registerRoutes?: RouteRegistrar;
}

export interface HttpServerHandle {
  app: FastifyInstance;
  address: string;
}

const DEFAULT_PORT = 6399;
const DEFAULT_HOST = '127.0.0.1';

export async function startHttpServer(options: HttpServerOptions = {}): Promise<HttpServerHandle> {
  const app = Fastify({ logger: options.logger ?? false });
  registerHealthRoutes(app);
  if (options.registerRoutes) {
    await options.registerRoutes(app);
  }

  const listenOptions: FastifyListenOptions = {
    port: options.port ?? DEFAULT_PORT,
    host: options.host ?? DEFAULT_HOST,
  };

  const address = await app.listen(listenOptions);
  return { app, address };
}

export async function stopHttpServer(handle: HttpServerHandle | FastifyInstance) {
  const app = 'app' in handle ? handle.app : handle;
  await app.close();
}

function registerHealthRoutes(app: FastifyInstance) {
  app.get('/healthz', async () => ({ status: 'ok' }));
  app.get('/readyz', async () => ({ status: 'ready' }));
}

/**
 * Cloudflare Workers & Upstash Redis Middleware Code Generator
 * Genera código TypeScript/JavaScript listo para producción en el Edge
 */

export class EdgeCodeGenerator {
  static generateCloudflareWorker(algorithm, config) {
    if (algorithm === 'token_bucket') {
      return `// Cloudflare Workers + Durable Objects: Token Bucket Rate Limiter
// Compatible con Hono / Edge runtime

export interface Env {
  RATE_LIMITER: DurableObjectNamespace;
}

export class TokenBucketLimiter {
  private state: DurableObjectState;
  private tokens: number = ${config.capacity};
  private maxTokens: number = ${config.capacity};
  private refillRate: number = ${config.refillRate}; // tokens per sec
  private lastRefill: number = Date.now();

  constructor(state: DurableObjectState) {
    this.state = state;
  }

  async fetch(request: Request): Promise<Response> {
    const now = Date.now();
    const elapsed = (now - this.lastRefill) / 1000;
    this.tokens = Math.min(this.maxTokens, this.tokens + elapsed * this.refillRate);
    this.lastRefill = now;

    if (this.tokens >= 1) {
      this.tokens -= 1;
      return new Response(JSON.stringify({ allowed: true, remaining: Math.floor(this.tokens) }), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'RateLimit-Limit': String(this.maxTokens),
          'RateLimit-Remaining': String(Math.floor(this.tokens)),
          'RateLimit-Reset': '1'
        }
      });
    }

    const retryAfter = Math.ceil((1 - this.tokens) / this.refillRate);
    return new Response(JSON.stringify({
      error: 'Too Many Requests',
      message: 'Rate limit exceeded. Token bucket depleted.'
    }), {
      status: 429,
      headers: {
        'Content-Type': 'application/json',
        'RateLimit-Limit': String(this.maxTokens),
        'RateLimit-Remaining': '0',
        'Retry-After': String(retryAfter)
      }
    });
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const clientIP = request.headers.get('CF-Connecting-IP') || '127.0.0.1';
    const id = env.RATE_LIMITER.idFromName(clientIP);
    const stub = env.RATE_LIMITER.get(id);
    return stub.fetch(request);
  }
};`;
    }

    if (algorithm === 'sliding_window_counter') {
      return `// Cloudflare Workers KV / Upstash Redis: Sliding Window Counter Rate Limiter
import { Hono } from 'hono';

const app = new Hono<{ Bindings: { KV_STORE: KVNamespace } }>();
const LIMIT = ${config.limit || config.capacity};
const WINDOW_SEC = ${Math.round((config.windowMs || 10000) / 1000)};

app.use('*', async (c, next) => {
  const ip = c.req.header('cf-connecting-ip') || 'anonymous';
  const now = Math.floor(Date.now() / 1000);
  const currentWindowKey = \`rl:\${ip}:\${Math.floor(now / WINDOW_SEC)}\`;
  const prevWindowKey = \`rl:\${ip}:\${Math.floor((now - WINDOW_SEC) / WINDOW_SEC)}\`;

  // Lectura concurrente de ventanas en Edge KV
  const [currStr, prevStr] = await Promise.all([
    c.env.KV_STORE.get(currentWindowKey),
    c.env.KV_STORE.get(prevWindowKey)
  ]);

  const currCount = currStr ? parseInt(currStr, 10) : 0;
  const prevCount = prevStr ? parseInt(prevStr, 10) : 0;

  // Cálculo ponderado de ventana deslizante
  const progressInCurrent = (now % WINDOW_SEC) / WINDOW_SEC;
  const weightPrev = 1 - progressInCurrent;
  const estimatedCount = (prevCount * weightPrev) + currCount;

  if (estimatedCount >= LIMIT) {
    const resetSec = WINDOW_SEC - (now % WINDOW_SEC);
    c.header('RateLimit-Limit', String(LIMIT));
    c.header('RateLimit-Remaining', '0');
    c.header('RateLimit-Reset', String(resetSec));
    c.header('Retry-After', String(resetSec));
    return c.json({ error: 'Too Many Requests', code: 429 }, 429);
  }

  // Incrementar contador en ventana actual
  await c.env.KV_STORE.put(currentWindowKey, String(currCount + 1), {
    expirationTtl: WINDOW_SEC * 2
  });

  c.header('RateLimit-Limit', String(LIMIT));
  c.header('RateLimit-Remaining', String(Math.max(0, Math.floor(LIMIT - estimatedCount - 1))));
  await next();
});

export default app;`;
    }

    // Código genérico para Leaky Bucket o Fixed Window
    return `// Edge Middleware: ${algorithm.toUpperCase()} Rate Limiter & Circuit Breaker
export async function handleRequest(request: Request, env: any) {
  const apiKey = request.headers.get('x-api-key') || 'guest';
  const limit = ${config.capacity || config.limit || 50};

  // Implementación Edge Middleware
  console.log(\`Evaluating \${apiKey} under \${algorithm} with limit \${limit}\`);
  
  // Si supera el límite:
  // return new Response('Rate limit exceeded', { status: 429, headers: { 'Retry-After': '5' } });
  
  return fetch(request);
}`;
  }
}

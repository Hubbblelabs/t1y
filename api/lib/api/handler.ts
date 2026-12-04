import "server-only";

import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import type { z } from "zod";

import {
  AppError,
  ForbiddenError,
  UnauthenticatedError,
  ValidationError,
  type FieldIssue,
  isAppError,
  mapPrismaError,
} from "@/lib/api/errors";
import {
  enforceRateLimit,
  rateLimitHeaders,
  RateLimits,
  type RateLimitRule,
} from "@/lib/api/rate-limit";
import { fromAppError, internalError } from "@/lib/api/response";
import { getPrincipalFromRequest, type Principal } from "@/lib/auth/session";
import { requestContextFrom, type RequestContext } from "@/lib/audit/audit";
import { trustedOrigins } from "@/lib/env";
import { assertCan } from "@/lib/permissions/policies";
import type { CapabilityValue } from "@/lib/permissions/roles";
import { isFeatureEnabled, type FeatureFlagKey } from "@/lib/services/feature-flags";
import { logger } from "@/lib/utils/logger";
import { classifyError } from "@/lib/observability/classify";
import { serviceFromPath, summarizeRequest } from "@/lib/observability/describe";
import { captureException } from "@/lib/observability/sentry";

/**
 * The single entry point for every route handler.
 *
 * It guarantees, in order: rate limiting, CSRF origin checking, authentication,
 * capability authorisation, then input validation — before any handler code
 * runs. A route cannot accidentally skip a step, because there is no other way
 * to declare one.
 *
 * Errors are normalised here too: `AppError`s become their envelope, known
 * Prisma failures are translated, and anything else becomes a generic 500 with
 * the details sent to Sentry rather than to the client.
 */

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const MAX_BODY_BYTES = 1_000_000; // 1 MB — file bytes go direct to R2, not here.

type AuthMode = "required" | "optional" | "public";

/** Context handed to a route implementation once all checks have passed. */
export interface RouteContext<TBody, TQuery, TParams> {
  request: NextRequest;
  body: TBody;
  query: TQuery;
  params: TParams;
  principal: Principal;
  requestId: string;
  audit: RequestContext;
}

/** Same as `RouteContext` but with a possibly-absent principal. */
export interface PublicRouteContext<TBody, TQuery, TParams>
  extends Omit<RouteContext<TBody, TQuery, TParams>, "principal"> {
  principal: Principal | null;
}

interface RouteConfig<TBody, TQuery, TParams, TAuth extends AuthMode> {
  /** Defaults to "required". */
  auth?: TAuth;
  /** Capability the principal must hold. Implies `auth: "required"`. */
  capability?: CapabilityValue;
  /** Requires a verified email address. Defaults to true for authenticated routes. */
  requireVerifiedEmail?: boolean;
  /**
   * Requires this feature flag to be enabled, or the request is rejected
   * before the handler runs. For a mutation the API itself should refuse
   * even if some future client grows a UI for it — see
   * `health_logging_enabled` in lib/services/feature-flags.ts, which exists
   * specifically because this study's ethics approval doesn't cover
   * collecting health data the Flutter app has no screens to gather anyway.
   */
  requiresFlag?: FeatureFlagKey;
  /**
   * Skips the CSRF origin check. Valid *only* for endpoints that authenticate
   * from their own request body — a password — rather than from an ambient
   * cookie the browser attaches automatically.
   *
   * CSRF is an attack on ambient credentials: it works because a victim's
   * cookies ride along on a request their page didn't mean to make. An
   * endpoint that requires a password in the body has nothing to borrow, so
   * the origin check buys no security there — while it does break the
   * Flutter app, which has no session token yet at sign-in and, being a
   * native client, sends no `Origin` header to check.
   *
   * Do not set this on anything a session cookie alone can authorise.
   */
  csrfExempt?: boolean;
  rateLimit?: RateLimitRule;
  body?: z.ZodType<TBody>;
  query?: z.ZodType<TQuery>;
  params?: z.ZodType<TParams>;
  handler: (
    context: TAuth extends "required"
      ? RouteContext<TBody, TQuery, TParams>
      : PublicRouteContext<TBody, TQuery, TParams>,
  ) => Promise<Response> | Response;
}

type NextRouteHandler = (
  request: NextRequest,
  context: { params: Promise<Record<string, string | string[]>> },
) => Promise<Response>;

export function defineRoute<
  TBody = undefined,
  TQuery = undefined,
  TParams = undefined,
  TAuth extends AuthMode = "required",
>(config: RouteConfig<TBody, TQuery, TParams, TAuth>): NextRouteHandler {
  return async function handle(request, routeContext) {
    const requestId = crypto.randomUUID();
    const started = Date.now();
    const audit = requestContextFrom(request, requestId);
    const authMode: AuthMode = config.capability ? "required" : (config.auth ?? "required");

    let rateLimitInfo: ReturnType<typeof rateLimitHeaders> = {};
    let userId: string | undefined;
    let userEmail: string | undefined;

    try {
      // --- 1. CSRF ---------------------------------------------------------
      // Cookie-authenticated mutations must originate from a trusted origin.
      // Bearer-token callers (the Flutter app) are not cookie-driven and so are
      // not exposed to CSRF.
      if (
        MUTATING_METHODS.has(request.method) &&
        !hasBearerToken(request) &&
        config.csrfExempt !== true
      ) {
        assertTrustedOrigin(request);
      }

      // --- 2. Authentication ----------------------------------------------
      const principal =
        authMode === "public" ? null : await getPrincipalFromRequest(request);

      if (authMode === "required" && !principal) {
        throw new UnauthenticatedError();
      }
      userId = principal?.userId;
      userEmail = principal?.email;

      if (principal) {
        // Families never have to verify an email address: an account made in
        // the app works immediately for everything (quizzes, profile, health
        // records). Only staff accounts are held to a verified address.
        const needsVerification =
          (config.requireVerifiedEmail ?? true) && principal.role !== "PATIENT";
        if (needsVerification && !principal.emailVerified) {
          throw new ForbiddenError(
            "Verify your email address before continuing.",
          );
        }
      }

      // --- 3. Rate limiting -------------------------------------------------
      const rule =
        config.rateLimit ?? (principal ? RateLimits.read : RateLimits.anonymous);
      const subject = principal
        ? `user:${principal.userId}`
        : `ip:${audit.ipAddress ?? "unknown"}`;
      rateLimitInfo = rateLimitHeaders(await enforceRateLimit(subject, rule));

      // --- 4. Authorisation -------------------------------------------------
      if (config.capability && principal) {
        assertCan(principal, config.capability);
      }

      if (config.requiresFlag && !(await isFeatureEnabled(config.requiresFlag))) {
        throw new ForbiddenError("This feature is not enabled for this deployment.");
      }

      // --- 5. Validation ----------------------------------------------------
      const rawParams = await routeContext.params;
      const params = config.params
        ? parseOrThrow(config.params, rawParams, "path")
        : (undefined as TParams);

      const query = config.query
        ? parseOrThrow(
            config.query,
            searchParamsToObject(request.nextUrl.searchParams),
            "query",
          )
        : (undefined as TQuery);

      const body = config.body
        ? parseOrThrow(config.body, await readJsonBody(request), "body")
        : (undefined as TBody);

      // --- 6. Handler -------------------------------------------------------
      const response = await config.handler({
        request,
        body,
        query,
        params,
        principal: principal as Principal,
        requestId,
        audit,
      } as never);

      for (const [key, value] of Object.entries(rateLimitInfo)) {
        response.headers.set(key, value);
      }
      response.headers.set("X-Request-Id", requestId);
      logRequest(
        { requestId, method: request.method, path: request.nextUrl.pathname, durationMs: Date.now() - started, userId, userEmail },
        response.status,
      );
      return response;
    } catch (error) {
      return handleError(error, {
        requestId,
        method: request.method,
        path: request.nextUrl.pathname,
        durationMs: Date.now() - started,
        rateLimitInfo,
        userId,
        userEmail,
      });
    }
  };
}

// ---------------------------------------------------------------------------
// Internals
// ---------------------------------------------------------------------------

function hasBearerToken(request: NextRequest): boolean {
  return request.headers.get("authorization")?.startsWith("Bearer ") ?? false;
}

function assertTrustedOrigin(request: NextRequest): void {
  const origin = request.headers.get("origin");

  // Same-origin fetches from some clients omit `Origin`; fall back to `Referer`.
  const referer = request.headers.get("referer");
  const candidate = origin ?? (referer ? safeOrigin(referer) : null);

  if (!candidate) {
    // No origin information at all on a cookie-authenticated mutation.
    throw new ForbiddenError("Request origin could not be verified.");
  }

  const allowed = [...trustedOrigins(), request.nextUrl.origin];
  if (!allowed.includes(candidate)) {
    throw new ForbiddenError("Request origin is not permitted.");
  }
}

function safeOrigin(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

/**
 * Repeated query keys collapse into an array so schemas can accept either
 * `?status=A` or `?status=A&status=B`.
 */
function searchParamsToObject(params: URLSearchParams): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const key of new Set(params.keys())) {
    const values = params.getAll(key);
    result[key] = values.length > 1 ? values : values[0];
  }
  return result;
}

async function readJsonBody(request: NextRequest): Promise<unknown> {
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) {
    throw new ValidationError("Request body must be JSON (application/json).");
  }

  const declaredLength = Number(request.headers.get("content-length") ?? 0);
  if (declaredLength > MAX_BODY_BYTES) {
    throw new ValidationError("Request body is too large.");
  }

  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) {
    throw new ValidationError("Request body is too large.");
  }
  if (!text.trim()) {
    throw new ValidationError("Request body is required.");
  }

  try {
    return JSON.parse(text);
  } catch {
    throw new ValidationError("Request body is not valid JSON.");
  }
}

function parseOrThrow<T>(
  schema: z.ZodType<T>,
  value: unknown,
  source: "body" | "query" | "path",
): T {
  const result = schema.safeParse(value);
  if (result.success) return result.data;

  const issues: FieldIssue[] = result.error.issues.map((issue) => ({
    field: issue.path.length ? issue.path.join(".") : source,
    message: issue.message,
  }));

  const label =
    source === "body"
      ? "The submitted data is invalid."
      : source === "query"
        ? "One or more query parameters are invalid."
        : "The request path is invalid.";

  throw new ValidationError(label, issues);
}

function handleError(
  error: unknown,
  context: {
    requestId: string;
    method: string;
    path: string;
    durationMs: number;
    rateLimitInfo: Record<string, string>;
    userId?: string;
    userEmail?: string;
  },
): Response {
  const sentryContext = {
    requestId: context.requestId,
    path: context.path,
    method: context.method,
    userId: context.userId,
    userEmail: context.userEmail,
  };
  const withHeaders = (response: NextResponse) => {
    for (const [key, value] of Object.entries(context.rateLimitInfo)) {
      response.headers.set(key, value);
    }
    response.headers.set("X-Request-Id", context.requestId);
    return response;
  };

  // --- Triage ---------------------------------------------------------------
  // P0 (the service is failing people): reported to Sentry as an issue, and
  //    written as an error log so every occurrence survives even when issue
  //    reporting is throttled during an outage (see observability/sentry.ts).
  // P1 (a person hit an error the system raised on purpose): a structured
  //    warn log only — searchable, but not an issue, so ordinary mistakes
  //    (wrong password, bad input) cannot use up the error quota.
  const baseFields = {
    requestId: context.requestId,
    path: context.path,
    method: context.method,
    service: serviceFromPath(context.path),
    durationMs: context.durationMs,
    userId: context.userId,
    userEmail: context.userEmail,
  };
  const summary = (
    status: number,
    outcome: Parameters<typeof summarizeRequest>[0]["outcome"],
  ) => summarizeRequest({ method: context.method, path: context.path, status, outcome });

  if (isAppError(error)) {
    if (error.status >= 500) {
      logger.error("api.error", {
        ...baseFields,
        summary: summary(error.status, { kind: "server_error", message: error.message }),
        priority: "P0",
        category: "internal_error",
        status: error.status,
        code: error.code,
      });
      captureException(error, sentryContext, error.status);
      logRequest(context, error.status);
      return withHeaders(fromAppError(error));
    }

    logger.warn("api.client_error", {
      ...baseFields,
      summary: summary(error.status, { kind: "user_error", message: error.message }),
      priority: "P1",
      category: "user_error",
      status: error.status,
      code: error.code,
    });
    logRequest(context, error.status);
    return withHeaders(fromAppError(error));
  }

  const prismaError = mapPrismaError(error);
  if (prismaError) {
    logger.warn("api.client_error", {
      ...baseFields,
      summary: summary(prismaError.status, { kind: "user_error", message: prismaError.message }),
      priority: "P1",
      category: "user_error",
      status: prismaError.status,
      code: prismaError.code,
    });
    logRequest(context, prismaError.status);
    return withHeaders(fromAppError(prismaError));
  }

  // Unknown failure — an unhandled exception, or the database being down.
  const classification = classifyError(error);
  logger.error("api.unhandled", {
    ...baseFields,
    summary: summary(
      500,
      classification.category === "db_down"
        ? { kind: "db_down", message: errorMessage(error) }
        : { kind: "server_error", message: errorMessage(error) },
    ),
    priority: classification.priority,
    category: classification.category,
    status: 500,
    reason: error instanceof Error ? error.message : "unknown",
  });
  captureException(error, sentryContext);
  logRequest(context, 500);

  return withHeaders(internalError());
}

function errorMessage(error: unknown): string | undefined {
  return error instanceof Error ? error.message : undefined;
}

/**
 * One info log per successful API call (method, route, status, duration, request id), so
 * "what did this user's session do before it broke?" is answerable from
 * Sentry. Set `SENTRY_API_CALL_LOGS=off` to stop these if log volume ever
 * becomes a concern — errors are unaffected.
 */
function logRequest(
  context: {
    requestId: string;
    method: string;
    path: string;
    durationMs: number;
    userId?: string;
    userEmail?: string;
  },
  status: number,
): void {
  if (process.env.SENTRY_API_CALL_LOGS === "off") return;
  // Failed calls already have their own, more detailed, P0/P1 log line.
  if (status >= 400) return;
  logger.info("api.request", {
    summary: summarizeRequest({
      method: context.method,
      path: context.path,
      status,
      outcome: { kind: "ok" },
      durationMs: context.durationMs,
    }),
    requestId: context.requestId,
    method: context.method,
    path: context.path,
    service: serviceFromPath(context.path),
    status,
    durationMs: context.durationMs,
    userId: context.userId,
    userEmail: context.userEmail,
  });
}

/** Wraps a non-`AppError` thrown by a service so it maps to a clean 500. */
export function unexpected(message: string, cause?: unknown): AppError {
  return new AppError("INTERNAL_ERROR", message, 500, { cause });
}

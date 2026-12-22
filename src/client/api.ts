import type { Scoreboard } from "@/shared/scoreboard";
import type {
  AdminSettingsInput,
  AskInput,
  ChatInput,
  LoginInput,
  PredictionInput,
  PushSubscribeInput,
  SignupInput,
} from "@/shared/schemas";
import type {
  AdminSettings,
  AuthResponse,
  BallMessage,
  ChatMessage,
  LeaderboardRow,
  MatchStatus,
  PublicMatch,
  PublicPrediction,
  Team,
} from "@/shared/types";

/** Every request gives up after this long, so the UI can show "Try again" (§10 States). */
export const API_TIMEOUT_MS = 8_000;
/** Ask may take the server's full 8 s (§8 M6 b), plus the trip. */
export const ASK_TIMEOUT_MS = 11_000;

/** An error from the API, in the contract's `{ error: { code, message } }` shape (§6). */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    /** Seconds, from `Retry-After` (sent with `429 rate_limited`). */
    readonly retryAfter?: number,
  ) {
    super(message);
    this.name = "ApiError";
  }

  /** True for errors worth a "Try again" button: network trouble, timeouts and 5xx. */
  get retryable(): boolean {
    return this.status === 0 || this.status >= 500;
  }
}

export interface MatchSummary {
  id: string;
  title: string;
  teamA: Team;
  teamB: Team;
  status: MatchStatus;
  scoreboard: Scoreboard;
}

export interface RequestOptions {
  token?: string | null;
  signal?: AbortSignal;
  timeoutMs?: number;
}

type Fetch = typeof fetch;

export interface ApiClient {
  matches(options?: RequestOptions): Promise<MatchSummary[]>;
  match(
    id: string,
    options?: RequestOptions,
  ): Promise<{ match: PublicMatch; scoreboard: Scoreboard }>;
  ballsSince(id: string, since: number, options?: RequestOptions): Promise<BallMessage[]>;
  signup(input: SignupInput, options?: RequestOptions): Promise<AuthResponse>;
  login(input: LoginInput, options?: RequestOptions): Promise<AuthResponse>;
  predict(id: string, input: PredictionInput, options: RequestOptions): Promise<PublicPrediction>;
  /** Top 50, plus the caller's own row when a token is given and they are outside it. */
  leaderboard(id: string, options?: RequestOptions): Promise<LeaderboardRow[]>;
  /** Sends a chat message to the fan's stand. */
  chat(id: string, input: ChatInput, options: RequestOptions): Promise<ChatMessage>;
  /** Asks the AI about this match. Allows a little over the server's 8 s budget. */
  ask(id: string, input: AskInput, options: RequestOptions): Promise<string>;
  /** Saves this browser's push subscription for a match's wicket alerts (§13.11 Extra 1). */
  pushSubscribe(input: PushSubscribeInput, options?: RequestOptions): Promise<void>;
  /** Admin only (decision 8). */
  adminSettings(options: RequestOptions): Promise<AdminSettings>;
  updateAdminSettings(input: AdminSettingsInput, options: RequestOptions): Promise<AdminSettings>;
  request<T>(method: string, path: string, body?: unknown, options?: RequestOptions): Promise<T>;
}

/**
 * The browser's API client. Same-origin by default (`baseUrl` is for tests and scripts).
 * Network errors and timeouts become ApiError with status 0 and code "network_error" /
 * "timeout", so callers only ever handle one error type.
 */
export function createApiClient({
  baseUrl = "",
  fetchImpl = (...args) => fetch(...args),
}: { baseUrl?: string; fetchImpl?: Fetch } = {}): ApiClient {
  async function request<T>(
    method: string,
    path: string,
    body?: unknown,
    { token, signal, timeoutMs = API_TIMEOUT_MS }: RequestOptions = {},
  ): Promise<T> {
    const timeout = AbortSignal.timeout(timeoutMs);
    const headers: Record<string, string> = { Accept: "application/json" };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (token) headers.Authorization = `Bearer ${token}`;

    let res: Response;
    try {
      res = await fetchImpl(`${baseUrl}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        cache: "no-store",
      });
    } catch (error) {
      if (signal?.aborted) throw error; // the caller cancelled: not an error to show
      if (timeout.aborted) {
        throw new ApiError(0, "timeout", "The server is taking too long. Please try again.");
      }
      throw new ApiError(0, "network_error", "Can't reach the server. Check your connection.");
    }

    const data: unknown = await res.json().catch(() => null);
    if (res.ok) return data as T;

    const error = isErrorBody(data) ? data.error : null;
    const retryAfter = Number(res.headers.get("Retry-After"));
    throw new ApiError(
      res.status,
      error?.code ?? "internal_error",
      error?.message ?? "Something went wrong. Please try again.",
      Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : undefined,
    );
  }

  const id = (value: string) => encodeURIComponent(value);

  return {
    request,
    matches: async (options) =>
      (await request<{ matches: MatchSummary[] }>("GET", "/api/matches", undefined, options))
        .matches,
    match: (matchId, options) => request("GET", `/api/matches/${id(matchId)}`, undefined, options),
    ballsSince: async (matchId, since, options) =>
      (
        await request<{ balls: BallMessage[] }>(
          "GET",
          `/api/matches/${id(matchId)}/balls?since=${since}`,
          undefined,
          options,
        )
      ).balls,
    signup: (input, options) => request("POST", "/api/auth/signup", input, options),
    login: (input, options) => request("POST", "/api/auth/login", input, options),
    predict: async (matchId, input, options) =>
      (
        await request<{ prediction: PublicPrediction }>(
          "POST",
          `/api/matches/${id(matchId)}/predictions`,
          input,
          options,
        )
      ).prediction,
    leaderboard: async (matchId, options) =>
      (
        await request<{ leaderboard: LeaderboardRow[] }>(
          "GET",
          `/api/matches/${id(matchId)}/leaderboard`,
          undefined,
          options,
        )
      ).leaderboard,
    chat: async (matchId, input, options) =>
      (
        await request<{ message: ChatMessage }>(
          "POST",
          `/api/matches/${id(matchId)}/chat`,
          input,
          options,
        )
      ).message,
    ask: async (matchId, input, options) =>
      (
        await request<{ answer: string }>("POST", `/api/matches/${id(matchId)}/ask`, input, {
          timeoutMs: ASK_TIMEOUT_MS,
          ...options,
        })
      ).answer,
    pushSubscribe: async (input, options) => {
      await request<{ ok: true }>("POST", "/api/push/subscribe", input, options);
    },
    adminSettings: async (options) =>
      (await request<{ settings: AdminSettings }>("GET", "/api/admin/settings", undefined, options))
        .settings,
    updateAdminSettings: async (input, options) =>
      (await request<{ settings: AdminSettings }>("POST", "/api/admin/settings", input, options))
        .settings,
  };
}

function isErrorBody(value: unknown): value is { error: { code: string; message: string } } {
  if (typeof value !== "object" || value === null || !("error" in value)) return false;
  const error = (value as { error: unknown }).error;
  return (
    typeof error === "object" &&
    error !== null &&
    typeof (error as { code?: unknown }).code === "string" &&
    typeof (error as { message?: unknown }).message === "string"
  );
}

/** The app's shared client. */
export const api = createApiClient();

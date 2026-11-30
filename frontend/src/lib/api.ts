import type {
  AnalysisResponse,
  CopilotResponse,
  CopilotTurn,
  HealthResponse,
  OperationAnalysis,
  OperationInput,
  SummaryResponse,
} from "@/types";

export class ApiError extends Error {
  readonly status: number;

  constructor(
    message: string,
    status: number,
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function getErrorMessage(payload: unknown, status: number): string {
  if (isRecord(payload) && "detail" in payload) {
    const detail = payload.detail;
    if (typeof detail === "string") return detail;
    if (isRecord(detail) && typeof detail.message === "string") {
      return detail.message;
    }
  }
  return `Backend вернул HTTP ${status}.`;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      headers: {
        Accept: "application/json",
        ...(init?.headers ?? {}),
      },
    });
  } catch {
    throw new ApiError(
      "Не удалось связаться с backend. Проверьте, что Docker Compose запущен.",
      0,
    );
  }

  if (!response.ok) {
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
    throw new ApiError(getErrorMessage(payload, response.status), response.status);
  }

  return (await response.json()) as T;
}

export const getHealth = () => request<HealthResponse>("/api/health");
export const getOperations = () => request<OperationInput[]>("/api/operations");
export const getSummary = () => request<SummaryResponse>("/api/summary");
export const getTasks = () => request<OperationAnalysis[]>("/api/tasks");

export const runAnalysis = () =>
  request<AnalysisResponse>("/api/analyze", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });

export const sendChatMessage = (messages: CopilotTurn[]) =>
  request<CopilotResponse>("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ messages }),
  });

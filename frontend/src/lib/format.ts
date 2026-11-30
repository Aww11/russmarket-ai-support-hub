import type { OperationAnalysis, OperationInput, Priority } from "@/types";

const operationTypeLabels: Record<string, string> = {
  onboarding: "Оформление сотрудника",
  offboarding: "Увольнение сотрудника",
  card_delivery: "Доставка карт",
};

const statusLabels: Record<string, string> = {
  at_risk: "Есть риск",
  confirmation_required: "Нужно подтверждение",
  overdue: "Просрочено",
  completed: "Завершено",
  in_progress: "В работе",
  documents_pending: "Документы ожидаются",
  awaiting_manager_confirmation: "Ожидает руководителя",
  in_transit: "В пути",
  "in transit": "В пути",
  accepted: "Принято",
  delivered: "Доставлено",
};

const priorityLabels: Record<Priority, string> = {
  critical: "Критичный",
  high: "Высокий",
  medium: "Средний",
  low: "Низкий",
};

export function operationTypeLabel(value: string): string {
  return operationTypeLabels[value] ?? value.replaceAll("_", " ");
}

export function statusLabel(value: string): string {
  const normalized = value.trim().toLocaleLowerCase("ru-RU");
  return statusLabels[normalized] ?? normalized.replaceAll("_", " ");
}

export function priorityLabel(value: Priority): string {
  return priorityLabels[value];
}

export function formatDateTime(value?: string | null): string {
  if (!value) return "Не указано";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("ru-RU", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

export function formatDate(value?: string | null): string {
  if (!value) return "Не указана";
  const date = new Date(`${value.slice(0, 10)}T12:00:00`);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("ru-RU", { dateStyle: "long" }).format(date);
}

export function operationTimestamp(
  result: OperationAnalysis | undefined,
  operation: OperationInput | undefined,
): string | null {
  const dates = [
    ...(result?.sources ?? []).map((source) => source.timestamp),
    operation?.crm.recorded_at,
    ...(operation?.messages ?? []).map((message) => message.timestamp),
  ]
    .filter((value): value is string => Boolean(value))
    .map((value) => new Date(value))
    .filter((date) => !Number.isNaN(date.getTime()))
    .sort((left, right) => right.getTime() - left.getTime());

  return dates[0]?.toISOString() ?? null;
}

export function operationReason(result: OperationAnalysis): string {
  return (
    result.discrepancies[0] ??
    result.unconfirmed_facts[0] ??
    result.explanation
  );
}

export function isChatStatement(fact: string): boolean {
  const normalized = fact.toLocaleLowerCase("ru-RU");
  return normalized.includes("сообщение чата") || normalized.includes("в чате");
}

export function formatCrmValue(value: unknown): string {
  if (typeof value === "boolean") return value ? "Да" : "Нет";
  if (typeof value !== "string") return String(value);

  const date = new Date(value);
  if (/^\d{4}-\d{2}-\d{2}t/i.test(value) && !Number.isNaN(date.getTime())) {
    return formatDateTime(value);
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return formatDate(value);
  return statusLabel(value);
}

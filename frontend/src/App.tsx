import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { LucideIcon } from "lucide-react";
import type { FormEvent, KeyboardEvent, ReactNode } from "react";
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Bot,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronRight,
  CircleHelp,
  ClipboardCheck,
  Clock3,
  FileClock,
  FileText,
  Filter,
  Info,
  History,
  Inbox,
  LayoutDashboard,
  LoaderCircle,
  MessageSquareText,
  PackageCheck,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  UserRound,
  X,
} from "lucide-react";
import {
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip as ChartTooltip,
} from "recharts";
import {
  ApiError,
  getHealth,
  getOperations,
  getSummary,
  getTasks,
  runAnalysis,
  sendChatMessage,
} from "@/lib/api";
import {
  formatCrmValue,
  formatDate,
  formatDateTime,
  isChatStatement,
  operationReason,
  operationTimestamp,
  operationTypeLabel,
  priorityLabel,
  statusLabel,
} from "@/lib/format";
import type {
  AnalysisResponse,
  CRMRecord,
  CopilotTurn,
  OperationAnalysis,
  OperationInput,
  Priority,
  SummaryResponse,
} from "@/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";

type PageKey = "overview" | "inbox" | "copilot" | "history";
type BackendSnapshot = {
  operations: OperationInput[];
  summary: SummaryResponse | null;
  tasks: OperationAnalysis[];
};

const navigation: { id: PageKey; label: string; icon: LucideIcon }[] = [
  { id: "overview", label: "Обзор", icon: LayoutDashboard },
  { id: "inbox", label: "Входящие", icon: Inbox },
  { id: "copilot", label: "AI Copilot", icon: Sparkles },
  { id: "history", label: "История и контроль", icon: History },
];

const pageTitles: Record<PageKey, string> = {
  overview: "Обзор",
  inbox: "Интеллектуальный inbox",
  copilot: "AI Copilot",
  history: "История и контроль",
};

const chartColors = ["#d65d52", "#d99b3f", "#5487a5", "#12836b", "#8a75ae"];

const crmLabels: { key: keyof CRMRecord; label: string }[] = [
  { key: "status", label: "Статус CRM" },
  { key: "recorded_at", label: "Запись создана" },
  { key: "due_at", label: "Плановый срок" },
  { key: "first_working_day", label: "Первый рабочий день" },
  { key: "last_working_day", label: "Последний рабочий день" },
  { key: "documents_status", label: "Статус документов" },
  { key: "manager_confirmation_received", label: "Подтверждение руководителя" },
  { key: "delivery_status", label: "Статус доставки" },
  { key: "expected_delivery_at", label: "Ожидаемая доставка" },
  { key: "accepted_at", label: "Приёмка" },
  { key: "quantity_checked", label: "Количество проверено" },
];

function isNotReady(error: unknown): boolean {
  return error instanceof ApiError && error.status === 409;
}

async function loadBackendSnapshot(): Promise<BackendSnapshot> {
  const [, operations] = await Promise.all([getHealth(), getOperations()]);
  const [summaryResult, tasksResult] = await Promise.allSettled([
    getSummary(),
    getTasks(),
  ]);

  if (summaryResult.status === "rejected" && !isNotReady(summaryResult.reason)) {
    throw summaryResult.reason;
  }
  if (tasksResult.status === "rejected" && !isNotReady(tasksResult.reason)) {
    throw tasksResult.reason;
  }

  return {
    operations,
    summary: summaryResult.status === "fulfilled" ? summaryResult.value : null,
    tasks: tasksResult.status === "fulfilled" ? tasksResult.value : [],
  };
}

function apiErrorText(error: unknown): string {
  if (error instanceof Error) return error.message;
  return "Не удалось выполнить запрос к backend.";
}

function PriorityBadge({ priority }: { priority: Priority }) {
  return (
    <Badge variant="outline" className={`priority-badge priority-${priority}`}>
      {priorityLabel(priority)}
    </Badge>
  );
}

function StatusBadge({ status }: { status: string }) {
  return (
    <Badge variant="outline" className={`status-badge status-${status}`}>
      {statusLabel(status)}
    </Badge>
  );
}

function PageHeading({
  eyebrow,
  title,
  subtitle,
  action,
}: {
  eyebrow: string;
  title: string;
  subtitle: string;
  action?: ReactNode;
}) {
  return (
    <div className="page-heading">
      <div>
        <p className="eyebrow">{eyebrow}</p>
        <h1 className="page-title">{title}</h1>
        <p className="page-subtitle">{subtitle}</p>
      </div>
      {action}
    </div>
  );
}

function EmptyState({
  icon: Icon = CircleHelp,
  title,
  copy,
  action,
}: {
  icon?: LucideIcon;
  title: string;
  copy: string;
  action?: ReactNode;
}) {
  return (
    <div className="empty-state">
      <div>
        <div className="empty-icon">
          <Icon size={20} />
        </div>
        <h3 className="empty-title">{title}</h3>
        <p className="empty-copy">{copy}</p>
        {action}
      </div>
    </div>
  );
}

function StatCard({
  label,
  value,
  footnote,
  icon: Icon,
  tone,
}: {
  label: string;
  value: number | string;
  footnote: string;
  icon: LucideIcon;
  tone?: "amber" | "red";
}) {
  return (
    <Card className="stat-card">
      <div className="stat-top">
        <span>{label}</span>
        <span className={`stat-icon ${tone ?? ""}`}>
          <Icon size={16} />
        </span>
      </div>
      <div className="stat-value">{value}</div>
      <div className="stat-footnote">{footnote}</div>
    </Card>
  );
}

function LatestDeviations({
  tasks,
  operations,
  ready,
  onOpen,
}: {
  tasks: OperationAnalysis[];
  operations: OperationInput[];
  ready: boolean;
  onOpen: (id: string) => void;
}) {
  const sourceById = new Map(operations.map((operation) => [operation.operation_id, operation]));

  return (
    <Card className="panel-card">
      <CardHeader className="panel-header">
        <div>
          <CardTitle className="panel-title">Последние отклонения</CardTitle>
          <p className="panel-subtitle">Случаи из текущего списка задач backend</p>
        </div>
        <Badge variant="secondary">
          {ready ? `${tasks.length} открыто` : "Не рассчитано"}
        </Badge>
      </CardHeader>
      <CardContent className="exception-list">
        {!ready ? (
          <EmptyState
            icon={Activity}
            title="Задачи ещё не рассчитаны"
            copy="Запустите анализ, чтобы получить актуальные отклонения."
          />
        ) : tasks.length === 0 ? (
          <EmptyState
            icon={CheckCircle2}
            title="Нет открытых задач"
            copy="По последнему результату анализа нет операций, которым нужно внимание."
          />
        ) : (
          tasks.slice(0, 4).map((task) => {
            const operation = sourceById.get(task.operation_id);
            const timestamp = operationTimestamp(task, operation);
            const tone =
              task.priority === "critical"
                ? "critical"
                : task.status === "overdue"
                  ? "overdue"
                  : "";
            return (
              <button
                className="exception-row"
                key={task.operation_id}
                onClick={() => onOpen(task.operation_id)}
                type="button"
              >
                <span className={`exception-icon ${tone}`}>
                  {task.status === "overdue" ? (
                    <Clock3 size={16} />
                  ) : (
                    <AlertTriangle size={16} />
                  )}
                </span>
                <span>
                  <span className="exception-title">
                    {task.operation_id}
                    <StatusBadge status={task.status} />
                  </span>
                  <span className="exception-reason">{operationReason(task)}</span>
                </span>
                <span className="exception-time">
                  {timestamp ? formatDateTime(timestamp) : "—"}
                </span>
              </button>
            );
          })
        )}
      </CardContent>
    </Card>
  );
}

function StatusDistribution({ results }: { results: OperationAnalysis[] | null }) {
  const data = useMemo(() => {
    if (!results) return [];
    const counts = new Map<string, number>();
    for (const result of results) {
      counts.set(result.status, (counts.get(result.status) ?? 0) + 1);
    }
    return Array.from(counts, ([status, value], index) => ({
      name: statusLabel(status),
      value,
      color: chartColors[index % chartColors.length],
    }));
  }, [results]);

  return (
    <Card className="panel-card">
      <CardHeader className="panel-header">
        <div>
          <CardTitle className="panel-title">Операции по статусам</CardTitle>
          <p className="panel-subtitle">
            {results
              ? "Результат последнего анализа"
              : "Полный разрез появится после анализа в этой сессии"}
          </p>
        </div>
        <Activity size={17} className="text-muted-foreground" />
      </CardHeader>
      {data.length === 0 ? (
        <EmptyState
          icon={Activity}
          title="Пока нет результата анализа"
          copy="Backend не предоставляет отдельный endpoint для чтения полного последнего результата после перезагрузки. Запустите анализ, чтобы построить распределение."
        />
      ) : (
        <>
          <div className="chart-wrap">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={data}
                  dataKey="value"
                  nameKey="name"
                  innerRadius={66}
                  outerRadius={91}
                  paddingAngle={4}
                  stroke="none"
                >
                  {data.map((entry) => (
                    <Cell key={entry.name} fill={entry.color} />
                  ))}
                </Pie>
                <ChartTooltip />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <div className="chart-legend">
            {data.map((entry) => (
              <span className="legend-item" key={entry.name}>
                <span className="legend-dot" style={{ backgroundColor: entry.color }} />
                {entry.name} · {entry.value}
              </span>
            ))}
          </div>
        </>
      )}
    </Card>
  );
}

function OverviewPage({
  operations,
  tasks,
  summary,
  analysis,
  loading,
  analyzing,
  onAnalyze,
  onOpen,
}: {
  operations: OperationInput[];
  tasks: OperationAnalysis[];
  summary: SummaryResponse | null;
  analysis: AnalysisResponse | null;
  loading: boolean;
  analyzing: boolean;
  onAnalyze: () => void;
  onOpen: (id: string) => void;
}) {
  const criticalCount = tasks.filter((task) => task.priority === "critical").length;
  const overdueCount = tasks.filter((task) => task.status === "overdue").length;

  if (loading && operations.length === 0) {
    return (
      <>
        <PageHeading
          eyebrow="Поддержка · операции"
          title="Операционный обзор"
          subtitle="Загружаем данные backend."
        />
        <div className="stat-grid">
          {Array.from({ length: 4 }, (_, index) => (
            <Skeleton className="h-[132px] rounded-[14px]" key={index} />
          ))}
        </div>
      </>
    );
  }

  return (
    <>
      <PageHeading
        eyebrow={summary ? `Сводка · ${formatDate(summary.date)}` : "Поддержка · операции"}
        title="Операционный обзор"
        subtitle="Сроки, подтверждения и отклонения — из актуальных данных системы."
        action={
          <Button
            className="primary-action"
            disabled={analyzing}
            onClick={onAnalyze}
          >
            {analyzing ? (
              <LoaderCircle className="spin" size={15} />
            ) : (
              <Sparkles size={15} />
            )}
            {analyzing ? "Анализируем…" : "Запустить анализ"}
          </Button>
        }
      />

      <div className="stat-grid">
        <StatCard
          label="Всего операций"
          value={summary?.total_operations ?? operations.length}
          footnote="В текущем реестре backend"
          icon={FileText}
        />
        <StatCard
          label="Требуют внимания"
          value={summary?.intervention_required ?? "—"}
          footnote={summary ? "По последнему результату" : "После первого анализа"}
          icon={AlertCircle}
          tone="amber"
        />
        <StatCard
          label="Критичные"
          value={summary ? criticalCount : "—"}
          footnote={summary ? `${overdueCount} просрочено` : "После первого анализа"}
          icon={AlertTriangle}
          tone="red"
        />
        <StatCard
          label="Завершено"
          value={summary?.completed_operations ?? "—"}
          footnote={summary ? "По сводке backend" : "Появится после анализа"}
          icon={CheckCircle2}
        />
      </div>

      <div className="dashboard-grid">
        <div className="dashboard-column">
          <StatusDistribution results={analysis?.results ?? null} />
          <LatestDeviations
            ready={Boolean(summary)}
            tasks={tasks}
            operations={operations}
            onOpen={onOpen}
          />
        </div>
        <div className="dashboard-column">
          <Card className="summary-panel">
            <div className="summary-label">
              <Sparkles size={14} />
              Сводка backend
            </div>
            <p className="summary-copy">
              {summary?.overview ??
                "Сначала запустите анализ, чтобы получить актуальную ежедневную сводку."}
            </p>
            <div className="summary-footer">
              <span>{summary ? formatDate(summary.date) : "Нет результата анализа"}</span>
              {summary && <span>{summary.total_operations} операций</span>}
            </div>
          </Card>

          <Card className="panel-card">
            <CardHeader className="panel-header">
              <div>
                <CardTitle className="panel-title">Реестр операций</CardTitle>
                <p className="panel-subtitle">Исходные записи из backend</p>
              </div>
              <PackageCheck size={17} className="text-muted-foreground" />
            </CardHeader>
            <CardContent className="quick-operations">
              {operations.length === 0 ? (
                <EmptyState
                  icon={FileText}
                  title="Операций пока нет"
                  copy="Backend не вернул записи для отображения."
                />
              ) : (
                operations.map((operation) => {
                  const result = analysis?.results.find(
                    (item) => item.operation_id === operation.operation_id,
                  );
                  return (
                    <button
                      className="quick-operation"
                      key={operation.operation_id}
                      onClick={() => onOpen(operation.operation_id)}
                      type="button"
                    >
                      <span>
                        <span className="quick-operation-id">{operation.operation_id}</span>
                        <span className="quick-operation-type">
                          {operationTypeLabel(operation.operation_type)}
                        </span>
                      </span>
                      {result ? (
                        <StatusBadge status={result.status} />
                      ) : (
                        <span className="source-chip">
                          CRM · {statusLabel(operation.crm.status)}
                        </span>
                      )}
                    </button>
                  );
                })
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </>
  );
}

function InboxPage({
  tasks,
  operations,
  summary,
  onOpen,
  onAnalyze,
  analyzing,
}: {
  tasks: OperationAnalysis[];
  operations: OperationInput[];
  summary: SummaryResponse | null;
  onOpen: (id: string) => void;
  onAnalyze: () => void;
  analyzing: boolean;
}) {
  const [query, setQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [priorityFilter, setPriorityFilter] = useState("all");
  const operationById = useMemo(
    () => new Map(operations.map((operation) => [operation.operation_id, operation])),
    [operations],
  );
  const filteredTasks = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase("ru-RU");
    return tasks.filter((task) => {
      const operation = operationById.get(task.operation_id);
      const matchesType = typeFilter === "all" || task.operation_type === typeFilter;
      const matchesStatus = statusFilter === "all" || task.status === statusFilter;
      const matchesPriority =
        priorityFilter === "all" || task.priority === priorityFilter;
      const searchableText = [
        task.operation_id,
        task.operation_type,
        operationReason(task),
        ...task.recommended_actions,
        operation?.crm.status ?? "",
        ...(operation?.messages.map((message) => message.text) ?? []),
      ]
        .join(" ")
        .toLocaleLowerCase("ru-RU");
      return (
        matchesType &&
        matchesStatus &&
        matchesPriority &&
        (!normalizedQuery || searchableText.includes(normalizedQuery))
      );
    });
  }, [operationById, priorityFilter, query, statusFilter, tasks, typeFilter]);

  return (
    <>
      <PageHeading
        eyebrow="Рабочая очередь"
        title="Интеллектуальный inbox"
        subtitle="Операции, для которых backend определил необходимость вмешательства."
        action={
          <Button
            className="primary-action"
            disabled={analyzing}
            onClick={onAnalyze}
          >
            {analyzing ? (
              <LoaderCircle className="spin" size={15} />
            ) : (
              <RefreshCw size={14} />
            )}
            {analyzing ? "Анализируем…" : "Обновить анализ"}
          </Button>
        }
      />

      {!summary && (
        <div className="alert-banner notice-banner">
          <Info size={15} />
          <span>
            Сначала запустите анализ. До его выполнения задачи внимания отсутствуют в API.
          </span>
        </div>
      )}

      <div className="filter-bar">
        <div className="filter-search">
          <Search size={14} />
          <Input
            aria-label="Поиск по операциям"
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Найти операцию или причину"
            value={query}
          />
        </div>
        <label className="sr-only" htmlFor="type-filter">
          Тип операции
        </label>
        <select
          className="filter-select"
          id="type-filter"
          onChange={(event) => setTypeFilter(event.target.value)}
          value={typeFilter}
        >
          <option value="all">Все типы</option>
          {Array.from(new Set(operations.map((item) => item.operation_type))).map(
            (type) => (
              <option key={type} value={type}>
                {operationTypeLabel(type)}
              </option>
            ),
          )}
        </select>
        <label className="sr-only" htmlFor="status-filter">
          Статус операции
        </label>
        <select
          className="filter-select"
          id="status-filter"
          onChange={(event) => setStatusFilter(event.target.value)}
          value={statusFilter}
        >
          <option value="all">Все статусы</option>
          {Array.from(new Set(tasks.map((task) => task.status))).map((status) => (
            <option key={status} value={status}>
              {statusLabel(status)}
            </option>
          ))}
        </select>
        <label className="sr-only" htmlFor="priority-filter">
          Приоритет операции
        </label>
        <select
          className="filter-select"
          id="priority-filter"
          onChange={(event) => setPriorityFilter(event.target.value)}
          value={priorityFilter}
        >
          <option value="all">Все приоритеты</option>
          {(["critical", "high", "medium", "low"] as Priority[]).map((priority) => (
            <option key={priority} value={priority}>
              {priorityLabel(priority)}
            </option>
          ))}
        </select>
        <span className="source-chip">
          <Filter size={12} />
          {filteredTasks.length} из {tasks.length}
        </span>
      </div>

      <div className="inbox-list">
        <div className="inbox-header">
          <span>Операция</span>
          <span>Статус / приоритет</span>
          <span>Причина отклонения</span>
          <span>Первое действие</span>
          <span />
        </div>
        {filteredTasks.length === 0 ? (
          <EmptyState
            icon={summary ? CheckCircle2 : Inbox}
            title={
              summary
                ? tasks.length === 0
                  ? "Очередь внимания пуста"
                  : "Совпадений нет"
                : "Задачи ещё не рассчитаны"
            }
            copy={
              summary
                ? tasks.length === 0
                  ? "По последнему результату анализа нет операций, требующих вмешательства."
                  : "Измените фильтры или поисковый запрос."
                : "Запустите анализ, чтобы сформировать задачи из фактических данных backend."
            }
            action={
              !summary ? (
                <Button
                  className="primary-action"
                  disabled={analyzing}
                  onClick={onAnalyze}
                >
                  <Sparkles size={14} />
                  Запустить анализ
                </Button>
              ) : undefined
            }
          />
        ) : (
          filteredTasks.map((task) => {
            const operation = operationById.get(task.operation_id);
            return (
              <div className="inbox-item" key={task.operation_id}>
                <div>
                  <div className="operation-id">{task.operation_id}</div>
                  <div className="operation-type">
                    {operationTypeLabel(task.operation_type)}
                    {operation?.crm.due_at && (
                      <> · срок {formatDateTime(operation.crm.due_at)}</>
                    )}
                  </div>
                </div>
                <div className="inline-row" style={{ flexWrap: "wrap", gap: 5 }}>
                  <StatusBadge status={task.status} />
                  <PriorityBadge priority={task.priority} />
                </div>
                <div className="reason-text">{operationReason(task)}</div>
                <div className="reason-text">
                  {task.recommended_actions[0] ?? "Проверить операцию"}
                </div>
                <Button
                  aria-label={`Открыть операцию ${task.operation_id}`}
                  className="row-action"
                  onClick={() => onOpen(task.operation_id)}
                  size="icon"
                  variant="ghost"
                >
                  <ChevronRight size={16} />
                </Button>
              </div>
            );
          })
        )}
      </div>
    </>
  );
}

function OperationDetails({
  operation,
  analysis,
}: {
  operation: OperationInput | undefined;
  analysis: OperationAnalysis | undefined;
}) {
  if (!operation) {
    return (
      <EmptyState
        icon={AlertCircle}
        title="Операция не найдена"
        copy="Backend не вернул эту запись в GET /api/operations."
      />
    );
  }

  const crmFields = crmLabels
    .map(({ key, label }) => ({ label, value: operation.crm[key] }))
    .filter(({ value }) => value !== undefined && value !== null);

  return (
    <div className="detail-layout">
      <div className="detail-column">
        <section className="detail-section">
          <h3 className="detail-section-title">
            <FileText size={15} />
            Данные CRM
          </h3>
          <div className="crm-grid">
            {crmFields.map(({ label, value }) => (
              <div key={label}>
                <div className="crm-field-label">{label}</div>
                <div className="crm-field-value">{formatCrmValue(value)}</div>
              </div>
            ))}
          </div>
        </section>

        <section className="detail-section">
          <h3 className="detail-section-title">
            <MessageSquareText size={15} />
            Сообщения из чата
          </h3>
          <div className="message-stack">
            {operation.messages.length === 0 ? (
              <p className="panel-subtitle">Сообщений для этой операции нет.</p>
            ) : (
              operation.messages.map((message, index) => (
                <article className="message-card" key={`${message.timestamp}-${index}`}>
                  <div className="message-meta">
                    <span>{message.author ?? "Автор не указан"} · Чат</span>
                    <span>{formatDateTime(message.timestamp)}</span>
                  </div>
                  <p className="message-text">{message.text}</p>
                  <div className="chat-warning">
                    <AlertTriangle size={12} />
                    Утверждение из чата — не официальное подтверждение.
                  </div>
                </article>
              ))
            )}
          </div>
        </section>
      </div>

      <div className="detail-column">
        {analysis ? (
          <>
            <FactSection
              icon={CheckCircle2}
              title="Подтверждённые факты"
              items={analysis.confirmed_facts}
              kind="confirmed"
            />
            <FactSection
              icon={FileClock}
              title="Не подтверждено"
              items={analysis.unconfirmed_facts}
              kind="warning"
            />
            <FactSection
              icon={AlertTriangle}
              title="Расхождения"
              items={analysis.discrepancies}
              kind="alert"
            />
            <section className="detail-section">
              <h3 className="detail-section-title">
                <ClipboardCheck size={15} />
                Рекомендуемые действия
              </h3>
              <div className="fact-stack">
                {analysis.recommended_actions.length > 0 ? (
                  analysis.recommended_actions.map((item, index) => (
                    <div className="action-item" key={`${item}-${index}`}>
                      <span className="action-number">{index + 1}</span>
                      <span>{item}</span>
                    </div>
                  ))
                ) : (
                  <p className="panel-subtitle">Дополнительные действия не требуются.</p>
                )}
              </div>
            </section>
            <section className="detail-section ai-explanation">
              <h3 className="detail-section-title">
                <Sparkles size={15} />
                Объяснение AI
              </h3>
              <p>{analysis.explanation}</p>
            </section>
            <section className="detail-section">
              <h3 className="detail-section-title">
                <ShieldCheck size={15} />
                Источники результата
              </h3>
              <div className="inline-row" style={{ flexWrap: "wrap", gap: 6 }}>
                {analysis.sources.map((source, index) => (
                  <span className="source-chip" key={`${source.type}-${index}`}>
                    {source.type === "CRM" ? <FileText size={11} /> : <MessageSquareText size={11} />}
                    {source.type === "CRM" ? "CRM" : "Чат"}
                    {source.author ? ` · ${source.author}` : ""}
                  </span>
                ))}
              </div>
            </section>
          </>
        ) : (
          <section className="detail-section">
            <h3 className="detail-section-title">
              <CircleHelp size={15} />
              Результат анализа недоступен
            </h3>
            <p className="panel-subtitle">
              Текущие endpoint backend возвращают результат анализа для задач внимания.
              Для этой операции такого результата нет в доступном ответе; показаны только
              исходные данные CRM и чата.
            </p>
          </section>
        )}
      </div>
    </div>
  );
}

function FactSection({
  icon: Icon,
  title,
  items,
  kind,
}: {
  icon: LucideIcon;
  title: string;
  items: string[];
  kind: "confirmed" | "warning" | "alert";
}) {
  return (
    <section className="detail-section">
      <h3 className="detail-section-title">
        <Icon size={15} />
        {title}
      </h3>
      {items.length === 0 ? (
        <p className="panel-subtitle">Нет данных.</p>
      ) : (
        <div className="fact-stack">
          {items.map((item, index) => {
            const chatStatement = kind === "confirmed" && isChatStatement(item);
            return (
              <div className="fact-item" key={`${item}-${index}`}>
                <span className={`fact-marker ${chatStatement ? "warning" : kind}`}>
                  {chatStatement ? <MessageSquareText size={11} /> : <Check size={11} />}
                </span>
                <span>
                  {item}
                  {chatStatement && (
                    <span className="chat-warning">
                      <AlertTriangle size={11} />
                      Источник — сообщение, не официальное подтверждение.
                    </span>
                  )}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

function CopilotPage({
  tasks,
  onOpen,
  hasAnalysis,
}: {
  tasks: OperationAnalysis[];
  onOpen: (id: string) => void;
  hasAnalysis: boolean;
}) {
  const [messages, setMessages] = useState<CopilotTurn[]>([]);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const transcriptRef = useRef<HTMLDivElement>(null);
  const suggestions = [
    "Какие операции сейчас требуют вмешательства?",
    "Почему П-08 просрочена и что известно о доставке?",
    "Что подтверждено по C-17?",
  ];

  useEffect(() => {
    transcriptRef.current?.scrollTo({
      top: transcriptRef.current.scrollHeight,
      behavior: "smooth",
    });
  }, [messages, sending]);

  const requestReply = async (conversation: CopilotTurn[]) => {
    setSending(true);
    setChatError(null);
    try {
      const response = await sendChatMessage(conversation.slice(-6));
      setMessages([...conversation, { role: "assistant", content: response.message }]);
    } catch (error) {
      setChatError(apiErrorText(error));
    } finally {
      setSending(false);
    }
  };

  const submitMessage = (text: string) => {
    const content = text.trim();
    if (!content || sending) return;

    const conversation = [...messages, { role: "user" as const, content }];
    setMessages(conversation);
    setDraft("");
    void requestReply(conversation);
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    submitMessage(draft);
  };

  const handleComposerKeyDown = (
    event: KeyboardEvent<HTMLTextAreaElement>,
  ) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      submitMessage(draft);
    }
  };

  const retryLastMessage = () => {
    if (!sending && messages.at(-1)?.role === "user") {
      void requestReply(messages);
    }
  };

  const resetConversation = () => {
    if (sending) return;
    setMessages([]);
    setDraft("");
    setChatError(null);
  };

  return (
    <>
      <PageHeading
        eyebrow="AI Copilot"
        title="Чат по операциям"
        subtitle="Задайте вопрос о тестовых операциях. Ответ генерирует Ollama через backend, с учётом CRM и последнего анализа."
      />
      <Card className="copilot-chat-card">
        <div className="chat-toolbar">
          <div className="chat-context">
            <div className="chat-model">
              <span className="model-pulse" />
              Qwen3 · локально через Ollama
            </div>
            <p>
              {hasAnalysis
                ? "В контексте — 4 тестовые операции и последний анализ."
                : "В контексте — записи CRM и чаты; запустите анализ для выводов бизнес-правил."}
              {" "}Диалог хранится только до обновления этой страницы.
            </p>
          </div>
          <Button
            disabled={messages.length === 0 || sending}
            onClick={resetConversation}
            size="sm"
            variant="outline"
          >
            <RotateCcw size={13} />
            Новый диалог
          </Button>
        </div>

        <div
          aria-live="polite"
          className="chat-transcript"
          ref={transcriptRef}
          role="log"
        >
          {messages.length === 0 ? (
            <div className="chat-empty">
              <div className="chat-empty-mark">
                <MessageSquareText size={20} />
              </div>
              <h2>Спросите о текущих операциях</h2>
              <p>
                Сообщение будет отправлено в Russmarket backend, а ответ —
                сгенерирован локальной моделью. Чат не меняет CRM и не выполняет
                организационные действия.
              </p>
              <div className="chat-suggestions">
                {suggestions.map((suggestion) => (
                  <button
                    className="chat-suggestion"
                    disabled={sending}
                    key={suggestion}
                    onClick={() => submitMessage(suggestion)}
                    type="button"
                  >
                    {suggestion}
                    <ArrowRight size={13} />
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((message, index) => (
              <div
                className={`chat-message ${message.role}`}
                key={`${message.role}-${index}`}
              >
                <div className="chat-avatar">
                  {message.role === "assistant" ? (
                    <Bot size={15} />
                  ) : (
                    <UserRound size={15} />
                  )}
                </div>
                <div className="chat-bubble">
                  <div className="chat-message-label">
                    {message.role === "assistant" ? "Ollama · AI Copilot" : "Вы"}
                  </div>
                  <p>{message.content}</p>
                </div>
              </div>
            ))
          )}
          {sending && (
            <div className="chat-message assistant">
              <div className="chat-avatar">
                <Bot size={15} />
              </div>
              <div className="chat-bubble chat-pending">
                <LoaderCircle className="spin" size={14} />
                Ollama формирует ответ…
              </div>
            </div>
          )}
        </div>

        {chatError && (
          <div className="chat-error" role="alert">
            <AlertCircle size={14} />
            <span>{chatError}</span>
            {messages.at(-1)?.role === "user" && (
              <Button
                className="ml-auto"
                disabled={sending}
                onClick={retryLastMessage}
                size="sm"
                variant="outline"
              >
                Повторить
              </Button>
            )}
          </div>
        )}

        <form className="chat-composer" onSubmit={handleSubmit}>
          <label className="sr-only" htmlFor="copilot-message">
            Сообщение AI Copilot
          </label>
          <textarea
            id="copilot-message"
            maxLength={800}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={handleComposerKeyDown}
            placeholder="Напишите вопрос об операциях..."
            rows={2}
            value={draft}
          />
          <div className="chat-composer-footer">
            <span>Enter — отправить · Shift+Enter — новая строка · до 800 символов</span>
            <Button
              className="primary-action"
              disabled={!draft.trim() || sending}
              type="submit"
            >
              {sending ? (
                <LoaderCircle className="spin" size={14} />
              ) : (
                <Send size={14} />
              )}
              {sending ? "Ответ генерируется…" : "Отправить"}
            </Button>
          </div>
        </form>
      </Card>

      {tasks.length > 0 && (
        <section className="copilot-focus">
          <div className="copilot-focus-heading">
            <div>
              <h2>Операции с открытыми задачами</h2>
              <p>Откройте детали, чтобы перейти к источникам и рекомендациям.</p>
            </div>
            <Badge variant="secondary">{tasks.length}</Badge>
          </div>
          <div className="insight-grid">
            {tasks.map((task) => (
              <article className="insight-card" key={task.operation_id}>
                <div className="inline-row" style={{ justifyContent: "space-between", gap: 8 }}>
                  <h3>{task.operation_id} · {operationTypeLabel(task.operation_type)}</h3>
                  <StatusBadge status={task.status} />
                </div>
                <p>{task.explanation}</p>
                <Button
                  className="mt-3"
                  onClick={() => onOpen(task.operation_id)}
                  size="sm"
                  variant="ghost"
                >
                  Источники и детали
                  <ArrowRight size={13} />
                </Button>
              </article>
            ))}
          </div>
        </section>
      )}
    </>
  );
}

function HistoryPage({
  summary,
  analysis,
  tasks,
  analyzing,
  onAnalyze,
  onRefresh,
}: {
  summary: SummaryResponse | null;
  analysis: AnalysisResponse | null;
  tasks: OperationAnalysis[];
  analyzing: boolean;
  onAnalyze: () => void;
  onRefresh: () => void;
}) {
  return (
    <>
      <PageHeading
        eyebrow="Контроль системы"
        title="История и контроль"
        subtitle="Показываем только то, что действительно хранит и возвращает backend."
        action={
          <Button onClick={onRefresh} variant="outline">
            <RefreshCw size={14} />
            Обновить данные
          </Button>
        }
      />
      <div className="control-note">
        <History size={15} />
        <span>
          Backend хранит только последний результат в памяти процесса. Отдельного
          endpoint или постоянного журнала истории запусков нет; поэтому прошлые
          анализы здесь не имитируются.
        </span>
      </div>
      {summary ? (
        <>
          <div className="history-grid">
            <div className="history-card">
              <div className="history-label">Дата сводки</div>
              <div className="history-value" style={{ fontSize: 16 }}>
                {formatDate(summary.date)}
              </div>
            </div>
            <div className="history-card">
              <div className="history-label">Последний запуск в этой вкладке</div>
              <div className="history-value" style={{ fontSize: 16 }}>
                {analysis ? formatDateTime(analysis.analyzed_at) : "Время недоступно"}
              </div>
            </div>
            <div className="history-card">
              <div className="history-label">Открытые задачи</div>
              <div className="history-value">{tasks.length}</div>
            </div>
          </div>
          <Card className="panel-card">
            <CardHeader className="panel-header">
              <div>
                <CardTitle className="panel-title">Последняя сводка backend</CardTitle>
                <p className="panel-subtitle">Не является историей предыдущих запусков</p>
              </div>
              <CalendarDays size={16} className="text-muted-foreground" />
            </CardHeader>
            <CardContent className="px-5 pb-5 text-sm leading-7 text-slate-600">
              {summary.overview}
            </CardContent>
          </Card>
        </>
      ) : (
        <Card className="panel-card mt-4">
          <EmptyState
            icon={FileClock}
            title="Последней сводки пока нет"
            copy="Запустите анализ. После его завершения backend предоставит текущую сводку и список задач."
            action={
              <Button className="primary-action" disabled={analyzing} onClick={onAnalyze}>
                {analyzing ? <LoaderCircle className="spin" size={14} /> : <Sparkles size={14} />}
                {analyzing ? "Анализируем…" : "Запустить анализ"}
              </Button>
            }
          />
        </Card>
      )}
    </>
  );
}

function App() {
  const [activePage, setActivePage] = useState<PageKey>("overview");
  const [operations, setOperations] = useState<OperationInput[]>([]);
  const [summary, setSummary] = useState<SummaryResponse | null>(null);
  const [tasks, setTasks] = useState<OperationAnalysis[]>([]);
  const [analysis, setAnalysis] = useState<AnalysisResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [analyzing, setAnalyzing] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const applySnapshot = useCallback((snapshot: BackendSnapshot) => {
    setOperations(snapshot.operations);
    setSummary(snapshot.summary);
    setTasks(snapshot.tasks);
  }, []);

  const refreshData = useCallback(async () => {
    setLoading(true);
    setApiError(null);
    setNotice(null);
    try {
      applySnapshot(await loadBackendSnapshot());
    } catch (error) {
      setApiError(apiErrorText(error));
    } finally {
      setLoading(false);
    }
  }, [applySnapshot]);

  useEffect(() => {
    void refreshData();
  }, [refreshData]);

  const analyze = useCallback(async () => {
    setAnalyzing(true);
    setApiError(null);
    setNotice(null);
    try {
      const response = await runAnalysis();
      setAnalysis(response);
      applySnapshot(await loadBackendSnapshot());
      setNotice(
        `Анализ завершён: ${response.results.length} операций, задач внимания — ${
          response.results.filter((item) => item.intervention_required).length
        }.`,
      );
    } catch (error) {
      setApiError(apiErrorText(error));
    } finally {
      setAnalyzing(false);
    }
  }, [applySnapshot]);

  const selectedOperation = operations.find(
    (operation) => operation.operation_id === selectedId,
  );
  const selectedAnalysis =
    analysis?.results.find((result) => result.operation_id === selectedId) ??
    tasks.find((result) => result.operation_id === selectedId);

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">
            <Activity size={20} strokeWidth={2.2} />
          </div>
          <div>
            <p className="brand-name">Russmarket</p>
            <p className="brand-subtitle">AI Support Hub</p>
          </div>
        </div>

        <p className="nav-label">Рабочее пространство</p>
        <nav aria-label="Основная навигация" className="sidebar-nav">
          {navigation.map(({ id, label, icon: Icon }) => (
            <button
              aria-current={activePage === id ? "page" : undefined}
              className={`nav-link ${activePage === id ? "active" : ""}`}
              key={id}
              onClick={() => setActivePage(id)}
              type="button"
            >
              <Icon size={16} />
              {label}
              {id === "inbox" && tasks.length > 0 && (
                <span className="nav-count">{tasks.length}</span>
              )}
            </button>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <div className="model-card">
            <span className="model-pulse" />
            <div>
              <div className="model-title">Локальная аналитика</div>
              <div className="model-caption">Ollama · через backend</div>
            </div>
          </div>
          <div className="nav-link" aria-label="Контроль решений сотрудником">
            <ShieldCheck size={15} />
            Решения под контролем человека
          </div>
        </div>
      </aside>

      <div className="workspace">
        <header className="topbar">
          <div className="topbar-left">
            <span>Russmarket</span>
            <ChevronRight size={13} />
            <span className="topbar-current">{pageTitles[activePage]}</span>
          </div>
          <div className="topbar-right">
            <Button
              aria-label="Обновить данные backend"
              disabled={loading || analyzing}
              onClick={() => void refreshData()}
              size="icon"
              variant="ghost"
            >
              <RefreshCw className={loading ? "spin" : ""} size={15} />
            </Button>
          </div>
        </header>

        <main className="workspace-content">
          {apiError && (
            <div className="alert-banner" role="alert">
              <AlertCircle size={15} />
              <span>{apiError}</span>
              <Button
                className="ml-auto"
                onClick={() => void refreshData()}
                size="sm"
                variant="outline"
              >
                Повторить
              </Button>
            </div>
          )}
          {notice && (
            <div className="alert-banner notice-banner" role="status">
              <CheckCircle2 size={15} />
              <span>{notice}</span>
              <Button
                aria-label="Закрыть сообщение"
                className="ml-auto"
                onClick={() => setNotice(null)}
                size="icon-xs"
                variant="ghost"
              >
                <X size={13} />
              </Button>
            </div>
          )}

          {activePage === "overview" && (
            <OverviewPage
              analysis={analysis}
              analyzing={analyzing}
              loading={loading}
              onAnalyze={() => void analyze()}
              onOpen={setSelectedId}
              operations={operations}
              summary={summary}
              tasks={tasks}
            />
          )}
          {activePage === "inbox" && (
            <InboxPage
              analyzing={analyzing}
              onAnalyze={() => void analyze()}
              onOpen={setSelectedId}
              operations={operations}
              summary={summary}
              tasks={tasks}
            />
          )}
          {activePage === "copilot" && (
            <CopilotPage
              hasAnalysis={summary !== null}
              onOpen={setSelectedId}
              tasks={tasks}
            />
          )}
          {activePage === "history" && (
            <HistoryPage
              analysis={analysis}
              analyzing={analyzing}
              onAnalyze={() => void analyze()}
              onRefresh={() => void refreshData()}
              summary={summary}
              tasks={tasks}
            />
          )}
        </main>
      </div>

      <Dialog
        onOpenChange={(open) => {
          if (!open) setSelectedId(null);
        }}
        open={selectedId !== null}
      >
        <DialogContent className="dialog-detail">
          <DialogHeader className="detail-header">
            <div className="detail-header-top">
              <div>
                <DialogTitle className="detail-title">
                  {selectedOperation?.operation_id ?? selectedId ?? "Операция"}
                </DialogTitle>
                <DialogDescription className="detail-subtitle">
                  {selectedOperation
                    ? operationTypeLabel(selectedOperation.operation_type)
                    : "Запись отсутствует в текущем ответе backend"}
                </DialogDescription>
              </div>
              {selectedAnalysis && (
                <div className="inline-row" style={{ flexWrap: "wrap", gap: 6 }}>
                  <StatusBadge status={selectedAnalysis.status} />
                  <PriorityBadge priority={selectedAnalysis.priority} />
                </div>
              )}
            </div>
          </DialogHeader>
          <OperationDetails
            analysis={selectedAnalysis}
            operation={selectedOperation}
          />
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default App;

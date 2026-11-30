export type Priority = "low" | "medium" | "high" | "critical";

export interface ChatMessage {
  author: string | null;
  text: string;
  timestamp: string | null;
}

export interface CRMRecord {
  status: string;
  recorded_at?: string | null;
  author?: string | null;
  due_at?: string | null;
  first_working_day?: string | null;
  last_working_day?: string | null;
  documents_status?: string | null;
  manager_confirmation_received?: boolean | null;
  delivery_status?: string | null;
  expected_delivery_at?: string | null;
  accepted_at?: string | null;
  quantity_checked?: boolean | null;
}

export interface OperationInput {
  operation_id: string;
  operation_type: string;
  crm: CRMRecord;
  messages: ChatMessage[];
}

export interface Source {
  type: "CRM" | "chat";
  text: string;
  timestamp: string | null;
  author: string | null;
}

export interface OperationAnalysis {
  operation_id: string;
  operation_type: string;
  status: string;
  priority: Priority;
  intervention_required: boolean;
  confirmed_facts: string[];
  unconfirmed_facts: string[];
  discrepancies: string[];
  recommended_actions: string[];
  explanation: string;
  sources: Source[];
}

export interface AnalysisResponse {
  analyzed_at: string;
  results: OperationAnalysis[];
}

export interface SummaryResponse {
  date: string;
  total_operations: number;
  intervention_required: number;
  completed_operations: number;
  priorities: Record<string, number>;
  overview: string;
}

export interface HealthResponse {
  status: "ok";
}

export interface CopilotTurn {
  role: "user" | "assistant";
  content: string;
}

export interface CopilotResponse {
  message: string;
}

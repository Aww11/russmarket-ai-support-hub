from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


class ChatMessage(BaseModel):
    model_config = ConfigDict(extra="forbid")

    author: str | None = None
    text: str
    timestamp: datetime | None = None


class CRMRecord(BaseModel):
    model_config = ConfigDict(extra="forbid")

    status: str
    recorded_at: datetime | None = None
    author: str | None = None
    due_at: datetime | None = None
    first_working_day: date | None = None
    last_working_day: date | None = None
    documents_status: str | None = None
    manager_confirmation_received: bool | None = None
    delivery_status: str | None = None
    expected_delivery_at: datetime | None = None
    accepted_at: datetime | None = None
    quantity_checked: bool | None = None


class OperationInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    operation_id: str
    operation_type: str
    crm: CRMRecord
    messages: list[ChatMessage] = Field(default_factory=list)


class AnalyzeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    operations: list[OperationInput] | None = None


class CopilotTurn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=800)

    @field_validator("content")
    @classmethod
    def content_must_not_be_blank(cls, value: str) -> str:
        content = value.strip()
        if not content:
            raise ValueError("Сообщение не может быть пустым.")
        return content


class ChatRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    messages: list[CopilotTurn] = Field(min_length=1, max_length=6)

    @model_validator(mode="after")
    def last_turn_must_be_from_user(self) -> "ChatRequest":
        if self.messages[-1].role != "user":
            raise ValueError("Последнее сообщение должно быть от пользователя.")
        return self


class ChatResponse(BaseModel):
    message: str = Field(min_length=1, max_length=4000)


class Source(BaseModel):
    type: Literal["CRM", "chat"]
    text: str
    timestamp: datetime | None = None
    author: str | None = None


class OperationAnalysis(BaseModel):
    operation_id: str
    operation_type: str
    status: str
    priority: Literal["low", "medium", "high", "critical"]
    intervention_required: bool
    confirmed_facts: list[str] = Field(default_factory=list)
    unconfirmed_facts: list[str] = Field(default_factory=list)
    discrepancies: list[str] = Field(default_factory=list)
    recommended_actions: list[str] = Field(default_factory=list)
    explanation: str
    sources: list[Source] = Field(default_factory=list)


class AnalysisResponse(BaseModel):
    analyzed_at: datetime
    results: list[OperationAnalysis]


class SummaryResponse(BaseModel):
    date: date
    total_operations: int
    intervention_required: int
    completed_operations: int
    priorities: dict[str, int]
    overview: str


class HealthResponse(BaseModel):
    status: Literal["ok"] = "ok"

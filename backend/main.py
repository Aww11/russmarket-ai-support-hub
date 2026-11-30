import json
import os
from datetime import datetime

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware

from backend.analyzer import analyze_operations, load_test_operations
from backend.ollama_client import (
    OllamaConfigurationError,
    OllamaServiceError,
    chat_with_ollama,
)
from backend.schemas import (
    AnalysisResponse,
    AnalyzeRequest,
    ChatRequest,
    ChatResponse,
    HealthResponse,
    OperationAnalysis,
    OperationInput,
    SummaryResponse,
)


app = FastAPI(title="Russmarket AI Support Hub", version="0.1.0")
allowed_frontend_origins = [
    origin.strip()
    for origin in os.getenv(
        "FRONTEND_ORIGINS",
        "http://localhost:3000,http://127.0.0.1:3000",
    ).split(",")
    if origin.strip()
]
app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_frontend_origins,
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type"],
)
latest_analysis: AnalysisResponse | None = None


def _ollama_http_exception(exc: OllamaServiceError) -> HTTPException:
    detail = {"message": str(exc)}
    if exc.status_code != 502:
        detail["status_code"] = exc.status_code
    if exc.upstream_status is not None:
        detail["upstream_status"] = exc.upstream_status
    if exc.error_type is not None:
        detail["error_type"] = exc.error_type
    if exc.upstream_message is not None:
        detail["upstream_message"] = exc.upstream_message
    return HTTPException(status_code=exc.status_code, detail=detail)


@app.get("/api/health", response_model=HealthResponse)
async def health() -> HealthResponse:
    return HealthResponse()


@app.get("/api/operations", response_model=list[OperationInput])
async def operations() -> list[OperationInput]:
    return load_test_operations()


@app.post("/api/analyze", response_model=AnalysisResponse)
async def analyze(request: AnalyzeRequest | None = None) -> AnalysisResponse:
    global latest_analysis
    selected_operations = (
        request.operations
        if request is not None and request.operations is not None
        else load_test_operations()
    )
    try:
        latest_analysis = await analyze_operations(selected_operations)
    except OllamaConfigurationError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except OllamaServiceError as exc:
        raise _ollama_http_exception(exc) from exc
    return latest_analysis


@app.post("/api/chat", response_model=ChatResponse)
async def chat(request: ChatRequest) -> ChatResponse:
    operations_context = [
        operation.model_dump(mode="json", exclude_none=True)
        for operation in load_test_operations()
    ]
    analysis_context = (
        [
            {
                "operation_id": result.operation_id,
                "status": result.status,
                "priority": result.priority,
                "intervention_required": result.intervention_required,
                "confirmed_facts": result.confirmed_facts,
                "unconfirmed_facts": result.unconfirmed_facts,
                "discrepancies": result.discrepancies,
                "recommended_actions": result.recommended_actions,
            }
            for result in latest_analysis.results
        ]
        if latest_analysis is not None
        else None
    )
    context = json.dumps(
        {
            "operations": operations_context,
            "latest_analysis": analysis_context,
        },
        ensure_ascii=False,
        sort_keys=True,
    )
    messages = [turn.model_dump() for turn in request.messages]

    try:
        answer = await chat_with_ollama(context, messages)
    except OllamaConfigurationError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except OllamaServiceError as exc:
        raise _ollama_http_exception(exc) from exc
    return ChatResponse(message=answer)


def _require_analysis() -> AnalysisResponse:
    if latest_analysis is None:
        raise HTTPException(
            status_code=409,
            detail="Сначала запустите POST /api/analyze.",
        )
    return latest_analysis


@app.get("/api/summary", response_model=SummaryResponse)
async def summary() -> SummaryResponse:
    analysis = _require_analysis()
    results = analysis.results
    priority_counts = {
        level: sum(result.priority == level for result in results)
        for level in ("critical", "high", "medium", "low")
    }
    intervention_count = sum(result.intervention_required for result in results)
    completed_count = sum(result.status == "completed" for result in results)
    return SummaryResponse(
        date=datetime.now().date(),
        total_operations=len(results),
        intervention_required=intervention_count,
        completed_operations=completed_count,
        priorities=priority_counts,
        overview=(
            f"Проанализировано операций: {len(results)}. "
            f"Требуют вмешательства: {intervention_count}; завершено: {completed_count}."
        ),
    )


@app.get("/api/tasks", response_model=list[OperationAnalysis])
async def tasks() -> list[OperationAnalysis]:
    analysis = _require_analysis()
    return [result for result in analysis.results if result.intervention_required]

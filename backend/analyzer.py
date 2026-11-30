import json
from dataclasses import asdict
from datetime import datetime
from pathlib import Path

from backend.ollama_client import analyze_with_ollama
from backend.prompts import build_analysis_prompt
from backend.rules import evaluate_rules
from backend.schemas import AnalysisResponse, OperationAnalysis, OperationInput, Source


DATA_PATH = Path(__file__).resolve().parent / "data" / "test_cases.json"


def load_test_operations() -> list[OperationInput]:
    with DATA_PATH.open(encoding="utf-8") as file:
        payload = json.load(file)
    return [OperationInput.model_validate(item) for item in payload]


def _source_list(operation: OperationInput) -> list[Source]:
    crm_data = operation.crm.model_dump(
        mode="json",
        exclude_none=True,
        exclude={"author", "recorded_at"},
    )
    crm_source = Source(
        type="CRM",
        text=json.dumps(crm_data, ensure_ascii=False, sort_keys=True),
        timestamp=operation.crm.recorded_at,
        author=operation.crm.author,
    )
    chat_sources = [
        Source(
            type="chat",
            text=message.text,
            timestamp=message.timestamp,
            author=message.author,
        )
        for message in operation.messages
    ]
    return [crm_source, *chat_sources]


def _merge_unique(*groups: list[str]) -> list[str]:
    return list(dict.fromkeys(item for group in groups for item in group))


def _chat_message_facts(operation: OperationInput) -> list[str]:
    facts: list[str] = []
    for message in operation.messages:
        text = message.text.strip()
        if not text:
            continue
        author = f" от {message.author}" if message.author else ""
        facts.append(
            f"Сообщение чата{author}: «{text}» "
            "(само сообщение не является официальным подтверждением)."
        )
    return facts


async def analyze_operations(operations: list[OperationInput]) -> AnalysisResponse:
    analyzed_at = datetime.now().astimezone()
    results: list[OperationAnalysis] = []

    for operation in operations:
        rules = evaluate_rules(operation, analyzed_at)
        operation_context = operation.model_dump(mode="json", exclude_none=True)
        operation_context["crm"].pop("author", None)
        for message in operation_context["messages"]:
            message.pop("author", None)
        model_findings = await analyze_with_ollama(
            build_analysis_prompt(
                operation_context,
                asdict(rules),
            )
        )
        results.append(
            OperationAnalysis(
                operation_id=operation.operation_id,
                operation_type=operation.operation_type,
                status=rules.status,
                priority=rules.priority,
                intervention_required=rules.intervention_required,
                confirmed_facts=_merge_unique(
                    rules.confirmed_facts,
                    _chat_message_facts(operation),
                ),
                unconfirmed_facts=rules.unconfirmed_facts,
                discrepancies=rules.discrepancies,
                recommended_actions=rules.recommended_actions,
                explanation=model_findings.explanation,
                sources=_source_list(operation),
            )
        )

    return AnalysisResponse(analyzed_at=analyzed_at, results=results)

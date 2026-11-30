import os
from typing import Any

import httpx
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from backend.prompts import CHAT_SYSTEM_INSTRUCTION, SYSTEM_INSTRUCTION


class OllamaConfigurationError(RuntimeError):
    pass


class OllamaServiceError(RuntimeError):
    def __init__(
        self,
        message: str,
        *,
        status_code: int = 502,
        upstream_status: int | None = None,
        error_type: str | None = None,
        upstream_message: str | None = None,
    ) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.upstream_status = upstream_status
        self.error_type = error_type
        self.upstream_message = upstream_message


class OllamaFindings(BaseModel):
    model_config = ConfigDict(extra="forbid")

    explanation: str = Field(max_length=600)


def _get_ollama_settings() -> tuple[str, str]:
    base_url = os.getenv("OLLAMA_BASE_URL", "http://localhost:11434").strip().rstrip("/")
    model = os.getenv("OLLAMA_MODEL", "qwen3:4b").strip()
    if not base_url or not model:
        raise OllamaConfigurationError(
            "OLLAMA_BASE_URL и OLLAMA_MODEL должны быть заданы."
        )
    return base_url, model


def _upstream_error_message(payload: Any) -> str | None:
    if isinstance(payload, dict):
        message = payload.get("error")
        if isinstance(message, str):
            return message[:1000]
    return None


def _remove_thinking_block(content: str) -> str:
    while True:
        start = content.find("<think>")
        end = content.find("</think>")
        if end == -1 and start == -1:
            break
        if end == -1:
            raise OllamaServiceError(
                "Ollama вернул ответ с незавершённой внутренней разметкой.",
                error_type="InvalidReasoningMarkup",
            )
        if start == -1:
            content = content[end + len("</think>"):]
        elif end < start:
            raise OllamaServiceError(
                "Ollama вернул некорректную внутреннюю разметку.",
                error_type="InvalidReasoningMarkup",
            )
        else:
            content = content[:start] + content[end + len("</think>"):]
    return content.strip()


async def analyze_with_ollama(prompt: str) -> OllamaFindings:
    response_payload, content, upstream_status = await _request_ollama(
        [
            {"role": "system", "content": SYSTEM_INSTRUCTION},
            {"role": "user", "content": prompt},
        ],
        response_format=OllamaFindings.model_json_schema(),
        temperature=0,
        num_predict=256,
    )

    try:
        return OllamaFindings.model_validate_json(content)
    except ValidationError as exc:
        validation_summary = [
            f"{'.'.join(str(part) for part in error['loc']) or 'root'} "
            f"({error['type']})"
            for error in exc.errors(include_url=False)[:5]
        ]
        done_reason = response_payload.get("done_reason")
        generated_tokens = response_payload.get("eval_count")
        if isinstance(done_reason, str):
            validation_summary.append(f"done_reason={done_reason}")
        if isinstance(generated_tokens, int):
            validation_summary.append(f"generated_tokens={generated_tokens}")
        raise OllamaServiceError(
            "Ответ модели не соответствует ожидаемой JSON-схеме.",
            upstream_status=upstream_status,
            error_type=type(exc).__name__,
            upstream_message="; ".join(validation_summary),
        ) from exc


async def chat_with_ollama(
    context: str,
    messages: list[dict[str, str]],
) -> str:
    response_messages = [
        {"role": "system", "content": CHAT_SYSTEM_INSTRUCTION},
        {"role": "system", "content": f"КОНТЕКСТ ОПЕРАЦИЙ:\n{context}"},
        *messages,
    ]
    response_payload, content, upstream_status = await _request_ollama(
        response_messages,
        temperature=0.2,
        num_predict=2048,
    )
    if response_payload.get("done_reason") == "length":
        raise OllamaServiceError(
            "Ответ Ollama был обрезан лимитом генерации. Сократите вопрос и повторите.",
            error_type="ResponseTruncated",
        )
    content = _remove_thinking_block(content)
    if not content:
        raise OllamaServiceError(
            "Ollama не вернул ответ после удаления внутренней разметки.",
            upstream_status=upstream_status,
            error_type="EmptyResponse",
        )
    if len(content) > 4000:
        raise OllamaServiceError(
            "Ответ Ollama превышает допустимую длину.",
            upstream_status=upstream_status,
            error_type="ResponseTooLong",
        )
    return content


async def _request_ollama(
    messages: list[dict[str, str]],
    *,
    response_format: dict[str, Any] | None = None,
    temperature: float,
    num_predict: int,
) -> tuple[dict[str, Any], str, int]:
    base_url, model = _get_ollama_settings()
    request_payload: dict[str, Any] = {
        "model": model,
        "messages": messages,
        "stream": False,
        "think": False,
        "options": {"temperature": temperature, "num_predict": num_predict},
    }
    if response_format is not None:
        request_payload["format"] = response_format

    try:
        async with httpx.AsyncClient(
            timeout=httpx.Timeout(connect=5, read=300, write=30, pool=5)
        ) as client:
            response = await client.post(
                f"{base_url}/api/chat",
                json=request_payload,
            )
    except httpx.TimeoutException as exc:
        raise OllamaServiceError(
            "Ollama не ответил за отведённое время.",
            status_code=504,
            error_type=type(exc).__name__,
        ) from exc
    except httpx.ConnectError as exc:
        raise OllamaServiceError(
            "Не удалось подключиться к Ollama. Проверьте, что сервис запущен.",
            status_code=503,
            error_type=type(exc).__name__,
        ) from exc
    except httpx.HTTPError as exc:
        raise OllamaServiceError(
            "Ошибка HTTP при обращении к Ollama.",
            error_type=type(exc).__name__,
        ) from exc

    if response.is_error:
        try:
            error_payload = response.json()
        except ValueError:
            error_payload = None
        raise OllamaServiceError(
            f"Ollama вернул HTTP {response.status_code}.",
            upstream_status=response.status_code,
            error_type="OllamaHTTPError",
            upstream_message=_upstream_error_message(error_payload),
        )

    try:
        response_payload = response.json()
    except ValueError as exc:
        raise OllamaServiceError(
            "Ollama вернул некорректный JSON-ответ.",
            upstream_status=response.status_code,
            error_type=type(exc).__name__,
        ) from exc

    if not isinstance(response_payload, dict):
        raise OllamaServiceError(
            "Ответ Ollama имеет неожиданную структуру.",
            upstream_status=response.status_code,
            error_type="InvalidResponseShape",
        )
    message = response_payload.get("message")
    content = message.get("content") if isinstance(message, dict) else None
    if not isinstance(content, str) or not content.strip():
        raise OllamaServiceError(
            "Ollama вернул пустой или неполный ответ.",
            upstream_status=response.status_code,
            error_type="EmptyResponse",
        )
    return response_payload, content.strip(), response.status_code

import json
import unittest
from unittest.mock import patch

import httpx

from backend.ollama_client import (
    OllamaFindings,
    OllamaServiceError,
    analyze_with_ollama,
    chat_with_ollama,
)


class OllamaClientTests(unittest.IsolatedAsyncioTestCase):
    def create_mock_client(self, payload: dict, status_code: int = 200) -> httpx.AsyncClient:
        async def handler(request: httpx.Request) -> httpx.Response:
            self.request_url = str(request.url)
            self.request_payload = json.loads(request.content)
            return httpx.Response(status_code, json=payload)

        return httpx.AsyncClient(transport=httpx.MockTransport(handler))

    async def test_sends_schema_and_validates_structured_response(self) -> None:
        findings = OllamaFindings(
            explanation="Проверка структуры",
        )
        client = self.create_mock_client(
            {"message": {"content": findings.model_dump_json()}}
        )
        with (
            patch.dict(
                "os.environ",
                {
                    "OLLAMA_BASE_URL": "http://ollama:11434",
                    "OLLAMA_MODEL": "qwen3:4b",
                },
            ),
            patch("backend.ollama_client.httpx.AsyncClient", return_value=client),
        ):
            result = await analyze_with_ollama("Проанализируй тест.")

        self.assertEqual(result, findings)
        self.assertEqual(self.request_url, "http://ollama:11434/api/chat")
        self.assertEqual(self.request_payload["model"], "qwen3:4b")
        self.assertEqual(
            self.request_payload["format"],
            OllamaFindings.model_json_schema(),
        )
        self.assertFalse(self.request_payload["stream"])
        self.assertFalse(self.request_payload["think"])
        self.assertEqual(self.request_payload["options"]["num_predict"], 256)

    async def test_preserves_upstream_error_status(self) -> None:
        client = self.create_mock_client(
            {"error": "model not found"}, status_code=404
        )
        with (
            patch.dict(
                "os.environ",
                {
                    "OLLAMA_BASE_URL": "http://ollama:11434",
                    "OLLAMA_MODEL": "qwen3:4b",
                },
            ),
            patch("backend.ollama_client.httpx.AsyncClient", return_value=client),
        ):
            with self.assertRaises(OllamaServiceError) as raised:
                await analyze_with_ollama("Проанализируй тест.")

        self.assertEqual(raised.exception.upstream_status, 404)
        self.assertEqual(raised.exception.upstream_message, "model not found")

    async def test_rejects_nonconforming_model_json(self) -> None:
        client = self.create_mock_client(
            {
                "message": {
                    "content": json.dumps({"explanation": "Проверка", "unexpected": True})
                }
            }
        )
        with (
            patch.dict(
                "os.environ",
                {
                    "OLLAMA_BASE_URL": "http://ollama:11434",
                    "OLLAMA_MODEL": "qwen3:4b",
                },
            ),
            patch("backend.ollama_client.httpx.AsyncClient", return_value=client),
        ):
            with self.assertRaises(OllamaServiceError) as raised:
                await analyze_with_ollama("Проанализируй тест.")

        self.assertEqual(raised.exception.error_type, "ValidationError")
        self.assertIn("unexpected", raised.exception.upstream_message)

    async def test_chat_sends_context_and_returns_model_response(self) -> None:
        client = self.create_mock_client(
            {
                "message": {"content": "П-08 задерживается по сообщению курьера."},
                "done_reason": "stop",
            }
        )
        conversation = [{"role": "user", "content": "Что с П-08?"}]
        context = '{"operations":[{"operation_id":"П-08"}]}'
        with (
            patch.dict(
                "os.environ",
                {
                    "OLLAMA_BASE_URL": "http://ollama:11434",
                    "OLLAMA_MODEL": "qwen3:4b",
                },
            ),
            patch("backend.ollama_client.httpx.AsyncClient", return_value=client),
        ):
            result = await chat_with_ollama(context, conversation)

        self.assertEqual(result, "П-08 задерживается по сообщению курьера.")
        self.assertEqual(self.request_url, "http://ollama:11434/api/chat")
        self.assertEqual(self.request_payload["model"], "qwen3:4b")
        self.assertNotIn("format", self.request_payload)
        self.assertEqual(self.request_payload["messages"][1]["content"], f"КОНТЕКСТ ОПЕРАЦИЙ:\n{context}")
        self.assertEqual(self.request_payload["messages"][-1], conversation[0])
        self.assertEqual(self.request_payload["options"]["num_predict"], 2048)

    async def test_rejects_truncated_chat_response(self) -> None:
        client = self.create_mock_client(
            {
                "message": {"content": "Неполный ответ"},
                "done_reason": "length",
            }
        )
        with (
            patch.dict(
                "os.environ",
                {
                    "OLLAMA_BASE_URL": "http://ollama:11434",
                    "OLLAMA_MODEL": "qwen3:4b",
                },
            ),
            patch("backend.ollama_client.httpx.AsyncClient", return_value=client),
        ):
            with self.assertRaises(OllamaServiceError) as raised:
                await chat_with_ollama(
                    '{"operations":[]}',
                    [{"role": "user", "content": "Вопрос"}],
                )

        self.assertEqual(raised.exception.error_type, "ResponseTruncated")

    async def test_removes_qwen_thinking_block_from_chat_response(self) -> None:
        client = self.create_mock_client(
            {
                "message": {
                    "content": "<think>Внутренний черновик</think>\n\n"
                    "Курьер не приедет раньше 13:00."
                },
                "done_reason": "stop",
            }
        )
        with (
            patch.dict(
                "os.environ",
                {
                    "OLLAMA_BASE_URL": "http://ollama:11434",
                    "OLLAMA_MODEL": "qwen3:4b",
                },
            ),
            patch("backend.ollama_client.httpx.AsyncClient", return_value=client),
        ):
            result = await chat_with_ollama(
                '{"operations":[]}',
                [{"role": "user", "content": "Вопрос"}],
            )

        self.assertEqual(result, "Курьер не приедет раньше 13:00.")

    async def test_removes_qwen_reasoning_before_unmatched_closing_tag(self) -> None:
        client = self.create_mock_client(
            {
                "message": {
                    "content": "Внутренний черновик</think>\n\n"
                    "Курьер не приедет раньше 13:00."
                },
                "done_reason": "stop",
            }
        )
        with (
            patch.dict(
                "os.environ",
                {
                    "OLLAMA_BASE_URL": "http://ollama:11434",
                    "OLLAMA_MODEL": "qwen3:4b",
                },
            ),
            patch("backend.ollama_client.httpx.AsyncClient", return_value=client),
        ):
            result = await chat_with_ollama(
                '{"operations":[]}',
                [{"role": "user", "content": "Вопрос"}],
            )

        self.assertEqual(result, "Курьер не приедет раньше 13:00.")

    async def test_rejects_unclosed_qwen_thinking_block(self) -> None:
        client = self.create_mock_client(
            {"message": {"content": "<think>Незавершённая разметка"}}
        )
        with (
            patch.dict(
                "os.environ",
                {
                    "OLLAMA_BASE_URL": "http://ollama:11434",
                    "OLLAMA_MODEL": "qwen3:4b",
                },
            ),
            patch("backend.ollama_client.httpx.AsyncClient", return_value=client),
        ):
            with self.assertRaises(OllamaServiceError) as raised:
                await chat_with_ollama(
                    '{"operations":[]}',
                    [{"role": "user", "content": "Вопрос"}],
                )

        self.assertEqual(raised.exception.error_type, "InvalidReasoningMarkup")


if __name__ == "__main__":
    unittest.main()

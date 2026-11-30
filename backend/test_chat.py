import json
import unittest
from unittest.mock import AsyncMock, patch

from fastapi import HTTPException
from pydantic import ValidationError

from backend import main
from backend.ollama_client import OllamaServiceError
from backend.schemas import ChatRequest


class ChatSchemaTests(unittest.TestCase):
    def test_requires_last_turn_to_be_from_user(self) -> None:
        with self.assertRaises(ValidationError):
            ChatRequest(
                messages=[
                    {"role": "user", "content": "Вопрос"},
                    {"role": "assistant", "content": "Ответ"},
                ]
            )

    def test_rejects_more_than_six_turns(self) -> None:
        with self.assertRaises(ValidationError):
            ChatRequest(
                messages=[{"role": "user", "content": "Вопрос"} for _ in range(7)]
            )


class ChatEndpointTests(unittest.IsolatedAsyncioTestCase):
    async def test_passes_test_operations_and_dialogue_to_ollama(self) -> None:
        request = ChatRequest(messages=[{"role": "user", "content": "Что с П-08?"}])
        with (
            patch.object(main, "latest_analysis", None),
            patch.object(
                main,
                "chat_with_ollama",
                new=AsyncMock(return_value="Ожидаемое время — после 13:00."),
            ) as chat_mock,
        ):
            response = await main.chat(request)

        context = json.loads(chat_mock.await_args.args[0])
        operation_ids = [item["operation_id"] for item in context["operations"]]
        self.assertEqual(len(operation_ids), 4)
        self.assertIn("П-08", operation_ids)
        self.assertIsNone(context["latest_analysis"])
        self.assertEqual(
            chat_mock.await_args.args[1],
            [{"role": "user", "content": "Что с П-08?"}],
        )
        self.assertEqual(response.message, "Ожидаемое время — после 13:00.")

    async def test_preserves_ollama_status_and_message(self) -> None:
        request = ChatRequest(messages=[{"role": "user", "content": "Вопрос"}])
        service_error = OllamaServiceError(
            "Ollama временно недоступна.",
            status_code=503,
            upstream_status=503,
            error_type="OllamaHTTPError",
            upstream_message="server busy",
        )
        with patch.object(
            main,
            "chat_with_ollama",
            new=AsyncMock(side_effect=service_error),
        ):
            with self.assertRaises(HTTPException) as raised:
                await main.chat(request)

        self.assertEqual(raised.exception.status_code, 503)
        self.assertEqual(raised.exception.detail["upstream_status"], 503)
        self.assertEqual(raised.exception.detail["upstream_message"], "server busy")


if __name__ == "__main__":
    unittest.main()

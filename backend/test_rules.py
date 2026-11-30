import unittest
from datetime import datetime, timezone, timedelta

from backend.analyzer import load_test_operations
from backend.analyzer import _chat_message_facts
from backend.rules import evaluate_rules


class BusinessRuleTests(unittest.TestCase):
    def test_test_cases_have_expected_intervention_decisions(self) -> None:
        now = datetime(2026, 11, 18, 11, 0, tzinfo=timezone(timedelta(hours=3)))
        operations = {item.operation_id: item for item in load_test_operations()}

        onboarding = evaluate_rules(operations["C-17"], now)
        self.assertTrue(onboarding.intervention_required)
        self.assertIn("не подтверждает получение", onboarding.discrepancies[0])

        offboarding = evaluate_rules(operations["C-24"], now)
        self.assertTrue(offboarding.intervention_required)
        self.assertEqual(offboarding.priority, "critical")

        delayed_delivery = evaluate_rules(operations["П-08"], now)
        self.assertTrue(delayed_delivery.intervention_required)
        self.assertEqual(delayed_delivery.status, "overdue")
        self.assertTrue(
            any("не раньше 13:00" in fact for fact in delayed_delivery.unconfirmed_facts)
        )
        self.assertTrue(
            any("на 13:00 или позже" in action for action in delayed_delivery.recommended_actions)
        )

        completed_delivery = evaluate_rules(operations["П-09"], now)
        self.assertFalse(completed_delivery.intervention_required)
        self.assertEqual(completed_delivery.status, "completed")

    def test_naive_deadline_is_compared_without_timezone_error(self) -> None:
        operation = next(item for item in load_test_operations() if item.operation_id == "П-08")
        operation.crm.due_at = datetime(2026, 11, 18, 10, 0)
        now = datetime(2026, 11, 18, 11, 0, tzinfo=timezone.utc)

        self.assertTrue(evaluate_rules(operation, now).intervention_required)

    def test_chat_messages_are_visible_without_becoming_official_confirmations(self) -> None:
        operation = next(item for item in load_test_operations() if item.operation_id == "C-17")
        facts = _chat_message_facts(operation)

        self.assertIn("Вчера отправил фотографии документов руководителю в личку", facts[0])
        self.assertIn("не является официальным подтверждением", facts[0])

if __name__ == "__main__":
    unittest.main()

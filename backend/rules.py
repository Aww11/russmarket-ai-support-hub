import re
from dataclasses import dataclass, field
from datetime import datetime

from backend.schemas import OperationInput


@dataclass
class RuleFindings:
    status: str
    priority: str
    intervention_required: bool
    confirmed_facts: list[str] = field(default_factory=list)
    unconfirmed_facts: list[str] = field(default_factory=list)
    discrepancies: list[str] = field(default_factory=list)
    recommended_actions: list[str] = field(default_factory=list)


def _chat_contains(operation: OperationInput, pattern: str) -> bool:
    return any(re.search(pattern, message.text, re.IGNORECASE) for message in operation.messages)


def _is_due(due_at: datetime, now: datetime) -> bool:
    if due_at.tzinfo is None and now.tzinfo is not None:
        due_at = due_at.replace(tzinfo=now.tzinfo)
    elif due_at.tzinfo is not None and now.tzinfo is None:
        now = now.replace(tzinfo=due_at.tzinfo)
    return due_at <= now


def _reported_delivery_eta(operation: OperationInput) -> str | None:
    for message in operation.messages:
        match = re.search(
            r"раньше\s+(?:чем\s+)?(?P<hour>\d{1,2})[:.](?P<minute>\d{2})\s+не\s+приед",
            message.text,
            re.IGNORECASE,
        )
        if match is None:
            continue
        hour = int(match.group("hour"))
        minute = int(match.group("minute"))
        if hour < 24 and minute < 60:
            return f"{hour:02d}:{minute:02d}"
    return None


def evaluate_rules(operation: OperationInput, now: datetime) -> RuleFindings:
    crm = operation.crm
    findings = RuleFindings(
        status=crm.status,
        priority="low",
        intervention_required=False,
    )
    operation_type = operation.operation_type.lower()

    if "onboard" in operation_type or "оформ" in operation_type:
        if crm.documents_status != "complete_verified_registered":
            findings.status = "at_risk"
            findings.priority = "high"
            findings.intervention_required = True
            findings.unconfirmed_facts.append(
                "Получение, проверка и регистрация полного комплекта документов не подтверждены CRM."
            )
            findings.recommended_actions.append(
                "Проверить получение, комплектность и регистрацию документов в установленном канале."
            )
            if _chat_contains(operation, r"фотограф|фото|отправил"):
                findings.discrepancies.append(
                    "Сообщение об отправке фотографий руководителю не подтверждает получение и регистрацию полного комплекта."
                )
            if crm.first_working_day and crm.first_working_day <= now.date():
                findings.discrepancies.append(
                    "Дата первого рабочего дня наступила, а комплект документов не отмечен как проверенный и зарегистрированный."
                )
        else:
            findings.confirmed_facts.append("CRM отмечает полный комплект документов как проверенный и зарегистрированный.")

    elif "offboard" in operation_type or "увольн" in operation_type:
        if crm.manager_confirmation_received is not True:
            findings.status = "confirmation_required"
            findings.priority = "critical"
            findings.intervention_required = True
            findings.unconfirmed_facts.append(
                "Явное подтверждение ответственного руководителя отсутствует в CRM."
            )
            findings.recommended_actions.extend(
                [
                    "Получить явное подтверждение ответственного руководителя в установленном канале.",
                    "Зафиксировать подтверждение в CRM до завершения операции.",
                ]
            )
            if _chat_contains(operation, r"обсудили|в курсе"):
                findings.discrepancies.append(
                    "Сообщение сотрудника о разговоре с руководителем не является подтверждением от руководителя."
                )
            if crm.last_working_day and crm.last_working_day <= now.date():
                findings.discrepancies.append(
                    "Последний рабочий день наступил, но обязательное подтверждение руководителя не зафиксировано."
                )
        else:
            findings.confirmed_facts.append("CRM содержит подтверждение ответственного руководителя.")

    elif "delivery" in operation_type or "достав" in operation_type:
        accepted = (
            crm.delivery_status == "accepted"
            and crm.accepted_at is not None
        ) or (crm.status.lower() in {"принято", "accepted"} and crm.accepted_at is not None)
        if accepted:
            findings.status = "completed"
            findings.confirmed_facts.append(
                f"CRM подтверждает приёмку доставки: {crm.accepted_at.isoformat()}."
            )
            if _chat_contains(operation, r"получили|получено|приняли"):
                findings.confirmed_facts.append(
                    "Получатель сообщил в чате о получении; это сообщение согласуется с подтверждённой в CRM приёмкой."
                )
            findings.priority = "low"
            return findings

        due_at = crm.expected_delivery_at or crm.due_at
        if due_at and _is_due(due_at, now):
            findings.status = "overdue"
            findings.priority = "high"
            findings.intervention_required = True
            findings.discrepancies.append(
                f"Плановый срок доставки {due_at.isoformat()} прошёл, а в CRM нет подтверждения приёмки."
            )
            findings.unconfirmed_facts.append("Фактическое время прибытия и приёмки не подтверждено CRM.")
            reported_eta = _reported_delivery_eta(operation)
            if reported_eta:
                findings.unconfirmed_facts.append(
                    f"По сообщению курьера, прибытие ожидается не раньше {reported_eta}; "
                    "новое время в CRM не подтверждено."
                )
                findings.recommended_actions.append(
                    f"Уточнить и обновить ожидаемое время доставки в CRM на {reported_eta} "
                    "или позже после подтверждения курьером."
                )
            else:
                findings.recommended_actions.append(
                    "Обновить ожидаемое время доставки в CRM."
                )
            findings.recommended_actions.append(
                "Уведомить ответственную точку и оценить последствия задержки."
            )
            if _chat_contains(operation, r"задерж|раньше\s+(?:чем\s+)?\d{1,2}[:.]\d{2}"):
                findings.discrepancies.append(
                    "Сообщение курьера указывает на задержку относительно планового срока."
                )
        elif crm.delivery_status not in {"accepted", "delivered"}:
            findings.status = "in_progress"
            findings.confirmed_facts.append(
                f"CRM показывает статус доставки: {crm.delivery_status or crm.status}."
            )

    return findings

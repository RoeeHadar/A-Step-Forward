"""Quiz scoring helper: _score_answers has no database side effects."""

from __future__ import annotations

from schemas.learning_path import QuizAnswerItem, StoredQuizItem

ADAPT_WEAK_THRESHOLD = 0.4


def _score_answers(
    items: list[StoredQuizItem],
    answers: list[QuizAnswerItem],
) -> tuple[float, dict[str, float], list[str]]:
    """Return (overall_score, per_topic_score, weak_concepts)."""
    answer_map = {a.item_id: a.chosen.upper() for a in answers}
    topic_correct: dict[str, int] = {}
    topic_total: dict[str, int] = {}

    for item in items:
        topic_total[item.topic] = topic_total.get(item.topic, 0) + 1
        if answer_map.get(item.id, "").upper() == item.correct.upper():
            topic_correct[item.topic] = topic_correct.get(item.topic, 0) + 1

    per_topic: dict[str, float] = {}
    for topic, total in topic_total.items():
        correct = topic_correct.get(topic, 0)
        per_topic[topic] = round(correct / total, 4) if total > 0 else 0.0

    correct_total = sum(topic_correct.values())
    overall = round(correct_total / len(items), 4) if items else 0.0

    weak = [topic for topic, score in per_topic.items() if score < ADAPT_WEAK_THRESHOLD]
    return overall, per_topic, weak

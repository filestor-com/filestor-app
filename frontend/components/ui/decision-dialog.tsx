"use client";

import type { DecisionAnswer, PendingDecision } from "@/lib/use-decision-request";
import { ConfirmDialog } from "./confirm-dialog";
import { PromptDialog } from "./prompt-dialog";

/**
 * Renders the question a ViewModel is waiting on (`useDecisionRequest`) as a
 * ConfirmDialog or PromptDialog and reports the answer with the request's
 * id. Each request mounts its own dialog, so one answer can never reach the
 * next question and focus returns between them.
 */
export function DecisionDialog({
  decision,
  onAnswer,
}: {
  decision: PendingDecision | null;
  onAnswer: (id: number, answer: DecisionAnswer) => void;
}) {
  if (!decision) return null;
  const { id } = decision;
  if (decision.kind === "confirm") {
    return (
      <ConfirmDialog
        key={id}
        open
        title={decision.title}
        message={decision.message}
        confirmLabel={decision.confirmLabel}
        danger={decision.danger}
        onConfirm={() => onAnswer(id, true)}
        onCancel={() => onAnswer(id, false)}
      />
    );
  }
  return (
    <PromptDialog
      key={id}
      open
      title={decision.title}
      label={decision.label}
      message={decision.message}
      defaultValue={decision.initialValue}
      submitLabel={decision.submitLabel}
      requiredMessage={decision.requiredMessage}
      onSubmit={(value) => onAnswer(id, value)}
      onCancel={() => onAnswer(id, null)}
    />
  );
}

export interface EscalationSignal {
  kind:
    | "MISSING_MONEY"
    | "FAILED_PAYOUT"
    | "ACCOUNT_LOCKED"
    | "ACTIVE_DISPUTE"
    | "FRAUD_OR_UNAUTHORISED"
    | "SELF_HARM"
    | "REPEATED_FAILURE";
  label: string;
  urgency: "HIGH" | "NORMAL";
}

/**
 * Deterministic triggers for offering a human support ticket. They never
 * promise an outcome and never invent a deadline; the answer remains the
 * ordinary grounded policy reply, with an editable ticket preview attached.
 * How-to questions ("how do I...", "what is a dispute?") are intentionally
 * excluded by requiring a first-person report or a strong symptom phrase.
 */
export function detectEscalationTrigger(
  question: string,
): EscalationSignal | null {
  const text = question.trim();
  if (!text) return null;
  if (/^\s*(?:how|what|when|where|why|can i|do i|should i)\b/i.test(text)) {
    return null;
  }
  const firstPerson = /\b(?:my|i|i'm|i've|i’ve|me|our|we|we're)\b/i.test(text);

  if (/\b(?:kill myself|suicid(?:e|al)|self[- ]?harm|want to die)\b/i.test(text)) {
    return {
      kind: "SELF_HARM",
      label: "safety concern",
      urgency: "HIGH",
    };
  }
  if (
    firstPerson &&
    /\b(?:fraud|scam(?:med)?|stolen|unauthori[sz]ed|hacked|impersonat(?:ed|ion))\b/i.test(
      text,
    )
  ) {
    return {
      kind: "FRAUD_OR_UNAUTHORISED",
      label: "fraud or unauthorised access report",
      urgency: "HIGH",
    };
  }
  if (
    firstPerson &&
    /\b(?:account|profile)\b.*\b(?:suspended|locked|blocked|compromised)\b|\b(?:suspended|locked|blocked|compromised)\b.*\b(?:account|profile)\b/i.test(
      text,
    )
  ) {
    return { kind: "ACCOUNT_LOCKED", label: "suspended or locked account", urgency: "HIGH" };
  }
  if (
    firstPerson &&
    /\b(?:open|active|ongoing|raised|filed)\b.*\bdispute\b|\bdispute\b.*\b(?:open|active|ongoing|raised|filed)\b/i.test(
      text,
    )
  ) {
    return { kind: "ACTIVE_DISPUTE", label: "active dispute", urgency: "NORMAL" };
  }
  if (
    firstPerson &&
    /\b(?:payout|withdrawal|withdraw)\b.*\b(?:failed|rejected|stuck|pending|didn'?t go through|not (?:working|completed))\b|\b(?:failed|rejected|stuck)\b.*\b(?:payout|withdrawal)\b/i.test(
      text,
    )
  ) {
    return { kind: "FAILED_PAYOUT", label: "failed or stuck payout", urgency: "NORMAL" };
  }
  if (
    firstPerson &&
    /\b(?:money|payment|payout|withdrawal|refund|balance)\b.*\b(?:missing|not (?:arrived|received|credited)|didn'?t (?:arrive|get|receive)|never (?:arrived|received)|not showing)\b|\b(?:missing|didn'?t receive|not received|never received)\b.*\b(?:money|payment|payout|withdrawal|refund|balance)\b/i.test(
      text,
    )
  ) {
    return { kind: "MISSING_MONEY", label: "missing money or payment", urgency: "NORMAL" };
  }
  if (
    /\b(?:still not working|still broken|already tried|tried everything|several times|nothing works)\b/i.test(
      text,
    )
  ) {
    return { kind: "REPEATED_FAILURE", label: "repeated failed troubleshooting", urgency: "NORMAL" };
  }
  return null;
}

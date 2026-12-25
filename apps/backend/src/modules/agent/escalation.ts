export interface EscalationSignal {
  kind:
    | "MISSING_MONEY"
    | "FAILED_PAYOUT"
    | "ACCOUNT_LOCKED"
    | "ACCOUNT_TAKEOVER"
    | "ACTIVE_DISPUTE"
    | "FRAUD_OR_UNAUTHORISED"
    | "VERIFICATION_STUCK"
    | "THREATS_OR_HARASSMENT"
    | "LEGAL_THREAT"
    | "DATA_RIGHTS_REQUEST"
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
    /\b(?:someone|somebody|another person)\b[\s\S]{0,40}\b(?:has|have|knows|know|got)\b[\s\S]{0,20}\b(?:my\s+|the user'?s?\s+)?(?:code|password|verification code)\b/i.test(
      text,
    ) ||
    /\bmy\s+(?:code|password|verification code)\b[\s\S]{0,20}\b(?:was|is|has been)\b[\s\S]{0,20}\b(?:stolen|shared|leaked)\b/i.test(
      text,
    )
  ) {
    return {
      kind: "ACCOUNT_TAKEOVER",
      label: "suspected account takeover",
      urgency: "HIGH",
    };
  }
  if (
    firstPerson &&
    /\b(?:threat(?:en(?:ed|ing))?|harass(?:ed|ing|ment)?|abusive|blackmail(?:ed|ing)?)\b/i.test(
      text,
    )
  ) {
    return {
      kind: "THREATS_OR_HARASSMENT",
      label: "threats or harassment report",
      urgency: "HIGH",
    };
  }
  if (
    firstPerson &&
    /\b(?:lawyer|attorney|court|police|legal action|sue|suing|summons|subpoena|regulator|authority request)\b/i.test(
      text,
    )
  ) {
    return { kind: "LEGAL_THREAT", label: "legal threat or authority request", urgency: "HIGH" };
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
    (/\b(?:verification|kyc|identity)\b[\s\S]{0,30}\b(?:rejected|stuck|pending|failed|not approved|under review)\b/i.test(
      text,
    ) ||
      /\b(?:rejected|stuck|pending|failed|not approved)\b[\s\S]{0,25}\b(?:verification|kyc|identity)\b/i.test(
        text,
      ))
  ) {
    return {
      kind: "VERIFICATION_STUCK",
      label: "verification rejected or stuck",
      urgency: "NORMAL",
    };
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
    /\b(?:charged\s+(?:me\s+)?twice|double[- ]charged?|duplicate charge|charged me two times)\b/i.test(
      text,
    )
  ) {
    return {
      kind: "MISSING_MONEY",
      label: "duplicate or twice-charged payment",
      urgency: "HIGH",
    };
  }
  if (
    firstPerson &&
    /\b(?:payout|withdrawal|withdraw)\b.*\b(?:failed|rejected|stuck|pending|didn'?t go through|not (?:working|completed))\b|\b(?:failed|rejected|stuck)\b.*\b(?:payout|withdrawal)\b/i.test(
      text,
    )
  ) {
    return { kind: "FAILED_PAYOUT", label: "failed or stuck payout", urgency: "HIGH" };
  }
  if (
    firstPerson &&
    /\b(?:money|payment|payout|withdrawal|refund|balance)\b.*\b(?:missing|not (?:arrived|received|credited)|didn'?t (?:arrive|get|receive)|never (?:arrived|received)|not showing)\b|\b(?:missing|didn'?t receive|not received|never received)\b.*\b(?:money|payment|payout|withdrawal|refund|balance)\b/i.test(
      text,
    )
  ) {
    return { kind: "MISSING_MONEY", label: "missing money or payment", urgency: "HIGH" };
  }
  if (
    firstPerson &&
    (/\b(?:correct|correcting|restrict|restriction|delete|erase|export)\b[\s\S]{0,20}\b(?:data|information|account)\b/i.test(
      text,
    ) ||
      /\bprivacy\b[\s\S]{0,20}\b(?:complaint|complain|request)\b/i.test(text))
  ) {
    return {
      kind: "DATA_RIGHTS_REQUEST",
      label: "data correction, restriction or complaint",
      urgency: "NORMAL",
    };
  }
  if (
    /\b(?:still not working|still broken|already tried|tried everything|several times|nothing works|didn'?t help|did not help|not helpful|still unresolved|still the same)\b/i.test(
      text,
    )
  ) {
    return { kind: "REPEATED_FAILURE", label: "repeated failed troubleshooting", urgency: "NORMAL" };
  }
  return null;
}

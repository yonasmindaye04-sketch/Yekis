import { useEffect, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";

export type FiscalDocType = "CLIENT_INVOICE" | "FREELANCER_VOUCHER";
export type FiscalRail = "TELEBIRR" | "CBE_BIRR" | "M_PESA";
export type ReceiptLanguage = "en" | "am" | "om" | "ti";

export interface FiscalDocumentData {
  documentMode: "WALLET_STATEMENT" | "FEE_ESTIMATE";
  principalEtb: number;
  docType?: FiscalDocType;
  clientFeeRate?: number;
  freelancerFeeRate?: number;
  language?: ReceiptLanguage;
  movementId?: string;
  /** The receipt number the server derives for this movement (also emailed). */
  receiptNumber?: string;
  movementTitle?: string;
  movementDescription?: string;
  movementCategory?: string;
  movementDirection?: "IN" | "OUT";
  amountEtb?: number;
  feeEtb?: number;
  netAmountEtb?: number;
  currency?: string;
  rail?: FiscalRail;
  providerReference?: string;
  statusLabel?: string;
  issuedAtIso?: string;
}

export interface FiscalDocumentSheetProps {
  data: FiscalDocumentData;
  mode?: "embedded" | "modal";
  onClose?: () => void;
}

interface FeeEstimateDictionary {
  eyebrow: string;
  badge: string;
  clientTitle: string;
  freelancerTitle: string;
  notice: string;
  principal: string;
  clientFee: string;
  freelancerFee: string;
  clientTotal: string;
  payout: string;
  disclaimer: string;
}

const FEE_ESTIMATE_I18N: Record<ReceiptLanguage, FeeEstimateDictionary> = {
  en: {
    eyebrow: "Yekis · fee calculator",
    badge: "Estimate only",
    clientTitle: "Client funding estimate",
    freelancerTitle: "Freelancer payout estimate",
    notice: "Illustrative estimate based on the fees shown in the calculator.",
    principal: "Project amount",
    clientFee: "Client service fee",
    freelancerFee: "Platform + payment fee (7.5%)",
    clientTotal: "Estimated client funding",
    payout: "Estimated freelancer payout",
    disclaimer: "This is not an invoice, receipt, payout voucher, tax calculation, or payment confirmation. VAT and withholding are not included; actual fees are determined by the transaction configuration.",
  },
  am: {
    eyebrow: "ዬኪስ · የክፍያ ማስያ",
    badge: "ግምት ብቻ",
    clientTitle: "የደንበኛ የገንዘብ ግምት",
    freelancerTitle: "የባለሙያ ክፍያ ግምት",
    notice: "በማስያው ላይ በታዩት ክፍያዎች ላይ የተመሠረተ ግምታዊ ማሳያ።",
    principal: "የፕሮጀክት መጠን",
    clientFee: "የደንበኛ አገልግሎት ክፍያ",
    freelancerFee: "የመድረክና የክፍያ ክፍያ (7.5%)",
    clientTotal: "የደንበኛ ግምታዊ ድምር",
    payout: "የባለሙያ ግምታዊ ክፍያ",
    disclaimer: "ይህ የግብር ደረሰኝ፣ የክፍያ ማረጋገጫ ወይም የግብር ስሌት አይደለም። VAT እና የቅድሚያ ግብር አልተካተቱም፤ ትክክለኛ ክፍያዎች በግብይቱ ቅንብር ይወሰናሉ።",
  },
  om: {
    eyebrow: "Yekis · shallaggii kaffaltii",
    badge: "Tilmaama qofa",
    clientTitle: "Tilmaama maallaqa maamilaa",
    freelancerTitle: "Tilmaama kaffaltii ogeessaa",
    notice: "Tilmaama fakkeenyaa kaffaltii shallaggii irratti mul’atu irratti hundaa’e.",
    principal: "Gatii pirojektii",
    clientFee: "Kaffaltii tajaajila maamilaa",
    freelancerFee: "Kaffaltii waltajjii fi kaffaltii (7.5%)",
    clientTotal: "Tilmaama waliigala maamilaa",
    payout: "Tilmaama kaffaltii ogeessaa",
    disclaimer: "Kun invoisii, ragaa kaffaltii, shallaggii gibiraa yookaan mirkaneessa kaffaltii miti. VAT fi gibirri madda irratti hin dabalaman; kaffaltiin dhugaa qindaa’ina daldalaatiin murtaa’a.",
  },
  ti: {
    eyebrow: "Yekis · መሕለዊ ክፍሊት",
    badge: "ግምት ጥራይ",
    clientTitle: "ግምት ክፍሊት ዓሚል",
    freelancerTitle: "ግምት ክፍሊት ክኢላ",
    notice: "ኣብቲ መሕለዊ ዝተራእዩ ክፍሊታት ዝተመስረተ ናይ ምሳሌ ግምት።",
    principal: "መጠን ፕሮጀክት",
    clientFee: "ናይ ዓሚል ኣገልግሎት ክፍሊት",
    freelancerFee: "ናይ መድረኽን ክፍሊትን ክፍሊት (7.5%)",
    clientTotal: "ግምታዊ ድምር ክፍሊት ዓሚል",
    payout: "ግምታዊ ክፍሊት ክኢላ",
    disclaimer: "እዚ ኢንቮይስ፣ ደረሰኝ፣ ቫውቸር ወይ ምርግጋጽ ክፍሊት ኣይኮነን። VATን ዊዝሆልዲንግን ኣይተኻተቱን፤ ናይ ሓቂ ክፍሊታት ብቅንብር ግብይት ይውሰኑ።",
  },
};

const RAIL_LABELS: Record<FiscalRail, string> = {
  TELEBIRR: "Telebirr",
  CBE_BIRR: "CBE Birr",
  M_PESA: "M-Pesa",
};

const LANGUAGE_LOCALES: Record<ReceiptLanguage, string> = {
  en: "en-US",
  am: "am-ET",
  om: "om-ET",
  ti: "ti-ET",
};

function formatMoney(amount: number, currency = "ETB"): string {
  const safeAmount = Number.isFinite(amount) ? amount : 0;
  return `${currency} ${safeAmount.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatDate(iso: string | undefined, language: ReceiptLanguage): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat(LANGUAGE_LOCALES[language], {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

export function FiscalDocumentSheet({
  data,
  mode = "embedded",
  onClose,
}: FiscalDocumentSheetProps) {
  const statementDialogRef = useRef<HTMLDialogElement>(null);
  const language = data.language ?? "en";
  const [printRequested, setPrintRequested] = useState(false);

  const handleStatementPrint = () => {
    // Print a body-level copy so the page behind the dialog cannot paginate
    // into blank sheets after the statement. flushSync commits it in time.
    flushSync(() => setPrintRequested(true));
    try {
      window.print();
    } finally {
      setPrintRequested(false);
    }
  };

  useEffect(() => {
    const dialog = statementDialogRef.current;
    if (
      data.documentMode === "WALLET_STATEMENT" &&
      mode === "modal" &&
      dialog &&
      !dialog.open
    ) {
      dialog.showModal();
    }
    return () => {
      if (dialog?.open) dialog.close();
    };
  }, [data.documentMode, mode]);

  // Ctrl+P / browser print also gets the clean statement copy.
  useEffect(() => {
    if (mode !== "modal" || data.documentMode !== "WALLET_STATEMENT") return;
    const before = () => flushSync(() => setPrintRequested(true));
    const after = () => setPrintRequested(false);
    window.addEventListener("beforeprint", before);
    window.addEventListener("afterprint", after);
    return () => {
      window.removeEventListener("beforeprint", before);
      window.removeEventListener("afterprint", after);
    };
  }, [data.documentMode, mode]);

  if (data.documentMode === "FEE_ESTIMATE") {
    const estimate = FEE_ESTIMATE_I18N[language];
    const isClientEstimate = (data.docType ?? "CLIENT_INVOICE") === "CLIENT_INVOICE";
    const principal = Math.max(0, Number(data.principalEtb) || 0);
    const feeRate = isClientEstimate
      ? data.clientFeeRate ?? 0
      : data.freelancerFeeRate ?? 0.075;
    const fee = Math.round(principal * feeRate * 100) / 100;
    const total = isClientEstimate
      ? principal + fee
      : Math.max(0, principal - fee);
    const rows: [string, number][] = isClientEstimate
      ? [
          [estimate.principal, principal],
          [estimate.clientFee, fee],
        ]
      : [
          [estimate.principal, principal],
          [estimate.freelancerFee, -fee],
        ];

    return (
      <article className="yk-fee-estimate" lang={language} aria-labelledby="yk-fee-estimate-title">
        <header className="yk-fee-estimate__header">
          <div>
            <p className="yk-fee-estimate__eyebrow">{estimate.eyebrow}</p>
            <h2 id="yk-fee-estimate-title">
              {isClientEstimate ? estimate.clientTitle : estimate.freelancerTitle}
            </h2>
          </div>
          <span className="yk-fee-estimate__badge">{estimate.badge}</span>
        </header>
        <p className="yk-fee-estimate__notice">{estimate.notice}</p>
        <dl className="yk-fee-estimate__rows">
          {rows.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value < 0 ? `−${formatMoney(Math.abs(value))}` : formatMoney(value)}</dd>
            </div>
          ))}
        </dl>
        <div className="yk-fee-estimate__total">
          <span>{isClientEstimate ? estimate.clientTotal : estimate.payout}</span>
          <strong>{formatMoney(total)}</strong>
        </div>
        <p className="yk-fee-estimate__disclaimer">{estimate.disclaimer}</p>
      </article>
    );
  }

  const statement = (
    <article className="yk-wallet-statement__card">
      <header className="yk-wallet-statement__header">
        <div>
          <p className="yk-wallet-statement__eyebrow">Yekis · Wallet activity</p>
          <h2 id="yk-wallet-statement-title">Receipt</h2>
          <p id="yk-wallet-statement-description">
            Yekis&apos;s own record of this movement in your wallet. It is not a tax invoice and not a
            receipt issued by a payment provider — keep it alongside the SMS or bank confirmation
            from the rail that actually moved the money.
          </p>
        </div>
        <span className="yk-wallet-statement__status">
          {data.statusLabel || "Status unavailable"}
        </span>
      </header>

      <dl className="yk-wallet-statement__grid">
        <div>
          <dt>Receipt number</dt>
          {/* The same number the receipt email quotes, so a member can match
              the screen, the PDF and the letter to one movement. */}
          <dd className="yk-wallet-statement__mono">{data.receiptNumber || "—"}</dd>
        </div>
        <div>
          <dt>Transaction</dt>
          <dd>{data.movementTitle || "Wallet movement"}</dd>
        </div>
        <div>
          <dt>Type</dt>
          <dd>{data.movementCategory || "—"}</dd>
        </div>
        <div>
          <dt>Direction</dt>
          <dd>{data.movementDirection === "IN" ? "Money in" : data.movementDirection === "OUT" ? "Money out" : "—"}</dd>
        </div>
        <div>
          <dt>Date</dt>
          <dd>{formatDate(data.issuedAtIso, language)}</dd>
        </div>
        <div>
          <dt>Movement ID</dt>
          <dd className="yk-wallet-statement__mono">{data.movementId || "—"}</dd>
        </div>
        <div>
          <dt>Reference</dt>
          <dd className="yk-wallet-statement__mono">{data.providerReference || "Not provided"}</dd>
        </div>
        <div>
          <dt>Payment method</dt>
          <dd>{data.rail ? RAIL_LABELS[data.rail] : "Not recorded"}</dd>
        </div>
        {data.movementDescription && (
          <div className="yk-wallet-statement__wide">
            <dt>Description</dt>
            <dd>{data.movementDescription}</dd>
          </div>
        )}
      </dl>

      <div className="yk-wallet-statement__amounts" aria-label="Transaction amounts">
        <div><span>Amount</span><strong>{formatMoney(data.amountEtb ?? 0, data.currency)}</strong></div>
        <div><span>Fee</span><strong>{formatMoney(data.feeEtb ?? 0, data.currency)}</strong></div>
        <div className="yk-wallet-statement__net"><span>Net movement</span><strong>{formatMoney(data.netAmountEtb ?? 0, data.currency)}</strong></div>
      </div>

      <footer className="yk-wallet-statement__footer">
        <span>Currency: {data.currency || "ETB"}</span>
        <div className="no-print">
          <button type="button" className="btn-secondary" onClick={handleStatementPrint}>Print / Save PDF</button>
          <button type="button" className="btn-secondary" onClick={() => statementDialogRef.current?.close()}>Close</button>
        </div>
      </footer>
    </article>
  );

  if (mode === "modal") {
    return (
      <>
        <dialog
          ref={statementDialogRef}
          className="yk-wallet-statement"
          aria-labelledby="yk-wallet-statement-title"
          aria-describedby="yk-wallet-statement-description"
          onClose={onClose}
          {...({ closedby: "any" } as Record<string, string>)}
        >
          {statement}
        </dialog>
        {printRequested
          ? createPortal(
              <div className="yk-print-root">{statement}</div>,
              document.body,
            )
          : null}
      </>
    );
  }

  return <div className="yk-wallet-statement__embedded">{statement}</div>;
}

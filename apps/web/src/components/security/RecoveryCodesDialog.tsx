import { DateTime } from "luxon";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useT } from "../../i18n";
import { Icon } from "../icons";
import { Button, Checkbox, Dialog, useCopy } from "../ui";

/** "01" to "10": printed indexes help people cross off the codes they used. */
const index = (i: number) => String(i + 1).padStart(2, "0");

/**
 * Recovery codes are shown once, right after they are created. The codes sit
 * on a vault card with copy, download and print; the dialog closes once the
 * person used one of them or ticked the confirmation in the footer.
 */
export function RecoveryCodesDialog({
  codes,
  email,
  first,
  onClose,
}: {
  codes: string[];
  email: string;
  /** Created with the first second factor, rather than regenerated. */
  first: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const [copied, copy] = useCopy();
  const [ack, setAck] = useState(false);
  const [used, setUsed] = useState(false);
  const [downloaded, setDownloaded] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const generated = DateTime.now().toFormat("d LLL yyyy");
  const canClose = ack || used;

  async function copyAll() {
    if (await copy(codes.join("\n"))) setUsed(true);
  }

  function download() {
    const body = [
      t("security.codes.fileTitle", { email }),
      t("security.codes.generated", { date: generated }),
      t("security.codes.note"),
      "",
      ...codes.map((c, i) => `${index(i)}  ${c}`),
      "",
    ].join("\n");
    const url = URL.createObjectURL(new Blob([body], { type: "text/plain;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "marscal-recovery-codes.txt";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setUsed(true);
    setDownloaded(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setDownloaded(false), 1500);
  }

  function print() {
    setUsed(true);
    window.print();
  }

  const list = (
    <ol className="rc-codes" aria-label={t("security.codes.title")}>
      {codes.map((c, i) => (
        <li key={c}>
          <span className="rc-index" aria-hidden="true">
            {index(i)}
          </span>
          <span className="rc-code">{c}</span>
        </li>
      ))}
    </ol>
  );

  return (
    <>
      <Dialog
        title={first ? t("security.codes.firstTitle") : t("security.codes.newTitle")}
        description={t("security.codes.dialogDescription")}
        onClose={onClose}
        busy={!canClose}
        footerStart={<Checkbox checked={ack} onChange={setAck} label={t("security.codes.ack")} />}
        footer={
          <Button
            variant="primary"
            onClick={onClose}
            disabled={!canClose}
            title={canClose ? undefined : t("security.codes.ackReason")}
          >
            {t("security.codes.saved")}
          </Button>
        }
      >
        <div className="stack">
          <div className="rc-vault">
            <div className="rc-vault-head">
              <span className="truncate">{email}</span>
              <span aria-hidden="true">·</span>
              <span className="nowrap">{t("security.codes.generated", { date: generated })}</span>
            </div>
            {list}
          </div>
          <div className="rc-actions">
            <Button size="sm" icon={copied ? "check" : "copy"} onClick={() => void copyAll()}>
              <span aria-live="polite">
                {copied ? t("action.copied") : t("security.codes.copy")}
              </span>
            </Button>
            <Button size="sm" icon={downloaded ? "check" : "download"} onClick={download}>
              {downloaded ? t("security.codes.downloaded") : t("security.codes.download")}
            </Button>
            <Button size="sm" icon="printer" onClick={print}>
              {t("security.codes.print")}
            </Button>
          </div>
          <p className="rc-note">
            <Icon name="lock" size={14} />
            <span>{t("security.codes.note")}</span>
          </p>
          {!first && (
            <p className="rc-note">
              <Icon name="info" size={14} />
              <span>{t("security.codes.oldStopped")}</span>
            </p>
          )}
        </div>
      </Dialog>
      {createPortal(
        <div className="rc-print" aria-hidden="true">
          <h1>{t("security.codes.printTitle")}</h1>
          <p>{email}</p>
          <p>{t("security.codes.generated", { date: generated })}</p>
          {list}
          <p>{t("security.codes.note")}</p>
        </div>,
        document.body,
      )}
    </>
  );
}

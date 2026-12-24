import type { BillingInterval } from "@marscal/contracts";
import { DateTime } from "luxon";
import { useEffect, useState } from "react";
import { Link, Navigate } from "react-router";
import { api } from "../../api";
import { Icon } from "../../components/icons";
import {
  Alert,
  Badge,
  Button,
  buttonClass,
  Card,
  ErrorNote,
  Field,
  Input,
  KeyValue,
  Segmented,
  Skeleton,
  StatusDot,
  useAction,
  useConfirm,
  useLoad,
  useToast,
} from "../../components/ui";
import { plural, useT } from "../../i18n";
import { useMe } from "../../session";
import { CompanyBillingCard } from "./Company";
import "../../components/organisation.css";

/** Organisation › Billing (cloud only): the plan, the billing preference and invoice details. */
export function PlanPage() {
  const me = useMe();
  return me.isAdmin && me.deployment === "cloud" ? (
    <Billing />
  ) : (
    <Navigate to="/app/settings" replace />
  );
}

function Billing() {
  const t = useT();
  const me = useMe();
  const { data, error, setData, reload } = useLoad(() => api.cloud());
  const [interval, setInterval] = useState<BillingInterval>("year");
  const [seats, setSeats] = useState("");
  const [offerCompanySetup, setOfferCompanySetup] = useState(false);
  const action = useAction();
  const confirm = useConfirm();
  const toast = useToast();
  useEffect(() => {
    if (data) {
      setInterval(data.billingInterval);
      setSeats((current) =>
        String(
          data.payments?.quantity ??
            Math.max(Number(current) || 0, data.memberCount + data.pendingInvitations),
        ),
      );
    }
  }, [data]);

  const awaitingPayment =
    data?.payments?.status === "pending" ||
    (data?.payments?.status === "checkout" &&
      new URLSearchParams(location.search).get("checkout") === "return");
  // A hosted return only starts polling. The API reports the verified state.
  useEffect(() => {
    if (!awaitingPayment) return;
    let attempts = 0;
    let stopped = false;
    const poll = async () => {
      try {
        const latest = await api.cloud();
        if (stopped) return;
        setData(latest);
        if (++attempts < 10) timer = window.setTimeout(poll, 3000);
      } catch {
        // The visible refresh action can retry after a transient failure.
      }
    };
    let timer = window.setTimeout(poll, 3000);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [awaitingPayment, setData]);

  if (error && !data)
    return (
      <div className="org-billing">
        <ErrorNote title={t("billing.loadError")} error={error} onRetry={() => void reload()} />
      </div>
    );
  if (!data) return <BillingSkeleton />;

  const plan = data;
  const payments = plan.payments;
  const locked = payments?.quantity != null;
  const minimum = plan.memberCount + plan.pendingInvitations;
  const quantity = payments ? (payments.quantity ?? Number(seats)) : plan.memberCount;
  const validQuantity =
    !!payments &&
    Number.isSafeInteger(quantity) &&
    quantity >= minimum &&
    quantity <= payments.maxQuantity;
  const order = { revision: plan.revision, billingInterval: plan.billingInterval, quantity };
  const unit = interval === "year" ? plan.annualUnitCents : plan.monthlyUnitCents;
  const money = (cents: number) =>
    new Intl.NumberFormat("en", {
      style: "currency",
      currency: plan.currency,
      maximumFractionDigits: cents % 100 === 0 ? 0 : 2,
    }).format(cents / 100);
  const date = (iso: string) =>
    DateTime.fromISO(iso, { zone: me.timezone }).toFormat("d LLLL yyyy");

  async function changeInterval() {
    const saved = await action.run(async () => {
      if (
        !(await confirm({
          title: t("billing.reviewTitle"),
          message: t(payments ? "billing.reviewSeats" : "plan.review", {
            count: quantity,
            total: money(quantity * unit),
            interval: t(`plan.${interval}`),
          }),
          confirmLabel: t("action.save"),
          danger: false,
        }))
      )
        return null;
      return api.updateCloudBilling({ billingInterval: interval });
    });
    if (saved) {
      setData(saved);
      toast(t("billing.saved"), "success");
    }
  }

  async function openStripe(portal: boolean) {
    const link = await action.run(() => (portal ? api.billingPortal() : api.checkout(order)));
    if (link) window.location.assign(link.url);
    else await reload();
  }

  async function discard() {
    if (
      !(await confirm({
        title: t("billing.discard"),
        message: t("billing.discardNote"),
        confirmLabel: t("billing.discard"),
        danger: false,
      }))
    )
      return;
    await action.run(() => api.discardCheckout(order));
    await reload();
  }

  async function trial() {
    if (
      !(await confirm({
        title: t("plan.startTrial"),
        message: t("plan.trialReview"),
        confirmLabel: t("plan.startTrial"),
        danger: false,
      }))
    )
      return;
    const saved = await action.run(() => api.startTeamTrial());
    if (saved) {
      setData(saved);
      setOfferCompanySetup(true);
    }
  }

  return (
    <div className="org-billing">
      <ErrorNote error={action.error} />
      {payments?.test && <Alert tone="neutral">{t("billing.testOnly")}</Alert>}
      {offerCompanySetup && (
        <Alert
          tone="success"
          action={
            <span className="row-nowrap">
              <Link className={buttonClass({ size: "sm" })} to="/app/company">
                {t("organisation.profile")}
              </Link>
              <Button size="sm" variant="ghost" onClick={() => setOfferCompanySetup(false)}>
                {t("overview.setup.later")}
              </Button>
            </span>
          }
        >
          {t("billing.companySetup")}
        </Alert>
      )}
      {plan.status === "expired" && <Alert tone="warning">{t("plan.expired")}</Alert>}

      <section className="card org-plan" aria-label={t("billing.summary")}>
        <div className="org-plan-main">
          <span className="overline">{t("billing.currentPlan")}</span>
          <div className="org-plan-title">
            <h2>{t(`plan.status.${plan.status}`)}</h2>
            {plan.teamFeatures && <StatusDot tone="success">{t("billing.active")}</StatusDot>}
          </div>
          <p className="muted">
            {t(plan.teamFeatures ? "billing.teamIncludes" : "plan.freePersonal")}
          </p>
          <KeyValue
            items={[
              {
                label: t("billing.membersLabel"),
                value: (
                  <span className="org-plan-fact">
                    <span className="figure" title={plural(t, "billing.member", plan.memberCount)}>
                      {plan.memberCount}
                    </span>
                    {plan.memberLimit !== null && (
                      <span className="muted small">
                        {t("billing.memberLimit", { count: plan.memberLimit })}
                      </span>
                    )}
                    <Link to="/app/members">{t("billing.manageMembers")}</Link>
                  </span>
                ),
              },
              ...(plan.trialEndsAt && plan.status === "trial"
                ? [
                    {
                      label: t("billing.trialEndsLabel"),
                      value: <span className="figure">{date(plan.trialEndsAt)}</span>,
                    },
                  ]
                : []),
              {
                label: t("billing.preferenceLabel"),
                value: t(plan.billingInterval === "year" ? "billing.yearly" : "billing.monthly"),
              },
            ]}
          />
        </div>

        <div className="org-plan-price">
          {!locked && (
            <Segmented
              value={interval}
              onChange={setInterval}
              label={t("plan.interval")}
              options={[
                { value: "month", label: t("billing.monthly") },
                { value: "year", label: t("billing.yearly") },
              ]}
            />
          )}
          {payments && !locked && (
            <Field label={t("billing.seats")} hint={t("billing.seatHint", { count: minimum })}>
              <Input
                type="number"
                step={1}
                min={minimum}
                max={payments.maxQuantity}
                value={seats}
                onChange={(e) => setSeats(e.target.value)}
                invalid={!validQuantity}
              />
            </Field>
          )}
          <div className="org-price">
            <span className="org-price-label">{t("billing.teamPriceLabel")}</span>
            <span className="org-price-row">
              <span className="org-price-value">
                {money(interval === "year" ? unit / 12 : unit)}
              </span>
              <span className="org-price-unit">{t("billing.perMemberMonth")}</span>
            </span>
          </div>
          {(payments ? validQuantity : plan.memberCount > 0) && (
            <p className="small muted">
              {t(interval === "year" ? "billing.yearTotal" : "billing.monthTotal", {
                count: quantity,
                unit: money(unit),
                total: money(quantity * unit),
              })}
            </p>
          )}
          {plan.status === "personal" && <p className="small muted">{t("billing.teamPrice")}</p>}
          {payments && !locked && interval === plan.billingInterval && (
            <Button
              variant="primary"
              loading={action.busy}
              disabled={!validQuantity}
              onClick={() => void openStripe(false)}
            >
              {t(payments.test ? "billing.checkout" : "billing.subscribe")}
            </Button>
          )}
          {payments?.status === "checkout" && !awaitingPayment && (
            <div className="org-plan-actions">
              <Button
                variant="primary"
                loading={action.busy}
                onClick={() => void openStripe(false)}
              >
                {t("billing.resume")}
              </Button>
              <Button disabled={action.busy} onClick={() => void discard()}>
                {t("billing.discard")}
              </Button>
            </div>
          )}
          {(interval !== plan.billingInterval || plan.canStartTrial) && (
            <div className="org-plan-actions">
              {interval !== plan.billingInterval && (
                <Button
                  disabled={!!payments && !validQuantity}
                  loading={action.busy}
                  onClick={() => void changeInterval()}
                >
                  {t("billing.saveInterval")}
                </Button>
              )}
              {plan.canStartTrial && (
                <Button variant="primary" disabled={action.busy} onClick={() => void trial()}>
                  {t("plan.startTrial")}
                </Button>
              )}
            </div>
          )}
        </div>
      </section>

      {!payments && <Alert tone="neutral">{t("billing.paymentsPending")}</Alert>}
      {payments && awaitingPayment && (
        <Alert
          tone="neutral"
          action={
            <Button size="sm" onClick={() => void reload()}>
              {t("billing.refresh")}
            </Button>
          }
        >
          {t("billing.verifying")}
        </Alert>
      )}
      {payments?.status === "past_due" && <Alert tone="warning">{t("billing.pastDue")}</Alert>}
      {payments?.status === "canceled" && <Alert tone="neutral">{t("billing.canceled")}</Alert>}
      {payments?.status === "active" && !plan.teamFeatures && (
        <Alert tone="warning">{t("billing.verifying")}</Alert>
      )}

      <div className="grid-2 org-billing-grid">
        <CompanyBillingCard stripe={!!payments} />
        {payments ? (
          <Card
            title={t("plan.paymentsTitle")}
            description={t("billing.portalDetails")}
            actions={payments.test ? <Badge>{t("billing.sandbox")}</Badge> : undefined}
            className="org-payments-card"
          >
            {payments.paidUntil && (
              <p>
                {t(payments.cancelAtEnd ? "billing.ends" : "billing.paidUntil", {
                  date: date(payments.paidUntil),
                })}
              </p>
            )}
            {payments.portalAvailable ? (
              <Button loading={action.busy} onClick={() => void openStripe(true)}>
                {t("billing.manage")}
              </Button>
            ) : (
              <p className="small muted">{t("billing.noInvoices")}</p>
            )}
          </Card>
        ) : (
          <Card
            title={t("plan.paymentsTitle")}
            description={t("billing.paymentDescription")}
            actions={<Badge>{t("billing.comingSoon")}</Badge>}
            className="org-payments-card"
          >
            <div className="org-payments">
              <span className="icon-tile">
                <Icon name="lock" size={16} />
              </span>
              <p className="small muted">{t("plan.invoicesLater")}</p>
            </div>
          </Card>
        )}
      </div>
    </div>
  );
}

function BillingSkeleton() {
  return (
    <div className="org-billing" aria-busy="true">
      <div className="card org-plan">
        <div className="org-plan-main">
          <Skeleton height={12} width={96} />
          <Skeleton height={30} width="45%" />
          <Skeleton height={16} width="70%" />
          <Skeleton height={16} width="55%" />
        </div>
        <div className="org-plan-price">
          <Skeleton height={32} width={180} radius={8} />
          <Skeleton height={40} width={160} />
        </div>
      </div>
      <div className="grid-2 org-billing-grid">
        <Skeleton height={160} radius={12} />
        <Skeleton height={160} radius={12} />
      </div>
    </div>
  );
}

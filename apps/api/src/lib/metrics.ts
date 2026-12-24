import client from "prom-client";

/** Prometheus metrics, scraped from /metrics. One registry per app instance (tests build several). */
export class Metrics {
  readonly registry = new client.Registry();
  readonly httpDuration = new client.Histogram({
    name: "marscal_http_request_duration_seconds",
    help: "HTTP request duration",
    labelNames: ["method", "route", "status"],
    buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
    registers: [this.registry],
  });
  readonly bookingEvents = new client.Counter({
    name: "marscal_booking_events_total",
    help: "Booking events by type",
    labelNames: ["type"],
    registers: [this.registry],
  });
  readonly jobs = new client.Counter({
    name: "marscal_jobs_total",
    help: "Background jobs by kind and outcome",
    labelNames: ["kind", "outcome"],
    registers: [this.registry],
  });

  constructor(collectDefaults: boolean) {
    if (collectDefaults)
      client.collectDefaultMetrics({ register: this.registry, prefix: "marscal_" });
  }
}

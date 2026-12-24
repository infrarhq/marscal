// Types for Infrar's Feedback widget (infrar-feedback.js, vendored as is: never edit it by
// hand). Only what Marscal uses is declared; the full option list is in the widget's docs.

export type FeedbackLabelValue =
  | string
  | readonly string[]
  | ((...args: never[]) => string);

export type FeedbackLabels = Record<string, FeedbackLabelValue>;

export interface FeedbackConfig {
  /** Server mode: the application's relay route. */
  endpoint?: string;
  headers?: Record<string, string> | (() => Record<string, string> | Promise<Record<string, string>>);
  appVersion?: string;
  commit?: string;
  kinds?: "bug" | "improvement" | "both";
  trigger?: "floating" | "inline" | "none";
  theme?: "light" | "dark" | "auto";
  screenshots?: boolean;
  diagnostics?: boolean;
  session?: boolean;
  stylesheet?: string;
  nonce?: string;
  labels?: Partial<FeedbackLabels>;
  page?: () => string;
}

export interface FeedbackHandle {
  element: HTMLElement;
  open(kind?: "bug" | "improvement"): void;
  close(): void;
  update(config: FeedbackConfig): void;
  destroy(): void;
}

export const WIDGET_LABELS: FeedbackLabels;
export const REPORT_SESSION_HEADER: string;
export function mount(target: Element | string, config?: FeedbackConfig): FeedbackHandle;
export function reportSessionHeaders(): Record<string, string>;

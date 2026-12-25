import type {
  AddAttendee,
  AdminUser,
  AdminUserUpdate,
  ApiKey,
  ApiKeyCreated,
  ApiKeyInput,
  AuditEntry,
  AuthConfig,
  AuthenticationOverview,
  AuthorizationDecision,
  AuthorizationQuery,
  AuthorizationRequest,
  AuthorizationResult,
  BillingLink,
  Booking,
  BookingCreated,
  BookingRequest,
  BookingScope,
  CaldavConnectInput,
  CalendarReading,
  CalendarsOverview,
  CalendarsUse,
  CalendarUse,
  ChangeMeetingLink,
  CheckoutRequest,
  CloudBilling,
  CloudOverview,
  CompanyProfile,
  CompanyProfileUpdate,
  ConnectedApp,
  ConnectedApps,
  ConnectedAppUpdate,
  EmailLoginResult,
  EmailLoginStart,
  EmailLoginVerify,
  EmailRecoveryOverview,
  EventType,
  EventTypeInput,
  FactorAdded,
  GroupMapping,
  GroupMappingInput,
  Insights,
  InstanceSettings,
  InstanceSettingsUpdate,
  Invitation,
  InvitationsOverview,
  InviteMember,
  LoginResult,
  LogoutResult,
  Me,
  MfaCode,
  OrganisationProfile,
  OrganisationProfileUpdate,
  OutOfOffice,
  OutOfOfficeInput,
  Passkey,
  PasskeyCreated,
  PasskeyRename,
  PublicAddAttendee,
  PublicBooking,
  PublicEventType,
  PublicProfile,
  PublicRemoveAttendee,
  PublicRoutingForm,
  RecoveryCodes,
  Responses,
  RoutingForm,
  RoutingFormInput,
  RoutingResponse,
  RoutingResult,
  Schedule,
  ScheduleInput,
  ScimOverview,
  SlotsResponse,
  SsoDraftInput,
  SsoRedirect,
  Team,
  TeamInput,
  TeamMember,
  TeamRole,
  TotpSetup,
  UpdateMe,
  UserSummary,
  Webhook,
  WebhookCreated,
  WebhookDelivery,
  WebhookInput,
  Workflow,
  WorkflowInput,
} from "@marscal/contracts";
import type {
  AuthenticationResponseJSON,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
  RegistrationResponseJSON,
} from "@simplewebauthn/browser";

/** Fired when the API refuses a call until the user adds a second factor. */
export const TWO_FACTOR_REQUIRED_EVENT = "marscal:two-factor-required";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    credentials: "same-origin",
    headers:
      body === undefined
        ? {}
        : { "content-type": body instanceof Blob ? body.type : "application/json" },
    body: body === undefined || body instanceof Blob ? body : JSON.stringify(body),
  });
  if (res.status === 204 || res.status === 202) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (res.status === 403 && data.error === "two_factor_required")
    window.dispatchEvent(new Event(TWO_FACTOR_REQUIRED_EVENT));
  if (!res.ok)
    throw new ApiError(res.status, data.error ?? "error", data.message ?? res.statusText);
  return data as T;
}

const get = <T>(p: string) => request<T>("GET", p);
const post = <T>(p: string, b: unknown = {}) => request<T>("POST", p, b);
const put = <T>(p: string, b: unknown) => request<T>("PUT", p, b);
const patch = <T>(p: string, b: unknown) => request<T>("PATCH", p, b);
const delResult = <T>(p: string) => request<T>("DELETE", p);
const del = (p: string) => request<void>("DELETE", p);
const qs = (params: Record<string, string | number | undefined | null>) => {
  const clean = Object.entries(params).filter(
    (e): e is [string, string | number] => e[1] !== undefined && e[1] !== null && e[1] !== "",
  );
  return new URLSearchParams(clean.map(([k, v]) => [k, String(v)])).toString();
};
const enc = encodeURIComponent;

export const api = {
  organisation: () => get<OrganisationProfile>("/api/organisation"),
  updateOrganisation: (b: OrganisationProfileUpdate) =>
    put<OrganisationProfile>("/api/organisation", b),
  setLogo: (picture: Blob) => put<OrganisationProfile>("/api/organisation/logo", picture),
  removeLogo: () => delResult<OrganisationProfile>("/api/organisation/logo"),
  company: () => get<CompanyProfile>("/api/company"),
  updateCompany: (b: CompanyProfileUpdate) => put<CompanyProfile>("/api/company", b),
  cloud: () => get<CloudOverview>("/api/cloud"),
  checkout: (body: CheckoutRequest) => post<BillingLink>("/api/cloud/checkout", body),
  discardCheckout: (body: CheckoutRequest) => post<void>("/api/cloud/checkout/discard", body),
  billingPortal: () => post<BillingLink>("/api/cloud/portal"),
  startTeamTrial: () => post<CloudOverview>("/api/cloud/trial"),
  updateCloudBilling: (b: CloudBilling) => put<CloudOverview>("/api/cloud/billing", b),
  // Auth and profile
  authConfig: (scope: { organisation?: string; path?: string } = {}) =>
    get<AuthConfig>(`/api/auth/config?${qs(scope)}`),
  logout: () => post<LogoutResult>("/api/auth/logout"),
  loginUrl: (returnTo: string, organisation?: string) =>
    `/api/auth/login?${qs({ returnTo, organisation })}`,
  emailLoginStart: (b: EmailLoginStart) => post<{ sent: true }>("/api/auth/email/start", b),
  emailLoginVerify: (b: EmailLoginVerify) => post<EmailLoginResult>("/api/auth/email/verify", b),
  mfaCode: (b: MfaCode) => post<LoginResult>("/api/auth/mfa/code", b),
  mfaPasskeyOptions: () =>
    post<PublicKeyCredentialRequestOptionsJSON>("/api/auth/mfa/passkey/options"),
  mfaPasskeyVerify: (response: AuthenticationResponseJSON) =>
    post<LoginResult>("/api/auth/mfa/passkey/verify", { response }),
  me: () => get<Me>("/api/me"),
  invitations: () => get<InvitationsOverview>("/api/invitations"),
  inviteMember: (b: InviteMember) => post<Invitation>("/api/invitations", b),
  revokeInvitation: (id: string) => del(`/api/invitations/${id}`),
  updateMe: (b: UpdateMe) => patch<Me>("/api/me", b),
  setPhoto: (picture: Blob) => put<Me>("/api/me/photo", picture),
  removePhoto: () => delResult<Me>("/api/me/photo"),
  users: (q = "") => get<UserSummary[]>(`/api/users?${qs({ q })}`),

  // Security: passkeys, authenticator app, recovery codes (email accounts)
  passkeys: () => get<Passkey[]>("/api/me/passkeys"),
  passkeyOptions: () => post<PublicKeyCredentialCreationOptionsJSON>("/api/me/passkeys/options"),
  createPasskey: (name: string, response: RegistrationResponseJSON) =>
    post<PasskeyCreated>("/api/me/passkeys", { name, response }),
  renamePasskey: (id: string, b: PasskeyRename) => patch<Passkey>(`/api/me/passkeys/${id}`, b),
  deletePasskey: (id: string) => del(`/api/me/passkeys/${id}`),
  totpSetup: () => post<TotpSetup>("/api/me/totp/setup"),
  totpConfirm: (b: MfaCode) => post<FactorAdded>("/api/me/totp/confirm", b),
  deleteTotp: () => del("/api/me/totp"),
  regenerateRecoveryCodes: () => post<RecoveryCodes>("/api/me/recovery-codes"),
  dismissSecuritySuggestion: () => post<void>("/api/me/security/dismiss-suggestion"),

  // API keys
  apiKeys: () => get<ApiKey[]>("/api/api-keys"),
  createApiKey: (b: ApiKeyInput) => post<ApiKeyCreated>("/api/api-keys", b),
  deleteApiKey: (id: string) => del(`/api/api-keys/${id}`),

  // Connected apps
  authorization: (request: AuthorizationQuery) =>
    get<AuthorizationRequest>(`/api/oauth/authorization?${qs(request)}`),
  decideAuthorization: (b: AuthorizationDecision) =>
    post<AuthorizationResult>("/api/oauth/authorization", b),
  connectedApps: () => get<ConnectedApps>("/api/connected-apps"),
  updateConnectedApp: (id: string, b: ConnectedAppUpdate) =>
    patch<ConnectedApp>(`/api/connected-apps/${id}`, b),
  disconnectApp: (id: string) => del(`/api/connected-apps/${id}`),

  // Teams
  teams: () => get<Team[]>("/api/teams"),
  team: (id: string) => get<Team>(`/api/teams/${id}`),
  createTeam: (b: TeamInput) => post<Team>("/api/teams", b),
  updateTeam: (id: string, b: Partial<TeamInput>) => patch<Team>(`/api/teams/${id}`, b),
  deleteTeam: (id: string) => del(`/api/teams/${id}`),
  members: (id: string) => get<TeamMember[]>(`/api/teams/${id}/members`),
  setMember: (id: string, userId: string, role: TeamRole) =>
    put<void>(`/api/teams/${id}/members/${userId}`, { role }),
  removeMember: (id: string, userId: string) => del(`/api/teams/${id}/members/${userId}`),

  // Administration
  groupMappings: () => get<GroupMapping[]>("/api/admin/group-mappings"),
  createGroupMapping: (b: GroupMappingInput) => post<GroupMapping>("/api/admin/group-mappings", b),
  deleteGroupMapping: (id: string) => del(`/api/admin/group-mappings/${id}`),
  authentication: () => get<AuthenticationOverview>("/api/admin/authentication"),
  saveSsoDraft: (b: SsoDraftInput) =>
    post<AuthenticationOverview>("/api/admin/authentication/draft", b),
  testSsoDraft: (draftId: string) =>
    post<SsoRedirect>("/api/admin/authentication/test", { draftId }),
  activateSso: (draftId: string) =>
    post<AuthenticationOverview>("/api/admin/authentication/activate", { draftId }),
  scim: () => get<ScimOverview>("/api/admin/scim"),
  createScimToken: () => post<ScimOverview>("/api/admin/scim"),
  revokeScimToken: () => delResult<ScimOverview>("/api/admin/scim"),
  disableSso: () => delResult<AuthenticationOverview>("/api/admin/authentication"),
  linkSso: () => post<SsoRedirect>("/api/auth/sso/link"),
  emailRecovery: () => get<EmailRecoveryOverview>("/api/auth/recovery"),
  recoveryStart: () => post<{ sent: true }>("/api/auth/recovery/start"),
  recoveryVerify: (code: string) => post<{ sent: true }>("/api/auth/recovery/verify", { code }),
  adminUsers: (q = "") => get<AdminUser[]>(`/api/admin/users?${qs({ q })}`),
  removeAdminUser: (id: string) => del(`/api/admin/users/${id}`),
  updateAdminUser: (id: string, b: AdminUserUpdate) =>
    patch<AdminUser>(`/api/admin/users/${id}`, b),
  audit: (before?: string) => get<AuditEntry[]>(`/api/admin/audit?${qs({ before, limit: 100 })}`),
  settings: () => get<InstanceSettings>("/api/admin/settings"),
  updateSettings: (b: InstanceSettingsUpdate) => put<InstanceSettings>("/api/admin/settings", b),

  // Availability
  schedules: () => get<Schedule[]>("/api/schedules"),
  createSchedule: (b: ScheduleInput) => post<Schedule>("/api/schedules", b),
  updateSchedule: (id: string, b: ScheduleInput) => put<Schedule>(`/api/schedules/${id}`, b),
  deleteSchedule: (id: string) => del(`/api/schedules/${id}`),
  outOfOffice: () => get<OutOfOffice[]>("/api/out-of-office"),
  createOutOfOffice: (b: OutOfOfficeInput) => post<OutOfOffice>("/api/out-of-office", b),
  updateOutOfOffice: (id: string, b: OutOfOfficeInput) =>
    put<OutOfOffice>(`/api/out-of-office/${id}`, b),
  deleteOutOfOffice: (id: string) => del(`/api/out-of-office/${id}`),

  // Event types
  eventTypes: () => get<EventType[]>("/api/event-types"),
  eventType: (id: string) => get<EventType>(`/api/event-types/${id}`),
  createEventType: (b: EventTypeInput) => post<EventType>("/api/event-types", b),
  updateEventType: (id: string, b: EventTypeInput) => put<EventType>(`/api/event-types/${id}`, b),
  duplicateEventType: (id: string) => post<EventType>(`/api/event-types/${id}/duplicate`),
  reorderEventTypes: (ids: string[]) => put<void>("/api/event-types/order", { ids }),
  deleteEventType: (id: string) => del(`/api/event-types/${id}`),

  // Bookings (host side)
  bookings: (scope: BookingScope, opts: { teamId?: string; q?: string } = {}) =>
    get<Booking[]>(`/api/bookings?${qs({ scope, ...opts })}`),
  booking: (uid: string) => get<Booking>(`/api/bookings/${uid}`),
  bookingIcsUrl: (uid: string) => `/api/bookings/${uid}/ics`,
  bookingAction: (
    uid: string,
    action: "confirm" | "reject" | "cancel" | "request-reschedule",
    reason?: string,
  ) => post<void>(`/api/bookings/${uid}/${action}`, reason ? { reason } : {}),
  changeMeetingLink: (uid: string, input: ChangeMeetingLink) =>
    post<void>(`/api/bookings/${enc(uid)}/meeting-link`, input),
  addBookingAttendee: (uid: string, b: AddAttendee) =>
    post<void>(`/api/bookings/${enc(uid)}/attendees`, b),
  removeBookingAttendee: (uid: string, attendeeId: string, series = false) =>
    del(`/api/bookings/${enc(uid)}/attendees/${enc(attendeeId)}${series ? "?series=true" : ""}`),

  // Calendars
  calendars: () => get<CalendarsOverview>("/api/calendars"),
  connectCaldav: (b: CaldavConnectInput) => post<CalendarsOverview>("/api/calendars/caldav", b),
  oauthConnectUrl: (provider: "google" | "microsoft", reconnect?: string) =>
    `/api/calendars/${provider}/connect${reconnect ? `?reconnect=${reconnect}` : ""}`,
  refreshCalendarConnection: (id: string) =>
    post<CalendarsOverview>(`/api/calendars/connections/${id}/refresh`),
  deleteCalendarConnection: (id: string) => del(`/api/calendars/connections/${id}`),
  updateCalendar: (id: string, checkConflicts: boolean) =>
    patch<CalendarsOverview>(`/api/calendars/${id}`, { checkConflicts }),
  setCalendarsUse: (calendarIds: string[], use: CalendarUse) =>
    patch<CalendarsOverview>("/api/calendars", { calendarIds, use } satisfies CalendarsUse),
  readCalendars: (calendarIds: string[]) =>
    post<CalendarReading[]>("/api/calendars/readings", { calendarIds }),
  setDestinationCalendar: (calendarId: string | null) =>
    put<CalendarsOverview>("/api/calendars/destination", { calendarId }),

  // Webhooks
  webhooks: () => get<Webhook[]>("/api/webhooks"),
  createWebhook: (b: WebhookInput) => post<WebhookCreated>("/api/webhooks", b),
  updateWebhook: (id: string, b: WebhookInput) => put<Webhook>(`/api/webhooks/${id}`, b),
  deleteWebhook: (id: string) => del(`/api/webhooks/${id}`),
  pingWebhook: (id: string) => post<void>(`/api/webhooks/${id}/ping`),
  webhookDeliveries: (id: string) => get<WebhookDelivery[]>(`/api/webhooks/${id}/deliveries`),

  // Workflows
  workflows: () => get<Workflow[]>("/api/workflows"),
  createWorkflow: (b: WorkflowInput) => post<Workflow>("/api/workflows", b),
  updateWorkflow: (id: string, b: WorkflowInput) => put<Workflow>(`/api/workflows/${id}`, b),
  deleteWorkflow: (id: string) => del(`/api/workflows/${id}`),

  // Routing forms
  routingForms: () => get<RoutingForm[]>("/api/routing-forms"),
  routingForm: (id: string) => get<RoutingForm>(`/api/routing-forms/${id}`),
  createRoutingForm: (b: RoutingFormInput) => post<RoutingForm>("/api/routing-forms", b),
  updateRoutingForm: (id: string, b: RoutingFormInput) =>
    put<RoutingForm>(`/api/routing-forms/${id}`, b),
  deleteRoutingForm: (id: string) => del(`/api/routing-forms/${id}`),
  routingResponses: (id: string) => get<RoutingResponse[]>(`/api/routing-forms/${id}/responses`),

  // Insights
  insights: (from: string, to: string, teamId?: string) =>
    get<Insights>(`/api/insights?${qs({ from, to, teamId })}`),

  // Public booking flow
  publicUser: (username: string) => get<PublicProfile>(`/api/public/users/${enc(username)}`),
  publicTeam: (slug: string, organisation?: string) =>
    get<PublicProfile>(`/api/public/teams/${enc(slug)}?${qs({ organisation })}`),
  publicEvent: (
    owner: { kind: "user" | "team"; slug: string },
    eventSlug: string,
    organisation?: string,
  ) =>
    get<PublicEventType>(
      `/api/public/${owner.kind === "user" ? "users" : "teams"}/${enc(owner.slug)}/${enc(eventSlug)}?${qs({ organisation })}`,
    ),
  slots: (eventTypeId: string, start: string, end: string, durationMinutes?: number) =>
    get<SlotsResponse>(`/api/public/slots?${qs({ eventTypeId, start, end, durationMinutes })}`),
  book: (b: BookingRequest) => post<BookingCreated>("/api/public/bookings", b),
  publicBooking: (uid: string, token: string) =>
    get<PublicBooking>(`/api/public/bookings/${enc(uid)}?${qs({ token })}`),
  publicBookingIcsUrl: (uid: string, token: string) =>
    `/api/public/bookings/${enc(uid)}/ics?${qs({ token })}`,
  cancelPublicBooking: (
    uid: string,
    token: string,
    opts: { reason?: string; series?: boolean } = {},
  ) =>
    post<void>(`/api/public/bookings/${enc(uid)}/cancel`, {
      token,
      ...(opts.reason ? { reason: opts.reason } : {}),
      ...(opts.series ? { series: true } : {}),
    }),
  addPublicAttendee: (uid: string, b: PublicAddAttendee) =>
    post<void>(`/api/public/bookings/${enc(uid)}/attendees`, b),
  removePublicAttendee: (uid: string, b: PublicRemoveAttendee) =>
    request<void>("DELETE", `/api/public/bookings/${enc(uid)}/attendees`, b),
  publicForm: (slug: string, organisation?: string) =>
    get<PublicRoutingForm>(`/api/public/forms/${enc(slug)}?${qs({ organisation })}`),
  submitForm: (slug: string, responses: Responses, organisation?: string) =>
    post<RoutingResult>(`/api/public/forms/${enc(slug)}?${qs({ organisation })}`, { responses }),
};

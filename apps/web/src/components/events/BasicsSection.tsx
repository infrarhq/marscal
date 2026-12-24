import { slugify } from "@marscal/contracts";
import { type ReactNode, useId, useState } from "react";
import { useT } from "../../i18n";
import { formatDuration } from "../../lib/time";
import { Icon, type IconName } from "../icons";
import { Field, Input, Segmented, Switch } from "../ui";
import {
  DURATION_PRESETS,
  EVENT_COLORS,
  type EventForm,
  EXTRA_DURATIONS,
  eventColorKey,
  eventColorVars,
  type LocationKind,
  MAX_DURATION_OPTIONS,
} from "./eventForm";

export interface SectionProps {
  form: EventForm;
  set: (patch: Partial<EventForm>) => void;
  invalid: Set<string>;
}

/** A titled group of settings inside an editor section. */
export function SettingsGroup({
  title,
  description,
  aside,
  children,
}: {
  title?: ReactNode;
  description?: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="ev-block">
      {(title || aside) && (
        <div className="ev-block-head">
          <div>
            {title && <h3>{title}</h3>}
            {description && <p className="muted small">{description}</p>}
          </div>
          {aside}
        </div>
      )}
      <div className="ev-block-body">{children}</div>
    </section>
  );
}

export const LOCATION_OPTIONS: { kind: LocationKind; icon: IconName }[] = [
  { kind: "microsoft_teams", icon: "video" },
  { kind: "google_meet", icon: "video" },
  { kind: "video", icon: "video" },
  { kind: "link", icon: "link" },
  { kind: "in_person", icon: "pin" },
  { kind: "phone", icon: "phone" },
];

export function BasicsSection({
  form,
  set,
  invalid,
  prefix,
  isCreate,
}: SectionProps & { prefix: string; isCreate: boolean }) {
  const t = useT();
  const [descFocus, setDescFocus] = useState(false);
  const canReset =
    form.slugTouched && form.title.trim() !== "" && form.slug !== slugify(form.title);
  return (
    <div className="ev-blocks">
      <SettingsGroup>
        {isCreate && <p className="ev-defaults-note small">{t("events.create.defaultsNote")}</p>}
        <Field
          label={t("events.field.title")}
          error={invalid.has("title") ? t("events.error.title") : undefined}
        >
          <Input
            className="ev-title-input"
            value={form.title}
            maxLength={200}
            placeholder={t("events.field.titlePlaceholder")}
            autoFocus={isCreate}
            onChange={(e) => {
              const title = e.target.value;
              set(form.slugTouched ? { title } : { title, slug: slugify(title) });
            }}
          />
        </Field>
        <Field
          label={t("events.field.slug")}
          labelEnd={
            canReset ? (
              <button
                type="button"
                className="link-btn small"
                onClick={() => set({ slug: slugify(form.title), slugTouched: false })}
              >
                {t("events.field.slugReset")}
              </button>
            ) : undefined
          }
          error={invalid.has("slug") ? t("events.error.slug") : undefined}
          hint={t("events.field.slugHint")}
        >
          <Input
            className="ev-slug-input"
            prefix={
              <bdi className="ev-slug-prefix" title={`${window.location.host}${prefix}`}>
                {`${window.location.host}${prefix}`}
              </bdi>
            }
            value={form.slug}
            maxLength={63}
            spellCheck={false}
            autoCapitalize="off"
            onChange={(e) =>
              set({
                slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-"),
                slugTouched: true,
              })
            }
            onBlur={() => set({ slug: slugify(form.slug) })}
          />
        </Field>
        <Field
          label={t("events.field.description")}
          optional
          labelEnd={
            descFocus || form.description.length > 0 ? (
              <span className="figure-s muted">
                {t("events.field.count", { count: form.description.length, max: 5000 })}
              </span>
            ) : undefined
          }
        >
          <textarea
            value={form.description}
            maxLength={5000}
            rows={3}
            placeholder={t("events.field.descriptionPlaceholder")}
            onFocus={() => setDescFocus(true)}
            onBlur={() => setDescFocus(false)}
            onChange={(e) => set({ description: e.target.value })}
          />
        </Field>
        <ColorPicker value={form.color} onChange={(color) => set({ color })} />
      </SettingsGroup>

      <SettingsGroup title={t("events.duration.title")} description={t("events.duration.hint")}>
        <DurationPicker form={form} set={set} invalid={invalid} />
      </SettingsGroup>

      <SettingsGroup title={t("events.location.title")} description={t("events.location.hint")}>
        <LocationPicker form={form} set={set} invalid={invalid} />
      </SettingsGroup>
    </div>
  );
}

function ColorPicker({
  value,
  onChange,
}: {
  value: string | null;
  onChange: (c: string | null) => void;
}) {
  const t = useT();
  const labelId = useId();
  const current = eventColorKey(value);
  const options: { key: string; hex: string | null }[] = [
    { key: "none", hex: null },
    ...EVENT_COLORS.map((c) => ({ key: c.key, hex: c.hex })),
  ];
  return (
    <div className="ev-color-row">
      <span className="field-label" id={labelId}>
        {t("events.field.color")}
      </span>
      <div className="ev-swatches" role="radiogroup" aria-labelledby={labelId}>
        {options.map((c) => (
          // biome-ignore lint/a11y/useSemanticElements: colour swatches drawn as buttons
          <button
            key={c.key}
            type="button"
            role="radio"
            aria-checked={current === c.key}
            className={`ev-swatch${c.hex ? "" : " none"}`}
            style={eventColorVars(c.hex)}
            aria-label={t(`events.color.${c.key}`)}
            title={t(`events.color.${c.key}`)}
            onClick={() => onChange(c.hex)}
          >
            {current === c.key && <Icon name="check" size={14} strokeWidth={2.5} />}
          </button>
        ))}
      </div>
      <span className="hint">{t("events.color.hint")}</span>
    </div>
  );
}

function DurationPicker({ form, set, invalid }: SectionProps) {
  const t = useT();
  const isPreset = DURATION_PRESETS.includes(form.durationMinutes);
  const [custom, setCustom] = useState(!isPreset);
  const [customText, setCustomText] = useState(isPreset ? "" : String(form.durationMinutes));
  const extrasChosen = form.durationOptions.filter((d) => d !== form.durationMinutes);
  const [extraOn, setExtraOn] = useState(extrasChosen.length > 0);
  const extras = [...new Set([...EXTRA_DURATIONS, ...form.durationOptions])]
    .filter((d) => d !== form.durationMinutes)
    .sort((a, b) => a - b);
  const full = extrasChosen.length >= MAX_DURATION_OPTIONS;
  const extraId = useId();

  const choose = (v: string) => {
    if (v === "custom") {
      setCustom(true);
      setCustomText(String(form.durationMinutes));
      return;
    }
    const d = Number(v);
    setCustom(false);
    set({ durationMinutes: d, durationOptions: form.durationOptions.filter((x) => x !== d) });
  };

  return (
    <div className="stack">
      <div className="ev-duration-row">
        <Segmented
          className="ev-duration-seg"
          value={custom ? "custom" : String(form.durationMinutes)}
          onChange={choose}
          label={t("events.duration.main")}
          options={[
            ...DURATION_PRESETS.map((d) => ({ value: String(d), label: formatDuration(t, d) })),
            { value: "custom", label: t("events.duration.custom") },
          ]}
        />
        {custom && (
          <Input
            className="ev-custom-duration"
            type="number"
            min={5}
            max={720}
            step={5}
            inputMode="numeric"
            value={customText}
            aria-label={t("events.duration.customLabel")}
            invalid={invalid.has("duration")}
            suffix={t("events.unit.min")}
            onChange={(e) => {
              setCustomText(e.target.value);
              const n = Number(e.target.value);
              if (Number.isInteger(n) && n > 0)
                set({
                  durationMinutes: n,
                  durationOptions: form.durationOptions.filter((x) => x !== n),
                });
            }}
          />
        )}
      </div>
      {invalid.has("duration") && (
        <span className="field-error" role="alert">
          <Icon name="alertCircle" size={14} />
          <span>{t("events.error.duration")}</span>
        </span>
      )}
      <div className="ev-extra">
        <label className="ev-switch-label" htmlFor={extraId}>
          <Switch
            id={extraId}
            checked={extraOn}
            onChange={(on) => {
              setExtraOn(on);
              if (!on) set({ durationOptions: [] });
            }}
          />
          <span>{t("events.duration.extra")}</span>
        </label>
        {extraOn && (
          <>
            <fieldset className="ev-pills" aria-label={t("events.duration.extra")}>
              {extras.map((d) => {
                const on = form.durationOptions.includes(d);
                return (
                  <button
                    key={d}
                    type="button"
                    className="ev-pill"
                    aria-pressed={on}
                    disabled={!on && full}
                    title={!on && full ? t("events.duration.limit") : undefined}
                    onClick={() =>
                      set({
                        durationOptions: on
                          ? form.durationOptions.filter((x) => x !== d)
                          : [...form.durationOptions, d].sort((a, b) => a - b),
                      })
                    }
                  >
                    {on && <Icon name="check" size={12} />}
                    {formatDuration(t, d)}
                  </button>
                );
              })}
            </fieldset>
            <span className="hint">
              {t("events.duration.extraCount", {
                count: extrasChosen.length,
                max: MAX_DURATION_OPTIONS,
              })}
            </span>
          </>
        )}
      </div>
    </div>
  );
}

function LocationPicker({ form, set, invalid }: SectionProps) {
  const t = useT();
  return (
    <div className="stack">
      <div className="ev-options" role="radiogroup" aria-label={t("events.location.title")}>
        {LOCATION_OPTIONS.map((l) => {
          const on = form.locationKind === l.kind;
          return (
            // biome-ignore lint/a11y/useSemanticElements: option cards drawn as buttons
            <button
              key={l.kind}
              type="button"
              role="radio"
              aria-checked={on}
              className="ev-option"
              onClick={() => set({ locationKind: l.kind })}
            >
              <span className="ev-option-top">
                <span className="icon-tile">
                  <Icon name={l.icon} size={16} />
                </span>
                <span className="ev-radio" aria-hidden="true" />
              </span>
              <span className="label">{t(`events.location.${l.kind}`)}</span>
              <span className="desc">{t(`events.location.${l.kind}Hint`)}</span>
            </button>
          );
        })}
      </div>
      {form.locationKind === "link" && (
        <Field
          label={t("events.location.url")}
          hint={t("events.location.urlHint")}
          error={invalid.has("locationUrl") ? t("events.error.url") : undefined}
        >
          <Input
            type="url"
            icon="link"
            value={form.locationUrl}
            placeholder="https://"
            onChange={(e) => set({ locationUrl: e.target.value })}
          />
        </Field>
      )}
      {form.locationKind === "in_person" && (
        <Field
          label={t("events.location.address")}
          error={invalid.has("locationAddress") ? t("events.error.address") : undefined}
        >
          <Input
            icon="pin"
            value={form.locationAddress}
            placeholder={t("events.location.addressPlaceholder")}
            onChange={(e) => set({ locationAddress: e.target.value })}
          />
        </Field>
      )}
    </div>
  );
}

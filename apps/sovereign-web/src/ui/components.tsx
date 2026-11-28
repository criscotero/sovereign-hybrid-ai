import type { ComponentProps, ReactNode } from "react";
import { Icon, type IconName } from "./icons";

// Shared primitives. Visual rules live in tokens.css / styles.css; these only pick class names.
export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

export type Tone = "neutral" | "info" | "good" | "warn" | "bad";
type Variant = "primary" | "secondary" | "ghost" | "danger";

export function Button({ variant = "secondary", size, icon, loading = false, className, children, disabled, ...rest }:
  ComponentProps<"button"> & { variant?: Variant; size?: "sm"; icon?: IconName; loading?: boolean }) {
  return (
    <button type="button" className={cx("btn", `btn-${variant}`, size === "sm" && "btn-sm", className)}
      disabled={disabled ?? loading} aria-busy={loading || undefined} {...rest}>
      {loading ? <span className="spinner" aria-hidden /> : icon && <Icon name={icon} />}
      {children}
    </button>
  );
}

export function Badge({ tone = "neutral", icon, dot, children, className }: { tone?: Tone; icon?: IconName; dot?: boolean; children: ReactNode; className?: string }) {
  return (
    <span className={cx("badge", `tone-${tone}`, className)}>
      {dot && <span className="badge-dot" aria-hidden />}
      {icon && <Icon name={icon} size={13} />}
      {children}
    </span>
  );
}

export function Card({ className, ...rest }: ComponentProps<"div">) {
  return <div className={cx("card", className)} {...rest} />;
}

export function CardHeader({ icon, title, description, actions, as: H = "h2" }: { icon?: IconName; title: ReactNode; description?: ReactNode; actions?: ReactNode; as?: "h2" | "h3" }) {
  return (
    <div className="card-header">
      <div className="card-header-text">
        <H className="card-title">{icon && <Icon name={icon} className="icon icon-muted" />}{title}</H>
        {description && <p className="card-description">{description}</p>}
      </div>
      {actions && <div className="card-actions">{actions}</div>}
    </div>
  );
}

export function PageHeader({ eyebrow, title, description, actions }: { eyebrow?: string; title: ReactNode; description?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="page-header">
      <div className="page-header-text">
        {eyebrow && <p className="eyebrow">{eyebrow}</p>}
        <h1 className="page-title">{title}</h1>
        {description && <p className="page-description">{description}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </div>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  );
}

export function SearchInput(props: ComponentProps<"input">) {
  return (
    <div className="search">
      <Icon name="search" className="icon search-icon" />
      <input type="search" className="input" {...props} />
    </div>
  );
}

export function Callout({ tone = "info", icon, title, children, role }: { tone?: Tone; icon?: IconName; title?: ReactNode; children?: ReactNode; role?: "alert" | "status" }) {
  const fallback: Record<Tone, IconName> = { neutral: "info", info: "info", good: "check", warn: "alert", bad: "alert" };
  return (
    <div className={cx("callout", `tone-${tone}`)} role={role}>
      <Icon name={icon ?? fallback[tone]} className="icon callout-icon" />
      <div className="callout-body">
        {title && <p className="callout-title">{title}</p>}
        {children}
      </div>
    </div>
  );
}

export function EmptyState({ icon, title, children }: { icon: IconName; title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <span className="empty-icon"><Icon name={icon} size={18} /></span>
      <p className="empty-title">{title}</p>
      {children && <p className="empty-text">{children}</p>}
    </div>
  );
}

export function Step({ n, title, description, children }: { n: number; title: string; description?: string; children: ReactNode }) {
  return (
    <Card className="step">
      <div className="card-header">
        <span className="step-n" aria-hidden>{n}</span>
        <div className="card-header-text">
          <h2 className="card-title"><span className="sr-only">Step {n}: </span>{title}</h2>
          {description && <p className="card-description">{description}</p>}
        </div>
      </div>
      <div className="card-body">{children}</div>
    </Card>
  );
}

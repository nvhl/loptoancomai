"use client";

import React, {
  Children,
  Fragment,
  forwardRef,
  isValidElement,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type ReactElement,
  type ReactNode,
  type SelectHTMLAttributes,
} from "react";
import { ChevronDown } from "lucide-react";

export interface SelectOptionEntry {
  value: string;
  label: string;
  disabled: boolean;
}

export function extractNodeText(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === "boolean") {
    return "";
  }
  if (typeof node === "string" || typeof node === "number") {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map((item) => extractNodeText(item)).join("");
  }
  if (isValidElement<{ children?: ReactNode }>(node)) {
    return extractNodeText(node.props.children);
  }
  return "";
}

function normalizeOptionLabel(raw: string): string {
  return raw.replace(/\s+/g, " ").trim();
}

export function extractSelectOptions(children: ReactNode): SelectOptionEntry[] {
  const entries: SelectOptionEntry[] = [];

  const visit = (nodes: ReactNode, parentDisabled: boolean): void => {
    for (const child of Children.toArray(nodes)) {
      if (!isValidElement(child)) {
        continue;
      }

      const element = child as ReactElement<{
        children?: ReactNode;
        value?: string | number | readonly string[];
        label?: string;
        disabled?: boolean;
      }>;

      if (element.type === Fragment) {
        visit(element.props.children, parentDisabled);
        continue;
      }

      if (element.type === "optgroup") {
        visit(
          element.props.children,
          parentDisabled || Boolean(element.props.disabled)
        );
        continue;
      }

      if (element.type === "option") {
        const textContent = normalizeOptionLabel(
          extractNodeText(element.props.children)
        );
        const attrLabel =
          typeof element.props.label === "string"
            ? normalizeOptionLabel(element.props.label)
            : "";
        const label = attrLabel || textContent;
        const rawValue = element.props.value;
        const value =
          rawValue !== undefined && rawValue !== null
            ? Array.isArray(rawValue)
              ? String(rawValue[0] ?? "")
              : String(rawValue)
            : textContent;

        entries.push({
          value,
          label,
          disabled: parentDisabled || Boolean(element.props.disabled),
        });
      }
    }
  };

  visit(children, false);
  return entries;
}

function stringifySelectValue(
  val: string | number | readonly string[] | undefined
): string | undefined {
  if (val === undefined) {
    return undefined;
  }
  if (Array.isArray(val)) {
    return val.length > 0 ? String(val[0]) : "";
  }
  return String(val);
}

export function resolveSelectedLabel(
  options: readonly SelectOptionEntry[],
  value: string | number | readonly string[] | undefined,
  fallbackValue?: string | number | readonly string[]
): string {
  if (options.length === 0) {
    return "";
  }

  const target =
    stringifySelectValue(value) ?? stringifySelectValue(fallbackValue);

  if (target !== undefined) {
    const exactMatch = options.find((opt) => opt.value === target);
    if (exactMatch) {
      return exactMatch.label;
    }
  }

  const firstEnabled = options.find((opt) => !opt.disabled);
  return firstEnabled?.label ?? options[0]?.label ?? "";
}

export interface SelectProps
  extends Omit<SelectHTMLAttributes<HTMLSelectElement>, "multiple" | "size"> {
  chevronClassName?: string;
}

export const Select = forwardRef<HTMLSelectElement, SelectProps>(
  function Select(
    {
      children,
      className,
      chevronClassName,
      style,
      hidden,
      value,
      defaultValue,
      disabled,
      title,
      onChange,
      ...rest
    },
    ref
  ) {
    const innerRef = useRef<HTMLSelectElement | null>(null);
    const [uncontrolledValue, setUncontrolledValue] = useState<
      string | undefined
    >(() => stringifySelectValue(defaultValue));

    const mergedRef = useCallback(
      (node: HTMLSelectElement | null) => {
        innerRef.current = node;
        if (typeof ref === "function") {
          ref(node);
        } else if (ref) {
          ref.current = node;
        }
      },
      [ref]
    );

    useEffect(() => {
      if (value !== undefined) {
        return;
      }
      const selectEl = innerRef.current;
      const formEl = selectEl?.form;
      if (!selectEl || !formEl) {
        return;
      }
      const handleFormReset = () => {
        queueMicrotask(() => {
          setUncontrolledValue(selectEl.value);
        });
      };
      formEl.addEventListener("reset", handleFormReset);
      return () => {
        formEl.removeEventListener("reset", handleFormReset);
      };
    }, [value]);

    const options = extractSelectOptions(children);
    const selectedLabel = resolveSelectedLabel(
      options,
      value,
      uncontrolledValue
    );

    const handleChange = (event: ChangeEvent<HTMLSelectElement>) => {
      if (value === undefined) {
        setUncontrolledValue(event.target.value);
      }
      onChange?.(event);
    };

    const resolvedTitle = title ?? (selectedLabel || undefined);

    const shellClassName = [
      "wdh-select-shell transition-colors",
      className ?? "",
      disabled ? "cursor-not-allowed" : "",
    ]
      .filter(Boolean)
      .join(" ");

    const iconClassName = [
      "h-4 w-4 shrink-0 text-[#52525B] forced-colors:hidden",
      chevronClassName ?? "",
    ]
      .filter(Boolean)
      .join(" ");

    return (
      <div
        data-select-shell=""
        data-disabled={disabled ? "true" : undefined}
        style={style}
        hidden={hidden}
        className={shellClassName}
      >
        <span
          aria-hidden="true"
          className="block min-w-0 flex-1 truncate text-left forced-colors:hidden"
        >
          {selectedLabel || "\u00A0"}
        </span>
        <ChevronDown aria-hidden="true" className={iconClassName} />
        <select
          ref={mergedRef}
          value={value}
          defaultValue={defaultValue}
          disabled={disabled}
          title={resolvedTitle}
          onChange={handleChange}
          className="wdh-select-overlay"
          {...rest}
        >
          {children}
        </select>
      </div>
    );
  }
);

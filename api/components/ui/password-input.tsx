"use client";

import * as React from "react";
import { Eye, EyeOff } from "lucide-react";

import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils/cn";

/**
 * A password box with a show/hide button.
 *
 * Works inside `Field`, which hands the id and ARIA attributes to its child:
 * they are spread onto the input itself, not the wrapper.
 */
export function PasswordInput({
  className,
  ...props
}: Omit<React.ComponentProps<"input">, "type">) {
  const [visible, setVisible] = React.useState(false);
  const Icon = visible ? EyeOff : Eye;

  return (
    <div className="relative">
      <Input
        autoCapitalize="none"
        spellCheck={false}
        {...props}
        type={visible ? "text" : "password"}
        className={cn("pr-11", className)}
      />
      <button
        type="button"
        onClick={() => setVisible((shown) => !shown)}
        disabled={props.disabled}
        aria-label={visible ? "Hide password" : "Show password"}
        aria-controls={props.id}
        className="text-ink-muted hover:text-ink absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-md disabled:opacity-60"
      >
        <Icon className="size-5" aria-hidden="true" />
      </button>
    </div>
  );
}

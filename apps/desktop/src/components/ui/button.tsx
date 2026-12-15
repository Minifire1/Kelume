import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";

import { cn } from "@/lib/utils";

/*
 * shadcn/ui Button, themed to Kelume's HUD look: square corners, a cut corner on
 * the primary action, mono labels for quiet actions. Colours come from tokens.
 */
const buttonVariants = cva(
  [
    "inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 whitespace-nowrap",
    "border border-transparent font-sans text-[length:var(--text-small)] font-medium leading-none",
    "transition-[background-color,border-color,color,transform] duration-[var(--duration-fast)] ease-settle",
    "active:translate-y-px disabled:pointer-events-none disabled:opacity-50",
  ],
  {
    variants: {
      variant: {
        primary:
          "bg-primary text-primary-foreground [clip-path:polygon(0_0,calc(100%-8px)_0,100%_8px,100%_100%,8px_100%,0_calc(100%-8px))] hover:brightness-110",
        outline: "border-border-strong bg-transparent text-strong hover:border-primary hover:text-primary",
        ghost: "bg-transparent text-foreground hover:bg-primary-wash hover:text-strong",
        destructive: "border-destructive bg-destructive-wash text-destructive hover:bg-destructive hover:text-background",
        quiet:
          "bg-transparent font-code text-[length:var(--text-meta)] uppercase tracking-[var(--tracking-label)] text-muted hover:text-primary",
      },
      size: {
        sm: "h-7 px-3",
        md: "h-9 px-4",
        icon: "size-8 p-0",
      },
    },
    defaultVariants: { variant: "outline", size: "md" },
  },
);

type ButtonProps = ComponentProps<"button"> & VariantProps<typeof buttonVariants> & { asChild?: boolean };

function Button({ className, variant, size, asChild = false, ...props }: ButtonProps) {
  const Comp = asChild ? Slot : "button";
  return <Comp data-slot="button" className={cn(buttonVariants({ variant, size }), className)} {...props} />;
}

export { Button, buttonVariants };

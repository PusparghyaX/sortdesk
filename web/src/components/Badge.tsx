// Adapted from Tremor Raw Badge [v0.0.0]. A badge is now plain grey text; only a real risk gets a small dot.
import React from "react"
import { tv, type VariantProps } from "tailwind-variants"
import { cx } from "@/lib/utils"

const badgeVariants = tv({
  base: "inline-flex items-center gap-1.5 whitespace-nowrap text-xs text-gray-500 dark:text-gray-400",
  variants: {
    variant: {
      default: "",
      neutral: "",
      success: "",
      warning: "before:size-1.5 before:rounded-full before:bg-caution",
      error: "before:size-1.5 before:rounded-full before:bg-danger",
    },
  },
  defaultVariants: {
    variant: "default",
  },
})

interface BadgeProps extends React.ComponentPropsWithoutRef<"span">, VariantProps<typeof badgeVariants> {}

const Badge = React.forwardRef<HTMLSpanElement, BadgeProps>(({ className, variant, ...props }: BadgeProps, forwardedRef) => {
  return <span ref={forwardedRef} className={cx(badgeVariants({ variant }), className)} {...props} />
})

Badge.displayName = "Badge"

export { Badge, badgeVariants, type BadgeProps }

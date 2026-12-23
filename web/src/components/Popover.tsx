"use client"

// A small popover on Radix (MIT), styled like the tooltip and drawer: one step above the page, with a soft shadow.
import * as PopoverPrimitives from "@radix-ui/react-popover"
import React from "react"
import { cx } from "@/lib/utils"

const Popover = PopoverPrimitives.Root
const PopoverTrigger = PopoverPrimitives.Trigger
const PopoverAnchor = PopoverPrimitives.Anchor

const PopoverContent = React.forwardRef<
  React.ElementRef<typeof PopoverPrimitives.Content>,
  React.ComponentPropsWithoutRef<typeof PopoverPrimitives.Content>
>(({ className, sideOffset = 6, align = "end", ...props }, ref) => (
  <PopoverPrimitives.Portal>
    <PopoverPrimitives.Content
      ref={ref}
      sideOffset={sideOffset}
      align={align}
      className={cx(
        "z-50 rounded-2xl border border-line bg-pop p-3 text-[13px] text-ink shadow-[var(--tip-shadow)] outline-none",
        "data-[side=bottom]:animate-slideDownAndFade data-[side=top]:animate-slideUpAndFade",
        className,
      )}
      {...props}
    />
  </PopoverPrimitives.Portal>
))
PopoverContent.displayName = "PopoverContent"

export { Popover, PopoverAnchor, PopoverContent, PopoverTrigger }

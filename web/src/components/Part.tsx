"use client"

// One part of the page by itself: when it cannot be drawn, it says so in its place and the rest goes on. It is
// drawn again with the next figures, so what was wrong with one minute's data is gone with the next.
import { Component } from "react"
import { useI18n, type Key } from "@/lib/i18n"
import { reloadIfNew } from "@/lib/version"
import { cx, focusRing } from "@/lib/utils"

type Props = {
  children: React.ReactNode
  /** what the part is called; none shows nothing at all in its place */
  name?: Key
  /** drawn again when this changes */
  on?: unknown
  className?: string
}

export class Part extends Component<Props, { broken: boolean }> {
  state = { broken: false }
  static getDerivedStateFromError() {
    return { broken: true }
  }
  componentDidCatch() {
    void reloadIfNew()
  }
  componentDidUpdate(was: Props) {
    if (this.state.broken && was.on !== this.props.on) this.setState({ broken: false })
  }
  render() {
    if (!this.state.broken) return this.props.children
    return this.props.name ? <Missing name={this.props.name} className={this.props.className} again={() => this.setState({ broken: false })} /> : null
  }
}

function Missing({ name, className, again }: { name: Key; className?: string; again: () => void }) {
  const { t } = useI18n()
  return (
    <div role="alert" className={cx("flex flex-wrap content-center items-center justify-center gap-x-3 p-3 text-[13px] leading-5 text-mute", className)}>
      {t("part_broken", { what: t(name) })}
      <button type="button" className={cx("min-h-8 rounded-md font-medium text-ink underline underline-offset-4 max-lg:min-h-[44px]", focusRing)} onClick={again}>
        {t("retry")}
      </button>
    </div>
  )
}

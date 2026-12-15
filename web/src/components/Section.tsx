import { InfoTip } from "@/components/InfoTip"

/** A block of the page: a short title, its explanation in a tooltip, a 1px line above. No box around it. */
export function Section({
  id,
  title,
  info,
  actions,
  children,
}: {
  id?: string
  title: string
  info?: string
  actions?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <section id={id} className="border-t border-gray-200 pt-4 dark:border-gray-800">
      <div className="mb-3 flex items-center gap-2">
        <h2 className="text-[13px] font-medium">{title}</h2>
        {info && <InfoTip text={info} />}
        {actions && <div className="ml-auto flex items-center gap-1">{actions}</div>}
      </div>
      {children}
    </section>
  )
}

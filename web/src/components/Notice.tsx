export function Notice({ message }: { message: string | null }) {
  if (!message) return null
  return (
    <div
      role="status"
      className="rounded-md border border-indigo-200 bg-indigo-50 px-4 py-3 text-sm text-indigo-900 dark:border-indigo-500/30 dark:bg-indigo-400/10 dark:text-indigo-200"
    >
      {message}
    </div>
  )
}

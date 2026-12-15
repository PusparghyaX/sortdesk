export function Notice({ message }: { message: string | null }) {
  if (!message) return null
  return (
    <div
      role="status"
      className="rounded-md border border-gray-200 px-3 py-2 text-[13px] text-gray-700 dark:border-gray-800 dark:text-gray-300"
    >
      {message}
    </div>
  )
}

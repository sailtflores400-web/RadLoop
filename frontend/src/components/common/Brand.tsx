export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <span className="brand" aria-label="影迹 RadLoop">
      <img width="36" height="36" src="/logo.svg" alt="" />
      {!compact && (
        <span>
          影迹 <strong>RadLoop</strong>
        </span>
      )}
    </span>
  )
}

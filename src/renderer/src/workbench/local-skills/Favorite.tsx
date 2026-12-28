import { Star } from 'lucide-react'
import type { useFavorites } from './catalog'
export function Favorite({
  favorites,
  path
}: {
  favorites: ReturnType<typeof useFavorites>
  path: string
}) {
  const active = favorites.has(path)
  const label = active ? '取消收藏' : '收藏'
  return (
    <button
      type="button"
      className="shrink-0 rounded p-1.5 text-muted-foreground hover:bg-accent"
      aria-label={label}
      aria-pressed={active}
      title={label}
      onKeyDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation()
        favorites.toggle(path)
      }}
    >
      <Star className="size-4" fill={active ? 'currentColor' : 'none'} />
    </button>
  )
}

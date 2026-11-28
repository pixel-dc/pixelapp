import { useMutation, useQuery } from '@tanstack/react-query'
import { TagIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { notifyError } from '@/components/common'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { get, put } from '@/lib/api'
import type { ContactTag, ConversationSummary } from '@/lib/types'

/** Una etiqueta como pastilla de su color: el texto va en blanco o negro según lo que se lea mejor sobre ese fondo. */
export function TagChip({ tag, className = '' }: { tag: Pick<ContactTag, 'name' | 'color'>; className?: string }) {
  return (
    <span
      className={`inline-flex max-w-40 items-center truncate rounded-full px-2 py-0.5 text-[11px] font-medium leading-4 ${className}`}
      style={{ background: tag.color, color: readableOn(tag.color) }}
      title={tag.name}
    >
      {tag.name}
    </span>
  )
}

/** Blanco o casi negro, el que contraste más con el color de fondo (luminancia relativa). */
export function readableOn(hex: string) {
  const n = Number.parseInt(hex.slice(1), 16)
  if (Number.isNaN(n)) return '#ffffff'
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  const l = 0.2126 * r + 0.7152 * g + 0.0722 * b
  return l > 0.4 ? '#111827' : '#ffffff'
}

/** Poner o quitar etiquetas al contacto de la conversación, entre las del catálogo de su cliente. */
export function ContactTagsMenu({ botId, conversation, onChanged }: { botId: string; conversation: ConversationSummary; onChanged: () => void }) {
  const catalog = useQuery({
    queryKey: ['bot-tags', botId],
    queryFn: () => get<{ tags: ContactTag[] }>(`/panel/bots/${botId}/tags`),
    staleTime: 60_000,
  })
  // Lo marcado se ve al instante; la lista de la bandeja se pone al día cuando el servidor confirma.
  const serverIds = (conversation.tags ?? []).map((t) => t.id).join(',')
  const [current, setCurrent] = useState(() => new Set(serverIds ? serverIds.split(',') : []))
  useEffect(() => setCurrent(new Set(serverIds ? serverIds.split(',') : [])), [serverIds])
  const save = useMutation({
    mutationFn: (ids: string[]) => put(`/panel/bots/${botId}/conversations/${conversation.id}/tags`, { tag_ids: ids }),
    onSuccess: onChanged,
    onError: notifyError,
  })
  const toggle = (id: string, on: boolean) => {
    const next = new Set(current)
    if (on) next.add(id)
    else next.delete(id)
    setCurrent(next)
    save.mutate([...next])
  }

  const tags = catalog.data?.tags ?? []
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="outline" size="sm" />}>
        <TagIcon /> Etiquetas
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuLabel>Etiquetas del contacto</DropdownMenuLabel>
        {catalog.isLoading ? (
          <p className="px-2 py-1.5 text-sm text-muted-foreground">Cargando…</p>
        ) : !tags.length ? (
          <p className="px-2 py-1.5 text-sm text-muted-foreground">Todavía no hay etiquetas. El administrador las crea en «Etiquetas».</p>
        ) : (
          tags.map((t) => (
            <DropdownMenuCheckboxItem key={t.id} checked={current.has(t.id)} onCheckedChange={(on) => toggle(t.id, on)} closeOnClick={false}>
              <span className="size-3 shrink-0 rounded-full" style={{ background: t.color }} aria-hidden />
              <span className="truncate">{t.name}</span>
            </DropdownMenuCheckboxItem>
          ))
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

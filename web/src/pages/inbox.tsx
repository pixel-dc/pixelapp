import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { BotIcon, InboxIcon, MessagesSquareIcon, TagIcon, UserIcon, UserRoundIcon } from 'lucide-react'
import { useSearchParams } from 'react-router'
import { useState } from 'react'
import { ConfirmDialog, EmptyState, PageHeader, formatDate, notifyError } from '@/components/common'
import { TagChip } from '@/components/contact-tags'
import { CHANNEL, ConversationPane } from '@/components/conversation-pane'
import { NotificationsBanner } from '@/components/notifications'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { del, get } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import type { ContactTag, ConversationSummary } from '@/lib/types'

type Filter = 'attention' | 'all'
type Kind = 'all' | 'human' | 'bot'

/** Fecha corta para la lista, como en un chat: la hora si es de hoy, el día si es de este año y la fecha completa si es más antigua. */
function whenOf(iso: string) {
  const d = new Date(iso)
  const now = new Date()
  if (d.toDateString() === now.toDateString()) return new Intl.DateTimeFormat('es-CO', { hour: 'numeric', minute: '2-digit' }).format(d)
  if (d.getFullYear() === now.getFullYear()) return new Intl.DateTimeFormat('es-CO', { day: 'numeric', month: 'short' }).format(d)
  return new Intl.DateTimeFormat('es-CO', { dateStyle: 'short' }).format(d)
}

/** Insignia del canal: color de marca, para distinguirlo de un vistazo sobre el avatar. */
const BADGE: Record<string, string> = {
  whatsapp: 'bg-emerald-500 text-white',
  messenger: 'bg-blue-500 text-white',
  instagram: 'bg-gradient-to-tr from-amber-400 via-pink-500 to-purple-600 text-white',
  web: 'bg-slate-500 text-white',
}

/**
 * Todas las conversaciones de todos los chatbots y canales, a pantalla completa: la lista a la izquierda y la conversación a la derecha
 * (en el teléfono, una u otra). Lo que espera a una persona va primero. La conversación elegida queda en la dirección (?c=…).
 */
export default function InboxPage() {
  const queryClient = useQueryClient()
  const [params, setParams] = useSearchParams()
  const selectedId = params.get('c')
  const botParam = params.get('bot')
  const [filter, setFilter] = useState<Filter>('all')
  const [kind, setKind] = useState<Kind>('all')
  const [channel, setChannel] = useState<string | null>(null)
  const { isOperator } = useAuth()
  const [removing, setRemoving] = useState<ConversationSummary | null>(null)

  // Con una etiqueta elegida, el servidor trae los contactos que la llevan (también los que ya no están entre los más recientes).
  const [tag, setTag] = useState<string | null>(null)
  const list = useQuery({
    queryKey: ['inbox', 'all', tag],
    queryFn: () => get<{ conversations: ConversationSummary[] }>(`/panel/bots/inbox?filter=all${tag ? `&tag=${tag}` : ''}`),
    refetchInterval: 15_000,
  })
  const tags = useQuery({ queryKey: ['inbox', 'tags'], queryFn: () => get<{ tags: ContactTag[] }>('/panel/bots/inbox/tags'), staleTime: 60_000 })
  const all = list.data?.conversations ?? []
  const chOf = (c: ConversationSummary) => c.channel ?? 'web'
  const count = (fn: (c: ConversationSummary) => boolean) => all.filter(fn).length
  const rows = all.filter(
    (c) => (filter === 'all' || c.needs_attention) && (kind === 'all' || (kind === 'human') === !!c.human_active) && (!channel || chOf(c) === channel),
  )
  const inList = rows.find((c) => c.id === selectedId)
  // Si se llega desde la ficha de un chatbot con una conversación antigua que no está entre las más recientes, se busca en la de ese bot.
  const fallback = useQuery({
    queryKey: ['bot-conversations', botParam],
    queryFn: () => get<{ conversations: ConversationSummary[] }>(`/panel/bots/${botParam}/conversations`),
    enabled: !!selectedId && !!botParam && !inList && !list.isLoading,
  })
  const selected = inList ?? fallback.data?.conversations.find((c) => c.id === selectedId) ?? null
  const botId = selected?.bot_id ?? botParam

  const select = (c: ConversationSummary | null) =>
    setParams(c ? { bot: c.bot_id ?? '', c: c.id } : {}, { replace: true })

  const remove = useMutation({
    mutationFn: (c: ConversationSummary) => del(`/panel/bots/${c.bot_id ?? botId}/conversations/${c.id}`),
    onSuccess: () => {
      setRemoving(null)
      select(null)
      queryClient.invalidateQueries({ queryKey: ['inbox'] })
      queryClient.invalidateQueries({ queryKey: ['bots-attention'] })
    },
    onError: notifyError,
  })

  const open = !!selected
  return (
    <>
      <div className={`space-y-4 ${open ? 'max-lg:hidden' : ''}`}>
        <PageHeader title="Bandeja" description="Las conversaciones de todos tus chatbots y canales. Las que esperan a una persona van primero." />
        <NotificationsBanner />
      </div>

      <div
        className={`grid min-h-[28rem] grid-cols-[minmax(0,1fr)] overflow-hidden rounded-xl border bg-card shadow-sm lg:grid-cols-[auto_minmax(0,1fr)] ${
          open ? 'h-[calc(100dvh-5rem)] sm:h-[calc(100dvh-6rem)] lg:h-[calc(100dvh-10rem)]' : 'h-[calc(100dvh-13rem)] lg:h-[calc(100dvh-10rem)]'
        }`}
      >
        <div className={`flex min-h-0 min-w-0 flex-col lg:flex-row ${open ? 'max-lg:hidden' : ''}`}>
        <nav aria-label="Filtros de la bandeja" className="flex shrink-0 flex-col gap-2 border-b p-2 lg:w-52 lg:gap-1 lg:border-b-0 lg:border-r lg:px-2 lg:py-3">
          <div className="flex gap-1.5 lg:flex-col lg:gap-1">
            <RailItem icon={InboxIcon} label="Todas" n={all.length} active={filter === 'all' && !channel && !tag} onClick={() => { setFilter('all'); setChannel(null); setTag(null) }} />
            <RailItem icon={UserRoundIcon} label="Necesitan atención" n={count((c) => c.needs_attention)} active={filter === 'attention' && !channel} onClick={() => { setFilter('attention'); setChannel(null) }} />
          </div>
          <p className="hidden px-2 pt-3 text-[11px] font-medium uppercase tracking-wide text-muted-foreground lg:block">Canales</p>
          {/* En el teléfono no caben los nombres: cada canal va con su color de marca (el mismo de la insignia en la lista) y su nombre al tocarlo o leerlo. */}
          <div className="flex gap-1.5 lg:flex-col lg:gap-1" role="group" aria-label="Canales">
            {Object.entries(CHANNEL).map(([key, ch]) => (
              <RailItem
                key={key}
                icon={ch.icon}
                label={ch.label}
                badge={BADGE[key]}
                n={count((c) => chOf(c) === key)}
                active={channel === key}
                onClick={() => { setChannel(channel === key ? null : key); setFilter('all') }}
              />
            ))}
          </div>
          {!!tags.data?.tags.length && (
            <>
              <p className="hidden px-2 pt-3 text-[11px] font-medium uppercase tracking-wide text-muted-foreground lg:block">Etiquetas</p>
              <div className="flex gap-1.5 overflow-x-auto lg:flex-col lg:gap-1 lg:overflow-visible" role="group" aria-label="Etiquetas">
                {tags.data.tags.map((t) => (
                  <RailItem key={t.id} icon={TagIcon} dot={t.color} label={t.name} active={tag === t.id} onClick={() => setTag(tag === t.id ? null : t.id)} />
                ))}
              </div>
            </>
          )}
        </nav>

        <aside className="flex min-h-0 min-w-0 flex-1 flex-col lg:w-80 lg:flex-none lg:border-r" aria-label="Lista de conversaciones">
          <div role="tablist" aria-label="Tipo de conversación" className="m-3 inline-flex self-start rounded-lg bg-muted p-1 text-sm">
            {(
              [
                ['all', 'Todas', null],
                ['human', 'Humano', UserIcon],
                ['bot', 'Bot', BotIcon],
              ] as const
            ).map(([value, label, Icon]) => (
              <button
                key={value}
                role="tab"
                type="button"
                aria-selected={kind === value}
                onClick={() => setKind(value)}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium transition ${kind === value ? 'bg-background shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}
              >
                {Icon && <Icon className="size-3.5" aria-hidden />}
                {label}
              </button>
            ))}
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto">
            {list.isLoading ? (
              <div className="space-y-2 p-3">
                <Skeleton className="h-16 w-full" />
                <Skeleton className="h-16 w-full" />
              </div>
            ) : !rows.length ? (
              <div className="p-3">
                <EmptyState>{tag && !all.length ? 'Ningún contacto tiene esta etiqueta.' : filter === 'attention' && !channel && kind === 'all' ? 'Nada espera a una persona ahora mismo. 🎉' : all.length ? 'Ninguna conversación coincide con este filtro.' : 'Todavía no hay conversaciones.'}</EmptyState>
              </div>
            ) : (
              <ul className="divide-y" aria-label="Conversaciones">
                {rows.map((c) => {
                  const ch = CHANNEL[c.channel ?? 'web'] ?? CHANNEL.web
                  const Icon = ch.icon
                  const active = c.id === selectedId
                  return (
                    <li key={c.id}>
                      <button
                        type="button"
                        onClick={() => select(c)}
                        aria-current={active ? 'true' : undefined}
                        className={`flex w-full items-start gap-3 p-3 text-left transition hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none ${active ? 'bg-accent' : ''}`}
                      >
                        <span className="relative mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground" title={ch.label}>
                          <UserIcon className="size-5" aria-hidden />
                          <span className={`absolute -bottom-0.5 -right-0.5 flex size-[18px] items-center justify-center rounded-full ring-2 ring-card ${BADGE[c.channel ?? 'web'] ?? BADGE.web}`}>
                            <Icon className="size-2.5" aria-hidden />
                          </span>
                          <span className="sr-only">{ch.label}</span>
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center justify-between gap-2">
                            <span className="truncate font-medium">{c.contact ?? 'Visitante del chat web'}</span>
                            <span className="shrink-0 text-[11px] text-muted-foreground" title={formatDate(c.last_message_at)}>{whenOf(c.last_message_at)}</span>
                          </span>
                          <span className="mt-0.5 block truncate text-sm text-muted-foreground">{c.first_message ?? '—'}</span>
                          <span className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                            <span className="truncate">{c.bot_name}</span>
                            {(c.sessions ?? 1) > 1 && <span className="shrink-0">· {c.sessions} conversaciones</span>}
                            {c.needs_attention && <Badge variant="destructive">{c.human_active ? 'Esperando tu respuesta' : 'Necesita atención'}</Badge>}
                            {c.human_active && !c.needs_attention && <Badge variant="secondary">Atiende una persona</Badge>}
                          </span>
                          {!!c.tags?.length && (
                            <span className="mt-1 flex flex-wrap gap-1">
                              {c.tags.map((t) => (
                                <TagChip key={t.id} tag={t} />
                              ))}
                            </span>
                          )}
                        </span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        </aside>
        </div>

        <div className={`min-h-0 min-w-0 ${open ? '' : 'max-lg:hidden'}`}>
          {selected && botId ? (
            <ConversationPane
              botId={botId}
              conversation={selected}
              onBack={() => select(null)}
              onDelete={isOperator ? undefined : () => setRemoving(selected)}
              onChanged={() => queryClient.invalidateQueries({ queryKey: ['inbox'] })}
            />
          ) : selectedId && (list.isLoading || fallback.isLoading) ? (
            <div className="p-6">
              <Skeleton className="h-24 w-full" />
            </div>
          ) : (
            <div className="grid h-full place-items-center p-6 text-center text-muted-foreground">
              <div className="space-y-2">
                <MessagesSquareIcon className="mx-auto size-10 opacity-40" aria-hidden />
                <p className="font-medium text-foreground">{selectedId ? 'No encontramos esa conversación' : 'Elige una conversación'}</p>
                <p className="text-sm">{selectedId ? 'Puede haberse eliminado o ya no estar entre las recientes.' : 'Aquí la ves completa, la atiendes y le respondes.'}</p>
              </div>
            </div>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={!!removing}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={(removing?.sessions ?? 1) > 1 ? 'Eliminar el historial del contacto' : 'Eliminar conversación'}
        description={
          (removing?.sessions ?? 1) > 1
            ? `Se borran las ${removing?.sessions} conversaciones de este contacto, con sus mensajes y archivos. No se puede deshacer.`
            : 'Se borran los mensajes de esta conversación y sus archivos. No se puede deshacer.'
        }
        confirmLabel="Eliminar"
        pending={remove.isPending}
        onConfirm={() => removing && remove.mutate(removing)}
      />
    </>
  )
}

function RailItem({ icon: Icon, label, n, active, badge, dot, onClick }: { icon: typeof InboxIcon; label: string; n?: number; active: boolean; badge?: string; dot?: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? 'true' : undefined}
      title={label}
      className={`flex min-w-0 items-center gap-2 whitespace-nowrap rounded-full border px-3 py-1.5 text-sm transition lg:gap-1.5 lg:rounded-md lg:border-0 lg:px-2 ${badge ? 'max-lg:pl-1.5' : ''} ${
        active ? 'border-transparent bg-accent font-medium text-accent-foreground' : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground'
      }`}
    >
      {badge ? (
        <>
          <span className={`flex size-6 shrink-0 items-center justify-center rounded-full lg:hidden ${badge}`}>
            <Icon className="size-3.5" aria-hidden />
          </span>
          <Icon className="size-4 shrink-0 max-lg:hidden" aria-hidden />
        </>
      ) : dot ? (
        <span className="size-3 shrink-0 rounded-full" style={{ background: dot }} aria-hidden />
      ) : (
        <Icon className="size-4 shrink-0" aria-hidden />
      )}
      <span className={`truncate ${badge ? 'max-lg:sr-only' : ''}`}>{label}</span>
      {n !== undefined && <span className="ml-auto text-xs tabular-nums">{n}</span>}
    </button>
  )
}
